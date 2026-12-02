// QA 판 s7에서 나온 Sicily II 버그 수정 확인
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { sicily } from '../src/rules/sicily2/state';
import { airborneTodos } from '../src/rules/sicily2/airborne';
import { lcCheck } from '../src/rules/sicily2/landing';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { shipsDone } from './sicily2-helpers';
import { PLAYER_TURN } from '../src/engine/sequence';
import { stepCost } from '../src/engine/movement';
import { paxBreakdown } from '../src/rules/sicily2/breakdowns';
import { hexDistance } from '../src/engine/hexgrid';
import { transportEquivalent } from '../src/engine/units';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('QA s7 수정 — Sicily II', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const start = (seed = 11) => shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed }))));

  it('공수 BG 교환(3.3d) 할 일은 연합 전용 — 추축 보기에는 내용이 안 나옴 (4.9a)', () => {
    const s = start();
    const extra = s.units.find((u) => u.para && u.kind === 'combat' && u.formation === '82.Abn')!;
    const dead = s.units.find((u) => u.para && u.kind === 'combat' && u.formation === '82.Abn' && u.id !== extra.id)!;
    extra.hex = 'box:Tunisia'; dead.dead = true; dead.hex = null;
    sicily(s).airborneTrade = { turn: s.pos.turn, extras: [extra.id], formations: ['82.Abn'] };
    const todos = airborneTodos(s, ctx);
    expect(todos.length).toBe(1);
    expect(todos[0]!.side).toBe('allied');
  });

  it('이탈리아 끝(The Toe) 기지의 정비는 박스 보급으로 무료 (1.2d) — 섬 기지는 아님', () => {
    const s = start();
    expect(SICILY2_RULES.freeRefit!(s, ctx, 'axis', '59.31', [])).toBeTruthy();
    expect(SICILY2_RULES.freeRefit!(s, ctx, 'axis', '49.18', [])).toBeNull();
    expect(SICILY2_RULES.freeRefit!(s, ctx, 'axis', 'off:South', [])).toBeNull();
    expect(SICILY2_RULES.freeRefit!(s, ctx, 'allied', '59.31', [])).toBeNull();
  });

  it('이탈리아 끝에서는 건설·포병 포격도 무료, 포격은 늘 관측 없음 (1.2d) — 섬 쪽은 해당 없음', () => {
    const s = start();
    expect(SICILY2_RULES.freeConstruction!(s, 'axis', '59.31', '항공 기지')).toBeTruthy();
    expect(SICILY2_RULES.freeConstruction!(s, 'axis', '56.31', '항공 기지')).toBeNull();
    const toe = { hex: '58.32' } as never, isl = { hex: '57.33' } as never;
    expect(SICILY2_RULES.freeBarrage!(s, 'axis', [toe], '57.32')).toMatchObject({ noSpotter: true });
    expect(SICILY2_RULES.freeBarrage!(s, 'axis', [toe, isl], '57.32')).toBeNull();
    expect(SICILY2_RULES.stackingEnforced).toBe(true);
  });

  it('혼합·실패 묶음에 든 DUKW는 상륙정처럼 파괴되고 실린 보급도 잃음 (18.4e A)', () => {
    // 여러 시드 중 DUKW가 든 묶음이 혼합·실패인 판을 찾는다
    let checked = 0;
    for (let seed = 1; seed <= 40 && checked < 3; seed++) {
      const s0 = start(seed);
      const n = s0.log.length;
      const s = applyCommand(ctx, s0, cmd('titleCmd', 'landAll'));
      const lines = s.log.slice(n);
      const killed = lines.filter((l) => /\(DUKW\) — ALT/.test(l));
      for (const l of killed) {
        const name = l.match(/✖ (.+) \(DUKW\)/)![1]!;
        const d = s.units.find((u) => u.name === name && u.dead);
        expect(d).toBeTruthy();
        expect(s.dumps.some((x) => x.onUnitId === d!.id)).toBe(false);
        checked++;
      }
      // 살아남은 DUKW는 모두 성공한 묶음 — 트럭으로 보급을 해안에
      for (const l of lines.filter((x) => /트럭으로 바뀌어/.test(x))) expect(l).not.toMatch(/✖/);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('공수 빈 헥스 공격으로 빈 적 항공 기지에 들어가면 기지 노획 (9.14f)', () => {
    const s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const ex = structuredClone(s);
    // 적 유닛이 없는 추축 항공 기지 옆 육지에 이번 턴 강하한 것으로 치는 연합 유닛을 둔다
    const base = ex.airbases.find((b) => b.side === 'axis' && !b.hex.includes(':') && !ex.units.some((u) => u.hex === b.hex && !u.dead)
      && map.neighbors(b.hex).some((n) => map.isLand(n) && !ex.units.some((u) => u.hex === n && u.side === 'axis' && !u.dead)))!;
    const from = map.neighbors(base.hex).find((n) => map.isLand(n) && !ex.units.some((u) => u.hex === n && u.side === 'axis' && !u.dead))!;
    const u = ex.units.find((x) => x.side === 'allied' && !x.dead && x.hex && !x.hex.includes(':') && /ID$/.test(x.name))!;
    u.hex = from; u.attacked = false;
    (sicily(ex).droppedTurn ??= {})[u.id] = ex.pos.turn;
    ex.pos.stepIndex = PLAYER_TURN.findIndex((x) => x.id === 'cb.combat');
    const r = applyCommand(ctx, ex, cmd('titleCmd', 'emptyAttack', u.id, base.hex));
    expect(r.airbases.find((b) => b.hex === base.hex)?.side).toBe('allied');
  });

  it('지도 에라타: Messina 항구 57.33 ↔ 56.32 철도 — 트럭·궤도 유닛도 오갈 수 있음 (6.2c)', () => {
    for (const m of ['truck', 'track'] as const) {
      expect(stepCost(map, '57.33', '56.32', m)).not.toBeNull();
      expect(stepCost(map, '56.32', '57.33', m)).not.toBeNull();
    }
    expect(stepCost(map, '57.33', '57.34', 'truck')).toBeNull(); // 다른 쪽(산악, 도로 없음)은 그대로
  });

  it('에라타 규칙 7: 재건할 Pax 유닛이 없을 때만 Pax 1로 연합 분견대 (HQ 2헥스 안, 1.7b 장수)', () => {
    const s = start();
    s.pos.turn = 2; s.pos.stepIndex = PLAYER_TURN.findIndex((x) => x.id === 'reinforcement');
    s.pos.firstPlayer = 'allied'; s.pos.playerTurn = 1;
    const hq = s.units.find((u) => u.side === 'allied' && u.kind === 'hq' && u.nationality === 'American')!;
    const axisHexes = s.units.filter((u) => u.side === 'axis' && u.hex && !u.dead).map((u) => u.hex!).filter((h) => !h.includes(':'));
    hq.hex = [...map.hexes.keys()].find((h) => map.isLand(h) && axisHexes.every((a) => hexDistance(a, h) > 4))!;
    hq.orientation = 'combat'; hq.mode = null;
    (s.replsGroup ??= {}).American = { pax: 1, eq: 0, air: 0, choice: 0 };
    const hex = map.neighbors(hq.hex!).find((n) => map.isLand(n) && !s.units.some((u) => u.hex === n && u.side === 'axis'))!;
    // 다른 재건 대상이 있으면 막힘
    const victim = s.units.find((u) => u.side === 'allied' && u.nationality === 'American' && u.kind === 'combat' && u.combatClass === 'other' && !u.breakdown && !u.dead && u.arrivesTurn === undefined && !u.noRebuild)!;
    victim.dead = true; victim.hex = null;
    expect(() => paxBreakdown(s, map, 'US 5-3-3 Brkdwn', hex)).toThrow(/재건할 유닛/);
    // 미군 재건 대상이 없으면 됨
    for (const u of s.units) if (u.side === 'allied' && /American|French/.test(u.nationality ?? '') && (u.dead || u.stepsLost)) { u.noRebuild = true; }
    paxBreakdown(s, map, 'US 5-3-3 Brkdwn', hex);
    expect(s.units.some((u) => u.name === 'US 5-3-3 Brkdwn' && u.hex === hex)).toBe(true);
    expect(s.replsGroup!.American!.pax).toBe(0);
    expect(() => paxBreakdown(s, map, 'US 5-3-3 Brkdwn', hex)).toThrow(/Pax/);
  });

  it('에라타 규칙 6: 미 2기갑사단 편제 트럭은 수송 1 RE', () => {
    const t = start().units.find((u) => u.name === 'US 2.Arm Truck')!;
    expect(t.transportRE).toBe(1);
    expect(transportEquivalent(t)).toBe(1); // 6T(1.5포인트)지만 1로
  });

  it('에라타 규칙 10: 보급 캐시는 시작 0개, 7월 14일·31일에 추축 1·연합 2 고정 도착', () => {
    const s = start();
    expect(SICILY2_RULES.supplyCaches!(s)).toBe(0);
    const at = (turn: number, side: 'axis' | 'allied') => { s.pos.turn = turn; return SICILY2_RULES.supplyCacheArrivals!(s, side); };
    expect([at(2, 'axis'), at(2, 'allied'), at(7, 'axis'), at(7, 'allied')]).toEqual([1, 2, 1, 2]);
    expect([at(1, 'axis'), at(3, 'allied'), at(8, 'allied')]).toEqual([0, 0, 0]);
  });

  it('에라타 시나리오 6 (선택): 시나리오 5 역사적 추축 항공 배치 — 정해진 기지, Bf.109G 셋은 49.17 옆 기지에서 고름', () => {
    const sc = read('data/sicily2/scenarios/sicily2-5b.json'), cf = read('data/sicily2/counters.json');
    const off = buildSicily2Scenario(sc, cf, map, { seed: 1 });
    expect(off.aircraft.filter((a) => a.setup === 'axis:sicily').length).toBe(12);
    const s = buildSicily2Scenario(sc, cf, map, { seed: 1, optionals: ['E6'] });
    expect(s.scenarioNotes?.some((n) => /에라타 시나리오 6/.test(n))).toBeFalsy();
    const at = (b: string) => s.aircraft.filter((a) => a.base === b).map((a) => `${a.name}${a.stepsLost ? '*' : ''}`).sort();
    expect(at('7.19')).toEqual(['Ge Bf.109G', 'It Ju.87*', 'It MC.202']);
    expect(at('17.12')).toEqual(['Ge Bf.109G', 'It Bf.109*']);
    expect(at('46.06')).toEqual(['Ge Fw.190A-5']);
    expect(at('12.14')).toEqual(['It MC.202']);
    expect(at('52.19')).toEqual(['It MC.202*']);
    expect(at('21.24')).toEqual(['It MC.205*']);
    const hist = s.aircraft.filter((a) => a.setup === 'axis:hist4917');
    expect(hist.map((a) => a.name)).toEqual(['Ge Bf.109G', 'Ge Bf.109G', 'Ge Bf.109G']);
    expect(s.aircraft.some((a) => a.setup === 'axis:sicily')).toBe(false);
    const own = s.airbases.filter((b) => b.side === 'axis').map((b) => b.hex);
    expect(SICILY2_RULES.setupBases!(s, ctx, s.setupGroups!['axis:hist4917']!.where, own, [])).toEqual(['49.16', '49.18']);
    // 자동 배치도 그 두 기지에만
    const done = autoSetupAll(ctx, beginGame(ctx, s));
    for (const a of done.aircraft.filter((x) => hist.some((h) => h.id === x.id))) expect(['49.16', '49.18']).toContain(a.base);
  });

  it('시나리오 5: 남겨 둔 상륙정은 그 턴 돌파 페이즈에도 Floating Forces 박스에서 실을 수 있음, 2턴부터는 3.2b대로', () => {
    const s = start();
    const lc = s.ships.find((x) => x.kind === 'landingCraft' && x.hex === 'box:Floating Forces' && !/LST/.test(x.name))!;
    expect(lc).toBeTruthy();
    s.pos.stepIndex = PLAYER_TURN.findIndex((x) => x.id === 'ex.move'); // 같은 턴 돌파 페이즈 이동 단계
    expect(lcCheck(s, 'load', [lc], [])).toBeNull();
    s.pos.turn = 2;
    expect(lcCheck(s, 'load', [lc], [])).toMatch(/3\.2b/);
  });
});
