// QA 판 s8에서 나온 Sicily II 버그 수정 확인 (사용자 판정 2026-12-02)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { sicilyPeek } from '../src/rules/sicily2/state';
import { craftExcess, craftCutChoices } from '../src/rules/sicily2/craftcut';
import { setStartActive } from '../src/engine/setup';
import type { Ctx } from '../src/engine/supply';
import type { GameState } from '../src/engine/game';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { shipsDone } from './sicily2-helpers';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('QA s8 수정 — Sicily II', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const build = (seed = 11) => buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed }) as GameState;
  const start = (seed = 11) => shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, build(seed))));

  it('L4: 7월 14일 상륙정 줄이기는 연합이 고름 — 결정 대기, 고른 것만 줄고, 다 줄이면 대기 끝', () => {
    const s = build();
    const lcPts = () => s.ships.filter((x) => x.kind === 'landingCraft' && !/LST/.test(x.name) && !x.dead && !x.dukwUnitId).reduce((a, x) => a + (x.capacity ?? 1), 0);
    const before = lcPts();
    const lines = SICILY2_RULES.turnEndEvents!(s, 2);
    const ex = craftExcess(s);
    expect(ex.lc).toBeGreaterThan(0);
    expect(lcPts()).toBe(before); // 아직 줄이지 않음
    expect(s.titleWait?.side).toBe('allied');
    expect(lines.some((l) => /연합이 줄일/.test(l))).toBe(true);
    // 다른 타이틀 명령은 막힘
    expect(() => SICILY2_RULES.titleCommand!(s, ctx, 'landPending', ['33.07'])).toThrow(/줄일 상륙정/);
    // 할 일 칸에 연합 버튼
    const todo = SICILY2_RULES.titleTodos!(s, ctx).find((t) => t.buttons.some((b) => b.cmd === 'craftCut'))!;
    expect(todo.side).toBe('allied');
    // 연합이 고른 상륙정 하나만 줄어듦
    const pick = craftCutChoices(s).find((c) => c.kind === 'lc')!;
    const other = craftCutChoices(s).filter((c) => c.kind === 'lc' && c.id !== pick.id);
    SICILY2_RULES.titleCommand!(s, ctx, 'craftCut', [pick.id, 1]);
    expect(lcPts()).toBe(before - 1);
    for (const o of other) expect(s.ships.find((x) => x.id === o.id)!.capacity ?? 1).toBe(o.points);
    // 넘치게는 못 줄임
    const left = craftExcess(s).lc;
    const big = craftCutChoices(s).find((c) => c.kind === 'lc' && c.points > left);
    if (big) expect(() => SICILY2_RULES.titleCommand!(s, ctx, 'craftCut', [big.id, big.points])).toThrow(/만 더 줄이면/);
    // 나머지는 하나씩 — 다 줄이면 대기 끝
    for (let i = 0; i < 100 && s.titleWait; i++) {
      const ex2 = craftExcess(s);
      const c = craftCutChoices(s).find((x) => (x.kind === 'lc' ? ex2.lc : ex2.dukw) > 0)!;
      SICILY2_RULES.titleCommand!(s, ctx, 'craftCut', [c.id, 1]);
    }
    expect(s.titleWait ?? null).toBeNull();
    expect(sicilyPeek(s).craftCut).toBeFalsy();
    expect(lcPts()).toBeLessThanOrEqual(12);
  });

  it('X1: 시작 활성 고르기는 아직 오지 않은 증원기를 받지 않음', () => {
    const s = build();
    const reinf = s.aircraft.find((a) => a.side === 'axis' && a.arrivesTurn !== undefined)!;
    expect(reinf).toBeTruthy();
    s.airActivation = { rolls: { German: 6, Italian: 6 }, done: false };
    expect(() => setStartActive(s, [reinf.id], false)).toThrow(/증원기/);
  });

  it('L2: DUKW 묶음(코만도·레인저와 DUKW)의 혼합·실패는 사단을 실은 상륙정 포인트를 깎지 않음', () => {
    let checked = 0;
    for (let seed = 1; seed <= 40 && checked < 6; seed++) {
      let s = start(seed);
      const pl = sicilyPeek(s).pendingLandings!.find((p) => p.hex === '33.07')!;
      const lc = s.ships.find((x) => x.id === pl.lcIds[0])!;
      const cap0 = lc.capacity ?? 1;
      const dukw = pl.unitIds.find((id) => /DUKW/.test(s.units.find((u) => u.id === id)!.name))!;
      s = applyCommand(ctx, s, cmd('titleCmd', 'landPending', '33.07'));
      const rolls = s.log.filter((l) => l.startsWith('ALT 33.07'));
      expect(rolls.length).toBe(2);
      const lc2 = s.ships.find((x) => x.id === lc.id);
      const div = s.units.find((u) => /Inf Div \(3\)|3 ID|Inf Div.*3/.test(u.name) && pl.unitIds.includes(u.id))
        ?? s.units.find((u) => pl.unitIds.includes(u.id) && !/DUKW|Ranger|Rngr|Cdo/.test(u.name))!;
      const dukwDead = s.units.find((u) => u.id === dukw)!.dead;
      // 사단 묶음이 성공했으면 상륙정은 그대로
      const divOk = div.mode !== 'dg' && !div.dead;
      if (divOk) { expect(lc2 && !lc2.dead ? lc2.capacity : 0).toBe(cap0); checked++; }
      // DUKW 묶음(레인저)이 성공이면 DUKW는 살아 있음
      const rngr = s.units.find((u) => pl.unitIds.includes(u.id) && /Ranger|Rngr/.test(u.name))!;
      if (!rngr.dead && rngr.mode !== 'dg') expect(dukwDead).toBe(false);
      if (rngr.mode === 'dg') expect(dukwDead).toBe(true);
      // 파괴된 DUKW의 보급: 혼합이면 모두, 실패면 절반(올림)을 잃고 나머지가 해안 저장소로 남음 — 잃는 화물은 실패에서만 (ALT 표)
      if (dukwDead) {
        const t = Math.min(pl.tokens, Math.round((s.units.find((u) => u.id === dukw)!.points ?? 1) * 4));
        const fail = s.log.some((l) => /\(DUKW\) — ALT 실패/.test(l));
        const beach = s.dumps.filter((d) => d.hex === '33.07' && !d.onUnitId).reduce((a, d) => a + d.tokens, 0);
        if (t > 0) expect(beach).toBe(fail ? t - Math.ceil(t / 2) : t);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('ALT 혼합은 상륙정만 파괴 — 실린 보급은 잃지 않음, 실패는 절반 이상(잃는 쪽 올림)', () => {
    let mixed = 0, fail = 0;
    for (let seed = 1; seed <= 60 && (mixed < 2 || fail < 1); seed++) {
      let s = start(seed);
      const pl = sicilyPeek(s).pendingLandings!.find((p) => p.lcIds.length && p.tokens > 0 && !p.unitIds.some((id) => /DUKW/.test(s.units.find((u) => u.id === id)!.name)));
      if (!pl) continue;
      const before = s.dumps.reduce((a, d) => a + d.tokens, 0);
      s = applyCommand(ctx, s, cmd('titleCmd', 'landPending', pl.hex));
      const rolls = s.log.filter((l) => l.startsWith(`ALT ${pl.hex}`));
      const nFail = rolls.filter((l) => /→ 실패/.test(l)).length;
      const after = s.dumps.reduce((a, d) => a + d.tokens, 0);
      const lost = before + pl.tokens - after;
      if (!nFail) { expect(lost).toBe(0); if (rolls.some((l) => /→ 혼합/.test(l))) mixed++; }
      else { expect(lost).toBeLessThanOrEqual(Math.ceil(pl.tokens / 2)); fail++; }
    }
    expect(mixed + fail).toBeGreaterThan(0);
  });
});
