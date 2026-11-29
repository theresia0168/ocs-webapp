// QA 판 s5에서 나온 Sicily II 버그 수정 확인
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { sicily, sicilyPeek } from '../src/rules/sicily2/state';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { PLAYER_TURN } from '../src/engine/sequence';
import { answerIntercept, pendD, shipsDone } from './sicily2-helpers';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('QA s5 수정 — Sicily II', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const start = (seed = 11) => shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed }))));

  it('ALT 표 +1: 레인저·SAS·SRS도 코만도, DUKW 수송 포인트는 판정에서 뺌 (Sicily ALT 표)', () => {
    const s = start();
    const by = (re: RegExp) => s.units.find((u) => re.test(u.name))!;
    const mods = (names: RegExp[]) => SICILY2_RULES.altModifiers!(s, map, '38.07', 'allied', names.map(by)).map(([t]) => t);
    expect(mods([/US 1 Ranger/, /US 4 Ranger/])).toContain('코만도·해병만');
    expect(mods([/CW 1 SRS/, /CW 2 Cdo/])).toContain('코만도·해병만');
    const dukw = s.units.find((u) => /DUKW/.test(u.name));
    if (dukw) expect(SICILY2_RULES.altModifiers!(s, map, '38.07', 'allied', [by(/US 1 Ranger/), dukw]).map(([t]) => t)).toContain('코만도·해병만');
    expect(mods([/US 1 Ranger/, /US 9 ID/])).not.toContain('코만도·해병만');
  });

  it('상륙 ALT를 통과한 LST는 같은 굴림으로 항구 전환 — 다시 굴리지 않고 남은 SP는 그 헥스에 (18.4f)', () => {
    let s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const ids = Object.keys(sicilyPeek(s).lstSameRoll ?? {});
    const lst = s.ships.find((x) => ids.includes(x.id) && !x.dead && !map.hex(x.hex!)?.features.port);
    expect(lst).toBeTruthy();
    const todo = SICILY2_RULES.titleTodos!(s, ctx).find((t) => t.buttons.some((b) => b.cmd === 'lstPortLanded'));
    expect(todo).toBeTruthy();
    const t0 = lst!.cargoTokens ?? 0;
    const dumps0 = s.dumps.filter((d) => d.hex === lst!.hex).reduce((a, d) => a + d.tokens, 0);
    const rng0 = JSON.stringify(s.rng);
    s = applyCommand(ctx, s, cmd('titleCmd', 'lstPortLanded', lst!.id));
    const after = s.ships.find((x) => x.id === lst!.id)!;
    expect(after.portDeployed).toBe(true);
    expect(after.dead).toBeFalsy();
    expect(JSON.stringify(s.rng)).toBe(rng0); // 주사위를 굴리지 않음
    expect(s.dumps.filter((d) => d.hex === lst!.hex).reduce((a, d) => a + d.tokens, 0)).toBe(dumps0 + t0);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', 'lstPortLanded', lst!.id))).toThrow(/ALT/);
  });

  it('ALT로 제거된 LST는 1–6턴 뒤 Floating Forces 박스로 돌아옴 (3.2c C)', () => {
    const s0 = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const lst = s0.ships.find((x) => /LST/.test(x.name) && !x.dead && !x.portDeployed)!;
    const g = structuredClone(s0); Object.assign(g.ships.find((x) => x.id === lst.id)!, { dead: true, hex: null });
    // 아무 명령이나 act()를 지나면 제거된 LST의 복귀를 굴린다 (앱·QA 도구 모두 bindCtx 필요)
    const s = applyCommand(ctx, g, cmd('titleCmd', 'dropAll'));
    const back = s.ships.find((x) => x.id === lst.id)!;
    expect(back.dead).toBe(false);
    expect(back.hex).toBe('box:Floating Forces');
    expect(back.arrivesTurn).toBeGreaterThan(s.pos.turn);
  });

  it('미리 놓인 공수 강하를 마친 수송기는 비활성 (14.1c)', () => {
    let s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const planes = pendD(s).flatMap((p) => p.aircraftIds);
    expect(planes.length).toBeGreaterThan(0);
    s = answerIntercept(ctx, applyCommand(ctx, s, cmd('titleCmd', 'dropAll')));
    for (let i = 0; i < 5 && pendD(s).length; i++) s = answerIntercept(ctx, applyCommand(ctx, s, cmd('titleCmd', 'dropAll')));
    const alive = planes.map((id) => s.aircraft.find((a) => a.id === id)!).filter((a) => !a.dead);
    expect(alive.length).toBeGreaterThan(0);
    for (const a of alive) expect(a.active).toBe(false);
  });

  it('공수 빈 헥스 공격은 돌파 페이즈에는 해제된 예비·돌파 모드 유닛만 (21.8a, 11.0a)', () => {
    const s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const ex = structuredClone(s);
    // 이번 턴 공수 강하한 것으로 치는 지도 위 연합 공수 유닛
    const id = ex.units.find((u) => u.side === 'allied' && !u.dead && u.hex && !u.hex.startsWith('box:') && /ID$/.test(u.name))!.id;
    (sicily(ex).droppedTurn ??= {})[id] = ex.pos.turn;
    ex.pos.stepIndex = PLAYER_TURN.findIndex((x) => x.id === 'ex.combat'); // 같은 플레이어 턴의 돌파 페이즈 전투 단계
    const u = ex.units.find((x) => x.id === id)!;
    u.released = false; u.mode = null;
    const hex = map.neighbors(u.hex!)[0]!;
    expect(() => applyCommand(ctx, ex, cmd('titleCmd', 'emptyAttack', id, hex))).toThrow(/11\.0a/);
    u.mode = 'exploit';
    let msg = '';
    try { applyCommand(ctx, ex, cmd('titleCmd', 'emptyAttack', id, hex)); } catch (e) { msg = String(e); }
    expect(msg).not.toMatch(/11\.0a/);
  });

  it('턴 끝 도착표에 날짜가 틀린 5.1d 줄이 없음 (점수 줄은 4·8턴 끝 victory.ts)', () => {
    const s = start();
    const g = structuredClone(s); sicily(g);
    const lines = SICILY2_RULES.turnEndEvents?.(g, 9) ?? [];
    expect(lines.join(' ')).not.toContain('5.1d');
  });
});
