import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hexCenter, hexDistance, hexId, neighborCoords, pixelToHex, SICILY2_GRID } from '../src/engine/hexgrid';
import { MapData, type HexRecord, type HexsideRecord, type TerrainFile, type TerrainKey } from '../src/engine/mapdata';
import { reachable, stepCost } from '../src/engine/movement';
import { autoSetupAll, finishSetupSide, autoResolveTrivial, advanceSkippingIdle } from '../src/engine/state';
import { engineerReaches, syncDukws } from '../src/engine/logistics';
import { Actions, advanceStep, beginGame, canMove, changeMode, eliminateUnit, moveUnits, newGame, RuleError, type GameState } from '../src/engine/state';
import { currentStep, phasingSide, PLAYER_TURN } from '../src/engine/sequence';
import { transportEquivalent, airFace as airFaceOf, effectiveMA, isTransport as isTransportAir, makeUnit, landedTransportBlock, type Unit, type UnitDef } from '../src/engine/units';
import { accessibleDumps, inTraceSupply, railNetwork, railRoute, railRoutePath, runSupplyPhase, type Ctx } from '../src/engine/supply';
import { dropUnitsAt } from '../src/engine/air';
import { autoResolveLosses, resolveUnitBarrage } from '../src/engine/barrage';
import { enemyNonCombatAt, type GameRules } from '../src/engine/game';
import { chooseDisplace, oddsColumn, previewAttack, retreatOptions, specializedCombat } from '../src/engine/combat';
import { enemyZoc } from '../src/engine/movement';
import { loyaltyTests } from '../src/rules/sicily2/loyalty';
import { COMBAT_TABLE, COMBAT_COLUMNS, parseCombatResult, attritionLoss } from '../src/rules/ocs43-charts';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { demoScenario, DEMO_HEXES } from '../src/scenarios/sicily2-demo';
import { allowedBases, assignSetupBase, autoAssignSetup, setupPending, airActivationLeft, autoStartActive, confirmStartActive, setStartActive } from '../src/engine/setup';
import { applyStepLosses, breakout, payTokens, defaultBarragePlan } from '../src/engine/supply';
import { shipReach, portCapacityT } from '../src/engine/logistics';
import { actorOf, applyCommand, cmd } from '../src/engine/commands';
import { answerIntercept, clearPending, pendD, pendL, resolvePendingDrop, resolvePendingLanding, shipsDone } from './sicily2-helpers';

const read = <T>(p: string): T => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8')) as T;
const terrain = read<TerrainFile>('data/sicily2/terrain_types.json');
const meta = read<any>('data/sicily2/map_meta.json');

// ---------- 합성 지도: 규칙 검증용 ----------
function synth(terr: Record<string, TerrainKey[]> = {}, sides: Omit<HexsideRecord, 'id'>[] = [], size = 12): MapData {
  const hexes: HexRecord[] = [];
  for (let c = 1; c <= size; c++) for (let r = 1; r <= size; r++) {
    const id = hexId(c, r);
    hexes.push({
      id, col: c, row: r, px: hexCenter(SICILY2_GRID, c, r), terrains: terr[id] ?? ['open'], features: {},
      neighbors: neighborCoords(c, r).filter((n) => n.col >= 1 && n.col <= size && n.row >= 1 && n.row <= size).map((n) => hexId(n.col, n.row)),
    });
  }
  return new MapData(hexes, { schemaVersion: 1, ferryRoutes: [], hexsides: sides.map((s) => ({ ...s, id: s.hexes.join('~') })) }, terrain, meta);
}

const def = (id: string, side: 'axis' | 'allied', mobility: 'leg' | 'truck' | 'track', ma: number, extra: Partial<UnitDef> = {}): Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'> => ({
  id, side, name: id, type: 'inf', ar: 3,
  faces: { combat: { strength: 4, attackCapable: true, ma, mobility }, move: { strength: 2, attackCapable: true, ma: ma * 2, mobility } },
  ...extra,
});

function mkState(units: Unit[], extra: Partial<Parameters<typeof newGame>[0]> = {}): GameState {
  return newGame({ scenarioId: 't', rulesId: 'sicily2', firstPlayer: 'allied', turn: 1, lastTurn: 9, seed: 42, units, ...extra });
}
let replN = 0;
/** 보충 카운터 (13.5) — 시험용 */
const replAt = (hex: string, kind: 'pax' | 'eq', side: 'allied' | 'axis' = 'allied') => makeUnit({ id: `rp${replN++}`, side, name: kind, kind: 'repl', type: kind, faces: { move: { strength: 0, attackCapable: true, ma: 5, mobility: 'leg' } } } as UnitDef, hex, 'move');
const ctxOf = (map: MapData, src: string[] = []): Ctx => ({ map, rules: { ...SICILY2_RULES, supplySources: () => src } });

function goto(ctx: Ctx, s: GameState, id: string): GameState {
  let g = s;
  for (let i = 0; i < 40 && currentStep(g.pos).id !== id; i++) g = advanceStep(ctx, g);
  return g;
}

describe('격자', () => {
  const hexes = read<HexRecord[]>('data/sicily2/hexes.json');
  it('데이터의 px와 계산한 중심이 같다', () => {
    for (const h of hexes) {
      const c = hexCenter(SICILY2_GRID, h.col, h.row);
      expect(Math.abs(c.x - h.px.x) + Math.abs(c.y - h.px.y)).toBeLessThan(1.5);
    }
  });
  it('인접 헥스는 거리 1, 중심 픽셀 → 같은 헥스', () => {
    for (const h of hexes) {
      for (const n of h.neighbors) expect(hexDistance(h.id, n)).toBe(1);
      const p = pixelToHex(SICILY2_GRID, h.px.x, h.px.y);
      expect(hexId(p.col, p.row)).toBe(h.id);
    }
  });
});

describe('이동 비용 (6.2)', () => {
  it('가장 비싼 지형, 하천 가산, 도로', () => {
    const m = synth({ '2.02': ['open', 'rough'] }, [{ hexes: ['2.02', '2.03'], river: true }]);
    expect(stepCost(m, '2.03', '2.02', 'truck')).toEqual({ kind: 'off', cost: 5 + 5 });
    const m2 = synth({ '2.02': ['mountain'] }, [{ hexes: ['2.02', '2.03'], river: true, road: true }]);
    expect(stepCost(m2, '2.03', '2.02', 'truck')).toEqual({ kind: 'road', cost: 0.5, via: 'road' });
  });
  it('금지 지형 (6.2c, 6.1d), 바다막힘', () => {
    const m = synth({ '2.02': ['mountain'] }, [{ hexes: ['3.03', '3.04'], seaBlocked: true }]);
    expect(stepCost(m, '2.03', '2.02', 'truck')).toBeNull();
    expect(stepCost(m, '2.02', '2.03', 'truck')).toBeNull();
    expect(stepCost(m, '3.03', '3.04', 'leg')).toBeNull();
  });
});

describe('도달 범위', () => {
  it('최소 1헥스 (6.1c), All 지형', () => {
    const m = synth({ '5.06': ['rough'], '5.04': ['mountain'] });
    const u = makeUnit(def('a', 'allied', 'truck', 2), '5.05');
    const s = mkState([u]);
    expect(reachable(s, m, [s.units[0]!], 'movement').get('5.06')).toMatchObject({ stop: true, why: 'minimum' });
    const l = makeUnit(def('l', 'allied', 'leg', 4), '5.05');
    const s2 = mkState([l]);
    expect(reachable(s2, m, [s2.units[0]!], 'movement').get('5.04')).toMatchObject({ why: 'all' });
  });
  it('최소 1헥스는 아직 MP를 쓰지 않은 유닛만 — 이미 움직여 0.75 MP 남은 유닛은 1 MP 칸에 못 들어감 (6.1c)', () => {
    const m = synth();
    const u = makeUnit(def('a', 'allied', 'leg', 4), '5.05');
    const s = mkState([u]);
    s.units[0]!.mpSpent = 3.25;
    const r = reachable(s, m, [s.units[0]!], 'movement');
    expect([...r.keys()]).toEqual(['5.05']);
    s.units[0]!.mpSpent = 0; s.units[0]!.faces.combat!.ma = 0.75;
    expect(reachable(s, m, [s.units[0]!], 'movement').get('5.06')).toMatchObject({ why: 'minimum' });
  });
  it('ALT 상륙 뒤 아직 움직이지 않은 유닛은 남은 MP가 모자라도 1헥스 (18.5h, 6.1c)', () => {
    const m = synth({ '5.06': ['rough'] });
    const u = makeUnit(def('a', 'allied', 'leg', 1.5), '5.05');
    const s = mkState([u]);
    const x = s.units[0]!;
    x.mpSpent = 0.75; x.landedMp = 0.75; // 상륙 뒤 0.75 MP
    expect(reachable(s, m, [x], 'movement').get('5.06')).toMatchObject({ stop: true, why: 'minimum' });
    x.mpSpent = 1; // 상륙 뒤 이미 조금 움직였으면 없음
    expect(reachable(s, m, [x], 'movement').has('5.06')).toBe(false);
  });
  it('Truck은 적 ZOC에서 정지, 아군 있으면 무효화 (4.5)', () => {
    const m = synth();
    const s = mkState([makeUnit(def('e', 'axis', 'leg', 4), '5.08'), makeUnit(def('t', 'allied', 'truck', 6), '5.05')]);
    expect(reachable(s, m, [s.units[1]!], 'movement').get('5.07')).toMatchObject({ stop: true, why: 'zoc' });
    const s2 = mkState([makeUnit(def('e', 'axis', 'leg', 4), '5.08'), makeUnit(def('c', 'allied', 'leg', 4), '5.07'), makeUnit(def('t', 'allied', 'truck', 6), '5.05')]);
    expect(reachable(s2, m, [s2.units[2]!], 'movement').get('5.07')?.stop).toBe(false);
  });
});

describe('차트', () => {
  it('전투표: 규칙서 9.8 예시와 일치', () => {
    const open = COMBAT_COLUMNS.open;
    const col = (v: number) => open.indexOf(v);
    expect(COMBAT_TABLE[12 - 1]![col(4)]).toBe('Ae4 DL1o2');
    expect(COMBAT_TABLE[12 - 1]![col(9)]).toBe('Ae3 DL2o2DG');
    expect(COMBAT_TABLE[7 - 1]![col(9)]).toBe('Ao1 e4 DL1o2');
    expect(COMBAT_TABLE[2 - 1]![col(4)]).toBe('AL1o1 Do1');
    expect(parseCombatResult('Ao1 e4 DL1o2')).toMatchObject({ attacker: { option: 1, exploit: 4 }, defender: { loss: 1, option: 2 } });
    expect(parseCombatResult('Ae2 DL2o3DG').defender).toMatchObject({ loss: 2, option: 3, dg: true });
  });
  it('승산 반올림 (4.1, 4.2): 15:6 → 3:1, 9.75:2 → 5:1', () => {
    expect(oddsColumn(15, 6, 'open').label).toBe('3:1');
    expect(oddsColumn(9.75, 2, 'open').label).toBe('5:1');
    expect(oddsColumn(6, 1, 'open').col).toBe(COMBAT_COLUMNS.open.indexOf(5)); // 6:1 → 5:1 열
    expect(oddsColumn(1, 12, 'open').col).toBe(0);
  });
  it('소모표', () => {
    expect(attritionLoss(3, 7, 2)).toBe(1);
    expect(attritionLoss(3, 5, 2)).toBe(0);
    expect(attritionLoss(0, 8, 1)).toBe('all');
    expect(attritionLoss(5, 9, 6)).toBe(4); // +3
  });
});

describe('보급 (12)', () => {
  it('직접 보급 5 MP, 사령부 보급', () => {
    const m = synth({}, [], 20);
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } }, '5.08');
    const s = mkState([makeUnit(def('near', 'allied', 'leg', 4), '5.07'), makeUnit(def('far', 'allied', 'leg', 4), '5.14'), hq], { dumps: [{ id: 'd', side: 'allied', hex: '5.02', tokens: 8 }] });
    const ctx = ctxOf(m);
    expect(accessibleDumps(s, ctx, 'allied', '5.07', s.units[0]!).some((a) => !a.via)).toBe(true); // 5칸(인접 + 5MP)
    expect(accessibleDumps(s, ctx, 'allied', '5.14', s.units[1]!).some((a) => a.via === 'hq')).toBe(true);
    const s2 = mkState([makeUnit(def('far', 'allied', 'leg', 4), '5.16')], { dumps: [{ id: 'd', side: 'allied', hex: '5.02', tokens: 8 }] });
    expect(accessibleDumps(s2, ctx, 'allied', '5.16', s2.units[0]!).length).toBe(0);
  });
  it('일반 보급원 + 보급 부족 시 손실 판정 굴림', () => {
    const m = synth();
    const ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: (_s, _m, side) => (side === 'allied' ? ['1.01'] : []) } };
    let s = mkState([makeUnit(def('in', 'allied', 'leg', 4), '1.04'), makeUnit(def('out', 'allied', 'leg', 4), '10.10')]);
    expect(inTraceSupply(s, ctx, s.units[0]!)).toBe(true);
    expect(inTraceSupply(s, ctx, s.units[1]!)).toBe(false);
    s = goto(ctx, beginGame(ctx, s), 'supply');
    if (phasingSide(s.pos) !== 'allied') s = goto(ctx, advanceStep(ctx, s), 'supply'); // 선공에 따라 연합 보급 페이즈까지
    s = advanceStep(ctx, s); // 보급 페이즈 처리는 단계를 나갈 때 (플레이어가 후보를 고른 뒤)
    expect(s.units[1]!.outOfSupply).toBe(true);
    expect(s.units[0]!.outOfSupply).toBe(false);
  });
  it('Truck 유닛은 연료 없으면 못 움직이고, 있으면 1T 낸다 (12.5)', () => {
    const m = synth();
    const ctx = ctxOf(m);
    let s = mkState([makeUnit(def('t', 'allied', 'truck', 6), '5.05')]);
    s = goto(ctx, s, 'mv.move');
    expect(() => moveUnits(ctx, s, ['t'], '5.07')).toThrow(RuleError);
    s = mkState([makeUnit(def('t', 'allied', 'truck', 6), '5.05')], { dumps: [{ id: 'd', side: 'allied', hex: '5.05', tokens: 2 }] });
    s = goto(ctx, s, 'mv.move');
    const s2 = moveUnits(ctx, s, ['t'], '5.07');
    expect(s2.dumps[0]!.tokens).toBe(1);
  });
});

describe('전투 (9)', () => {
  it('공격 선언 → 결과 → 공격측·방어측 처리 → 끝', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    let s = mkState([
      makeUnit(def('a1', 'allied', 'leg', 4, { faces: { combat: { strength: 20, attackCapable: true, ma: 4, mobility: 'leg' }, move: { strength: 5, attackCapable: true, ma: 8, mobility: 'leg' } } }), '5.05'),
      makeUnit(def('d1', 'axis', 'leg', 4), '5.06'),
    ], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'dx', side: 'axis', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    s = Actions.attack(ctx, s, ['a1'], '5.06');
    expect(s.pending?.stage).toBe('attacker');
    // 전투 창용 판정 내역: 전투비·기습·전투 주사위
    const c = s.pending!.calc!;
    expect(c.att).toBe(20); expect(c.sDice).toHaveLength(2); expect(c.cDice).toHaveLength(2);
    expect(c.cMod).toBe(c.cDice[0]! + c.cDice[1]! + c.drm - c.hog);
    expect(s.dumps.find((d) => d.id === 'da')!.tokens).toBe(7); // 1스텝 = 1T
    expect(s.dumps.find((d) => d.id === 'dx')!.tokens).toBe(7); // 1 RE 이하 = 1T
    s = Actions.attackerChoice(ctx, s, { optionAsLoss: 0 });
    s = Actions.defenderChoice(ctx, s, {});
    if (s.pending?.stage === 'advance') s = Actions.advance(ctx, s, []);
    expect(s.pending).toBeNull();
    // 끝난 전투는 결과를 보여 줄 수 있게 남음 (적용 기록 포함)
    expect(s.lastCombat?.stage).toBe('done');
    expect(s.lastCombat?.defenderHex).toBe('5.06');
    expect(s.lastCombat?.effects?.length).toBeGreaterThan(0);
    expect(() => Actions.attack(ctx, s, ['a1'], '5.06')).toThrow(RuleError); // 9.1c
  });
  it('9.11c: 이미 한 스텝 잃은 AR 유닛도 첫 손실을 입고, 분배는 이번 전투의 손실로 센다', () => {
    const ar = makeUnit(def('ar', 'allied', 'leg', 4, { steps: 3, re: 3 }), '5.05');
    const b = makeUnit(def('b', 'allied', 'leg', 4, { steps: 3, re: 3 }), '5.05');
    ar.stepsLost = 1;
    const s = mkState([ar, b]);
    applyStepLosses(s, [s.units[0]!, s.units[1]!], 1, true);
    expect(s.units[0]!.stepsLost).toBe(2); // AR 유닛이 첫 스텝
    expect(s.units[1]!.stepsLost).toBe(0);
    applyStepLosses(s, [s.units[0]!, s.units[1]!], 2, true);
    expect(s.units[0]!.dead).toBe(true); // 이번엔 AR 1, b 1 — AR(3스텝)이 다 없어짐
    expect(s.units[1]!.stepsLost).toBe(1);
    // L 손실과 옵션 손실은 한 분배 (같은 took): AR 1 → 다음은 다른 유닛
    const c = makeUnit(def('c', 'allied', 'leg', 4, { steps: 3, re: 3 }), '5.05');
    const d = makeUnit(def('d', 'allied', 'leg', 4, { steps: 3, re: 3 }), '5.05');
    const s2 = mkState([c, d]);
    const took = new Map<string, number>();
    applyStepLosses(s2, [s2.units[0]!, s2.units[1]!], 1, true, took);
    applyStepLosses(s2, [s2.units[0]!, s2.units[1]!], 1, true, took);
    expect(s2.units.map((u) => u.stepsLost)).toEqual([1, 1]);
  });
    it('9.12: 결과만큼의 길이 경로가 있으면 적 ZOC를 피해 돌아가는 더 긴 경로는 고르지 않음 (QA s8 X9)', () => {
    const m = synth();
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.05');
    const b = makeUnit(def('b', 'allied', 'leg', 4), '8.07'); // 바로 뒤쪽에 적 ZOC
    const d = makeUnit(def('d', 'axis', 'leg', 4), '6.06');
    const s0 = mkState([a, b, d]);
    const opts = retreatOptions(s0, m, [s0.units[2]!], '6.06', 2, ['6.05']);
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) expect(o.path.length - 1).toBe(2);
    // 2헥스 경로가 모두 막혔을 때만 더 긴 경로 (금지 지형·적 유닛)
    const ring2 = [...m.hexes.keys()].filter((h) => hexDistance(h, '6.06') === 1 && h !== '6.05');
    const blocked = retreatOptions(s0, m, [s0.units[2]!], '6.06', 2, ['6.05', ...ring2.slice(0, ring2.length - 1)]);
    for (const o of blocked) expect(o.path.length - 1).toBeGreaterThanOrEqual(2);
  });
    it('9.12a·e: 2헥스 후퇴의 둘째 헥스가 적 ZOC여도 그 DG만으로는 스텝 손실 없음 (들어가기 전 DG가 아님)', () => {
    const m = synth();
    const ctx = ctxOf(m);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.05'); a.orientation = 'combat';
    const d = makeUnit(def('d', 'axis', 'leg', 4, { steps: 2, re: 2 }), '6.06');
    let found: { dest: string; z: string } | null = null;
    const s0 = mkState([a, d]);
    for (const o of retreatOptions(s0, m, [s0.units[1]!], '6.06', 2, ['6.05'])) {
      if (enemyZoc(s0, m, 'axis').has(o.path[1]!)) continue;
      for (const z of m.neighbors(o.path[2]!)) {
        if (o.path.includes(z) || hexDistance(z, o.path[1]!) < 2 || hexDistance(z, '6.06') < 2) continue;
        found = { dest: o.dest, z }; break;
      }
      if (found) break;
    }
    expect(found).not.toBeNull();
    const zu = makeUnit(def('z', 'allied', 'leg', 4), found!.z); zu.orientation = 'combat';
    let s = mkState([a, d, zu]);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') }; // 단계만 (보급 판정 없이)
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a'], defenderIds: ['d'], enemyHexesAtStart: ['6.05'], attackHexes: ['6.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 2 }, text: 'A Do2' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    expect(enemyZoc(s, m, 'axis').has(s.units[1]!.hex === '6.06' ? retreatOptions(s, m, [s.units[1]!], '6.06', 2, ['6.05']).find((o) => o.dest === found!.dest)!.path[2]! : '')).toBe(true);
    s = Actions.defenderChoice(ctx, s, { optionAsLoss: 0, retreatTo: found!.dest });
    const du = s.units.find((u) => u.id === 'd')!;
    expect(du.hex).toBe(found!.dest);
    expect(du.mode).toBe('dg');
    expect(du.stepsLost).toBe(0);
  });
    it('훅 afterRetreat: 후퇴가 끝난 바로 뒤 후퇴한 유닛·출발·도착 헥스로 불림 (예: CB 3.5g)', () => {
    const m = synth();
    const seen: { ids: string[]; from: string; to: string }[] = [];
    const base = ctxOf(m);
    const ctx = { ...base, rules: { ...base.rules, afterRetreat: (st: GameState, _c: unknown, x: { units: { id: string }[]; from: string; to: string }) => { seen.push({ ids: x.units.map((u) => u.id), from: x.from, to: x.to }); const u = st.units.find((v) => v.id === 'd')!; u.dead = true; u.hex = null; } } };
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.05'); a.orientation = 'combat';
    const d = makeUnit(def('d', 'axis', 'leg', 4, { steps: 2, re: 2 }), '6.06');
    let s = mkState([a, d]);
    const dest = retreatOptions(s, m, [s.units[1]!], '6.06', 1, ['6.05'])[0]!.dest;
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a'], defenderIds: ['d'], enemyHexesAtStart: ['6.05'], attackHexes: ['6.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'A Do1' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.defenderChoice(ctx, s, { optionAsLoss: 0, retreatTo: dest });
    expect(seen).toEqual([{ ids: ['d'], from: '6.06', to: dest }]);
    expect(s.units.find((u) => u.id === 'd')!.dead).toBe(true); // 훅이 바꾼 상태가 남음
  });
    it('9.12c: 두 헥스에서 공격한 공격측도 유닛마다 고른 도착지로 후퇴 (전에는 자동 경로)', () => {
    const m = synth();
    const ctx = ctxOf(m);
    const [h1, h2] = m.neighbors('6.06').filter((h) => m.hex(h)).slice(0, 2) as [string, string];
    const a1 = makeUnit(def('a1', 'allied', 'leg', 4), h1); a1.orientation = 'combat';
    const a2 = makeUnit(def('a2', 'allied', 'leg', 4), h2); a2.orientation = 'combat';
    const d = makeUnit(def('d', 'axis', 'leg', 4), '6.06');
    let s = mkState([a1, a2, d]);
    const d1 = retreatOptions(s, m, [s.units[0]!], h1, 1, ['6.06']).map((o) => o.dest);
    const d2 = retreatOptions(s, m, [s.units[1]!], h2, 1, ['6.06']).map((o) => o.dest);
    const pick1 = d1.at(-1)!, pick2 = d2.find((x) => x !== pick1)!;
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a1', 'a2'], defenderIds: ['d'], enemyHexesAtStart: [h1, h2], attackHexes: [h1, h2], arAttacker: 'a1', arDefender: 'd',
      result: { attacker: { loss: 0, option: 1 }, defender: { loss: 0, option: 0 }, text: 'Ao1' }, stage: 'attacker', attackerRetreated: false, suppliedAttackers: ['a1', 'a2'], exploitEligible: false, summary: [] };
    s = Actions.resultStep(ctx, s, { kind: 'option', asLoss: 0 });
    s = Actions.resultStep(ctx, s, { kind: 'retreat', split: { a1: pick1, a2: pick2 } });
    expect(s.units.find((u) => u.id === 'a1')!.hex).toBe(pick1);
    expect(s.units.find((u) => u.id === 'a2')!.hex).toBe(pick2);
  });
    it('9.12c: 스택을 나눠 유닛마다 다른 헥스로 후퇴', () => {
    const m = synth();
    const ctx = ctxOf(m);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.05'); a.orientation = 'combat';
    const d1 = makeUnit(def('d1', 'axis', 'leg', 4), '6.06');
    const d2 = makeUnit(def('d2', 'axis', 'leg', 4), '6.06');
    let s = mkState([a, d1, d2]);
    const dests = retreatOptions(s, m, [s.units[1]!], '6.06', 1, ['6.05']).map((o) => o.dest);
    expect(dests.length).toBeGreaterThan(1);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a'], defenderIds: ['d1', 'd2'], enemyHexesAtStart: ['6.05'], attackHexes: ['6.05'], arAttacker: 'a', arDefender: 'd1',
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'A Do1' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.resultStep(ctx, s, { kind: 'option', asLoss: 0 });
    expect(() => Actions.resultStep(ctx, s, { kind: 'retreat', split: { d1: dests[0]!, d2: '9.09' } })).toThrow(/후퇴할 수 없음/);
    s = Actions.resultStep(ctx, s, { kind: 'retreat', split: { d1: dests[0]!, d2: dests[1]! } });
    expect(s.units.find((u) => u.id === 'd1')!.hex).toBe(dests[0]);
    expect(s.units.find((u) => u.id === 'd2')!.hex).toBe(dests[1]);
    expect(s.log.join('\n')).toMatch(/나눠 후퇴 \(9\.12c\): 2묶음/);
  });
    it('공격 보급이 없고 내부 비축도 소진이면 공격 불가', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    let s = mkState([makeUnit(def('a1', 'allied', 'leg', 4), '5.05'), makeUnit(def('d1', 'axis', 'leg', 4), '5.06')]);
    s.units[0]!.internal = 'exhausted';
    s = goto(ctx, s, 'cb.combat');
    expect(() => Actions.attack(ctx, s, ['a1'], '5.06')).toThrow(/소진/);
  });
});

describe('턴 진행과 모드', () => {
  it('한 턴 = 2 + 14 x 2 단계', () => {
    const ctx = ctxOf(synth());
    let s = mkState([]);
    for (let i = 0; i < 30; i++) s = advanceStep(ctx, s);
    expect(s.pos).toMatchObject({ turn: 2, playerTurn: 0, stepIndex: 0 });
  });
  it('Reserve 1/4, Strat x2', () => {
    const m = synth();
    const ctx = ctxOf(m);
    let s = mkState([makeUnit(def('a', 'allied', 'leg', 4), '5.05')]);
    s = goto(ctx, s, 'mv.move');
    expect(() => moveUnits(ctx, changeMode(ctx, s, 'a', 'combat', 'reserve'), ['a'], '5.07')).toThrow(RuleError);
  });
});

describe('데모 시나리오', () => {
  it('유닛이 모두 육지에 있고 한 턴을 돌 수 있다', () => {
    const hexes = new Map(read<HexRecord[]>('data/sicily2/hexes.json').map((h) => [h.id, h]));
    for (const h of DEMO_HEXES) expect(hexes.get(h)?.terrains).not.toEqual(['sea']);
    const sides = read<any>('data/sicily2/hexsides.json');
    const map = new MapData([...hexes.values()], sides, terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = beginGame(ctx, demoScenario(7));
    for (let i = 0; i < 30; i++) s = advanceStep(ctx, s);
    expect(s.pos.turn).toBe(2);
  });
});

describe('포격·항공·상륙', () => {
  const mk = () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.08']);
    const art = makeUnit({ id: 'art', side: 'allied', name: 'art', kind: 'artillery', range: 3, faces: { combat: { strength: 1, attackCapable: false, ma: 6, mobility: 'truck', barrage: 20 }, move: { strength: 1, attackCapable: false, ma: 10, mobility: 'truck', barrage: 10 } } }, '5.05');
    const spot = makeUnit(def('spot', 'allied', 'leg', 4), '5.07');
    const tgt = makeUnit(def('tgt', 'axis', 'leg', 4), '5.08');
    const s = mkState([art, spot, tgt], {
      dumps: [{ id: 'd', side: 'allied', hex: '5.05', tokens: 8 }],
      airbases: [{ hex: '5.01', side: 'allied', level: 2 }],
      aircraft: [{ id: 'b', side: 'allied', name: 'bomber', airType: 'T', range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 10 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 5 }, stepsLost: 0, active: true, base: '5.01', flown: false, dead: false }],
    });
    return { m, ctx, s };
  };
  it('포병 포격: 비용 3T(17–24열), 결과 적용, 같은 헥스 두 번 금지 (10.0e A)', () => {
    const { ctx, s } = mk();
    let g = goto(ctx, s, 'cb.barrage');
    g = Actions.artillery(ctx, g, ['art'], '5.08');
    expect(g.dumps[0]!.tokens).toBe(5);
    expect(g.log.some((l) => l.startsWith('포격 5.08'))).toBe(true);
    expect(() => Actions.artillery(ctx, g, ['art'], '5.08')).toThrow(RuleError);
  });
  it('21.10a Shells: 사령부가 던지는 포격에 보급 캐시 하나 = 2T, 사령부 없으면 불가', () => {
    const { ctx, s } = mk();
    let g = goto(ctx, s, 'cb.barrage');
    g.optionals = ['21.10']; g.caches = { allied: 1, axis: 1 };
    expect(() => Actions.artillery(ctx, structuredClone(g), ['art'], '5.08', 'units', undefined, 1)).toThrow(/사령부/);
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 1, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 3 }, move: { strength: 1, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 3 } } }, '5.05');
    g.units.push(hq);
    const h = Actions.artillery(ctx, g, ['art'], '5.08', 'units', undefined, 1);
    expect(h.dumps[0]!.tokens).toBe(7); // 3T − 캐시 2T = 1T
    expect(h.caches!.allied).toBe(0);
    expect(h.log.join(' ')).toMatch(/21\.10a/);
    // 부분 포격력: Shells를 쓸 때만
    const g2 = structuredClone(g); g2.caches = { allied: 1, axis: 1 };
    expect(() => Actions.artillery(ctx, structuredClone(g2), ['art'], '5.08', 'units', undefined, 0, 10)).toThrow(/21\.10a/);
    const h2 = Actions.artillery(ctx, g2, ['art'], '5.08', 'units', undefined, 1, 10);
    expect(h2.log.join(' ')).toMatch(/포격력 20 중 10만/);
  });
  it('타이틀 훅 barrageColumn·afterBarrage (예: 도라 1.12h): 포격력 0도 쏘고 칸 이동 없이, 결과 뒤 진지 깎기', async () => {
    const { lowerHedgehog } = await import('../src/engine/logistics');
    const { barrageTargetHexes } = await import('../src/engine/barrage');
    const { ctx, s } = mk();
    let g = goto(ctx, s, 'cb.barrage');
    const art = g.units.find((u) => u.id === 'art')!;
    art.faces.combat!.barrage = 0; art.faces.move.barrage = 0; // 카운터 포격력 0
    g.hedgehogs.push({ hex: '5.08', side: 'axis', level: 3 });
    expect(barrageTargetHexes(g, 'allied', ctx.rules).has('5.08')).toBe(false); // 훅 없으면 쏠 수 없음
    expect(() => Actions.artillery(ctx, structuredClone(g), ['art'], '5.08')).toThrow(/포격력 없음/);
    const dora: Ctx = { ...ctx, rules: { ...ctx.rules,
      barrageColumn: (_s, m) => (m.firers.every((u) => u.id === 'art') ? { strength: 80, noShifts: true, why: '69-116 칸 고정 (1.12h)' } : null),
      afterBarrage: (s2, c2, m) => { const n = lowerHedgehog(s2, c2 as Ctx, m.hex, m.steps); return n ? [`진지 ${n}레벨 깎임 (1.12h)`] : []; } } };
    expect(barrageTargetHexes(g, 'allied', dora.rules).get('5.08')?.arts.map((u) => u.id)).toEqual(['art']);
    const h = Actions.artillery(dora, g, ['art'], '5.08');
    expect(h.lastBarrage!.shifts).toEqual(['69-116 칸 고정 (1.12h)']);
    expect(h.lastBarrage!.startCol).toBe(h.lastBarrage!.col); // 칸 이동 없음 (진지·관측 등)
    const steps = /^\d$/.test(h.lastBarrage!.result) ? Number(h.lastBarrage!.result) : 0;
    const lv = h.hedgehogs.find((x) => x.hex === '5.08')?.level ?? 0;
    expect(lv).toBe(Math.max(0, 3 - steps));
    if (steps) expect(h.log.join(' ')).toMatch(/진지 \d레벨 깎임/);
  });
  it('타이틀 훅 orientBlocked: 막으면 전투면으로 못 뒤집음 (예: 도라는 타이틀 버튼으로만)', async () => {
    const { changeMode } = await import('../src/engine/state');
    const { ctx, s } = mk();
    const g = goto(ctx, s, 'mv.move');
    const art = g.units.find((u) => u.id === 'art')!; art.orientation = 'move';
    const blk: Ctx = { ...ctx, rules: { ...ctx.rules, orientBlocked: (_s, u, to) => (u.id === 'art' && to === 'combat' ? '도라는 타이틀 버튼으로만 (1.12h)' : null) } };
    expect(() => changeMode(blk, g, 'art', 'combat', null)).toThrow(/1\.12h/);
    expect(changeMode(ctx, g, 'art', 'combat', null).units.find((u) => u.id === 'art')!.orientation).toBe('combat');
  });
  it('lowerHedgehog: 타이틀의 바닥(hedgehogFloor)까지만, 0이면 없앰', async () => {
    const { lowerHedgehog } = await import('../src/engine/logistics');
    const { ctx, s } = mk();
    const g = structuredClone(s); g.hedgehogs.push({ hex: '5.08', side: 'axis', level: 2 });
    expect(lowerHedgehog(g, ctx, '5.08', 5)).toBe(2); expect(g.hedgehogs.some((x) => x.hex === '5.08')).toBe(false);
    const f = structuredClone(s); f.hedgehogs.push({ hex: '5.08', side: 'axis', level: 3 });
    const floor: Ctx = { ...ctx, rules: { ...ctx.rules, hedgehogFloor: () => 1 } };
    expect(lowerHedgehog(f, floor, '5.08', 5)).toBe(2); expect(f.hedgehogs.find((x) => x.hex === '5.08')!.level).toBe(1);
  });
  it('포격 목표 헥스 먼저: 사거리 안 적 헥스와 쏠 수 있는 포병, 쏜 뒤에는 빠짐', async () => {
    const { barrageTargetHexes, artilleryIssue } = await import('../src/engine/barrage');
    const { ctx, s } = mk();
    let g = goto(ctx, s, 'cb.barrage');
    const t = barrageTargetHexes(g, 'allied').get('5.08')!;
    expect(t.arts.map((u) => u.id)).toEqual(['art']);
    expect(artilleryIssue(g, g.units[0]!, '5.12')).toMatch(/사거리/);
    g = Actions.artillery(ctx, g, ['art'], '5.08');
    expect(barrageTargetHexes(g, 'allied').has('5.08')).toBe(false); // 10.0e A
  });
  it('지상 지원 폭격 횟수 (Sicily II 1.9a): 트랙 값만큼, 0이면 불가', () => {
    const { ctx, s } = mk();
    let g = goto(ctx, s, 'mv.barrage');
    expect(g.gsAvail?.allied).toBeUndefined(); // 미설정 = 제한 없음
    g = Actions.setGroundSupport(g, 'allied', 0);
    expect(() => Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08' })).toThrow(RuleError);
    g = Actions.setGroundSupport(g, 'allied', 1);
    g = Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08' });
    expect(g.gsAvail!.allied).toBe(0);
  });
  it('항공 포격: 이동 페이즈 포격 단계, 임무 후 비활성', () => {
    const { ctx, s } = mk();
    let g = goto(ctx, s, 'mv.barrage');
    g = Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08' });
    expect(g.aircraft[0]!.active).toBe(false);
    expect(g.log.some((l) => l.includes('대공 사격 굴림'))).toBe(true);
    expect(() => Actions.mission(ctx, g, { type: 'sweep', aircraftIds: ['b'], target: '5.08' })).toThrow(RuleError);
  });
});

describe('카운터 데이터 (data/sicily2/counters.json)', () => {
  it('모든 카운터가 엔진 객체로 바뀌고 수치가 상식 범위 안', async () => {
    const { unitFromCounter, aircraftFromCounter, shipFromCounter } = await import('../src/scenarios/counters');
    const d = read<any>('data/sicily2/counters.json');
    expect(d.units.length).toBeGreaterThan(200);
    for (const c of d.units) {
      const u = unitFromCounter(c, '40.07');
      expect(u.ar).toBeGreaterThanOrEqual(0); expect(u.ar).toBeLessThanOrEqual(5);
      for (const f of [u.faces.combat, u.faces.move]) {
        if (!f) continue;
        expect(f.ma).toBeGreaterThanOrEqual(0); expect(f.ma).toBeLessThanOrEqual(45);
        expect(['leg', 'truck', 'track']).toContain(f.mobility);
      }
      if (u.kind === 'artillery') { expect(u.faces.combat!.barrage).toBeGreaterThan(0); expect(u.range).toBeGreaterThan(0); }
      if (u.kind === 'hq') expect(u.faces.combat!.throwRange).toBeGreaterThan(0);
    }
    for (const c of d.aircraft) expect(aircraftFromCounter(c, 'off:Malta').range).toBeGreaterThan(0);
    for (const c of d.ships) shipFromCounter(c, null);
  });
});

describe('실제 카운터 데모', () => {
  it('배치 헥스가 모두 육지이고 한 턴을 돌 수 있다', async () => {
    const { demoFromCounters, DEMO_REAL_HEXES } = await import('../src/scenarios/sicily2-demo');
    const hexes = read<HexRecord[]>('data/sicily2/hexes.json');
    const map = new MapData(hexes, read<any>('data/sicily2/hexsides.json'), terrain, meta);
    for (const h of DEMO_REAL_HEXES) expect(map.isLand(h)).toBe(true);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = beginGame(ctx, demoFromCounters(read<any>('data/sicily2/counters.json'), 3));
    expect(s.units.every((u) => u.images?.[0])).toBe(true);
    for (let i = 0; i < 30; i++) s = advanceStep(ctx, s);
    expect(s.pos.turn).toBe(2);
  });
});

describe('Sicily II 항공·항구 전용 규칙', () => {
  const plane = (id: string, base: string) => ({ id, side: 'allied' as const, name: id, airType: 'F' as const, range: 30, full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active: false, base, flown: false, dead: false });
  it('오프맵 기지 정비는 지도에 적힌 한도까지 (1.4b: Pantelleria 4)', () => {
    const ctx = ctxOf(synth());
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
    let g = goto(ctx, mkState([], { aircraft: ids.map((id) => plane(id, 'off:Pantelleria')) }), 'refit');
    expect(() => Actions.refit(ctx, g, 'off:Pantelleria', ids)).toThrow(RuleError);
    g = Actions.refit(ctx, g, 'off:Pantelleria', ids.slice(0, 4));
    expect(g.aircraft.filter((a) => a.active).length).toBe(4);
    expect(() => Actions.refit(ctx, g, 'off:Pantelleria', ['p5'])).toThrow(RuleError);
  });
  it('연합군 지도 위 기지는 레벨당 1기 (1.9b Slow Refit)', () => {
    const ctx = ctxOf(synth());
    const ids = ['a1', 'a2', 'a3'];
    const g = goto(ctx, mkState([], { aircraft: ids.map((id) => plane(id, '5.01')), airbases: [{ hex: '5.01', side: 'allied', level: 2 }], dumps: [{ id: 'd', side: 'allied', hex: '5.01', tokens: 8 }] }), 'refit');
    expect(() => Actions.refit(ctx, g, '5.01', ids)).toThrow(RuleError);
    expect(Actions.refit(ctx, g, '5.01', ids.slice(0, 2)).aircraft.filter((a) => a.active).length).toBe(2);
  });
  it('AEP 거리 = 적힌 숫자 + AEP에서 목표까지 (1.5a)', () => {
    const map = synth();
    map.hex('5.05')!.features.aep = { Malta: 20 };
    expect(SICILY2_RULES.offMapBaseRange!(map, 'Malta', '5.08')).toBe(23);
    expect(SICILY2_RULES.offMapBaseRange!(map, 'Tunisia', '5.08')).toBe(Infinity);
  });
  it('항구 피해 표 수동 조정: 0–4로 고정, 기록에 남김', () => {
    const map = synth();
    map.hex('5.05')!.features.port = { name: 'P', capacity: '2', damageTrack: ['2', '1+2T', '1', '3T', '2T'] };
    const ctx = ctxOf(map);
    let g = Actions.setPortHits(ctx, mkState([]), '5.05', 3);
    expect(g.ports['5.05']!.hits).toBe(3);
    expect(g.log.some((l) => l.includes('수동 조정'))).toBe(true);
    g = Actions.setPortHits(ctx, g, '5.05', 9);
    expect(g.ports['5.05']!.hits).toBe(4);
    expect(() => Actions.setPortHits(ctx, g, '5.06', 1)).toThrow(RuleError);
  });
});

describe('Sicily II 해상 수송량 (2.2a, 3.2a)', () => {
  it('연합 8 SP, 추축 4 SP, 트랙 수동 조정은 0–수송량으로 고정', () => {
    const ctx = ctxOf(synth());
    expect(ctx.rules.seaCap(mkState([]), 'allied')).toBe(8);
    expect(ctx.rules.seaCap(mkState([]), 'axis')).toBe(4);
    let g = Actions.setShipping(ctx, mkState([]), 'allied', 13); // 3 SP 1T 남음
    expect(g.seaCapUsed.allied).toBe((32 - 13) / 4);
    expect(g.log.some((l) => l.includes('수동 조정') && l.includes('3 SP 1T'))).toBe(true);
    g = Actions.setShipping(ctx, g, 'axis', 99);
    expect(g.seaCapUsed.axis).toBe(0);
  });
});

describe('VASSAL 시나리오 (data/sicily2/scenarios)', () => {
  it('6개 시나리오가 모두 만들어지고 한 턴을 돌 수 있다', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const hexes = read<HexRecord[]>('data/sicily2/hexes.json');
    const map = new MapData(hexes, read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const cf = read<any>('data/sicily2/counters.json');
    const index = read<Array<{ id: string; startTurn: number }>>('data/sicily2/scenarios/index.json');
    expect(index.length).toBe(6);
    for (const e of index) {
      const sc = read<any>(`data/sicily2/scenarios/${e.id}.json`);
      let s = beginGame(ctx, buildScenario(sc, cf, map, { seed: 11 }));
      expect(s.pos.turn).toBe(e.startTurn);
      s = autoSetupAll(ctx, s); // 게임 전 배치 (규칙서 6.0, 시나리오 배치 순서) + 활성 항공 유닛
      for (const p of [...pendL(s)]) s = resolvePendingLanding(ctx, s, p.hex); // 시나리오 5 상륙·공수 대기
      for (const p of [...pendD(s)]) s = resolvePendingDrop(ctx, s, p.hex);
      for (const u of s.units) if (u.hex && !u.hex.startsWith('box:')) expect(map.hex(u.hex), `${e.id} ${u.name} ${u.hex}`).toBeTruthy();
      for (let i = 0; i < 30; i++) {
        // 보급 부족 손실 등 소유자 고르기 (12.8b): 고를 수 있는 유닛에서 스텝이 남은 순서대로
        if (s.pendingLoss) { const pl = s.pendingLoss; const left = s.units.filter((u) => u.hex === pl.hex && u.side === pl.side && !u.dead && (!pl.unitIds || pl.unitIds.includes(u.id))).flatMap((u) => Array(u.steps - u.stepsLost).fill(u.id)); s = applyCommand(ctx, s, cmd('chooseLoss', left.slice(0, pl.n))); }
        try { s = advanceStep(ctx, s); }
        catch (err) { throw new Error(`${e.id} 단계 ${i}: ${(err as Error).message}`); }
      }
      expect(s.pos.turn).toBe(e.startTurn + 1);
    }
  }, 60000);
});

describe('Sicily II 시나리오 규칙 (규칙서 6.0, 1.2c, 1.4)', () => {
  const load = async (id: string) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 3 }));
    return { ctx, s };
  };
  it('시나리오 1: 보급원은 31.25 / 31.12뿐, 항구는 보급원 아님, 종료 7월 24일(5턴)', async () => {
    const { ctx, s } = await load('sicily2-1a');
    expect(ctx.rules.supplySources(s, ctx.map, 'axis')).toEqual(['31.25']);
    expect(ctx.rules.supplySources(s, ctx.map, 'allied')).toEqual(['31.12']);
    expect(s.lastTurn).toBe(5);
    expect(s.pos.firstPlayer).toBe('allied');
  });
  it('1.2c: 연합은 테르미니 이메레세(26.22)를 못 쓰고, 추축은 리카타(34.07)를 못 씀', async () => {
    const { ctx, s } = await load('sicily2-5b');
    for (const h of Object.keys(s.ports)) s.ports[h]!.owner = 'allied';
    expect(ctx.rules.supplySources(s, ctx.map, 'allied')).not.toContain('26.22');
    for (const h of Object.keys(s.ports)) s.ports[h]!.owner = 'axis';
    const ax = ctx.rules.supplySources(s, ctx.map, 'axis');
    expect(ax).not.toContain('34.07');
    expect(ax).toContain('20.24');
  });
  it('시작 배치: Based on Sicily 항공기는 오프맵 기지에 못 놓고, 시칠리아 기지에는 놓을 수 있음', async () => {
    const { ctx, s } = await load('sicily2-5b');
    const pend = setupPending(s);
    expect(pend.length).toBeGreaterThan(50);
    const sic = pend.find((a) => s.setupGroups![a.setup!]!.where === 'sicily')!;
    expect(() => assignSetupBase(ctx, s, [sic.id], 'off:South')).toThrow(RuleError);
    const base = allowedBases(s, ctx, s.setupGroups![sic.setup!]!)[0]!;
    const g = assignSetupBase(ctx, s, [sic.id], base);
    expect(g.aircraft.find((a) => a.id === sic.id)!.base).toBe(base);
    expect(() => advanceStep(ctx, g)).toThrow(RuleError); // 남은 배치가 있으면 진행 불가
    // 시나리오 5 배치 순서는 추축 → 연합: 추축 차례에 연합 항공기는 못 놓음
    expect(g.setupPhase?.order).toEqual(['axis', 'allied']);
    const al = setupPending(g).find((a) => g.setupGroups![a.setup!]!.side === 'allied')!;
    expect(() => assignSetupBase(ctx, g, [al.id], allowedBases(g, ctx, g.setupGroups![al.setup!]!)[0]!)).toThrow(/추축 배치 차례/);
    expect(() => finishSetupSide(g)).toThrow(RuleError); // 추축 배치가 남음
    const done = autoSetupAll(ctx, g);
    expect(setupPending(done).length).toBe(0);
    expect(done.setupPhase).toBeUndefined();
  });
  it('1.4: 오프맵 박스 보급은 무제한, 박스 밖에서는 못 씀', async () => {
    const { ctx, s } = await load('sicily2-5b');
    const acc = accessibleDumps(s, ctx, 'allied', 'box:Tunisia', null);
    expect(acc.some((a) => a.dump.unlimited)).toBe(true);
    expect(payTokens(acc, 400)).toBe(true);
    expect(accessibleDumps(s, ctx, 'allied', '40.07', null).some((a) => a.dump.unlimited)).toBe(false);
  });
  it('해안 강습 (18.6): 3 RE·전투 모드 검사, 몰아내면 상륙 / 못 하면 전멸, ALT로 해결(18.6b)', async () => {
    const { beachAssault } = await import('../src/engine/combat');
    const { ctx, s } = await load('sicily2-5b');
    // 상황 만들기: 상륙 대기를 모두 지우고 연합 전투 페이즈로
    let g = structuredClone(s); clearPending(g);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    g = goto(ctx, g, 'cb.combat');
    // 적 전투 유닛이 있는 해안 헥스와 그 옆 바다
    const m = ctx.map;
    const tgtHex = [...new Set(g.units.filter((u) => u.side === 'axis' && u.hex && m.hex(u.hex)?.coastal && m.isLand(u.hex)).map((u) => u.hex!))]
      .find((h) => m.neighbors(h).some((n) => !m.isLand(n)))!;
    const sea = m.neighbors(tgtHex).find((n) => !m.isLand(n))!;
    const lc = g.ships.find((x) => x.side === 'allied' && x.kind === 'landingCraft' && !x.dead)!;
    lc.hex = sea; lc.portDeployed = false;
    const inf = g.units.filter((u) => u.side === 'allied' && !u.dead && u.kind === 'combat' && u.faces.combat?.attackCapable && u.re <= 1).slice(0, 2);
    for (const u of inf) { u.hex = null; u.onShip = lc.id; u.orientation = 'combat'; u.mode = null; u.attacked = false; }
    lc.cargoUnits = inf.map((u) => u.id); lc.cargoTokens = 8;
    for (const u of g.units.filter((x) => x.hex === tgtHex)) u.loyalty = 'passed';
    // 이동 모드면 불가
    const bad = structuredClone(g); bad.units.find((u) => u.id === inf[0]!.id)!.orientation = 'move';
    expect(() => beachAssault(bad, ctx, lc.id, tgtHex)).toThrow(/전투 모드/);
    // 18.6b: 방어측이 ALT를 고르면 방어 유닛 제거
    const alt = structuredClone(g);
    beachAssault(alt, ctx, lc.id, tgtHex, { defenderAlt: true });
    expect(alt.units.some((u) => u.hex === tgtHex && u.side === 'axis' && !u.dead && u.kind === 'combat')).toBe(false);
    // 일반 강습: 결과까지 처리하면 상륙했거나 전멸
    const ba = structuredClone(g);
    beachAssault(ba, ctx, lc.id, tgtHex);
    expect(ba.pending?.beach?.lcId).toBe(lc.id);
    const { attackerChoice, defenderChoice } = await import('../src/engine/combat');
    attackerChoice(ba, ctx, {}); if (ba.pending) defenderChoice(ba, ctx, {});
    expect(ba.pending).toBeNull();
    const left = inf.map((u) => ba.units.find((x) => x.id === u.id)!).filter((u) => !u.dead);
    const cleared = !ba.units.some((u) => u.hex === tgtHex && u.side === 'axis' && !u.dead && u.kind === 'combat');
    if (cleared) expect(left.every((u) => u.hex === tgtHex)).toBe(true);
    else { expect(left.length).toBe(0); expect(ba.ships.find((x) => x.id === lc.id)!.dead).toBe(true); }
  });
  it('해안 강습 18.6a H: 포격으로 방어 유닛이 모두 없어진 헥스는 ALT로 (상륙 후 이동 없음), 그냥 빈 헥스는 강습 불가', async () => {
    const { beachAssault } = await import('../src/engine/combat');
    const { ctx, s } = await load('sicily2-5b');
    let g = structuredClone(s); clearPending(g);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    g = goto(ctx, g, 'cb.combat');
    const m = ctx.map;
    const tgtHex = [...new Set(g.units.filter((u) => u.side === 'axis' && u.hex && m.hex(u.hex)?.coastal && m.isLand(u.hex)).map((u) => u.hex!))]
      .find((h) => m.neighbors(h).some((n) => !m.isLand(n)))!;
    const sea = m.neighbors(tgtHex).find((n) => !m.isLand(n))!;
    const lc = g.ships.find((x) => x.side === 'allied' && x.kind === 'landingCraft' && !x.dead)!;
    lc.hex = sea; lc.portDeployed = false;
    const inf = g.units.filter((u) => u.side === 'allied' && !u.dead && u.kind === 'combat' && u.faces.combat?.attackCapable && u.re <= 1).slice(0, 2);
    for (const u of inf) { u.hex = null; u.onShip = lc.id; u.orientation = 'combat'; u.mode = null; u.attacked = false; }
    lc.cargoUnits = inf.map((u) => u.id);
    // 방어 유닛이 포격으로 모두 없어진 것처럼
    for (const u of g.units.filter((x) => x.hex === tgtHex && x.side === 'axis')) { u.dead = true; u.hex = null; }
    expect(() => beachAssault(structuredClone(g), ctx, lc.id, tgtHex)).toThrow(/ALT 상륙/);
    g.barrageClearedHexes = [tgtHex];
    beachAssault(g, ctx, lc.id, tgtHex);
    expect(g.attackedHexes).toContain(tgtHex);
    expect(g.log.some((l) => l.includes('18.6a H'))).toBe(true);
    for (const u of inf.map((x) => g.units.find((y) => y.id === x.id)!).filter((x) => !x.dead)) { expect(u.hex).toBe(tgtHex); expect(u.moved).toBe(true); }
  });
  it('ALT: 묶음 하나만 혼합이면 그 몫의 상륙정·SP만 잃고, 나머지 SP는 남은 상륙정에 (ALT 표, 18.5f C)', async () => {
    const { ctx, s } = await load('sicily2-5b');
    let found = false;
    for (let seed = 1; seed < 80 && !found; seed++) {
      const g0 = structuredClone(s); g0.rng = { seed };
      for (const pl of pendL(g0).filter((x) => x.tokens > 0)) {
        const n = g0.log.length;
        const g = resolvePendingLanding(ctx, g0, pl.hex);
        const lines = g.log.slice(n);
        const rolls = lines.filter((l) => l.startsWith('ALT')).length;
        const bad = lines.filter((l) => l.startsWith('ALT') && !l.includes('성공')).length;
        if (rolls >= 2 && bad >= 1 && bad < rolls) {
          const old = new Set(g0.dumps.map((d) => d.id));
          const kept = g.dumps.filter((d) => !old.has(d.id)).reduce((a, d) => a + d.tokens, 0);
          // 상륙정 몫과 혼합·실패 묶음의 DUKW 몫(18.4e A)을 모두 더함
          const lost = [...lines.join(' ').matchAll(/실린 보급 (\d+)T 상실/g)].reduce((x, m) => x + Number(m[1]), 0);
          if (!kept) continue; // 남은 SP가 모두 망가진 묶음의 DUKW에 실렸던 상륙 — 다음 것을 찾음
          expect(kept).toBeGreaterThan(0); // 예전에는 묶음 하나만 혼합이어도 전부 잃었음
          expect(kept + lost).toBe(pl.tokens);
          found = true; break;
        }
      }
    }
    expect(found).toBe(true);
  });
  it('3.3d 공수 BG 교환: 튀니지의 여분 BG 하나로 죽은 BG를 항구에 재건', async () => {
    const R = await import('../src/rules/sicily2/airborne');
    const { sicilyPeek } = await import('../src/rules/sicily2/state');
    const { applyCommand, cmd } = await import('../src/engine/commands');
    const { islandArrivalPorts } = await import('../src/rules/sicily2/boxes');
    const { ctx, s } = await load('sicily2-5b');
    const g = structuredClone(s);
    (g as any).airborneDropped = { '82.Abn': 5, '1.Abn': 6 }; // 옛 저장처럼 맨 위 칸 — 이어받아야 함
    const extra = g.units.find((u) => u.formation === '82.Abn' && u.para && u.kind === 'combat' && !u.dead && u.hex === 'box:Tunisia' && u.arrivesTurn === undefined)!;
    const victim = g.units.find((u) => u.formation === '1.Abn' && u.para && u.kind === 'combat' && u.id !== extra.id && u.arrivesTurn === undefined)!;
    victim.dead = true; victim.hex = null; victim.noRebuild = true; // 공수 BG는 평소 재건 불가여도 교환은 허용
    g.pos = { ...g.pos, turn: 3 };
    R.checkUseItOrLoseIt(g);
    expect(sicilyPeek(g).airborneTrade?.extras).toContain(extra.id);
    expect(SICILY2_RULES.titleTodos!(g, ctx)[0]!.buttons.some((b) => b.cmd === 'airborneTrade' && b.args[0] === extra.id)).toBe(true);
    for (const h of Object.keys(g.ports)) g.ports[h]!.owner = 'allied';
    const port = islandArrivalPorts(g, ctx, 'allied')[0]!;
    expect(() => applyCommand(ctx, g, cmd('titleCmd', 'airborneTrade', extra.id, victim.id, '30.30'))).toThrow(RuleError);
    // 옛 기보의 명령 이름도 그대로 돈다
    const h = applyCommand(ctx, g, cmd('tradeAirborne', extra.id, victim.id, port));
    expect(h.units.find((u) => u.id === victim.id)!.hex).toBe(port);
    expect(h.units.find((u) => u.id === extra.id)!.dead).toBe(true);
  });
  it('시나리오 5 예약 공수: 적 전투기가 있으면 요격·대공을 거친다 (14.4, 14.5)', async () => {
    const { ctx, s } = await load('sicily2-5b');
    const g = structuredClone(s);
    const pd = pendD(g)[0]!;
    const ftr = g.aircraft.find((a) => a.side === 'axis' && !a.dead && /Bf\.109|MC\.20|Fw/.test(a.name))!;
    ftr.base = pd.hex; ftr.active = true; ftr.arrivesTurn = undefined; ftr.setup = undefined;
    const hx = ctx.map.hex(pd.hex)!; const old = hx.features.flak; (hx.features as { flak?: number }).flak = 30;
    try {
      const { actorOf } = await import('../src/engine/commands');
      // 방어측(추축)이 고를 때까지 멈춤 (14.5): 강하는 대기에 남고, 다른 행동은 거부, 명령 주인은 추축
      const w = applyCommand(ctx, g, cmd('titleCmd', 'dropPending', pd.hex));
      expect(w.titleWait?.side).toBe('axis');
      expect(pendD(w).some((x) => x.hex === pd.hex)).toBe(true);
      expect(actorOf(w, cmd('titleCmd', 'dropIntercept', ftr.id))).toBe('axis');
      expect(() => applyCommand(ctx, w, cmd('titleCmd', 'dropPending', pd.hex))).toThrow(RuleError); // 이미 기다리는 중 — 다시 판정 못 함
      expect(SICILY2_RULES.titleTodos!(w, ctx)[0]!.buttons.some((b) => b.args[0] === ftr.id)).toBe(true);
      expect(() => applyCommand(ctx, w, cmd('titleCmd', 'dropIntercept', 'nope'))).toThrow(RuleError);
      // 요격: 고른 전투기로 공중전
      let r = applyCommand(ctx, w, cmd('titleCmd', 'dropIntercept', ftr.id));
      expect(r.titleWait).toBeFalsy();
      // 라운드마다 고르는 공중전 (14.3e): 수송기가 여럿이면 방어측(연합)이 고를 때까지 강하는 대기에 남음
      if (r.airCombat) {
        expect(r.airCombat.mission.title).toBe('sicily2.drop');
        expect(pendD(r).some((x) => x.hex === pd.hex)).toBe(true);
        for (const side of ['axis', 'allied'] as const) if (r.airCombat) r = applyCommand(ctx, r, cmd('airAuto', side));
      }
      expect(r.airCombat).toBeFalsy();
      expect(r.lastAirCombat?.mission.title).toBe('sicily2.drop'); // 공중전 결과 창
      expect(pendD(r).some((x) => x.hex === pd.hex)).toBe(false);
      expect(r.log.slice(w.log.length).join(' ')).toMatch(/요격: /);
      expect(r.log.slice(w.log.length).join(' ')).toMatch(/공중전: /);
      // 요격 안 함: 공중전 없이 대공만
      const n = applyCommand(ctx, w, cmd('titleCmd', 'dropIntercept', ''));
      const nl = n.log.slice(w.log.length).join(' ');
      expect(nl).toMatch(/요격하지 않음/);
      expect(nl).not.toMatch(/요격: /);
    } finally { (hx.features as { flak?: number }).flak = old; }
  });
  it('시나리오 5: 상륙·공수 대기를 판정하기 전에는 이동 단계를 넘길 수 없음', async () => {
    const { ctx, s } = await load('sicily2-5b');
    const g = beginGame(ctx, s);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    expect(currentStep(g.pos).id).toBe('mv.move');
    expect(pendL(g).length).toBeGreaterThan(0);
    expect(() => advanceStep(ctx, g)).toThrow(/상륙 대기/);
    clearPending(g);
    expect(() => advanceStep(ctx, g)).not.toThrow();
  });
});

describe('시나리오 시작 굴림 (1.10a, 시나리오 4~6)', () => {
  const load = async (id: string) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    return { ctx, s: beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 5 })) };
  };
  it('5b: 피해 트랙이 있는 항구 10곳에 1–3 피해, 알림이 쌓임', async () => {
    const { ctx, s } = await load('sicily2-5b');
    const tracked = [...ctx.map.hexes].filter(([, h]) => (h.features.port ?? h.features.ports?.[0])?.damageTrack).map(([id]) => id);
    expect(tracked.length).toBe(10);
    for (const h of tracked) expect(s.ports[h]!.hits).toBeGreaterThanOrEqual(1);
    expect(s.notices!.some((n) => n.title.includes('항구 피해'))).toBe(true);
  });
  it('활성 항공 유닛: 배치가 끝나면 굴림, 굴림 수보다 많이 켤 수 없고 다 채워야 확정', async () => {
    const { ctx, s } = await load('sicily2-5b');
    expect(s.airActivation).toBeUndefined(); // 배치 대기 중에는 아직
    let g = finishSetupSide(autoAssignSetup(ctx, s, 'axis'));
    expect(g.airActivation).toBeUndefined(); // 두 진영 배치가 끝난 뒤
    g = finishSetupSide(autoAssignSetup(ctx, g, 'allied'));
    expect(g.airActivation).toBeTruthy();
    const ger = g.aircraft.filter((a) => a.side === 'axis' && a.nationality === 'German' && a.base && !a.dead && a.arrivesTurn === undefined);
    expect(ger.every((a) => !a.active)).toBe(true);
    const allowed = airActivationLeft(g).German!.allowed;
    expect(() => setStartActive(g, ger.slice(0, allowed + 1).map((a) => a.id), true)).toThrow(RuleError);
    if (allowed) expect(() => confirmStartActive(g)).toThrow(RuleError);
    const ok = confirmStartActive(autoStartActive(g));
    expect(airActivationLeft(ok).German!.active).toBe(allowed);
    expect(ok.setupPhase).toBeUndefined();
    clearPending(ok); // 상륙 판정은 따로 시험
    expect(() => advanceStep(ctx, ok)).not.toThrow();
  });
});

describe('Sicily II 작은 특별 규칙 (1.8, 1.9a, 1.9c, 2.5)', () => {
  const rules = SICILY2_RULES;
  it('1.8 진영: 캐나다는 영연방, 프랑스는 미국 진영', () => {
    expect(rules.factionOf!('Canadian')).toBe('Commonwealth');
    expect(rules.factionOf!('French')).toBe('American');
    expect(rules.factionOf!('German')).not.toBe(rules.factionOf!('Italian'));
  });
  it('1.9c 전략 폭격기 이름 판별, 2.5 추축 전략 이동 불가, 1.9a GS = 주사위 눈', () => {
    expect(rules.facilityOnlyAircraft!.test('US B-17')).toBe(true);
    expect(rules.facilityOnlyAircraft!.test('US B-25')).toBe(false);
    expect(rules.noStratMode).toEqual(['axis']);
    expect(rules.rollGs!('axis', 4)).toBe(4);
  });
  it('시나리오 3: GS는 매 턴 2회로 고정', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-3b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 2 })));
    for (let i = 0; i < 40 && s.pos.turn < 3; i++) s = advanceStep(ctx, s);
    expect(s.gsAvail).toEqual({ allied: 2, axis: 2 });
  });
});

describe('Sicily II 2.6b 해안 방어 유닛 충성도 검사', () => {
  const load = async (id: string, seed: number) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    return buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed });
  };
  it('편제의 해안 방어 유닛은 첫 검사 결과를 함께 따르고, 다시 검사하지 않음', async () => {
    const outcomes = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const s = await load('sicily2-5b', seed);
      const div = s.units.filter((u) => u.coastal && u.formation === '202' && !u.dead && u.hex);
      expect(div.length).toBeGreaterThan(1);
      loyaltyTests(s, [div[0]!]);
      const dead = div.map((u) => u.dead);
      expect(new Set(dead).size).toBe(1); // 모두 같은 결과
      outcomes.add(dead[0] ? 'failed' : 'passed');
      const n = s.log.length;
      loyaltyTests(s, div.filter((u) => !u.dead));
      expect(s.log.length).toBe(n); // 게임당 한 번
      expect(s.notices!.some((x) => x.title.includes('충성도'))).toBe(true);
      expect(s.notices!.find((x) => x.title.includes('충성도'))!.steps![0]!.unitIds).toEqual(div.map((u) => u.id));
    }
    expect(outcomes.size).toBe(2); // 여러 시드에서 항복·정상 둘 다 나옴
  });
  it('옛 저장(맨 위 s.loyalty)의 검사 결과를 이어받아 다시 굴리지 않음', async () => {
    const { sicilyPeek } = await import('../src/rules/sicily2/state');
    const s = await load('sicily2-5b', 1);
    const div = s.units.filter((u) => u.coastal && u.formation === '202' && !u.dead && u.hex);
    (s as any).loyalty = { 'f:202': 'failed' };
    expect(sicilyPeek(s).loyalty).toEqual({ 'f:202': 'failed' });
    const n = s.log.length;
    loyaltyTests(s, [div[0]!]);
    expect(s.log.length).toBe(n); // 굴림 없음
    expect(div.every((u) => u.dead)).toBe(true);
    expect((s as any).loyalty).toBeUndefined();
    expect((s as any).sicily.loyalty).toEqual({ 'f:202': 'failed' });
  });
  it('시나리오 4: 연합 유닛 2헥스 안의 해안 방어 유닛은 통과로 시작', async () => {
    const s = await load('sicily2-4a', 1);
    const al = s.units.filter((u) => u.side === 'allied' && u.hex && !u.hex.startsWith('box:') && !u.dead);
    const cd = s.units.filter((u) => u.coastal && u.hex && !u.hex.startsWith('box:') && !u.dead);
    expect(cd.length).toBeGreaterThan(0);
    for (const u of cd) expect(u.loyalty === 'passed').toBe(al.some((a) => hexDistance(a.hex!, u.hex!) <= 2));
  });
});

describe('Sicily II 2.2b 메시나 페리, 1.2d 토', () => {
  it('추축 전투 유닛이 노선 용량(1 SP)까지 건너고, 건넌 뒤 이동 끝; 연합은 토 진입 불가', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { ferryCross, ferryStatus } = await import('../src/engine/logistics');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 4 })));
    for (let i = 0; i < 60 && !(currentStep(s.pos).id === 'mv.move' && phasingSide(s.pos) === 'axis'); i++) s = advanceStep(ctx, s);
    expect(currentStep(s.pos).id).toBe('mv.move');
    const inf = s.units.filter((u) => u.side === 'axis' && u.hex && !u.hex.startsWith('box:') && !u.dead && !['hq', 'transport', 'extender'].includes(u.kind) && u.re === 1 && u.mode === null);
    const [a, b] = [inf[0]!, inf[1]!];
    const route = map.ferryRoutes.findIndex((r) => r.from === '57.33' && r.to === '58.32');
    expect(route).toBeGreaterThanOrEqual(0);
    for (const u of [a, b]) { u.hex = '57.33'; u.mpSpent = 0; u.moved = false; }
    // 다른 적 ZOC 영향 없도록 연합 유닛을 멀리
    for (const u of s.units) if (u.side === 'allied' && u.hex && !u.hex.startsWith('box:') && hexDistance(u.hex, '57.33') < 6) u.hex = 'box:Tunisia';
    expect(ferryStatus(s, ctx, route).blocked).toBeNull();
    ferryCross(s, ctx, a.id, route);
    expect(a.hex).toBe('58.32');
    expect(a.moved).toBe(true);
    expect(() => ferryCross(s, ctx, b.id, route)).toThrow(RuleError); // 노선당 1 SP
    expect(SICILY2_RULES.forbiddenHex!('allied', '58.31')).toBe(true);
    expect(SICILY2_RULES.forbiddenHex!('axis', '58.31')).toBe(false);
    expect(SICILY2_RULES.forbiddenHex!('allied', '57.33')).toBe(false);
  });
});

describe('Sicily II 1.6b·c 수송 포인트 노획', () => {
  const truck = (id: string, o: Partial<UnitDef> & { ma: number; mob: 'truck' | 'leg'; points: number; organic?: boolean }) =>
    makeUnit({ id, side: 'axis', name: id, kind: 'transport', faces: { move: { strength: 0, attackCapable: false, ma: o.ma, mobility: o.mob } }, points: o.points, organic: o.organic, formation: o.organic ? 'X' : undefined } as UnitDef, '5.05');
  it('노새·편제 트럭은 노획되지 않고(파괴), 정규 트럭만 연합 것이 됨, 0.5 단위 반올림', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const units = [truck('reg', { ma: 18, mob: 'truck', points: 2 }), truck('org', { ma: 18, mob: 'truck', points: 0.5, organic: true }), truck('mule', { ma: 4, mob: 'leg', points: 1 })];
      const s = mkState(units, { seed } as any);
      const ctx = ctxOf(synth());
      specializedCombat(s, ctx, '5.05', 'allied', false);
      const allied = s.units.filter((u) => u.side === 'allied' && u.kind === 'transport');
      for (const u of allied) { expect(u.organic).toBeFalsy(); expect(u.name.startsWith('reg')).toBe(true); expect(((u.points ?? 1) * 2) % 1).toBe(0); }
      expect(s.units.find((u) => u.id === 'org')!.side).toBe('axis');
      expect(s.units.find((u) => u.id === 'mule')!.side).toBe('axis');
      const capPts = allied.reduce((a, u) => a + (u.points ?? 1), 0);
      expect(capPts).toBeLessThanOrEqual(2);
    }
  });
  it('노획할 수 없는 마차는 노획분만 파괴하고 나머지는 남음 (QA s8 L9: 2포인트 중 1포인트 노획분 → 1포인트 파괴, 1포인트 이탈)', () => {
    let seen = false;
    for (let seed = 1; seed <= 80; seed++) {
      const wag = truck('wag', { ma: 10, mob: 'truck', points: 2 });
      const s = mkState([wag, makeUnit(def('x1', 'axis', 'leg', 4), '5.08')], { seed } as any); // 이탈할 곳 (9.14c)
      const ctx = ctxOf(synth());
      specializedCombat(s, ctx, '5.05', 'allied', false);
      const line = s.log.find((l) => /주사위 \d → \d+% = 1포인트/.test(l));
      if (!line) continue;
      seen = true;
      const w = s.units.find((u) => u.id === 'wag')!;
      expect(w.dead).toBe(false);
      expect(w.points).toBe(1);
      expect(w.side).toBe('axis');
      expect(w.hex).toBe('5.08');
      expect(s.units.some((u) => u.side === 'allied' && u.kind === 'transport')).toBe(false);
    }
    expect(seen).toBe(true);
  });
});

describe('9.14c 수송 포인트 이탈은 소유자가 갈 곳을 고름', () => {
  it('아군 전투 유닛이 있는 헥스가 둘 이상이면 고르기 대기 — 그동안 다른 행동은 막히고, 고른 헥스로 이탈', () => {
    const ctx = ctxOf(synth());
    let found: GameState | null = null;
    for (let seed = 1; seed <= 60 && !found; seed++) {
      const tr = makeUnit({ id: 'tr', side: 'axis', name: 'Truck', kind: 'transport', faces: { move: { strength: 0, attackCapable: false, ma: 18, mobility: 'truck' } }, points: 3 } as UnitDef, '5.05');
      const g = mkState([tr, makeUnit(def('x1', 'axis', 'leg', 4), '5.08'), makeUnit(def('x2', 'axis', 'leg', 4), '8.05')]);
      g.rng.seed = seed;
      specializedCombat(g, ctx, '5.05', 'allied', false);
      if (g.pendingDisplace) found = g;
    }
    expect(found).toBeTruthy();
    const g = found!;
    expect(g.pendingDisplace!.side).toBe('axis');
    expect(g.pendingDisplace!.targets.sort()).toEqual(['5.08', '8.05']);
    expect(() => applyCommand(ctx, g, cmd('next'))).toThrow(/9\.14c/);
    expect(() => Actions.chooseDisplace(ctx, g, '6.06')).toThrow(RuleError);
    const g2 = Actions.chooseDisplace(ctx, g, '8.05');
    expect(g2.pendingDisplace).toBeNull();
    expect(g2.units.filter((u) => u.kind === 'transport' && u.side === 'axis' && !u.dead).every((u) => u.hex === '8.05')).toBe(true);
  });
});

describe('Sicily II 3.3 연합 공수', () => {
  it('SP만 규칙(2.3b, 3.3c), 계획 생략(3.3b), 3.3d 미달 사단 철수', async () => {
    const dr = SICILY2_RULES.airDrop!;
    const s0 = mkState([]);
    expect(dr.spOnly!(s0, 'axis')).toBe(true);
    s0.pos.turn = 2; expect(dr.spOnly!(s0, 'allied')).toBe(false);
    s0.pos.turn = 3; expect(dr.spOnly!(s0, 'allied')).toBe(true);
    expect(dr.noPlanning).toEqual(['allied']);
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { checkUseItOrLoseIt } = await import('../src/rules/sicily2/airborne');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-6b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    (s as any).sicily = { airborneDropped: { '82.Abn': 5, '1.Abn': 2 } };
    s.pos.turn = 3;
    checkUseItOrLoseIt(s);
    expect(s.units.filter((u) => u.formation === '1.Abn').every((u) => u.dead)).toBe(true);
    expect(s.units.filter((u) => u.formation === '82.Abn').some((u) => !u.dead)).toBe(true);
  });
});

describe('Sicily II 시나리오 3 특별 규칙 (규칙서 6.0)', () => {
  it('Ju.88만 활성, 7월 14일 끝엔 글라이더 수송기 2기만 제거(도착표 대신), 17일 증원에 Gldr BG 1개가 섬 도착으로', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { placeArrivals } = await import('../src/engine/reinforce');
    const { ISLAND_ARRIVAL_BOX } = await import('../src/rules/sicily2/boxes');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-3b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    expect(s.aircraft.filter((a) => a.active).map((a) => a.name).every((n) => /Ju\.88/.test(n))).toBe(true);
    expect(s.aircraft.filter((a) => a.active).length).toBe(3);
    const gldr = s.units.filter((u) => u.name === 'CW 1.Abn Gldr');
    expect(gldr.length).toBe(2);
    const extra = gldr.find((u) => u.arrivesTurn === 3)!;
    expect(extra.hex).toBe(ISLAND_ARRIVAL_BOX);
    const g = JSON.parse(JSON.stringify(s)) as GameState; // 저장·불러오기를 거쳐도 (정규식은 문자열로 저장)
    const reserve = g.reserveMarkers?.allied;
    const lines = SICILY2_RULES.turnEndEvents!(g, 2);
    expect(lines.length).toBe(2);
    expect(g.aircraft.some((a) => /Gldr/.test(a.name))).toBe(false);
    expect(g.reserveMarkers?.allied).toBe(reserve); // 도착표의 새 예비 마커 8개는 없음
    g.pos.turn = 3;
    placeArrivals(g, ctx, 'allied', []);
    expect(g.units.find((u) => u.id === extra.id)!.arrivesTurn).toBeUndefined();
    expect(g.units.find((u) => u.id === extra.id)!.hex).toBe(ISLAND_ARRIVAL_BOX);
  });
});

describe('Sicily II 시나리오 2·6 특별 규칙 (규칙서 6.0)', () => {
  const start = async (id: string) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    return { ctx, s: autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 2 }))) };
  };
  const run = (ctx: Ctx, s: GameState, until: (g: GameState) => boolean) => {
    for (let i = 0; i < 200 && !until(s); i++) {
      for (const p of [...pendL(s)]) s = resolvePendingLanding(ctx, s, p.hex);
      for (const p of [...pendD(s)]) s = resolvePendingDrop(ctx, s, p.hex);
      clearPending(s);
      s = advanceStep(ctx, s);
    }
    return s;
  };
  it('시나리오 2: 추축 플레이어 턴(1/2턴)이 끝나면 게임 끝 — 연합 플레이어 턴은 없음', async () => {
    const { ctx, s } = await start('sicily2-2a');
    expect(s.pos.firstPlayer).toBe('axis');
    const g = run(ctx, s, (x) => !!x.over);
    expect(g.over).toBe(true);
    expect(g.pos.turn).toBe(1);
    expect(g.pos.playerTurn).toBe(2);
    expect(g.log.some((l) => /연합 턴/.test(l) && /이동 페이즈/.test(l))).toBe(false);
  });
  it('시나리오 6: 7월 10일 연합 보충 굴림 생략, 추축은 굴림', async () => {
    const { ctx, s } = await start('sicily2-6b');
    const g = run(ctx, s, (x) => x.pos.turn === 1 && x.pos.playerTurn === 2 && currentStep(x.pos).id === 'mv.move');
    expect(g.log.some((l) => /보충 굴림 없음 \(시나리오 특별 규칙: 1턴 연합\)/.test(l))).toBe(true);
    expect(g.log.some((l) => /보충 굴림 없음/.test(l) && /추축/.test(l))).toBe(false);
  });
});

describe('Sicily II 시나리오 지도 구역 (6.0 Map Area)', () => {
  it('시나리오 1·2·3: 시작 배치는 모두 구역 안, 구역 밖으로는 이동 불가, 시나리오 4는 제한 없음', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { outsideArea } = await import('../src/rules/sicily2/area');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    for (const id of ['sicily2-1a', 'sicily2-2a', 'sicily2-3b']) {
      const s = buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
      const out = s.units.filter((u) => u.hex && !u.hex.startsWith('box:') && !u.dead && outsideArea(s, u.hex));
      expect(out.map((u) => `${u.name}@${u.hex}`), id).toEqual([]);
      const area = SICILY2_RULES.playArea!(s, map)!;
      expect(area.size).toBeGreaterThan(50);
      expect(area.size).toBeLessThan(map.hexes.size);
      // 구역 가장자리의 지상 유닛: 이동 범위에 구역 밖 헥스가 없음
      const { reachable } = await import('../src/engine/movement');
      const u = s.units.find((x) => x.hex && !x.hex.startsWith('box:') && !x.dead && x.kind === 'combat')!;
      const reach = reachable(s, map, [u], 'movement', ctx.rules.forbiddenHex);
      expect([...reach.keys()].filter((h) => outsideArea(s, h))).toEqual([]);
    }
    {
      const { traceSources } = await import('../src/engine/supply');
      const s1 = buildScenario(read<any>('data/sicily2/scenarios/sicily2-1a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
      const src = [...traceSources(s1, ctx, 'allied')];
      expect(src).toContain('31.12');
      expect(src.filter((h) => outsideArea(s1, h))).toEqual([]); // 철도로 이어진 하차 헥스도 구역 안만 (12.6a)
    }
    const s4 = buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    expect(SICILY2_RULES.playArea!(s4, map)).toBeNull();
  });
});

describe('Sicily II 박스 ↔ 지도 (1.2d·1.5b·2.1b, src/rules/sicily2/boxes.ts)', () => {
  it('이탈리아 끝 박스 ↔ 이탈리아 끝 헥스 1 MP, Floating Forces 함선 ↔ NRP, 섬 도착은 증원 페이즈에 적 ZOC 밖 항구', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { applyCommand, cmd } = await import('../src/engine/commands');
    const { ISLAND_ARRIVAL_BOX, islandArrivalPorts } = await import('../src/rules/sicily2/boxes');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 4 })));
    for (let i = 0; i < 60 && !(currentStep(s.pos).id === 'mv.move' && phasingSide(s.pos) === 'axis'); i++) s = advanceStep(ctx, s);
    expect(currentStep(s.pos).id).toBe('mv.move');
    // 추축 유닛 하나를 이탈리아 끝 박스에 두고 → 이탈리아 끝 헥스로 (1 MP)
    const u = s.units.find((x) => x.side === 'axis' && x.kind === 'combat' && x.hex && !x.hex.startsWith('box:') && !x.dead)!;
    u.hex = 'box:The Toe'; u.mpSpent = 0;
    const toe = SICILY2_RULES.boxes!.exitTargets(s, ctx, [u.id], [])!;
    expect(toe.length).toBeGreaterThan(5);
    expect(toe.every((h) => Number(h.split('.')[0]) >= 58)).toBe(true);
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [u.id], [], '40.10'))).toThrow(RuleError);
    let g = applyCommand(ctx, s, cmd('boxToMap', [u.id], [], toe[0]!));
    expect(g.units.find((x) => x.id === u.id)!.hex).toBe(toe[0]);
    expect(g.units.find((x) => x.id === u.id)!.mpSpent).toBe(1);
    g = applyCommand(ctx, g, cmd('mapToBox', [u.id], [], 'box:The Toe'));
    expect(g.units.find((x) => x.id === u.id)!.hex).toBe('box:The Toe');
    expect(() => applyCommand(ctx, g, cmd('mapToBox', [u.id], [], 'box:Tunisia'))).toThrow(RuleError);
    // 박스 규칙이 없는 박스(튀니지)에서는 수송으로만
    const tun = s.units.find((x) => x.hex === 'box:Tunisia' && !x.dead && x.arrivesTurn === undefined);
    if (tun) expect(SICILY2_RULES.boxes!.exitTargets(s, ctx, [tun.id], [])).toBeNull();
    // 섬 도착: 증원 페이즈가 아니면 거부, 놓을 수 있는 곳은 적 ZOC 밖 아군 항구
    u.hex = ISLAND_ARRIVAL_BOX;
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [u.id], [], islandArrivalPorts(s, ctx, 'axis')[0] ?? '52.18'))).toThrow(/증원 페이즈/);
    expect(SICILY2_RULES.titleTrays!(s, null).some((x) => x.place === ISLAND_ARRIVAL_BOX && x.unitIds.includes(u.id))).toBe(true);
    expect(SICILY2_RULES.placeNames![ISLAND_ARRIVAL_BOX]).toMatch(/섬 도착/);
    // 13.6a: 항구 배치는 그 항구의 남은 용량까지 — 용량을 다 쓴 항구는 후보에서 빠지고 거부
    const r = structuredClone(s);
    r.pos = { ...r.pos, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'reinforcement') };
    if (phasingSide(r.pos) !== 'axis') r.pos.firstPlayer = r.pos.firstPlayer === 'axis' ? 'allied' : 'axis';
    expect(currentStep(r.pos).id).toBe('reinforcement');
    const ports = islandArrivalPorts(r, ctx, 'axis');
    expect(ports.length).toBeGreaterThan(0);
    const p0 = ports[0]!;
    r.units.find((x) => x.id === u.id)!.transportRE = 0.5; // 2T짜리로
    expect(portCapacityT(r, ctx, p0, 'axis')).toBeGreaterThanOrEqual(2);
    expect(SICILY2_RULES.boxes!.exitTargets(r, ctx, [u.id], [])).toContain(p0);
    (r.ports[p0] ??= { owner: 'axis', hits: 0, usedT: 0 }).usedT = 9999;
    expect(SICILY2_RULES.boxes!.exitTargets(r, ctx, [u.id], [])).not.toContain(p0);
    expect(() => applyCommand(ctx, r, cmd('boxToMap', [u.id], [], p0))).toThrow(/13\.6a/);
    // 남은 용량이 딱 2T면 놓을 수 있고, 그 용량을 씀
    r.ports[p0]!.usedT = portCapacityT(r, ctx, p0, 'axis') - 2;
    const ok = applyCommand(ctx, r, cmd('boxToMap', [u.id], [], p0));
    expect(ok.units.find((x) => x.id === u.id)!.hex).toBe(p0);
    expect(ok.ports[p0]!.usedT).toBe(portCapacityT(r, ctx, p0, 'axis'));
    // 19.0a: 용량보다 큰 유닛 하나는 아무도 안 쓴 항구에 전체 용량으로 — 그 뒤엔 그 항구에 더 못 놓음
    const b = structuredClone(r);
    b.ports[p0]!.usedT = 0;
    b.units.find((x) => x.id === u.id)!.transportRE = 4; // 16T > 항구 용량
    expect(SICILY2_RULES.boxes!.exitTargets(b, ctx, [u.id], [])).toContain(p0);
    const big = applyCommand(ctx, b, cmd('boxToMap', [u.id], [], p0));
    expect(big.ports[p0]!.usedT).toBe(portCapacityT(b, ctx, p0, 'axis'));
    expect(big.log.some((l) => l.includes('19.0a'))).toBe(true);
    b.ports[p0]!.usedT = 1;
    expect(SICILY2_RULES.boxes!.exitTargets(b, ctx, [u.id], [])).not.toContain(p0);
    // 여러 유닛을 함께 고르면 합친 크기로 (각각은 들어가도 합치면 넘는 항구는 후보 아님)
    const m = structuredClone(r);
    const u2 = structuredClone(m.units.find((x) => x.id === u.id)!); u2.id = 'u2x'; m.units.push(u2);
    m.ports[p0]!.usedT = portCapacityT(m, ctx, p0, 'axis') - 2; // 남은 2T, 유닛은 2T씩
    expect(SICILY2_RULES.boxes!.exitTargets(m, ctx, [u.id], [])).toContain(p0);
    expect(SICILY2_RULES.boxes!.exitTargets(m, ctx, [u.id, 'u2x'], [])).not.toContain(p0);
  });
  it('시작 배치 범위(6.0)는 Sicily 모듈이 정함: sicily = 이탈리아 끝 제외, toeOrOffmap = 이탈리아 끝 + 오프맵', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { allowedBases } = await import('../src/engine/setup');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-5b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    const col = (h: string) => Number(h.split('.')[0]);
    const sic = allowedBases(s, ctx, { side: 'axis', where: 'sicily', label: '' });
    expect(sic.length).toBeGreaterThan(0);
    expect(sic.every((h) => col(h) < 58)).toBe(true);
    const toe = allowedBases(s, ctx, { side: 'axis', where: 'toeOrOffmap', label: '' });
    expect(toe.some((h) => h.startsWith('off:'))).toBe(true);
    expect(toe.filter((h) => !h.startsWith('off:')).every((h) => col(h) >= 58)).toBe(true);
    // 다른 타이틀(규칙 훅 없음)에서는 엔진 기본만
    expect(allowedBases(s, { map, rules: { ...SICILY2_RULES, setupBases: undefined } }, { side: 'axis', where: 'offmap', label: '' }).every((h) => h.startsWith('off:'))).toBe(true);
  });
  it('Floating Forces 박스의 상륙정 → NRP (0 MP), NRP → 박스', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { applyCommand, cmd } = await import('../src/engine/commands');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-6b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 4 })));
    for (let i = 0; i < 60 && !(currentStep(s.pos).id === 'mv.move' && phasingSide(s.pos) === 'allied'); i++) s = advanceStep(ctx, s);
    const lc = s.ships.find((x) => x.hex === 'box:Floating Forces' && !x.dead)!;
    const nrp = SICILY2_RULES.boxes!.exitTargets(s, ctx, [], [lc.id])!;
    expect(nrp.length).toBeGreaterThan(3);
    const free = nrp.find((h) => typeof map.hex(h)!.features.nrp !== 'object')!;
    const g = applyCommand(ctx, s, cmd('boxToMap', [], [lc.id], free));
    expect(g.ships.find((x) => x.id === lc.id)!.hex).toBe(free);
    const b = applyCommand(ctx, g, cmd('mapToBox', [], [lc.id], 'box:Floating Forces'));
    expect(b.ships.find((x) => x.id === lc.id)!.hex).toBe('box:Floating Forces');
  });
});

describe('Sicily II 1.3 공사 제한·3.4a 기뢰 구역', () => {
  it('진지 불가, 추축 새 기지 불가, 연합 새 기지 4개까지(개량은 가능), 함선은 기뢰 헥스에 못 들어감', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { buildLimit, shipForbiddenHex, newAlliedAirbases } = await import('../src/rules/sicily2/construction');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    expect(buildLimit(s, 'allied', 'hedgehog', '40.07')).toMatch(/1\.3/);
    expect(buildLimit(s, 'axis', 'hedgehog', '40.07')).toMatch(/1\.3/);
    expect(buildLimit(s, 'axis', 'newAirbase', '40.07')).toMatch(/1\.3/);
    expect(buildLimit(s, 'axis', 'improveAirbase', '40.07')).toBeNull();
    expect(newAlliedAirbases(s)).toEqual([]);
    expect(buildLimit(s, 'allied', 'newAirbase', '40.07')).toBeNull();
    for (const h of ['30.10', '31.10', '32.10', '33.10']) s.airbases.push({ hex: h, side: 'allied', level: 1, builtTurn: s.pos.turn });
    expect(buildLimit(s, 'allied', 'newAirbase', '34.10')).toMatch(/4개/);
    expect(buildLimit(s, 'allied', 'improveAirbase', '30.10')).toBeNull();
    const mined = [...map.hexes.keys()].filter((h) => map.hex(h)!.features.seaMines);
    expect(mined.length).toBeGreaterThan(0);
    expect(mined.every((h) => shipForbiddenHex(h, map))).toBe(true);
    expect(shipForbiddenHex('45.01', map)).toBe(false);
    // 옛 저장(시작 기지 목록 없음)은 세지 않음
    delete (s as any).sicily.startAirbases;
    expect(buildLimit(s, 'allied', 'newAirbase', '34.10')).toBeNull();
  });
});

describe('Sicily II 2.2c 고유 대공', () => {
  it('메시나(4)·근처(2)는 연합 임무에만, 연합 전투 유닛이 들어오면 영구 제거', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { mapFlak } = await import('../src/rules/sicily2/flak');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    expect(mapFlak(s, map, '57.33', 'allied')).toBe(4); // 메시나
    expect(mapFlak(s, map, '57.33', 'axis')).toBe(0);
    expect(mapFlak(s, map, '40.07', 'allied')).toBe(0);
    const u = s.units.find((x) => x.side === 'allied' && x.kind === 'combat' && x.hex && !x.hex.startsWith('box:') && !x.dead)!;
    const back = u.hex; u.hex = '57.33';
    expect(mapFlak(s, map, '57.33', 'allied')).toBe(0);
    u.hex = back; // 나가도 돌아오지 않음
    expect(mapFlak(s, map, '57.33', 'allied')).toBe(0);
    expect((s as any).sicily.flakGone).toContain('57.33');
    expect(mapFlak(s, map, '56.31', 'allied')).toBeGreaterThan(0); // 다른 헥스는 그대로
  });
});

describe('Sicily II 시나리오 6: 7월 10일 전투 함선 NRP 두 곳', () => {
  it('7월 10일 연합 항모·순양함·구축함은 NRP 두 곳까지, 상륙정·다른 턴·다른 시나리오는 제한 없음', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { shipMoveLimit } = await import('../src/rules/sicily2/construction');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-6b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    const war = s.ships.filter((x) => x.side === 'allied' && x.kind !== 'landingCraft' && x.hex === '45.01');
    expect(war.length).toBeGreaterThan(3);
    expect(shipMoveLimit(s, war[0]!, '37.05', map)).toBeNull(); // 두 번째 NRP
    war[0]!.hex = '37.05';
    expect(shipMoveLimit(s, war[1]!, '60.03', map)).toMatch(/NRP 2곳/); // 세 번째 NRP
    expect(shipMoveLimit(s, war[1]!, '37.05', map)).toBeNull();
    expect(shipMoveLimit(s, war[1]!, '44.01', map)).toBeNull(); // NRP가 아닌 바다
    const lc = s.ships.find((x) => x.kind === 'landingCraft')!;
    expect(shipMoveLimit(s, lc, '60.03', map)).toBeNull();
    s.pos = { ...s.pos, turn: 2 };
    expect(shipMoveLimit(s, war[1]!, '60.03', map)).toBeNull();
    const s5 = buildScenario(read<any>('data/sicily2/scenarios/sicily2-5b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    const w5 = s5.ships.find((x) => x.side === 'allied' && x.kind !== 'landingCraft')!;
    expect(shipMoveLimit(s5, w5, '60.03', map)).toBeNull();
  });
});

describe('Sicily II 1.8a 관측자는 같은 진영', () => {
  it('미군만 인접하면 영연방 포격은 관측 없음, 미군 포격은 관측 있음; 진영 구분 없는 규칙에선 그대로', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { hasSpotter, spotterFaction } = await import('../src/engine/barrage');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    const fo = SICILY2_RULES.factionOf!;
    const us = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && !u.dead && fo(u.nationality) === 'American')!;
    const cw = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && !u.dead && fo(u.nationality) !== fo(us.nationality))!;
    expect(cw).toBeTruthy();
    // 목표 헥스 주변을 비우고 미군 하나만 인접
    const target = '40.10';
    for (const u of s.units) if (u.hex && !u.hex.startsWith('box:') && map.neighbors(target).includes(u.hex)) u.hex = 'box:Tunisia';
    us.hex = map.neighbors(target)[0]!;
    expect(hasSpotter(s, map, target, 'allied')).toBe(true);
    expect(hasSpotter(s, map, target, 'allied', spotterFaction(ctx, us.nationality))).toBe(true);
    expect(hasSpotter(s, map, target, 'allied', spotterFaction(ctx, cw.nationality))).toBe(false);
    expect(spotterFaction({ map, rules: { ...SICILY2_RULES, factionOf: undefined } }, cw.nationality)).toBeUndefined();
  });
});

describe('Sicily II 1.7a 진영별 보충', () => {
  it('보충은 진영(미군·영연방)마다 따로 굴려 쌓이고, 그 진영 유닛만 재건; 도착표 보너스는 나눠 받음; 페이즈 끝에 사라짐', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const R = await import('../src/engine/reinforce');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-4a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 3 });
    s.bonusRepls = { allied: { pax: 0, eq: 0, air: 2, choice: 2 } };
    R.rollRepls(s, ctx, 'allied');
    expect(Object.keys(s.replsGroup ?? {}).sort()).toEqual(['American', 'Commonwealth']);
    expect(s.replsGroup!.American!.air).toBeGreaterThanOrEqual(1); // 보너스 Air 2를 1씩
    expect(s.replsGroup!.Commonwealth!.air).toBeGreaterThanOrEqual(1);
    expect(s.repls.allied).toEqual({ pax: 0, eq: 0, air: 0, choice: 0 });
    // 영연방 풀만 채우고 미군 유닛 재건 → 거부
    s.replsGroup = { American: { pax: 0, eq: 0, air: 0, choice: 0 }, Commonwealth: { pax: 5, eq: 5, air: 0, choice: 5 } };
    const pool = (nat: string) => R.replPool(s, ctx, 'allied', nat);
    expect(pool('Canadian')).toBe(s.replsGroup.Commonwealth);
    expect(pool('French')).toBe(s.replsGroup.American);
    expect(pool('American').eq).toBe(0);
  });
});

describe('Sicily II 3.4b 항모', () => {
  it('CV-F 기체는 Formidable, CV-I 기체는 Indomitable에만 실리고, 손상 항모는 정비 0', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { syncCarrierPlanes } = await import('../src/engine/air');
    const { carrierAllows, carrierRefitLimit } = await import('../src/rules/sicily2/construction');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s0 = buildScenario(read<any>('data/sicily2/scenarios/sicily2-3b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    const s = structuredClone(s0);
    syncCarrierPlanes(ctx, s0, s);
    const cvs = s.ships.filter((x) => x.kind === 'carrier');
    expect(cvs.map((x) => x.name).sort()).toEqual(['Formidable', 'Indomitable']);
    const planes = s.aircraft.filter((a) => /CV-[FI]/.test(a.name) && !a.dead);
    expect(planes.length).toBe(4);
    for (const a of planes) {
      const cv = s.ships.find((x) => x.id === a.carrierId)!;
      expect(cv, a.name).toBeTruthy();
      expect(cv.name[0]).toBe(/CV-F/.test(a.name) ? 'F' : 'I');
    }
    const f = cvs.find((x) => x.name === 'Formidable')!, i = cvs.find((x) => x.name === 'Indomitable')!;
    const cvi = planes.find((a) => /CV-I/.test(a.name))!;
    expect(carrierAllows(f, cvi)).toBe(false);
    expect(carrierAllows(i, cvi)).toBe(true);
    expect(carrierAllows(f, s.aircraft.find((a) => /Spit/.test(a.name))!)).toBe(false);
    expect(carrierRefitLimit(f)).toBe(Infinity);
    expect(carrierRefitLimit({ ...f, damaged: true })).toBe(0);
  });
});

describe('Sicily II 3.3f 공수 유닛의 빈 헥스 공격', () => {
  it('공수 강하한 턴의 전투 단계에 인접 빈 헥스로 보급 없이 전진, 한 번만, 다른 유닛·다른 턴은 불가', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { applyCommand, cmd } = await import('../src/engine/commands');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    // 주사위에 따라 강하가 모두 실패할 수 있어 성공하는 판을 고름 (ALT 굴림 수가 바뀌면 주사위 흐름도 바뀜)
    let s!: GameState;
    for (let seed = 2; seed < 30; seed++) {
      s = autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-5b.json'), read<any>('data/sicily2/counters.json'), map, { seed })));
      for (const p of [...pendL(s)]) s = resolvePendingLanding(ctx, s, p.hex);
      for (const p of [...pendD(s)]) s = resolvePendingDrop(ctx, s, p.hex);
      if (!Object.keys((s as any).sicily.droppedTurn ?? {}).length) continue;
      try { for (let i = 0; i < 20 && currentStep(s.pos).id !== 'cb.combat'; i++) s = advanceStep(ctx, s); } catch { continue; } // 손실 고르기 등이 남는 판은 건너뜀
      break;
    }
    const landed = Object.keys((s as any).sicily.droppedTurn ?? {});
    expect(landed.length).toBeGreaterThan(0);
    expect(currentStep(s.pos).id).toBe('cb.combat');
    const todo = SICILY2_RULES.titleTodos!(s, ctx).find((x) => /3\.3f/.test(x.text));
    expect(todo).toBeTruthy();
    const b = todo!.buttons[0]!;
    const uid = b.args[0] as string, hex = (b.args[1] as any).hexes[0] as string;
    const dumps0 = JSON.stringify(s.dumps);
    const g = applyCommand(ctx, s, cmd('titleCmd', 'emptyAttack', uid, hex));
    expect(g.units.find((u) => u.id === uid)!.hex).toBe(hex);
    expect(JSON.stringify(g.dumps)).toBe(dumps0); // 보급 비용 없음
    expect(() => applyCommand(ctx, g, cmd('titleCmd', 'emptyAttack', uid, map.neighbors(hex)[0]!))).toThrow(RuleError); // 한 번만
    const other = s.units.find((u) => u.side === 'allied' && u.kind === 'combat' && u.hex && !u.hex.startsWith('box:') && !landed.includes(u.id))!;
    expect(() => applyCommand(ctx, s, cmd('titleCmd', 'emptyAttack', other.id, map.neighbors(other.hex!)[0]!))).toThrow(/3\.3f/);
  });
});

describe('Sicily II 도착표 이벤트·LST 복귀', () => {
  it('7월 14일 턴 끝: 글라이더·전략 폭격기 영구 제거, 상륙정 12·DUKW 4로; LST 제거 시 1–6턴 뒤 복귀', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const { shipReturns } = await import('../src/engine/state');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = buildScenario(read<any>('data/sicily2/scenarios/sicily2-6b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 1 });
    const b17 = s.aircraft.filter((a) => /B-17/.test(a.name)).length;
    const lines = SICILY2_RULES.turnEndEvents!(s, 2);
    // 상륙정·DUKW 줄이기는 연합이 고름 (결정 대기) — 여기서는 자동으로
    if (s.titleWait) SICILY2_RULES.titleCommand!(s, ctx, 'craftCut', ['auto']);
    expect(s.titleWait ?? null).toBeNull();
    expect(s.aircraft.filter((a) => /B-17/.test(a.name)).length).toBe(Math.max(0, b17 - 2));
    expect(s.aircraft.some((a) => /Me\.?323/.test(a.name))).toBe(false);
    expect(s.aircraft.some((a) => /Ju\.?52\s*\+\s*Gldr/.test(a.name))).toBe(false); // 카운터 이름은 'Ge Ju.52 + Gldr' (띄어쓰기)
    const lc = s.ships.filter((x) => x.kind === 'landingCraft' && !/LST/.test(x.name) && !x.dead).reduce((a, x) => a + (x.capacity ?? 1), 0);
    expect(lc).toBeLessThanOrEqual(12);
    expect(s.units.filter((u) => /DUKW/.test(u.name) && !u.dead).reduce((a, u) => a + (u.points ?? 1), 0)).toBeLessThanOrEqual(4);
    expect(lines.length).toBeGreaterThan(0);
    const lst = s.ships.find((x) => /LST/.test(x.name))!;
    lst.dead = true; lst.hex = null;
    shipReturns(s, ctx);
    expect(lst.dead).toBe(false);
    expect(lst.hex).toBe('box:Floating Forces');
    expect(lst.arrivesTurn! - s.pos.turn).toBeGreaterThanOrEqual(1);
    expect(lst.arrivesTurn! - s.pos.turn).toBeLessThanOrEqual(6);
  });
});

describe('Sicily II 승리 판정 (5.0, 6.0)', () => {
  const load = async (id: string) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    return { ctx, s: buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 1 }) };
  };
  it('시간 점수·집계 점수 표', async () => {
    const V = await import('../src/rules/sicily2/victory');
    expect([9, 10, 11, 16].map(V.timeVP)).toEqual([0, 0, 1, 6]);
  });
  it('시나리오 1: 목표 3곳 연합 통제면 연합 승리', async () => {
    const { ctx, s } = await load('sicily2-1a');
    const ev = () => SICILY2_RULES.victory!.evaluate(s, ctx).verdict;
    expect(ev()).toContain('추축 승리');
    for (const h of ['31.25', '20.24', '6.19']) s.control[h] = 'allied';
    expect(ev()).toContain('연합 승리');
  });
  it('시나리오 5: 시작 상태는 조기 종료 아님, VP 판정 문구', async () => {
    const { ctx, s } = await load('sicily2-5b');
    expect(SICILY2_RULES.victory!.earlyEnd!(s, ctx)).toBeNull();
    const v = SICILY2_RULES.victory!.evaluate(s, ctx);
    expect(v.vp).toBeGreaterThanOrEqual(0);
    expect(v.verdict).toMatch(/VP/);
    const lines = SICILY2_RULES.victory!.atTurnEnd!(s, ctx, 4);
    expect(lines[0]).toContain('상황 점수');
    expect(s.vpSituational!.length).toBe(1);
  });
});

describe('예비 마커 (5.7)·29 PG 방출 (4.1)', () => {
  const load = async (id: string, optionals: string[] = []) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    return { ctx, s: buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 3, optionals }) };
  };
  it('시나리오 5는 예비 마커 0개 — 7월 14일 끝에 +8', async () => {
    const { s } = await load('sicily2-5b');
    expect(s.reserveMarkers).toEqual({ axis: 0, allied: 0 });
    SICILY2_RULES.turnEndEvents!(s, 2);
    expect(s.reserveMarkers).toEqual({ axis: 8, allied: 8 });
  });
  it('선택 규칙 번호는 규칙서 v1.02대로: 4.2 = 46사단·Alpi G, 4.3 = 4 공수 BG ×2·C-47+Gldr 완편·3.3d 6개', async () => {
    const { USE_IT_OR_LOSE_IT } = await import('../src/rules/sicily2/airborne');
    const names = (s: GameState) => s.units.map((u) => u.name);
    const has = (s: GameState, re: RegExp) => names(s).filter((n) => re.test(n)).length;
    const none = (await load('sicily2-5b', [])).s;
    expect(has(none, /46 ID|Alpi G|\b4 Para/)).toBe(0);
    const v42 = (await load('sicily2-5b', ['4.2'])).s;
    expect(has(v42, /46 ID/)).toBe(1); expect(has(v42, /Alpi G/)).toBe(1); expect(has(v42, /\b4 Para/)).toBe(0);
    expect(USE_IT_OR_LOSE_IT.need(v42)).toBe(5);
    const v43 = (await load('sicily2-5b', ['4.3'])).s;
    expect(has(v43, /\b4 Para/)).toBe(2); expect(has(v43, /46 ID|Alpi G/)).toBe(0);
    expect(USE_IT_OR_LOSE_IT.need(v43)).toBe(6);
    expect(v43.aircraft.filter((a) => /C-47\s*\+\s*Gldr/.test(a.name)).every((a) => a.stepsLost === 0)).toBe(true);
    expect(none.aircraft.filter((a) => /C-47\s*\+\s*Gldr/.test(a.name)).every((a) => a.stepsLost === 1)).toBe(true);
  });
  it('4.5 항구 수비대: 8월부터 연합 정리 페이즈는 빈 연합 항구에 전투 유닛을 둬야 끝남, 섬 어디서든 바로 옮김', async () => {
    const { ungarrisoned } = await import('../src/rules/sicily2/garrison');
    const { applyCommand, cmd } = await import('../src/engine/commands');
    const { ctx, s } = await load('sicily2-6b', ['4.5']);
    s.setupPhase = undefined; for (const a of s.aircraft) a.setup = undefined; if (s.airActivation) s.airActivation.done = true;
    // 연합이 섬 남쪽 항구 둘을 가졌다고 치고, 연합 전투 유닛 몇을 섬 위에
    for (const h of ['34.07', '57.11']) s.ports[h] = { ...(s.ports[h] ?? { hits: 0 }), owner: 'allied', hits: 0 } as any;
    const movers = s.units.filter((u) => u.side === 'allied' && u.kind === 'combat' && !u.dead).slice(0, 3);
    movers.forEach((u, i) => { u.hex = ['40.07', '41.07', '42.06'][i]!; u.arrivesTurn = undefined; });
    const cleanup = (turn: number) => { s.pos = { turn, playerTurn: 1, stepIndex: 0, firstPlayer: 'allied' }; while (currentStep(s.pos).id !== 'cleanup') s.pos = { ...s.pos, stepIndex: s.pos.stepIndex + 1 }; };
    cleanup(7); // 7월 31일: 아직
    expect(SICILY2_RULES.blockAdvance!(s, ctx)).toBeNull();
    cleanup(8); // 8월 3일
    const empty = ungarrisoned(s, ctx);
    expect(empty).toEqual(expect.arrayContaining(['34.07', '57.11']));
    expect(SICILY2_RULES.blockAdvance!(s, ctx)).toMatch(/4\.5/);
    const todo = SICILY2_RULES.titleTodos!(s, ctx).find((x) => /4\.5/.test(x.text))!;
    expect(todo.side).toBe('allied');
    let g: GameState = s;
    for (const h of empty) {
      const u = ungarrisoned(g, ctx).includes(h) ? g.units.find((x) => movers.some((m) => m.id === x.id) && !ungarrisoned(g, ctx).includes(x.hex!) && !['34.07', '57.11'].includes(x.hex!))! : null;
      if (u) g = applyCommand(ctx, g, cmd('titleCmd', 'garrison', h, u.id));
    }
    expect(g.units.find((x) => x.id === movers[0]!.id)!.hex).toBe(empty[0]);
    // 다른 타이틀 상태 없이(선택 규칙 끔)는 확인하지 않음
    const off = (await load('sicily2-6b', [])).s; off.pos = s.pos;
    expect(SICILY2_RULES.blockAdvance!(off, ctx)).toBeNull();
  });
  it('3.4c 북부 상륙: 구축함 4척·B-17 2·B-24 1·B-25 2를 빼고, 18.28 NRP를 처음부터 쓸 수 있음', async () => {
    const { sicilyBoxes } = await import('../src/rules/sicily2/boxes');
    const base = (await load('sicily2-6b', [])).s, ni = (await load('sicily2-6b', ['3.4c'])).s;
    const n = (s: GameState, re: RegExp) => s.ships.filter((x) => re.test(x.name)).length + s.aircraft.filter((a) => re.test(a.name)).length;
    expect(n(base, /Destroyers/) - n(ni, /Destroyers/)).toBe(4);
    expect(n(base, /B-17/) - n(ni, /B-17/)).toBe(2);
    expect(n(base, /B-24/) - n(ni, /B-24/)).toBe(1);
    expect(n(base, /B-25/) - n(ni, /B-25/)).toBe(2);
    expect((ni as any).sicily.northernInvasion).toBe(true);
    // 18.28 NRP: 보통은 트라파니·마르살라를 장악한 뒤에만, 3.4c면 처음부터
    const { ctx } = await load('sicily2-6b', []);
    for (const s of [base, ni]) {
      const lc = s.ships.find((x) => x.hex === 'box:Floating Forces' && !x.dead)!;
      s.pos = { ...s.pos, playerTurn: 1, stepIndex: 0, firstPlayer: 'allied' };
      while (currentStep(s.pos).id !== 'mv.move') s.pos = { ...s.pos, stepIndex: s.pos.stepIndex + 1 };
      const go = () => sicilyBoxes.exit(structuredClone(s), ctx, [], [lc.id], '18.28');
      if (s === ni) expect(go).not.toThrow(); else expect(go).toThrow(/18\.28/);
    }
  });
  it('4.1: 29 PG 본대는 방출 굴림 전까지 오지 않고, 28일(6턴)엔 자동 방출', async () => {
    const { s } = await load('sicily2-5b', ['4.1']);
    const pg = s.units.filter((u) => u.formation === '29.PG' && u.arrivesTurn !== undefined);
    expect(pg.some((u) => u.arrivesTurn === 99)).toBe(true);
    s.pos.turn = 6;
    const n = SICILY2_RULES.beforeArrivals!(s, 'axis');
    expect(n!.lines[0]).toContain('자동');
    expect(s.units.filter((u) => u.formation === '29.PG').every((u) => u.arrivesTurn !== 99)).toBe(true);
  });  it('4.1: 옛 저장(맨 위 s.pg29)도 이어서 방출 굴림, 방출 뒤엔 다시 굴리지 않음', async () => {
    const { s } = await load('sicily2-5b', ['4.1']);
    (s as any).pg29 = (s as any).sicily.pg29; delete (s as any).sicily; // 옛 저장 꼴
    s.pos.turn = 6;
    expect(SICILY2_RULES.beforeArrivals!(s, 'axis')!.lines[0]).toContain('자동');
    expect((s as any).pg29).toBeUndefined();
    expect((s as any).sicily.pg29).toEqual({ released: true });
    s.pos.turn = 7;
    expect(SICILY2_RULES.beforeArrivals!(s, 'axis')).toBeNull();
  });
});

describe('시나리오 5 시작 상태 (규칙서 6.0)', () => {
  it('연합 이동 단계에서 시작, 해안 짐은 ALT 대기, 공수는 강하 대기', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-5b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 9 }));
    expect(currentStep(s.pos).id).toBe('mv.move');
    expect(phasingSide(s.pos)).toBe('allied');
    expect(pendL(s).length).toBeGreaterThanOrEqual(8);
    expect(pendD(s).map((d) => d.hex).sort()).toEqual(['42.07', '55.10']);
    const pl = pendL(s).find((p) => p.hex === '41.07')!;
    expect(pl.unitIds.length).toBeGreaterThan(3);
    for (const id of pl.unitIds) expect(s.units.find((u) => u.id === id)!.hex).toBeNull();
    s = resolvePendingLanding(ctx, s, '41.07');
    for (const id of pl.unitIds) { const u = s.units.find((x) => x.id === id)!; expect(u.dead || u.hex === '41.07').toBe(true); }
    expect(pendL(s).some((p) => p.hex === '41.07')).toBe(false);
    s = resolvePendingDrop(ctx, s, '42.07');
    expect((s as any).sicily?.airborneDropped?.['82.Abn'] ?? 0).toBeGreaterThan(0);
  });
  it('시나리오 5: 판정 전엔 다음 단계 금지, 할 일·대기 칸이 보이고, 옛 저장(맨 위 칸)도 판정됨', async () => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = autoSetupAll(ctx, beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-5b.json'), read<any>('data/sicily2/counters.json'), map, { seed: 9 })));
    expect(() => advanceStep(ctx, s)).toThrow(/시나리오 5/);
    const old = structuredClone(s) as any;
    s = shipsDone(ctx, s);
    const todos = SICILY2_RULES.titleTodos!(s, ctx);
    const nMore = todos.reduce((n, x) => n + (x.more?.buttons.length ?? (x.buttons[0]?.cmd === 'landAll' || x.buttons[0]?.cmd === 'dropAll' ? 1 : 0)), 0);
    expect(nMore).toBe(pendL(s).length + pendD(s).length);
    const trays = SICILY2_RULES.titleTrays!(s, 'axis');
    expect(trays.some((x) => x.place === 'pland:41.07' && !/SP|T$/.test(x.title))).toBe(true); // 적의 SP 양은 숨김
    // 옛 저장 꼴: 맨 위 칸, 시작 순서(s5) 없음
    delete old.sicily.s5;
    old.pendingLandings = old.sicily.pendingLandings; old.pendingDrops = old.sicily.pendingDrops; delete old.sicily.pendingLandings; delete old.sicily.pendingDrops;
    expect(pendL(old).length).toBe(pendL(s).length);
    s = applyCommand(ctx, old, cmd('resolveAllPending'));
    for (let k = 0; k < 3 && s.titleWait; k++) { s = answerIntercept(ctx, s); if (pendL(s).length + pendD(s).length) s = applyCommand(ctx, s, cmd('resolveAllPending')); }
    expect(pendL(s).length + pendD(s).length).toBe(0);
    expect((s as any).pendingLandings).toBeUndefined();
    expect(() => advanceStep(ctx, s)).not.toThrow();
  });
});

describe('보급 범위 화면용 (6차 2번)', () => {
  it('저장소 직접 보급 범위는 저장소 헥스와 인접을 포함, 사령부 범위는 보급 범위 + 인접', async () => {
    const { dumpDrawArea, hqRange } = await import('../src/engine/supply');
    const m = synth({}, [], 20);
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } }, '5.08');
    const s = mkState([hq], { dumps: [{ id: 'd', side: 'allied', hex: '5.02', tokens: 8 }] });
    const ctx = ctxOf(m);
    const a = dumpDrawArea(s, ctx, 'allied', '5.02');
    expect(a.has('5.02')).toBe(true);
    expect(a.has('5.07')).toBe(true);
    expect(a.has('5.16')).toBe(false);
    const r = hqRange(s, ctx, hq);
    expect(r.area.has('5.14')).toBe(true);
    expect(r.fed).toContain('5.02');
  });
});

describe('보급 지출 저장소 고르기 (6차 3번)', () => {
  it('★ 고른 저장소에서 먼저 내고, 없으면 작은 저장소부터 (SP를 덜 쪼갬)', async () => {
    const { toggleSupplyPrefer } = await import('../src/engine/state');
    const m = synth({}, [], 20);
    const ctx = ctxOf(m);
    const u = makeUnit(def('u', 'allied', 'leg', 4), '5.05');
    let s = mkState([u], { dumps: [{ id: 'big', side: 'allied', hex: '5.04', tokens: 8 }, { id: 'small', side: 'allied', hex: '5.06', tokens: 3 }] });
    let acc = accessibleDumps(s, ctx, 'allied', '5.05', s.units[0]!);
    payTokens(acc, 1);
    expect(s.dumps.find((d) => d.id === 'small')!.tokens).toBe(2);
    expect(s.dumps.find((d) => d.id === 'big')!.tokens).toBe(8);
    s = toggleSupplyPrefer(s, '5.04');
    acc = accessibleDumps(s, ctx, 'allied', '5.05', s.units[0]!);
    expect(acc[0]!.dump.id).toBe('big');
    payTokens(acc, 2);
    expect(s.dumps.find((d) => d.id === 'big')!.tokens).toBe(6);
    expect(s.dumps.find((d) => d.id === 'small')!.tokens).toBe(2);
  });
});

describe('전장의 안개: 기록 줄의 비공개 표시 (4.9)', () => {
  it('이동 명령의 기록은 그 진영의 비공개 줄, 공격 기록은 공개', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06', '4.05']);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '4.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.07');
    let s = mkState([a, d], { dumps: [{ id: 'da', side: 'allied', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'mv.move');
    const n0 = s.log.length;
    s = applyCommand(ctx, s, cmd('moveUnits', ['a'], '5.06'));
    const moved = Object.entries(s.logPriv ?? {}).filter(([i]) => Number(i) >= n0);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.every(([, side]) => side === 'allied')).toBe(true);
    s = goto(ctx, s, 'cb.combat');
    const n1 = s.log.length;
    s = applyCommand(ctx, s, cmd('attack', ['a'], '5.07', { askDefender: true }));
    expect(s.log.length).toBeGreaterThan(n1);
    expect(Object.keys(s.logPriv ?? {}).some((i) => Number(i) >= n1)).toBe(false);
  });
});

describe('한 단계씩 진행하는 전투 (화면): 기습 → 전투 굴림 → 손실 → 옵션 손실 → 후퇴', () => {
  const setup = () => {
    const ctx = ctxOf(synth());
    const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 2, re: 2 }), '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4, { steps: 4, re: 2 }), '5.06');
    const d2 = makeUnit(def('d2', 'axis', 'leg', 4, { steps: 2, re: 1 }), '5.06');
    let s = mkState([a, d, d2], { dumps: [{ id: 'sp', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'xs', side: 'axis', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    s = Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true });
    return { ctx, s };
  };
  it('방어 보급 뒤 기습 굴림 대기 — 주사위를 굴리지 않음. 기습으로 열을 정한 뒤에 전투 굴림', () => {
    const { ctx, s } = setup();
    const s1 = Actions.defSupply(ctx, s, true, undefined, undefined, undefined, true);
    expect(s1.pending!.stage).toBe('surprise');
    expect(s1.rng.seed).toBe(s.rng.seed);
    expect(s1.pending!.calc!.sDice).toEqual([]);
    expect(() => Actions.rollCombat(ctx, s1)).toThrow(RuleError);
    const s2 = Actions.rollSurprise(ctx, s1);
    expect(s2.pending!.stage).toBe('combatRoll');
    expect(s2.pending!.calc!.sDice).toHaveLength(2);
    expect(s2.pending!.calc!.cDice).toEqual([]);
    const s3 = Actions.rollCombat(ctx, s2);
    expect(s3.pending!.stage).toBe('attacker');
    expect(s3.pending!.calc!.cDice).toHaveLength(2);
    expect(s3.pending!.result.text).not.toBe('');
  });
  it('9.12e: DG였던 유닛들이 적 ZOC로 후퇴하면 1스텝 손실은 소유자가 고름 (화면의 단계별 후퇴)', () => {
    const { ctx, s } = setup();
    let t = Actions.rollCombat(ctx, Actions.rollSurprise(ctx, Actions.defSupply(ctx, s, true, undefined, undefined, undefined, true)));
    t = structuredClone(t);
    t.pending!.result = { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'Do1' };
    for (const u of t.units) if (u.side === 'axis') u.mode = 'dg';
    t = Actions.resultStep(ctx, t, { kind: 'ok' });
    t = Actions.resultStep(ctx, t, { kind: 'option', asLoss: 0 });
    const zoc = enemyZoc(t, ctx.map, 'axis');
    const defs = t.units.filter((u) => u.side === 'axis' && !u.dead);
    const dest = retreatOptions(t, ctx.map, defs, '5.06', 1, ['5.05']).map((o) => o.dest).find((h) => zoc.has(h));
    expect(dest).toBeTruthy();
    t = Actions.resultStep(ctx, t, { kind: 'retreat', to: dest, askLoss: true });
    expect(t.pendingLoss?.kind).toBe('retreat');
    expect(t.pendingLoss?.n).toBe(1);
    expect(t.units.filter((u) => u.side === 'axis').every((u) => u.stepsLost === 0)).toBe(true);
    t = Actions.chooseLoss(ctx, t, ['d']);
    expect(t.units.find((u) => u.id === 'd')!.stepsLost).toBe(1);
    expect(t.units.find((u) => u.id === 'd2')!.stepsLost).toBe(0);
    expect(t.log.some((l) => l.includes('9.12e') && l.includes('소유자가 고름'))).toBe(true);
  });

  it('L1o2: 손실 먼저 (옵션부터는 거부), 옵션 중 1스텝 손실 → 남은 1헥스 후퇴', () => {
    const { ctx, s } = setup();
    let t = Actions.rollCombat(ctx, Actions.rollSurprise(ctx, Actions.defSupply(ctx, s, true, undefined, undefined, undefined, true)));
    t = structuredClone(t);
    t.pending!.result = { attacker: { loss: 0, option: 0 }, defender: { loss: 1, option: 2 }, text: 'DL1o2' };
    t = Actions.resultStep(ctx, t, { kind: 'ok' }); // 공격측: 결과 없음
    expect(t.pending!.stage).toBe('defender');
    expect(() => Actions.resultStep(ctx, t, { kind: 'option', asLoss: 1 })).toThrow(/손실/);
    t = Actions.resultStep(ctx, t, { kind: 'loss', order: ['d2'] });
    const lost = (g: GameState) => g.units.filter((u) => u.side === 'axis').reduce((x, u) => x + u.stepsLost, 0);
    expect(lost(t)).toBe(1);
    expect(t.pending!.rs!.phase).toBe('option');
    t = Actions.resultStep(ctx, t, { kind: 'option', asLoss: 1, order: ['d2'] });
    expect(lost(t)).toBe(2);
    expect(t.pending!.rs!.phase).toBe('retreat');
    expect(t.pending!.rs!.ret).toBe(1);
    expect(t.units.every((u) => u.side !== 'axis' || u.dead || u.hex === '5.06')).toBe(true); // 아직 후퇴 전
    t = Actions.resultStep(ctx, t, { kind: 'retreat' });
    const dd = t.units.filter((u) => u.side === 'axis' && !u.dead);
    expect(dd.every((u) => u.hex !== '5.06' && hexDistance(u.hex!, '5.06') === 1)).toBe(true);
    expect(t.pending?.stage ?? 'done').not.toBe('defender');
  });
});

describe('전투 보급 저장소 지정 (12.4: 어느 저장소에서 낼지는 플레이어가)', () => {
  const setup = () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 2, re: 2 }), '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4, { steps: 2, re: 2 }), '5.06');
    let s = mkState([a, d], { dumps: [
      { id: 't1', side: 'allied', hex: '5.04', tokens: 1 }, { id: 't2', side: 'allied', hex: '4.05', tokens: 1 }, { id: 'sp', side: 'allied', hex: '5.05', tokens: 4 },
      { id: 'x1', side: 'axis', hex: '5.07', tokens: 1 }, { id: 'x2', side: 'axis', hex: '6.06', tokens: 1 }, { id: 'xs', side: 'axis', hex: '5.06', tokens: 4 },
    ] });
    s = goto(ctx, s, 'cb.combat');
    return { ctx, s };
  };
  const tok = (s: GameState, id: string) => s.dumps.find((x) => x.id === id)?.tokens ?? 0;
  it('기본(지정 없음)은 작은 저장소부터: 1T·1T·1SP에서 2T면 1T 두 개', () => {
    const { ctx, s } = setup();
    const s2 = Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true });
    expect([tok(s2, 't1'), tok(s2, 't2'), tok(s2, 'sp')]).toEqual([0, 0, 4]);
  });
  it('지정하면 그 저장소에서: SP에서 2T', () => {
    const { ctx, s } = setup();
    const s2 = Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true, supplyPlan: { sp: 2 } });
    expect([tok(s2, 't1'), tok(s2, 't2'), tok(s2, 'sp')]).toEqual([1, 1, 2]);
  });
  it('지정이 모자라거나 남으면 거부, 없는 양도 거부', () => {
    const { ctx, s } = setup();
    expect(() => Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true, supplyPlan: { t1: 1 } })).toThrow(RuleError);
    expect(() => Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true, supplyPlan: { sp: 3 } })).toThrow(RuleError);
    expect(() => Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true, supplyPlan: { t1: 2 } })).toThrow(RuleError);
  });
  it('오버런 (8.0): 3 MP, 방어측 결정 대기, 보급은 기본(작은 것부터) 또는 지정한 저장소에서', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    const mk = () => {
      const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 2, re: 2 }), '5.05');
      const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
      let g = mkState([a, d], { dumps: [{ id: 't1', side: 'allied', hex: '5.04', tokens: 1 }, { id: 't2', side: 'allied', hex: '4.05', tokens: 1 }, { id: 'sp', side: 'allied', hex: '5.05', tokens: 4 }] });
      g = goto(ctx, g, 'mv.move');
      for (const u of g.units) { u.outOfSupply = false; u.mode = null; u.phaseStartHex = u.hex; }
      return g;
    };
    const g1 = Actions.overrun(ctx, mk(), ['a'], '5.06', true);
    expect(g1.pending?.stage).toBe('defSupply');
    expect(g1.pending?.overrun).toBe(true);
    expect(g1.units.find((u) => u.id === 'a')!.mpSpent).toBe(3);
    expect([tok(g1, 't1'), tok(g1, 't2'), tok(g1, 'sp')]).toEqual([0, 0, 4]);
    const g2 = Actions.overrun(ctx, mk(), ['a'], '5.06', true, { sp: 2 });
    expect([tok(g2, 't1'), tok(g2, 't2'), tok(g2, 'sp')]).toEqual([1, 1, 2]);
    expect(() => Actions.overrun(ctx, mk(), ['a'], '5.06', true, { sp: 1 })).toThrow(RuleError);
  });
    it('방어측도 저장소를 지정 (합 = 2T), 아니면 거부', () => {
    const { ctx, s } = setup();
    const s2 = Actions.attack(ctx, s, ['a'], '5.06', { askDefender: true });
    expect(() => Actions.defSupply(ctx, s2, true, undefined, { x1: 1 })).toThrow(RuleError);
    const s3 = Actions.defSupply(ctx, s2, true, undefined, { xs: 2 });
    expect([tok(s3, 'x1'), tok(s3, 'x2'), tok(s3, 'xs')]).toEqual([1, 1, 2]);
    const s4 = Actions.defSupply(ctx, s2, true);
    expect([tok(s4, 'x1'), tok(s4, 'x2'), tok(s4, 'xs')]).toEqual([0, 0, 4]);
  });
});

describe('방어측 보급 결정 단계 (9.5, 6차 4번)', () => {
  const setup = () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    let s = mkState([
      makeUnit(def('a1', 'allied', 'leg', 4, { faces: { combat: { strength: 20, attackCapable: true, ma: 4, mobility: 'leg' }, move: { strength: 5, attackCapable: true, ma: 8, mobility: 'leg' } } }), '5.05'),
      makeUnit(def('d1', 'axis', 'leg', 4), '5.06'),
    ], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'dx', side: 'axis', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    return { ctx, s };
  };
  it('공격측이 내고 나면 방어측이 고를 때까지 멈춤, 내면 1T 지출', () => {
    let { ctx, s } = setup();
    s = Actions.attack(ctx, s, ['a1'], '5.06', { askDefender: true });
    expect(s.pending?.stage).toBe('defSupply');
    expect(s.dumps.find((d) => d.id === 'da')!.tokens).toBe(7);
    expect(s.dumps.find((d) => d.id === 'dx')!.tokens).toBe(8);
    expect(s.pending!.pre!.defCost).toBe(1);
    s = Actions.defSupply(ctx, s, true);
    expect(s.pending?.stage).toBe('attacker');
    expect(s.dumps.find((d) => d.id === 'dx')!.tokens).toBe(7);
  });
  it('안 내면 보급 그대로, 방어력 1/2 기록', () => {
    let { ctx, s } = setup();
    s = Actions.attack(ctx, s, ['a1'], '5.06', { askDefender: true });
    s = Actions.defSupply(ctx, s, false);
    expect(s.dumps.find((d) => d.id === 'dx')!.tokens).toBe(8);
    expect(s.pending!.summary.some((l) => l.includes('보류'))).toBe(true);
  });
});

describe('Sicily II 1.8c 사령부 진영', () => {
  it('연합 HQ는 같은 진영만 일반 보급, 추축 HQ는 진영 무관', () => {
    const m = synth();
    const ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: (_s, _m, side) => (side === 'allied' ? ['1.01'] : side === 'axis' ? ['10.01'] : []) } };
    const hq = makeUnit(def('hq', 'allied', 'truck', 6, { kind: 'hq', nationality: 'American', faces: { combat: { strength: 1, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' } as never, move: { strength: 1, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' } as never } }), '1.06');
    const us = makeUnit(def('us', 'allied', 'leg', 4, { nationality: 'American' }), '1.11');
    const fr = makeUnit(def('fr', 'allied', 'leg', 4, { nationality: 'French' }), '1.11');
    const cw = makeUnit(def('cw', 'allied', 'leg', 4, { nationality: 'British' }), '1.11');
    const s = mkState([hq, us, fr, cw]);
    expect(inTraceSupply(s, ctx, s.units[0]!)).toBe(true);
    expect(inTraceSupply(s, ctx, s.units[1]!)).toBe(true);
    expect(inTraceSupply(s, ctx, s.units[2]!)).toBe(true); // 프랑스는 미군 진영 (1.8)
    expect(inTraceSupply(s, ctx, s.units[3]!)).toBe(false);
    expect(SICILY2_RULES.hqServes!({ ...hq, side: 'axis', nationality: 'German' }, { ...us, side: 'axis', nationality: 'Italian' })).toBe(true);
  });
});

describe('목표 헥스 먼저 전투 화면 (9.1, 9.6)', () => {
  const setup = () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    const a2 = makeUnit(def('a2', 'allied', 'leg', 4), '5.05'); a2.mode = 'strat';
    let s = mkState([
      makeUnit(def('a1', 'allied', 'leg', 4), '5.05'), a2,
      makeUnit(def('d1', 'axis', 'leg', 4, { ar: 2 }), '5.06'), makeUnit(def('d2', 'axis', 'leg', 4, { ar: 4 }), '5.06'),
    ], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'dx', side: 'axis', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    return { ctx, s };
  };
  it('공격할 수 있는 적 헥스와 유닛, 못 하는 유닛의 이유', async () => {
    const { attackTargets } = await import('../src/engine/combat');
    const { ctx, s } = setup();
    const t = attackTargets(s, ctx, 'allied').get('5.06')!;
    expect(t.eligible.map((u) => u.id)).toEqual(['a1']);
    expect(t.blocked[0]!.why).toMatch(/전략/);
    let g = Actions.attack(ctx, s, ['a1'], '5.06');
    g = Actions.attackerChoice(ctx, g, {}); g = Actions.defenderChoice(ctx, g, {});
    if (g.pending?.stage === 'advance') g = Actions.advance(ctx, g, []);
    expect(attackTargets(g, ctx, 'allied').has('5.06')).toBe(false); // 9.1c 이미 공격받음
  });
  it('AR 유닛: 공격측은 참여 유닛만, 방어측은 보급 결정 때 고름', () => {
    const { ctx, s } = setup();
    expect(() => Actions.attack(ctx, s, ['a1'], '5.06', { arAttacker: 'a2' })).toThrow(/AR/);
    let g = Actions.attack(ctx, s, ['a1'], '5.06', { askDefender: true, arAttacker: 'a1' });
    g = Actions.defSupply(ctx, g, true, 'd1');
    expect(g.pending!.arAttacker).toBe('a1');
    expect(g.pending!.arDefender).toBe('d1'); // 최고 AR(d2)이 아니어도 방어측이 고른 유닛
  });
  it('결과 확률: 열이 오를수록 방어측 피해 확률이 오름', async () => {
    const { combatForecast } = await import('../src/engine/combat');
    const lo = combatForecast('open', 2, 0, 0), hi = combatForecast('open', 8, 0, 0);
    expect(hi.defHit).toBeGreaterThan(lo.defHit);
    expect(lo.atkSurprise + lo.defSurprise).toBeLessThanOrEqual(1);
    expect(combatForecast('open', 5, 3, 0).atkSurprise).toBeGreaterThan(combatForecast('open', 5, -3, 0).atkSurprise);
  });
});

describe('보급 페이즈 SP 배분 선택 (6차 5번)', () => {
  it('후보 목록을 만들고, 체크를 푼 유닛은 탄약 재비축 순서가 뒤로 (12.10e A: 재비축은 의무)', async () => {
    const { toggleSupplySkip } = await import('../src/engine/state');
    const m = synth();
    const ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: (_s, _m, side) => (side === 'allied' ? ['1.01'] : []) } };
    const a = makeUnit(def('a', 'allied', 'leg', 4), '1.04'); a.internal = 'low';
    const b = makeUnit(def('b', 'allied', 'leg', 4), '1.05'); b.internal = 'low';
    let s = mkState([a, b], { dumps: [{ id: 'd', side: 'allied', hex: '1.04', tokens: 8 }] });
    s = goto(ctx, beginGame(ctx, s), 'supply');
    if (phasingSide(s.pos) !== 'allied') s = goto(ctx, advanceStep(ctx, s), 'supply');
    expect(s.supplyPlan!.refill.map((r) => r.id).sort()).toEqual(['a', 'b']);
    s = toggleSupplySkip(s, 'b');
    s = advanceStep(ctx, s);
    expect(s.units.find((u) => u.id === 'a')!.internal).toBe('ok');
    expect(s.units.find((u) => u.id === 'b')!.internal).toBe('ok');
    expect(s.dumps.find((d) => d.id === 'd')!.tokens).toBe(4);
  });
});

describe('전장의 안개·스택 순서 (4.9a, 4.8b)', () => {
  it('보이는 유닛 = 전투 모드 ZOC 유닛, 스택 맨 위로', async () => {
    const { visibleTop, stackOrder } = await import('../src/engine/fog');
    const truck = makeUnit({ id: 't', side: 'axis', name: 'T', kind: 'transport', faces: { move: { strength: 0, attackCapable: false, ma: 18, mobility: 'truck' } }, points: 1 } as UnitDef, '5.05');
    const art = makeUnit(def('art', 'axis', 'leg', 4, { faces: { combat: { strength: 2, attackCapable: false, ma: 2, mobility: 'leg' }, move: { strength: 1, attackCapable: false, ma: 4, mobility: 'leg' } } }), '5.05');
    const inf = makeUnit(def('inf', 'axis', 'leg', 4), '5.05');
    expect(visibleTop([truck, art, inf])!.id).toBe('inf');
    const order = stackOrder([inf, truck, art]);
    expect(order[0]!.id).toBe('t');
    expect(order[order.length - 1]!.id).toBe('inf');
  });
});

describe('상륙 후 이동·LST 항구·DUKW (18.5h, 18.4f, 18.4e)', () => {
  const load5 = async (seed: number) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    return { ctx, s: beginGame(ctx, buildScenario(read<any>('data/sicily2/scenarios/sicily2-5b.json'), read<any>('data/sicily2/counters.json'), map, { seed })) };
  };
  it('혼란으로 상륙한 유닛도 1/4 MA는 남고, 정상 상륙은 1/2', async () => {
    const { effectiveMA } = await import('../src/engine/units');
    let sawDg = false, sawOk = false;
    for (let seed = 1; seed <= 25 && !(sawDg && sawOk); seed++) {
      const { ctx, s } = await load5(seed);
      const g = resolvePendingLanding(ctx, s, '41.07');
      for (const u of g.units.filter((x) => x.hex === '41.07' && !x.dead && x.faces.move.ma > 0)) {
        const left = effectiveMA(u, 'movement') - u.mpSpent;
        const base = u.faces[u.orientation === 'combat' && u.faces.combat ? 'combat' : 'move']!.ma;
        if (u.mode === 'dg') { sawDg = true; expect(left).toBeCloseTo(base / 4); } else { sawOk = true; expect(left).toBeCloseTo(base / 2); }
      }
    }
    expect(sawDg && sawOk).toBe(true);
  });
  it('DUKW는 SP를 싣고 해안으로, LST는 항구로 전환하면 다음 페이즈부터 보급원', async () => {
    const { convertLstToPort, lstPortAt } = await import('../src/engine/logistics');
    let dukwOk = false, lstOk = false;
    for (let seed = 1; seed <= 40 && !(dukwOk && lstOk); seed++) {
      const { ctx, s } = await load5(seed);
      const g = resolvePendingLanding(ctx, s, '33.07');
      const d = g.units.find((u) => /DUKW/.test(u.name) && u.hex === '33.07' && !u.dead);
      if (d && g.dumps.some((x) => x.onUnitId === d.id && x.tokens > 0)) dukwOk = true;
      const g2 = resolvePendingLanding(ctx, g, '37.08');
      const lst = g2.ships.find((x) => /LST/.test(x.name) && x.hex === '37.08' && !x.dead);
      if (!lst) continue;
      convertLstToPort(g2, ctx, lst.id);
      if (!lst.portDeployed) continue;
      expect(lstPortAt(g2, '37.08', 'allied')).toBeNull(); // 전환한 페이즈에는 작동 안 함
      lst.deployedAt = 'earlier';
      expect(lstPortAt(g2, '37.08', 'allied')).toBeTruthy();
      expect(ctx.rules.supplySources(g2, ctx.map, 'allied')).toContain('37.08');
      lstOk = true;
    }
    expect(dukwOk).toBe(true);
    expect(lstOk).toBe(true);
  });
});

describe('항공 기지 (15.0)', () => {
  it('자발적 감소는 기지마다 페이즈당 한 번, 레벨 1 아래로는 불가 (15.4)', () => {
    const map = synth(), ctx = ctxOf(map);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05'), b = makeUnit(def('b', 'allied', 'leg', 4), '5.05');
    let s = mkState([a, b], { airbases: [{ hex: '5.05', side: 'allied', level: 3 }] });
    s = goto(ctx, s, 'mv.move');
    expect(phasingSide(s.pos)).toBe('allied');
    s = Actions.reduceAirbase(ctx, s, '5.05', ['a']);
    expect(s.airbases[0]!.level).toBe(2);
    expect(() => Actions.reduceAirbase(ctx, s, '5.05', ['b'])).toThrow(RuleError);
  });
});

describe('고를 것이 없는 단계 넘기기 (차례 가림 줄이기)', () => {
  it('방어측이 낼 보급·내부 비축이 없고 유닛 하나면 보급 결정을 자동으로 "없음"', () => {
    const m = synth(), ctx = ctxOf(m, ['5.05']);
    const d1 = makeUnit(def('d1', 'axis', 'leg', 4), '5.06'); d1.internal = 'exhausted';
    let s = mkState([
      makeUnit(def('a1', 'allied', 'leg', 4, { faces: { combat: { strength: 20, attackCapable: true, ma: 4, mobility: 'leg' }, move: { strength: 5, attackCapable: true, ma: 8, mobility: 'leg' } } }), '5.05'),
      d1,
    ], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    s = Actions.attack(ctx, s, ['a1'], '5.06', { askDefender: true });
    expect(s.pending?.stage).toBe('defSupply');
    s = autoResolveTrivial(ctx, s);
    expect(s.pending?.stage).not.toBe('defSupply');
    expect(s.log.some((l) => l.includes('자동으로 보급 없음'))).toBe(true);
  });
  it('방어측이 보급을 낼 수 있으면 멈춰서 기다림', () => {
    const m = synth(), ctx = ctxOf(m, ['5.05', '5.06']);
    let s = mkState([
      makeUnit(def('a1', 'allied', 'leg', 4), '5.05'), makeUnit(def('d1', 'axis', 'leg', 4), '5.06'),
    ], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'dx', side: 'axis', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    s = autoResolveTrivial(ctx, Actions.attack(ctx, s, ['a1'], '5.06', { askDefender: true }));
    expect(s.pending?.stage).toBe('defSupply');
  });
  it('반응측이 할 것이 없으면 반응 페이즈를 넘기고, 예비 모드 유닛이 있으면 멈춤 (7.0)', () => {
    const m = synth(), ctx = ctxOf(m);
    const far = () => [makeUnit(def('a1', 'allied', 'leg', 4), '2.02'), makeUnit(def('x1', 'axis', 'leg', 4), '10.10')];
    let s = goto(ctx, mkState(far()), 'supply');
    s.skipIdleSteps = undefined; // 반응 페이즈 넘기기만 본다 (새 판은 할 것이 없는 포병 포격 단계도 넘김 — 아래 '돌파 페이즈 넘기기' 시험)
    s = advanceSkippingIdle(ctx, s);
    expect(currentStep(s.pos).id).toBe('cb.barrage');
    expect(s.log.filter((l) => l.includes('반응할 것이 없어 넘김')).length).toBe(1);
    const units = far(); units[1]!.mode = 'reserve';
    let r = goto(ctx, mkState(units), 'supply');
    r = advanceSkippingIdle(ctx, r);
    expect(currentStep(r.pos).id).toBe('re.move');
  });
});

describe('DUKW (18.4e)', () => {
  const dukw = (hex: string) => {
    const u = makeUnit(def('dk', 'allied', 'truck', 8, { name: 'DUKW', type: 'dukw', kind: 'transport', points: 2, faces: { move: { strength: 0, attackCapable: false, ma: 8, mobility: 'truck' } } } as never), hex);
    return u;
  };
  const coastMap = () => {
    // 6열은 바다, 5열은 해안 육지
    const terr: Record<string, ['sea']> = {};
    for (let r = 1; r <= 12; r++) terr[`6.${String(r).padStart(2, '0')}`] = ['sea'];
    const m = synth(terr);
    for (let r = 1; r <= 12; r++) { const h = m.hex(`5.${String(r).padStart(2, '0')}`); if (h) h.coastal = true; }
    return m;
  };
  it('수송 포인트로 움직일 때 MA 3배 (카운터 8 → 24)', () => {
    const u = dukw('5.05');
    expect(effectiveMA(u, 'movement')).toBe(24);
  });
  it('해안에서 바다로 → 상륙정 (남은 MA/3, 실은 SP 그대로), 다시 뭍으로 ALT', () => {
    const m = coastMap(), ctx = ctxOf(m);
    const u = dukw('5.05');
    let s = mkState([u, makeUnit(def('x1', 'axis', 'leg', 4), '1.12')], { dumps: [{ id: 'c', side: 'allied', hex: null, tokens: 4, onUnitId: 'dk' }] });
    s = goto(ctx, s, 'mv.move');
    s = Actions.dukwToSea(ctx, s, 'dk');
    const sh = s.ships.find((x) => x.dukwUnitId === 'dk')!;
    expect(sh.kind).toBe('landingCraft');
    expect(sh.cargoTokens).toBe(4);
    expect(sh.mpSpent).toBe(0); // 24 중 0 사용 → 바다 8헥스 그대로
    expect(s.units.find((x) => x.id === 'dk')!.hex).toBeNull();
    expect(s.dumps.some((d) => d.onUnitId === 'dk')).toBe(false);
    s = Actions.moveShip(ctx, s, sh.id, '6.08');
    s = Actions.dukwToLand(ctx, s, sh.id, '5.08');
    expect(s.ships.some((x) => x.dukwUnitId === 'dk' && !x.dead)).toBe(false);
    const after = s.units.find((x) => x.id === 'dk')!;
    if (after.dead) expect(s.dumps.some((d) => d.onUnitId === 'dk')).toBe(false); // 실패·혼합: DUKW·보급 상실
    else { expect(after.hex).toBe('5.08'); expect(s.dumps.find((d) => d.onUnitId === 'dk')!.tokens).toBe(4); }
    expect(s.log.some((l) => l.includes('DUKW 상륙 ALT'))).toBe(true);
  });
  it('항구에서 이동 모드·Leg MA 10 이하 유닛만 실음 (18.4e B), 유닛을 실은 채로는 뭍으로 못 올라감', () => {
    const m = coastMap(), ctx = ctxOf(m);
    m.hex('5.05')!.features.port = { capacity: '1 SP' } as never;
    const inf = makeUnit(def('inf', 'allied', 'leg', 4), '5.05'); inf.orientation = 'move';
    const mot = makeUnit(def('mot', 'allied', 'truck', 8), '5.05'); mot.orientation = 'move';
    let s = goto(ctx, mkState([dukw('5.05'), inf, mot, makeUnit(def('x1', 'axis', 'leg', 4), '1.12')]), 'mv.move');
    s = Actions.dukwToSea(ctx, s, 'dk');
    const id = s.ships.find((x) => x.dukwUnitId === 'dk')!.id;
    expect(() => Actions.loadLC(ctx, s, id, ['mot'], 0)).toThrow(RuleError);
    s = Actions.loadLC(ctx, s, id, ['inf'], 0);
    expect(s.ships.find((x) => x.id === id)!.cargoUnits).toEqual(['inf']);
    expect(() => Actions.dukwToLand(ctx, s, id, '5.05')).toThrow(RuleError);
  });
  it('해안이 아니면 바다로 못 나감, 상륙정 DUKW가 파괴되면 유닛도 제거', () => {
    const m = coastMap(), ctx = ctxOf(m);
    let s = goto(ctx, mkState([dukw('2.05'), dukw('5.05')].map((u, i) => Object.assign(u, { id: `dk${i}` }))), 'mv.move');
    expect(() => Actions.dukwToSea(ctx, s, 'dk0')).toThrow(RuleError);
    s = Actions.dukwToSea(ctx, s, 'dk1');
    const sh = s.ships.find((x) => x.dukwUnitId === 'dk1')!;
    sh.dead = true; sh.hex = null; // 포격·오버런으로 파괴된 것처럼
    syncDukws(s);
    expect(s.units.find((x) => x.id === 'dk1')!.dead).toBe(true);
  });
});

describe('상륙정 나누기·합치기 (18.4d)', () => {
  const lc = (id: string, cap: number, name = 'Landing Craft') => ({ id, side: 'allied' as const, name, kind: 'landingCraft' as const, barrage: 0, barrageDamaged: 0, range: 0, flak: 0, protection: 1, slow: true, damaged: false, dg: false, hex: '8.05', mpSpent: 0, firedGroundTurn: null, firedPhase: false, capacity: cap, dead: false });
  const setup = () => {
    const m = synth({ '8.05': ['sea'] }), ctx = ctxOf(m);
    const inf = makeUnit(def('inf', 'allied', 'leg', 4), null as never);
    let s = mkState([inf, makeUnit(def('x1', 'axis', 'leg', 4), '1.12')], { ships: [lc('A', 2), lc('B', 1), lc('L', 3, 'LST')] });
    s = goto(ctx, s, 'mv.move');
    return { ctx, s };
  };
  it('같은 헥스 상륙정을 합치면 포인트·짐이 하나로, LST는 제외', () => {
    let { s, ctx } = setup();
    s.ships.find((x) => x.id === 'B')!.cargoTokens = 4;
    expect(() => Actions.mergeLC(ctx, s, ['A', 'L'])).toThrow(RuleError);
    s = Actions.mergeLC(ctx, s, ['A', 'B']);
    const a = s.ships.find((x) => x.id === 'A')!;
    expect(a.capacity).toBe(3);
    expect(a.cargoTokens).toBe(4);
    expect(s.ships.some((x) => x.id === 'B')).toBe(false);
  });
  it('나누면 빈 상륙정을 떼어 내고, 남은 쪽에 짐이 다 들어가야 함', () => {
    let { s } = setup();
    s.ships.find((x) => x.id === 'A')!.cargoTokens = 8; // 2 SP = 2포인트
    expect(() => Actions.splitLC(s, 'A', 1)).toThrow(RuleError);
    s.ships.find((x) => x.id === 'A')!.cargoTokens = 4;
    s = Actions.splitLC(s, 'A', 1);
    const caps = s.ships.filter((x) => x.name === 'Landing Craft').map((x) => x.capacity).sort();
    expect(caps).toEqual([1, 1, 1]);
    expect(() => Actions.splitLC(s, 'L', 1)).toThrow(RuleError);
  });
});

describe('오프맵 기지로 기지 이동 (14.11, Sicily II 1.5a)', () => {
  const load = async (id: string) => {
    const { buildSicily2Scenario: buildScenario } = await import('../src/scenarios/sicily2-build');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    const s = beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 3 }));
    return { ctx, s };
  };
  it('지도 → 박스 거리는 AEP 헥스 수, 박스 → 박스는 AEP를 거쳐서, 자기 박스로만, 기지 이동만', async () => {
    const { airDistance } = await import('../src/engine/air');
    const { ctx, s } = await load('sicily2-5b');
    expect(airDistance(ctx, '35.06', 'off:Malta')).toBe(20); // 35.06 AEP "Malta: 20"
    expect(airDistance(ctx, '36.06', 'off:Malta')).toBe(21);
    expect(airDistance(ctx, 'off:Malta', '35.06')).toBe(20);
    const mt = airDistance(ctx, 'off:Malta', 'off:Tunisia');
    expect(Number.isFinite(mt)).toBe(true);
    expect(mt).toBeGreaterThan(20);
    let g = structuredClone(s); clearPending(g);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    g = goto(ctx, g, 'mv.move');
    expect(phasingSide(g.pos)).toBe('allied');
    const ftr = g.aircraft.find((a) => a.side === 'allied' && !a.dead && a.airType === 'F')!;
    g.airbases.push({ hex: '35.06', side: 'allied', level: 1 });
    ftr.base = '35.06'; ftr.active = true; ftr.flown = false; ftr.range = 30; ftr.arrivesTurn = undefined;
    expect(() => Actions.mission(ctx, g, { type: 'transfer', aircraftIds: [ftr.id], target: 'off:Sardinia' })).toThrow(/자기 진영/);
    expect(() => Actions.mission(ctx, g, { type: 'sweep', aircraftIds: [ftr.id], target: 'off:Malta' })).toThrow(/기지 이동/);
    const g2 = Actions.mission(ctx, g, { type: 'transfer', aircraftIds: [ftr.id], target: 'off:Malta' });
    const a2 = g2.aircraft.find((a) => a.id === ftr.id)!;
    expect(a2.base).toBe('off:Malta');
    expect(a2.active).toBe(true); // 전투기, 보통 항속(30) 안 20헥스 → 활성 유지
  });
  it('항공 수송으로 지도 → 지상 유닛 박스가 딸린 자기 오프맵 기지 (Sicily II 1.4a), 박스 없는 기지는 불가', async () => {
    const { ctx, s } = await load('sicily2-5b');
    let g = structuredClone(s); clearPending(g);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    g = goto(ctx, g, 'mv.move');
    const tpts = g.aircraft.filter((a) => a.side === 'allied' && !a.dead && isTransportAir(a)).slice(0, 4);
    g.airbases.push({ hex: '35.06', side: 'allied', level: 1 });
    for (const t of tpts) { t.base = '35.06'; t.active = true; t.flown = false; t.arrivesTurn = undefined; t.range = Math.max(t.range, 70); t.stepsLost = 0; }
    const inf = g.units.find((u) => u.side === 'allied' && !u.dead && u.kind === 'combat' && u.faces.move.mobility === 'leg' && u.faces.move.ma <= 10 && u.re <= 1)!;
    inf.hex = '35.06'; inf.orientation = 'move'; inf.mode = null; inf.mpSpent = 0; inf.moved = false;
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: tpts.map((t) => t.id), target: 'off:Malta', cargoUnitIds: [inf.id] })).toThrow(/박스가 없음/);
    const g2 = Actions.mission(ctx, g, { type: 'transport', aircraftIds: tpts.map((t) => t.id), target: 'off:Tunisia', cargoUnitIds: [inf.id] });
    expect(g2.units.find((u) => u.id === inf.id)!.hex).toBe('box:Tunisia');
  });
  it('요격 때 목표 헥스의 임무 쪽 활성기도 공중전에 참여 (14.4d)', async () => {
    const { ctx, s } = await load('sicily2-5b');
    let g = structuredClone(s); clearPending(g);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    g = goto(ctx, g, 'mv.move');
    // 추축 전투기 하나만 활성으로 49.16 기지에 (경계 영공 10헥스)
    for (const a of g.aircraft) if (a.side === 'axis') a.active = false;
    const axF = g.aircraft.find((a) => a.side === 'axis' && !a.dead && a.airType === 'F')!;
    axF.base = '49.16'; axF.active = true; axF.arrivesTurn = undefined;
    g.airbases.push({ hex: '47.15', side: 'allied', level: 1 }, { hex: '35.06', side: 'allied', level: 1 });
    const alF = g.aircraft.filter((a) => a.side === 'allied' && !a.dead && a.airType === 'F').slice(0, 2);
    const [mover, extra] = alF as [typeof alF[0], typeof alF[0]];
    mover.base = '35.06'; mover.active = true; mover.flown = false; mover.arrivesTurn = undefined; mover.range = 40;
    extra.base = '47.15'; extra.active = true; extra.arrivesTurn = undefined;
    const g1 = Actions.mission(ctx, g, { type: 'transfer', aircraftIds: [mover.id], target: '47.15' });
    // 14.5: 요격은 방어측 선택 — 방어측이 고를 때까지 멈추고, 그동안 다른 행동은 막힘
    expect(g1.pendingIntercept?.candidates).toEqual([axF.id]);
    expect(() => Actions.mission(ctx, g1, { type: 'transfer', aircraftIds: [extra.id], target: '35.06' })).toThrow(RuleError);
    expect(() => Actions.chooseIntercept(ctx, g1, extra.id)).toThrow(RuleError);
    const g2 = Actions.chooseIntercept(ctx, g1, axF.id);
    expect(g2.pendingIntercept).toBeFalsy();
    expect(g2.log.some((l) => l.includes('요격:'))).toBe(true);
    expect(g2.log.some((l) => l.includes('공중전 참여') && l.includes(extra.name))).toBe(true);
    // 요격 안 함: 공중전 없이 임무 진행
    const g3 = Actions.chooseIntercept(ctx, g1, null);
    expect(g3.log.some((l) => l.includes('요격:'))).toBe(false);
    expect(g3.aircraft.find((a) => a.id === mover.id)!.base).toBe('47.15');
  });
  it('항공 수송 제한: 전투 유닛만(14.9c), 이미 MA 1/2 넘게 움직인 유닛 불가·전후 합쳐 1/2(14.9d), 이번 페이즈에 옮겨 온 SP 불가(14.9d), 하역 한도 넘는 몫의 수송기는 목적지에 비활성(15.0b C)', async () => {
    const { ctx, s } = await load('sicily2-5b');
    let g = structuredClone(s); clearPending(g);
    for (const a of g.aircraft) a.setup = undefined;
    if (g.airActivation) g.airActivation.done = true;
    g.setupPhase = undefined;
    g = goto(ctx, g, 'mv.move');
    const tpts = g.aircraft.filter((a) => a.side === 'allied' && !a.dead && isTransportAir(a)).slice(0, 4);
    g.airbases.push({ hex: '35.06', side: 'allied', level: 1 }, { hex: '40.07', side: 'allied', level: 1 });
    for (const t of tpts) { t.base = '35.06'; t.active = true; t.flown = false; t.arrivesTurn = undefined; t.range = Math.max(t.range, 70); t.stepsLost = 0; }
    const ids = tpts.map((t) => t.id);
    const inf = g.units.find((u) => u.side === 'allied' && !u.dead && u.kind === 'combat' && u.faces.move.mobility === 'leg' && u.faces.move.ma <= 10 && u.re <= 1)!;
    inf.hex = '35.06'; inf.orientation = 'move'; inf.mode = null; inf.moved = false;
    // 이미 MA 1/2 넘게 움직임
    inf.mpSpent = inf.faces.move.ma / 2 + 1;
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: [inf.id] })).toThrow(/14\.9d/);
    inf.mpSpent = 1;
    // 5.10d: 혼란(DG) 유닛은 항공 수송 불가
    inf.mode = 'dg';
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: [inf.id] })).toThrow(/5\.10d/);
    inf.mode = 'strat'; // 5.8d
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: [inf.id] })).toThrow(/5\.8d/);
    inf.mode = 'reserve'; // 5.7e
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: [inf.id] })).toThrow(/5\.7e/);
    inf.mode = null;
    const g2 = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: [inf.id] });
    const u2 = g2.units.find((u) => u.id === inf.id)!;
    expect(u2.hex).toBe('40.07');
    expect(u2.mpSpent).toBeCloseTo(1 + inf.faces.move.ma / 2); // 남은 이동 = 1/2 − 1
    // 비전투 유닛: 트럭은 불가 (14.9c, 13.2e), 노새는 예외로 가능 (13.2e)
    const truck = makeUnit(def('trk', 'allied', 'truck', 18, { kind: 'transport', type: 'truck', name: 'Truck' } as never), '35.06'); truck.orientation = 'move';
    const mule = makeUnit(def('mule', 'allied', 'leg', 4, { kind: 'transport', type: 'mule', name: 'Mule' } as never), '35.06'); mule.orientation = 'move';
    g.units.push(truck, mule);
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: ['trk'] })).toThrow(/전투 유닛/);
    const gm = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoUnitIds: ['mule'] });
    expect(gm.units.find((u) => u.id === 'mule')!.hex).toBe('40.07');
    // 이번 페이즈에 철도로 옮겨 온 SP
    g.dumps.push({ id: 'rail', side: 'allied', hex: '35.06', tokens: 4, movedBy: 'rail' });
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoTokens: 1 })).toThrow(/14\.9d/);
    // 하역 한도: 레벨 1 기지 = 2T. 4T를 나르면 넘는 몫의 수송기가 목적지에 남음
    g.dumps.find((d) => d.id === 'rail')!.movedBy = undefined;
    const cap = tpts.reduce((a, t) => a + (airFaceOf(t).capacityT ?? 0), 0);
    expect(cap).toBeGreaterThanOrEqual(3); // 수송기 용량 합이 하역 한도(2T)를 넘어야 시험이 됨
    const g3 = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ids, target: '40.07', cargoTokens: Math.min(4, Math.floor(cap)) });
    expect(g3.aircraft.some((a) => ids.includes(a.id) && a.base === '40.07' && !a.active)).toBe(true);
    expect(g3.log.some((l) => l.includes('15.0b C'))).toBe(true);
  });
});

describe('기지 활성 항공기 한도 (14.2a: 4 + 레벨)', () => {
  const plane = (id: string, base: string | null, active = true, airType: 'F' | 'T' = 'F') => ({ id, side: 'allied' as const, name: id, airType, range: 30, full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active, base, flown: false, dead: false });
  it('시작 배치: 한도를 넘게 놓으면 거부, 자동 배치는 기지마다 한도까지 나눠 놓음', () => {
    const ctx = ctxOf(synth());
    const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];
    const g0 = mkState([], {
      aircraft: ids.map((id) => ({ ...plane(id, null), setup: 'g' })),
      airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.03', side: 'allied', level: 1 }],
    } as Partial<GameState>);
    g0.setupGroups = { g: { side: 'allied', where: 'sicilyOrToe', label: '어디든' } };
    expect(() => assignSetupBase(ctx, g0, ids, '5.01')).toThrow(RuleError);
    expect(assignSetupBase(ctx, g0, ids.slice(0, 5), '5.01').aircraft.filter((a) => a.base === '5.01').length).toBe(5);
    const g = autoAssignSetup(ctx, g0);
    const n = (b: string) => g.aircraft.filter((a) => a.base === b && a.active).length;
    expect(n('5.01') + n('5.03')).toBe(7);
    expect(Math.max(n('5.01'), n('5.03'))).toBeLessThanOrEqual(5);
  });
  it('기지 레벨이 내려가면 넘친 만큼 비활성 (전투기는 마지막까지)', async () => {
    const { trimActiveAir } = await import('../src/engine/game');
    const s = mkState([], {
      aircraft: [plane('f1', '5.01'), plane('f2', '5.01'), plane('t1', '5.01', true, 'T'), plane('f3', '5.01'), plane('f4', '5.01'), plane('f5', '5.01')],
      airbases: [{ hex: '5.01', side: 'allied', level: 1 }],
    } as Partial<GameState>);
    trimActiveAir(s, '5.01');
    expect(s.aircraft.filter((a) => a.active).length).toBe(5);
    expect(s.aircraft.find((a) => a.id === 't1')!.active).toBe(false);
  });
});

describe('항모 (18.2)', () => {
  const ship = (id: string, side: 'allied' | 'axis', kind: 'carrier' | 'ship', hex: string, extra: Record<string, unknown> = {}) => ({ id, side, name: id, kind, barrage: 6, barrageDamaged: 3, range: 4, flak: 1, protection: 2, slow: false, damaged: false, dg: false, hex, mpSpent: 0, firedGroundTurn: null, firedPhase: false, dead: false, ...extra });
  const plane = (id: string, base: string | null, active = false) => ({ id, side: 'allied' as const, name: id, airType: 'F' as const, range: 10, full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active, base, flown: false, dead: false });
  const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
  // 코어 18.2만 보려고 Sicily II 3.4b 훅(항모 이름 기체만, 손상 정비 0)은 끈다
  const ctxOf = (map: MapData): Ctx => ({ map, rules: { ...SICILY2_RULES, supplySources: () => [], carrierAllows: undefined, carrierRefitLimit: undefined } });
  it('항모 헥스에 내린 기체는 실리고(용량까지), 항모를 따라가고, 침몰하면 같이 죽은 유닛 더미로 (18.2a·c)', async () => {
    const { syncCarrierPlanes } = await import('../src/engine/air');
    const ctx = ctxOf(synth());
    const s0 = mkState([], { ships: [ship('cv', 'allied', 'carrier', '3.03', { capacity: 2 })], aircraft: [plane('p1', null), plane('p2', null), plane('p3', null)] } as Partial<GameState>);
    const s1 = clone(s0);
    for (const a of s1.aircraft) a.base = '3.03';
    syncCarrierPlanes(ctx, s0, s1);
    expect(s1.aircraft.filter((a) => a.carrierId === 'cv').length).toBe(2); // 용량 2
    const s2 = clone(s1); s2.ships[0]!.hex = '3.06';
    syncCarrierPlanes(ctx, s1, s2);
    expect(s2.aircraft.filter((a) => a.carrierId).every((a) => a.base === '3.06')).toBe(true);
    expect(s2.aircraft.find((a) => !a.carrierId)!.base).toBe('3.03'); // 못 실린 기체는 그대로
    const s3 = clone(s2); s3.ships[0]!.dead = true; s3.ships[0]!.hex = null;
    syncCarrierPlanes(ctx, s2, s3);
    expect(s3.aircraft.filter((a) => a.dead).length).toBe(2);
    expect(s3.log.some((l) => l.includes('18.2c'))).toBe(true);
  });
  it('타이틀 제한(carrierAllows)이 막으면 싣지 않고 귀환 후보에서도 뺌', async () => {
    const { syncCarrierPlanes, returnOptions } = await import('../src/engine/air');
    const m = synth();
    const ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, carrierAllows: (_sh, a) => a.id !== 'no' } };
    const s0 = mkState([], { ships: [ship('cv', 'allied', 'carrier', '3.03')], aircraft: [plane('ok', '5.05'), plane('no', '5.05')] } as Partial<GameState>);
    expect(returnOptions(s0, ctx, s0.aircraft[0]!, '3.05')).toContain('3.03');
    expect(returnOptions(s0, ctx, s0.aircraft[1]!, '3.05')).not.toContain('3.03');
    const s1 = clone(s0); for (const a of s1.aircraft) a.base = '3.03';
    syncCarrierPlanes(ctx, s0, s1);
    expect(s1.aircraft.find((a) => a.id === 'ok')!.carrierId).toBe('cv');
    expect(s1.aircraft.find((a) => a.id === 'no')!.carrierId).toBeUndefined();
  });
  it('정비 (18.2b): 보급 없이 전부, 손상 항모는 2기까지', async () => {
    const ctx = ctxOf(synth());
    const planes = [plane('a', '3.03'), plane('b', '3.03'), plane('c', '3.03')].map((p) => ({ ...p, carrierId: 'cv' }));
    let s = mkState([], { ships: [ship('cv', 'allied', 'carrier', '3.03')], aircraft: planes } as Partial<GameState>);
    s = goto(ctx, s, 'refit');
    const ok = Actions.refit(ctx, s, '3.03', ['a', 'b', 'c']);
    expect(ok.aircraft.every((a) => a.active)).toBe(true);
    const dmg = clone(s); dmg.ships[0]!.damaged = true;
    expect(() => Actions.refit(ctx, dmg, '3.03', ['a', 'b', 'c'])).toThrow(RuleError);
    expect(Actions.refit(ctx, dmg, '3.03', ['a', 'b']).aircraft.filter((a) => a.active).length).toBe(2);
  });
  it('함포는 사거리 안에 항모가 아닌 적 수상함이 있으면 항모를 노릴 수 없음 (18.2d)', () => {
    const ctx = ctxOf(synth());
    let s = mkState([], { ships: [ship('gun', 'allied', 'ship', '3.03'), ship('cv', 'axis', 'carrier', '3.06'), ship('dd', 'axis', 'ship', '3.05')] } as Partial<GameState>);
    s = goto(ctx, s, 'mv.barrage');
    expect(() => Actions.naval(ctx, s, ['gun'], '3.06', { shipId: 'cv' })).toThrow(/18\.2d/);
    const far = clone(s); far.ships.find((x) => x.id === 'dd')!.hex = '3.12';
    expect(() => Actions.naval(ctx, far, ['gun'], '3.06', { shipId: 'cv' })).not.toThrow();
  });
  it('함포 대함 사격도 포격 창 기록(lastBarrage: 목표 함선, 주사위 2개)을 남김 — 항공 대함은 남기지 않음', () => {
    const ctx = ctxOf(synth());
    let s = mkState([], { ships: [ship('gun', 'allied', 'ship', '3.03'), ship('cv', 'axis', 'carrier', '3.06')] } as Partial<GameState>);
    s = goto(ctx, s, 'mv.barrage');
    const r = Actions.naval(ctx, s, ['gun'], '3.06', { shipId: 'cv' });
    expect(r.lastBarrage).toMatchObject({ fire: 'naval', target: 'ship', hex: '3.06', firers: ['gun'] });
    expect(r.lastBarrage!.dice.length).toBe(2);
    expect(r.lastBarrage!.effect).toMatch(/^cv: /);
  });
});

describe('임무 미리 판정 (missionPrecheck: 날씨·타이틀 훅)', () => {
  const plane = (id: string, base: string) => ({ id, side: 'allied' as const, name: id, airType: 'F' as const, range: 30, full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active: true, base, flown: false, dead: false });
  it('훅이 막으면 이유, 목표가 없으면 거리 제한은 보지 않음, 훅이 없으면 null', async () => {
    const { missionPrecheck } = await import('../src/engine/air');
    const m = synth();
    const hooked: Ctx = { map: m, rules: { ...SICILY2_RULES, missionBlocked: (_s, x) => (x.type === 'sweep' && x.dist.some((d) => d > 3) ? '멀다' : x.phase === 'reaction' ? '반응 불가' : null) } };
    let s = mkState([], { aircraft: [plane('p', '5.01')] } as Partial<GameState>);
    s = goto(hooked, s, 'mv.move');
    expect(missionPrecheck(s, hooked, 'sweep', ['p'], '5.09')).toBe('멀다');
    expect(missionPrecheck(s, hooked, 'sweep', ['p'], '5.03')).toBeNull();
    expect(missionPrecheck(s, hooked, 'sweep', ['p'], null)).toBeNull();
    expect(missionPrecheck(s, ctxOf(m), 'sweep', ['p'], '5.09')).toBeNull();
  });
});

describe('항공 증원 도착 (13.6·13.6a)', () => {
  const plane = (id: string, base: string, active = true) => ({ id, side: 'allied' as const, name: id, airType: 'F' as const, range: 30, full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active, base, flown: false, dead: false });
  it('적힌 기지가 활성 한도로 차 있으면 자리가 남은 가장 가까운 아군 기지에 활성으로', async () => {
    const { placeArrivals } = await import('../src/engine/reinforce');
    const ctx = ctxOf(synth());
    const full = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => plane(id, '5.01'));
    const s = mkState([], {
      aircraft: [...full, { ...plane('new', '5.01'), arrivesTurn: 1 }],
      airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.03', side: 'allied', level: 1 }],
    } as Partial<GameState>);
    placeArrivals(s, ctx, 'allied', []);
    const a = s.aircraft.find((x) => x.id === 'new')!;
    expect(a.base).toBe('5.03');
    expect(a.active).toBe(true);
  });
});

describe('부대 통합 (13.9)', () => {
  it('(1) 증원 페이즈에 같은 헥스의 같은 카운터 다단계 유닛: 남은 스텝을 더하고 넘친 스텝은 잃음', () => {
    const ctx = ctxOf(synth());
    const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 3, re: 3 }), '5.05'); a.stepsLost = 2;
    const b = makeUnit(def('b', 'allied', 'leg', 4, { steps: 3, re: 3 }), '5.05'); b.stepsLost = 1;
    const c = makeUnit(def('c', 'allied', 'leg', 5, { steps: 3, re: 3 }), '5.05'); c.stepsLost = 1; // 수치가 다름
    const g0 = mkState([a, b, c]);
    expect(() => Actions.consolidate(g0, 'a', 'b')).toThrow(RuleError); // 증원 페이즈 아님
    const g = goto(ctx, g0, 'reinforcement');
    expect(currentStep(g.pos).id).toBe('reinforcement');
    expect(() => Actions.consolidate(g, 'a', 'c')).toThrow(RuleError);
    const g2 = Actions.consolidate(g, 'b', 'a'); // b(손실 1)에 a의 남은 1스텝
    expect(g2.units.find((u) => u.id === 'b')!.stepsLost).toBe(0);
    expect(g2.units.find((u) => u.id === 'a')!.dead).toBe(true);
    const g3 = Actions.consolidate(g, 'a', 'b'); // a(손실 2)에 b의 남은 2스텝
    expect(g3.units.find((u) => u.id === 'a')!.stepsLost).toBe(0);
  });
  it('(4) 같은 기지의 같은 종류·상태 감소 항공기 둘 → 완편 하나 (어느 페이즈든)', () => {
    const p = (id: string, active: boolean, lost: 0 | 1 = 1) => ({ id, side: 'allied' as const, name: id, airType: 'F' as const, range: 30, full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: lost, active, base: '5.01', flown: false, dead: false });
    const g = mkState([], { aircraft: [p('x', true), p('y', true), p('z', false), p('w', true, 0)], airbases: [{ hex: '5.01', side: 'allied', level: 2 }] } as Partial<GameState>);
    expect(() => Actions.consolidateAir(g, 'x', 'z')).toThrow(RuleError); // 상태 다름
    expect(() => Actions.consolidateAir(g, 'x', 'w')).toThrow(RuleError); // 완편
    const g2 = Actions.consolidateAir(g, 'x', 'y');
    expect(g2.aircraft.find((a) => a.id === 'x')!.stepsLost).toBe(0);
    expect(g2.aircraft.find((a) => a.id === 'y')!.dead).toBe(true);
  });
});

describe('예비 모드와 진지 (5.7g)', () => {
  it('이동 단계가 끝날 때 예비 모드 유닛이 진지와 같은 헥스면 넘어갈 수 없음', () => {
    const ctx = ctxOf(synth());
    const u = makeUnit(def('r', 'allied', 'leg', 4), '5.05');
    let g = goto(ctx, mkState([u], { hedgehogs: [{ hex: '5.05', side: 'allied', level: 1 }] } as Partial<GameState>), 'mv.move');
    expect(currentStep(g.pos).id).toBe('mv.move');
    g.units[0]!.mode = 'reserve';
    expect(() => advanceStep(ctx, g)).toThrow(/5\.7g/);
    g.units[0]!.mode = null;
    expect(() => advanceStep(ctx, g)).not.toThrow();
  });
});

describe('어뢰 폭격기 (18.3e)·트럭 재건 (13.5e)', () => {
  it('어뢰 폭격기는 육상 목표 포격 임무에 낄 수 없음', () => {
    const ctx = ctxOf(synth());
    const tb = { id: 'tb', side: 'allied' as const, name: 'Swordfish', airType: 'T' as const, range: 30, full: { airCombat: 0, airCombatParen: true, barrage: 4, torpedo: true }, reduced: { airCombat: 0, airCombatParen: true, barrage: 2, torpedo: true }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08');
    const g = goto(ctx, mkState([e], { aircraft: [tb], airbases: [{ hex: '5.01', side: 'allied', level: 2 }] } as Partial<GameState>), 'mv.barrage');
    expect(currentStep(g.pos).id).toBe('mv.barrage');
    expect(() => Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['tb'], target: '5.08' })).toThrow(/18\.3e/);
  });
  it('수레·노새(MA 10 이하)는 재건 불가, 트럭은 Eq 1', () => {
    const ctx = ctxOf(synth());
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } }, '5.05');
    const truck = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } }, null); truck.dead = true;
    const wagon = makeUnit({ id: 'wg', side: 'allied', name: 'Wagon', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 8, mobility: 'leg' } } }, null); wagon.dead = true;
    let g = goto(ctx, mkState([hq, truck, wagon]), 'reinforcement');
    g.repls.allied = { pax: 0, eq: 1, choice: 0, air: 0 };
    expect(() => Actions.rebuild(ctx, g, 'wg', '5.05')).toThrow(/13\.5e/);
    const g2 = Actions.rebuild(ctx, g, 'tr', '5.05');
    expect(g2.units.find((u) => u.id === 'tr')!.dead).toBe(false);
    expect(g2.repls.allied.eq).toBe(0); // Sicily II는 보충 카운터 없이 받은 수로
  });
});

describe('공수 강하 계획 (14.10b·c)', () => {
  it('정비 페이즈에 2턴 앞서 계획, 지연은 다음 턴으로, 취소하면 없어짐', () => {
    const ctx = ctxOf(synth());
    const para = makeUnit(def('p', 'allied', 'leg', 4, { para: true }), '5.03');
    const leg = makeUnit(def('l', 'allied', 'leg', 4), '5.03');
    const g = goto(ctx, mkState([para, leg]), 'refit');
    expect(currentStep(g.pos).id).toBe('refit');
    const t = g.pos.turn;
    expect(() => Actions.planDrop(g, 'p', '5.06', t + 1)).toThrow(/14\.10b/);
    // 공수 표시가 없는 전투 유닛도 글라이더 강하용으로 계획할 수 있음 (14.10a 예외 — 전투 유닛 공수는 모두 계획 14.10b)
    expect(Actions.planDrop(g, 'l', '5.06', t + 2).dropPlans).toHaveLength(1);
    const trk = makeUnit(def('tk', 'allied', 'truck', 12, { kind: 'transport', points: 1 }), '5.03', 'move');
    expect(() => Actions.planDrop(goto(ctx, mkState([trk]), 'refit'), 'tk', '5.06', t + 2)).toThrow(/14\.10a/);
    const g2 = Actions.planDrop(g, 'p', '5.06', t + 2);
    expect(g2.dropPlans).toEqual([{ unitId: 'p', hex: '5.06', turn: t + 2 }]);
    expect(() => Actions.planDrop(g2, 'p', '5.07', t + 3)).toThrow(RuleError);
    const g3 = Actions.changeDropPlan(g2, 'p', 'delay');
    expect(g3.dropPlans[0]!.turn).toBe(t + 3);
    expect(Actions.changeDropPlan(g3, 'p', 'cancel').dropPlans).toEqual([]);
  });
});

describe('보급 부족 손실은 소유자가 고름 (12.8b)', () => {
  it('보급 부족 유닛이 둘 이상이면 손실 고르기 대기 — 그 헥스의 보급 부족 유닛만 고를 수 있음', () => {
    const ctx = ctxOf(synth({}, [], 16));
    let found: GameState | null = null;
    for (let seed = 1; seed <= 400 && !found; seed++) {
      const g = mkState([makeUnit(def('a', 'allied', 'leg', 4, { steps: 3, re: 3, ar: 1 }), '5.14'), makeUnit(def('b', 'allied', 'leg', 4, { steps: 2, re: 2, ar: 1 }), '5.14')]);
      g.rng.seed = seed;
      for (const u of g.units) u.outOfSupply = true;
      runSupplyPhase(g, ctx, 'allied');
      if (g.pendingLoss) found = g;
    }
    expect(found).toBeTruthy();
    const g = found!;
    expect(g.pendingLoss!.unitIds).toEqual(['a', 'b']);
    expect(g.units.every((u) => u.stepsLost === 0)).toBe(true);
    const ids = Array.from({ length: g.pendingLoss!.n }, (_, i) => (i === 0 ? 'b' : 'a'));
    const g2 = Actions.chooseLoss(ctx, g, ids);
    expect(g2.pendingLoss).toBeNull();
    expect(g2.units.find((u) => u.id === 'b')!.stepsLost).toBe(1);
    expect(g2.log.some((l) => l.includes('12.8b'))).toBe(true);
  });
});

describe('12.7d 확장기지 전환·복귀', () => {
  const t5 = (hex: string) => makeUnit({ id: 't5', side: 'allied', name: 'Truck5', kind: 'transport', points: 5, faces: { move: { strength: 0, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 6 } } } as UnitDef, hex, 'move');
  it('이동 페이즈에 MA 절반을 내고, 보급원에 이어지는 곳에서만 — 다 움직였으면 불가, 복귀도 MA 절반', () => {
    const c0 = ctxOf(synth({}, [], 16), ['5.02']);
    const ctx: Ctx = { ...c0, rules: { ...c0.rules, noExtenders: false } }; // Sicily II에는 확장기지 카운터가 없음 — 코어 규칙만 시험
    let s = goto(ctx, mkState([t5('5.06')]), 'mv.move');
    expect(() => Actions.makeExtender(ctx, goto(ctx, mkState([t5('5.06')]), 'cb.combat'), 't5')).toThrow(/이동 페이즈/);
    const tired = structuredClone(s); tired.units[0]!.mpSpent = 7;
    expect(() => Actions.makeExtender(ctx, tired, 't5')).toThrow(/절반/);
    const far = goto(ctx, mkState([t5('5.15')]), 'mv.move');
    expect(() => Actions.makeExtender(ctx, far, 't5')).toThrow(/연결할 수 없음/);
    s = Actions.makeExtender(ctx, s, 't5');
    expect(s.units[0]!.kind).toBe('extender');
    expect(s.units[0]!.mpSpent).toBe(6);
    s = Actions.collapseExtender(s, 't5');
    expect(s.units[0]!.kind).toBe('transport');
    expect(s.units[0]!.mpSpent).toBe(12);
  });
  it('5포인트보다 많으면 5포인트만 확장기지, 남은 포인트는 수송 유닛으로', () => {
    const c0 = ctxOf(synth({}, [], 16), ['5.02']);
    const ctx: Ctx = { ...c0, rules: { ...c0.rules, noExtenders: false } };
    const big = t5('5.06'); big.points = 7;
    let s = goto(ctx, mkState([big]), 'mv.move');
    s = Actions.makeExtender(ctx, s, 't5');
    expect(s.units.find((u) => u.id === 't5')).toMatchObject({ kind: 'extender', points: 5 });
    const rest = s.units.find((u) => u.id !== 't5')!;
    expect(rest).toMatchObject({ kind: 'transport', points: 2, hex: '5.06', mpSpent: 0 });
  });
});

describe('13.2c 수송 포인트 나누기·합치기', () => {
  const tr = (id: string, pts: number, hex = '5.05', organic = false) => makeUnit({ id, side: 'allied', name: id, kind: 'transport', points: pts, organic, formation: organic ? 'X' : undefined, faces: { move: { strength: 0, attackCapable: false, ma: 18, mobility: 'truck' } } } as UnitDef, hex, 'move');
  it('이동 페이즈에 MP 없이 나누고 합침 — 짐은 남는 쪽·합친 쪽으로, 다른 종류·다른 헥스는 거부', () => {
    const ctx = ctxOf(synth());
    let s = goto(ctx, mkState([tr('a', 3), tr('b', 1), tr('o', 1, '5.05', true), tr('far', 1, '6.06')], { dumps: [{ id: 'd', side: 'allied', hex: null, tokens: 6, onUnitId: 'a' } as never] }), 'mv.move');
    expect(() => Actions.splitTransport(ctx, s, 'a', 2.5)).toThrow(/하역/); // 남는 0.5포인트에 짐 6T가 안 들어감
    s = Actions.splitTransport(ctx, s, 'a', 1);
    const a = s.units.find((u) => u.id === 'a')!, part = s.units.find((u) => u.id.startsWith('a_s'))!;
    expect(a.points).toBe(2); expect(part.points).toBe(1); expect(a.mpSpent).toBe(0);
    expect(s.dumps.find((d) => d.id === 'd')!.onUnitId).toBe('a');
    expect(() => Actions.combineTransports(ctx, s, ['a', 'o'])).toThrow(/다른 종류/);
    expect(() => Actions.combineTransports(ctx, s, ['a', 'far'])).toThrow(/같은 헥스/);
    s = Actions.combineTransports(ctx, s, ['b', part.id, 'a']);
    const b = s.units.find((u) => u.id === 'b')!;
    expect(b.points).toBe(4);
    expect(s.units.some((u) => u.id === 'a' || u.id === part.id)).toBe(false);
    expect(s.dumps.find((d) => d.id === 'd')!.onUnitId).toBe('b');
    expect(() => Actions.splitTransport(ctx, goto(ctx, s, 'cb.combat'), 'b', 1)).toThrow(/이동 페이즈/);
  });
});

describe('13.8d 공사 반경: 도보 경로로 2헥스 (바다·금지 지형은 못 건넘)', () => {
  it('사이가 바다로 막히면 직선 2헥스라도 공사 불가, 육지로 이어지면 가능', () => {
    const base = synth();
    const mid = base.neighbors('5.05').filter((n) => base.neighbors('5.07').includes(n));
    expect(mid.length).toBeGreaterThan(0);
    const sea = synth(Object.fromEntries(mid.map((h) => [h, ['sea' as TerrainKey]])));
    const s = mkState([]);
    expect(engineerReaches(s, ctxOf(base), '5.05', '5.07')).toBe(true);
    expect(engineerReaches(s, ctxOf(sea), '5.05', '5.07')).toBe(false);
    expect(engineerReaches(s, ctxOf(base), '5.05', '5.08')).toBe(false); // 3헥스
  });
});

describe('9.14h 항구 노획: 항구가 여럿인 헥스(ports)도 적 항구로 봄', () => {
  it('적 소유 항구 헥스에 들어가면 노획 판정 대상', () => {
    const m = synth();
    (m.hex('5.06')!.features as Record<string, unknown>).ports = [{ name: 'A', capacity: '1SP' }, { name: 'B', capacity: '1T' }];
    const s = mkState([]);
    s.ports['5.06'] = { owner: 'axis', hits: 0, usedT: 0 };
    expect(enemyNonCombatAt(s, m, '5.06', 'allied')).toBe(true);
    expect(enemyNonCombatAt(s, m, '5.06', 'axis')).toBe(false);
  });
});

describe('포격 손실은 목표 쪽이 고름 (10.0a)', () => {
  it('유닛이 둘 이상이면 손실 고르기 대기 — 그동안 다른 행동은 막히고, 고른 유닛이 스텝을 잃음 (같은 유닛 두 번도 가능)', () => {
    const ctx = ctxOf(synth({}, [], 12));
    let found: GameState | null = null;
    for (let seed = 1; seed <= 300 && !found; seed++) {
      const g = mkState([makeUnit(def('a', 'axis', 'leg', 4, { steps: 3, re: 3 }), '5.06'), makeUnit(def('b', 'axis', 'leg', 4, { steps: 2, re: 2 }), '5.06')]);
      g.rng.seed = seed;
      resolveUnitBarrage(g, ctx.map, '5.06', 'axis', 40, { fireType: 'artillery', spotted: true });
      if (g.pendingLoss && g.pendingLoss.n >= 2) found = g;
    }
    expect(found).toBeTruthy();
    const g = found!;
    expect(g.units.every((u) => u.stepsLost === 0)).toBe(true); // 아직 안 뗌
    expect(() => applyCommand(ctx, g, cmd('next'))).toThrow(/10\.0a/);
    expect(() => Actions.chooseLoss(ctx, g, ['a'])).toThrow(RuleError); // 손실 수만큼
    // 옛 기록 리플레이: 손실 고르기 명령이 없으면 예전 자동 규칙으로 적용하고 다음 명령으로
    const old = structuredClone(g);
    autoResolveLosses(old);
    expect(old.pendingLoss).toBeNull();
    expect(old.units.reduce((x, u) => x + u.stepsLost + (u.dead ? 0 : 0), 0) + old.units.filter((u) => u.dead).length).toBeGreaterThan(0);
    const ids = Array.from({ length: g.pendingLoss!.n }, () => 'a');
    const g2 = Actions.chooseLoss(ctx, g, ids);
    expect(g2.pendingLoss).toBeNull();
    expect(g2.units.find((u) => u.id === 'a')!.stepsLost).toBe(ids.length);
    expect(g2.units.find((u) => u.id === 'b')!.stepsLost).toBe(0);
  });
});

describe('공수 강하 결과 (14.10d·12.6h)', () => {
  it('적 비전투 유닛만 있는 헥스에 내리면 9.14 노획, 내린 턴에는 일반 보급 추적이 필요 없음', () => {
    const ctx = ctxOf(synth({}, [], 16));
    let landed: GameState | null = null;
    for (let seed = 1; seed <= 40 && !landed; seed++) {
      const g = mkState([makeUnit(def('p', 'allied', 'leg', 4, { para: true }), null)], { dumps: [{ id: 'ed', side: 'axis', hex: '5.14', tokens: 4 }] });
      g.rng.seed = seed;
      const u = g.units[0]!;
      dropUnitsAt(g, ctx, 'allied', '5.14', [u], () => false);
      if (!u.dead) landed = g;
    }
    expect(landed).toBeTruthy();
    const g = landed!;
    expect(g.units[0]!.hex).toBe('5.14');
    expect(g.units[0]!.moved).toBe(true);
    expect(g.dumps.find((d) => d.id === 'ed')?.tokens ?? 0).toBe(0); // 9.14b: 적 저장소는 노획·파괴
    expect(g.log.some((l) => l.includes('9.14b'))).toBe(true);
    // 12.6h: 보급원에서 먼 헥스지만 이번 턴에 내렸으니 보급 부족이 아님
    expect(inTraceSupply(g, ctx, g.units[0]!)).toBe(false);
    runSupplyPhase(g, ctx, 'allied');
    expect(g.units[0]!.outOfSupply).toBe(false);
    expect(g.log.some((l) => l.includes('12.6h'))).toBe(true);
    // 다음 턴에는 면제 없음 (노획한 보급은 치워 먹고 버티기 12.6c도 없게)
    g.pos.turn += 1; g.dumps = [];
    runSupplyPhase(g, ctx, 'allied');
    expect(g.units[0]!.outOfSupply).toBe(true);
  });
});

describe('트럭 재건은 적의 행동으로 잃은 것만 (13.5e)', () => {
  it('소유자가 없앤 트럭은 재건 불가', () => {
    const ctx = ctxOf(synth());
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } }, '5.05');
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } }, '5.05');
    let g = goto(ctx, mkState([hq, tr]), 'reinforcement');
    g = eliminateUnit(g, 'tr');
    g.repls.allied = { pax: 0, eq: 1, choice: 0, air: 0 };
    expect(() => Actions.rebuild(ctx, g, 'tr', '5.05')).toThrow(/13\.5e/);
  });
  it('소유자가 없앤 트럭에 실린 보급도 함께 사라짐 (전투 손실과 같음)', () => {
    const ctx = ctxOf(synth());
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } }, '5.05');
    let g = goto(ctx, mkState([tr], { dumps: [{ id: 'cargo', side: 'allied', hex: null, onUnitId: 'tr', tokens: 3 } as GameState['dumps'][number]] }), 'reinforcement');
    g = eliminateUnit(g, 'tr');
    expect(g.dumps.find((d) => d.id === 'cargo')?.tokens ?? 0).toBe(0);
    expect(g.log.at(-1)).toMatch(/실린 보급 3T도 잃음/);
  });
  it('명령으로 죽은 유닛 더미에 들어가면 그때(턴·페이즈)가 적히고, 원래 상태는 그대로', () => {
    const ctx = ctxOf(synth());
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } }, '5.05');
    const g0 = goto(ctx, mkState([tr]), 'reinforcement');
    const g = applyCommand(ctx, g0, cmd('eliminateUnit', 'tr'));
    const u = g.units.find((x) => x.id === 'tr')!;
    expect(u.deadAt).toEqual({ turn: g0.pos.turn, side: phasingSide(g0.pos), phase: '증원 페이즈' });
    expect(g0.units.find((x) => x.id === 'tr')!.deadAt).toBeUndefined();
  });
});

describe('편제 교환 (13.9 2·3)', () => {
  it('다른 편제의 죽은 같은 유닛이 자리·손실을 이어받고, 원래 유닛은 죽은 유닛 더미로', () => {
    const ctx = ctxOf(synth());
    const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 2, re: 2, formation: '1 Div' }), '5.05'); a.stepsLost = 1;
    const b = makeUnit(def('b', 'allied', 'leg', 4, { steps: 2, re: 2, formation: '3 Div' }), null); b.dead = true;
    const c = makeUnit(def('c', 'allied', 'leg', 4, { steps: 2, re: 2, formation: '1 Div' }), null); c.dead = true; // 같은 편제
    const ind = makeUnit(def('i', 'allied', 'leg', 4, { steps: 2, re: 2 }), null); ind.dead = true; // 독립
    const g = goto(ctx, mkState([a, b, c, ind]), 'reinforcement');
    expect(() => Actions.swapFormation(g, 'a', 'c')).toThrow(RuleError);
    expect(() => Actions.swapFormation(g, 'a', 'i')).toThrow(/13\.9 3/);
    const g2 = Actions.swapFormation(g, 'a', 'b');
    const nb = g2.units.find((u) => u.id === 'b')!, na = g2.units.find((u) => u.id === 'a')!;
    expect(nb.dead).toBe(false); expect(nb.hex).toBe('5.05'); expect(nb.stepsLost).toBe(1);
    expect(na.dead).toBe(true); expect(na.hex).toBe(null);
  });
});

describe('Sicily II 1.6a 편제 트럭 되살리기 (13.9 3)', () => {
  it('6T 편제 트럭은 같은 헥스의 트럭 2포인트(8T)를 없애고 되살리며, 실린 보급은 새 트럭으로', () => {
    const ctx = ctxOf(synth());
    const tr = (id: string, pts: number, extra: Partial<UnitDef> = {}) => { const u = makeUnit(def(id, 'allied', 'truck', 12, { kind: 'transport', points: pts, ...extra }), '5.05', 'move'); return u; };
    const reg = tr('reg', 3);
    const org = tr('org6', 1.5, { organic: true, formation: '2.Arm' }); org.dead = true; org.hex = null;
    const g0 = goto(ctx, mkState([reg, org]), 'reinforcement');
    g0.dumps.push({ id: 'D1', side: 'allied', hex: null, tokens: 12, onUnitId: 'reg' }); // 3포인트 가득
    const acts = SICILY2_RULES.hexActions!(g0, ctx.map, '5.05');
    expect(acts.map((a) => a.id)).toContain('organicTruck:org6');
    expect(acts[0]!.disabled).toBeUndefined();
    const g = applyCommand(ctx, g0, cmd('hexAction', 'organicTruck:org6', '5.05'));
    const nOrg = g.units.find((u) => u.id === 'org6')!, nReg = g.units.find((u) => u.id === 'reg')!;
    expect(nOrg.dead).toBe(false); expect(nOrg.hex).toBe('5.05');
    expect(nReg.points).toBe(1); // 2포인트 제거
    const onNew = g.dumps.filter((d) => d.onUnitId === 'org6').reduce((a, d) => a + d.tokens, 0);
    const onReg = g.dumps.filter((d) => d.onUnitId === 'reg').reduce((a, d) => a + d.tokens, 0);
    const ground = g.dumps.filter((d) => d.hex === '5.05').reduce((a, d) => a + d.tokens, 0);
    expect([onReg, onNew, ground]).toEqual([4, 6, 2]); // 남은 트럭 4T, 새 트럭 6T, 나머지 2T는 헥스에
  });
  it('트럭이 모자라면 버튼이 꺼지고, 증원 페이즈가 아니면 버튼이 없음', () => {
    const ctx = ctxOf(synth());
    const reg = makeUnit(def('reg', 'allied', 'truck', 12, { kind: 'transport', points: 1 }), '5.05', 'move');
    const org = makeUnit(def('org6', 'allied', 'truck', 12, { kind: 'transport', points: 1.5, organic: true, formation: '2.Arm' }), null, 'move'); org.dead = true;
    const s0 = mkState([reg, org]);
    expect(SICILY2_RULES.hexActions!(s0, ctx.map, '5.05')).toHaveLength(0);
    const g = goto(ctx, s0, 'reinforcement');
    expect(SICILY2_RULES.hexActions!(g, ctx.map, '5.05')[0]!.disabled).toMatch(/1\.6a/);
    expect(() => applyCommand(ctx, g, cmd('hexAction', 'organicTruck:org6', '5.05'))).toThrow(/1\.6a/);
  });
});

describe('공중전 전 자발적 이탈 (14.3d A)', () => {
  it('기지의 방어측 활성기가 둘 이상이면 멈추고, 방어측이 남길 항공기를 고름 (뺀 것은 비활성)', () => {
    const ctx = ctxOf(synth());
    const f = (id: string, side: 'allied' | 'axis', base: string, ac: number) => ({ id, side, name: id, airType: 'F' as const, range: 30, full: { airCombat: ac, airCombatParen: false, barrage: 1 }, reduced: { airCombat: 1, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active: true, base, flown: false, dead: false });
    const g0 = mkState([], {
      aircraft: [f('m', 'allied', '5.01', 3), f('d1', 'axis', '5.06', 4), f('d2', 'axis', '5.06', 2)],
      airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.06', side: 'axis', level: 1 }],
    } as Partial<GameState>);
    const g = goto(ctx, g0, 'mv.move');
    expect(currentStep(g.pos).id).toBe('mv.move');
    const g1 = Actions.mission(ctx, g, { type: 'sweep', aircraftIds: ['m'], target: '5.06' });
    expect(g1.pendingIntercept?.stage).toBe('base');
    expect(() => Actions.chooseBaseDefense(ctx, g1, [])).toThrow(/14\.3d/);
    expect(() => Actions.chooseIntercept(ctx, g1, null)).toThrow(RuleError);
    let g2 = Actions.chooseBaseDefense(ctx, g1, ['d1']);
    // 1대 1이어도 공중전 창에서 양쪽이 기체를 직접 내보냄 (자동으로 굴리지 않음)
    expect(g2.airCombat).toBeTruthy();
    expect(g2.log.some((l) => l.includes('공중전:'))).toBe(false);
    g2 = Actions.airPick(ctx, g2, 'm');
    g2 = Actions.airPick(ctx, g2, 'd1');
    // 공중전 뒤 살아남은 임무기가 있으면 임무측이 계속할지 정함 (14.3d C)
    expect(!g2.pendingIntercept || g2.pendingIntercept.stage === 'abort').toBe(true);
    expect(g2.aircraft.find((a) => a.id === 'd2')!.active).toBe(false);
    expect(g2.log.some((l) => l.includes('자발적 이탈') && l.includes('d2'))).toBe(true);
    expect(g2.log.some((l) => l.includes('공중전:'))).toBe(true);
  });
});

describe('공중전 라운드마다 고르기 (14.3e)', () => {
  it('공격측이 괄호 없는 기체, 방어측이 아무 기체를 고르고, 남은 것은 자동으로 끝낼 수 있음', async () => {
    const { airCombatWaiting } = await import('../src/engine/air');
    const ctx = ctxOf(synth());
    const f = (id: string, side: 'allied' | 'axis', base: string, ac: number, paren = false) => ({ id, side, name: id, airType: 'F' as const, range: 30, full: { airCombat: ac, airCombatParen: paren, barrage: 1 }, reduced: { airCombat: 1, airCombatParen: paren, barrage: 1 }, stepsLost: 0 as const, active: true, base, flown: false, dead: false });
    const g0 = mkState([], {
      aircraft: [f('m1', 'allied', '5.01', 4), f('m2', 'allied', '5.01', 3), f('m3', 'allied', '5.01', 1, true), f('d1', 'axis', '5.06', 4), f('d2', 'axis', '5.06', 2)],
      airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.06', side: 'axis', level: 1 }],
    } as Partial<GameState>);
    const g = goto(ctx, g0, 'mv.move');
    let s = Actions.mission(ctx, g, { type: 'sweep', aircraftIds: ['m1', 'm2', 'm3'], target: '5.06' });
    s = Actions.chooseBaseDefense(ctx, s, ['d1', 'd2']);
    expect(s.pendingIntercept).toMatchObject({ stage: 'abort', abort: { when: 'before' } }); // 임무측도 공중전 전에 뺄 기체를 고름 (14.3d A)
    s = Actions.chooseMissionAbort(ctx, s, ['m1', 'm2', 'm3']);
    let w = airCombatWaiting(s)!;
    expect(w).toMatchObject({ side: 'allied', role: 'atk' });
    expect(w.candidates.map((a) => a.id)).toEqual(['m1', 'm2']); // 괄호 수치 m3는 공격에 못 나섬
    expect(() => Actions.airPick(ctx, s, 'm3')).toThrow(/14\.3a/);
    expect(() => Actions.advance?.(ctx, s, {} as never)).toThrow();
    s = Actions.airPick(ctx, s, 'm2');
    w = airCombatWaiting(s)!;
    expect(w).toMatchObject({ side: 'axis', role: 'def' });
    s = Actions.airPick(ctx, s, 'd2');
    expect(s.airCombat?.rounds[0]).toMatchObject({ a: 'm2', d: 'd2', aSide: 'allied' });
    s = Actions.airAuto(ctx, s, 'allied');
    if (s.airCombat) s = Actions.airAuto(ctx, s, 'axis');
    expect(s.airCombat).toBeFalsy();
    expect(s.lastAirCombat?.rounds.length).toBeGreaterThan(0);
  });
});

describe('귀환 기지 고르기 (14.1c)', () => {
  it('임무 뒤 돌아갈 곳이 둘 이상이면 멈추고, 항속 안의 아군 기지 아무 곳으로', () => {
    const ctx = ctxOf(synth());
    const b = { id: 'b', side: 'allied' as const, name: 'bomber', airType: 'T' as const, range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 6 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 3 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08');
    const g = goto(ctx, mkState([e], { aircraft: [b], airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.03', side: 'allied', level: 1 }] } as Partial<GameState>), 'mv.barrage');
    const g1 = Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08' });
    expect(g1.pendingReturn?.ids).toEqual(['b']);
    expect(g1.aircraft[0]!.base).toBe('5.01'); // 기본 = 원래 기지
    expect(() => advanceStep(ctx, g1)).toThrow(/14\.1c/);
    expect(() => Actions.chooseReturn(ctx, g1, { b: '9.09' })).toThrow(/14\.1c/);
    const g2 = Actions.chooseReturn(ctx, g1, { b: '5.03' });
    expect(g2.pendingReturn).toBeFalsy();
    expect(g2.aircraft[0]).toMatchObject({ base: '5.03', active: false });
  });
});

describe('6.1g: 다른 유닛이 움직이기 시작하면 앞 유닛 이동 끝', () => {
  it('MP가 남아도 다른 스택이 움직이면 앞 스택은 이동 완료, 떨어져 나간 유닛도 끝', () => {
    const m = synth();
    const ctx = ctxOf(m, ['2.02']);
    const a = makeUnit(def('a', 'allied', 'leg', 6), '2.02');
    const b = makeUnit(def('b', 'allied', 'leg', 6), '2.02');
    const c = makeUnit(def('c', 'allied', 'leg', 6), '8.08');
    let s = mkState([a, b, c]);
    s = goto(ctx, s, 'mv.move');
    s = applyCommand(ctx, s, cmd('moveUnits', ['a', 'b'], '2.03'));
    expect(s.activeIds).toEqual(['a', 'b']);
    s = applyCommand(ctx, s, cmd('moveUnits', ['a'], '2.04')); // b는 떨어져 나감
    expect(s.units.find((u) => u.id === 'b')!.moved).toBe(true);
    expect(s.units.find((u) => u.id === 'a')!.moved).toBe(false);
    s = applyCommand(ctx, s, cmd('moveUnits', ['c'], '8.07'));
    expect(s.units.find((u) => u.id === 'a')!.moved).toBe(true);
    expect(() => applyCommand(ctx, s, cmd('moveUnits', ['a'], '2.05'))).toThrow();
  });
});

describe('포격 보급원 지정 (10.1b)', () => {
  const mk = () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.08']);
    const art = makeUnit({ id: 'art', side: 'allied', name: 'art', kind: 'artillery', range: 3, faces: { combat: { strength: 1, attackCapable: false, ma: 6, mobility: 'truck', barrage: 20 }, move: { strength: 1, attackCapable: false, ma: 10, mobility: 'truck', barrage: 10 } } }, '5.05');
    const spot = makeUnit(def('spot', 'allied', 'leg', 4), '5.07');
    const tgt = makeUnit(def('tgt', 'axis', 'leg', 4), '5.08');
    const s = mkState([art, spot, tgt], { dumps: [{ id: 'big', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'small', side: 'allied', hex: '5.05', tokens: 4 }] });
    return { ctx, s: goto(ctx, s, 'cb.barrage') };
  };
  it('지정한 저장소에서 내고, 합이 틀리거나 두 저장소에 나누면(직접 보급) 거부', () => {
    const { ctx, s } = mk();
    const g = Actions.artillery(ctx, s, ['art'], '5.08', 'units', { big: 3 });
    expect(g.dumps.find((d) => d.id === 'big')!.tokens).toBe(5);
    expect(g.dumps.find((d) => d.id === 'small')!.tokens).toBe(4);
    expect(() => Actions.artillery(ctx, s, ['art'], '5.08', 'units', { big: 2 })).toThrow(RuleError);
    expect(() => Actions.artillery(ctx, s, ['art'], '5.08', 'units', { big: 2, small: 1 })).toThrow(/10\.1b/);
  });
  it('기본 지정은 자동 지불과 같은 저장소', () => {
    const { ctx, s } = mk();
    const plan = defaultBarragePlan(s, ctx, [s.units[0]!], 3)!;
    const auto = Actions.artillery(ctx, s, ['art'], '5.08');
    const id = Object.keys(plan)[0]!;
    expect(auto.dumps.find((d) => d.id === id)!.tokens).toBe(s.dumps.find((d) => d.id === id)!.tokens - 3);
  });
});

describe('연료를 고른 저장소에서 (12.5c C)', () => {
  it('모든 유닛이 닿는 저장소 하나에서 유닛마다 1T, 그 뒤 이동은 연료를 다시 내지 않음', () => {
    const m = synth();
    const ctx = ctxOf(m, ['2.02']);
    const a = makeUnit(def('a', 'allied', 'track', 6), '2.02');
    const b = makeUnit(def('b', 'allied', 'track', 6), '2.02');
    let s = mkState([a, b], { dumps: [{ id: 'small', side: 'allied', hex: '2.02', tokens: 2 }, { id: 'big', side: 'allied', hex: '2.02', tokens: 8 }] });
    s = goto(ctx, s, 'mv.move');
    s = applyCommand(ctx, s, cmd('fuelUnits', ['a', 'b'], 'big'));
    expect(s.dumps.find((d) => d.id === 'big')!.tokens).toBe(6);
    expect(s.dumps.find((d) => d.id === 'small')!.tokens).toBe(2);
    s = applyCommand(ctx, s, cmd('moveUnits', ['a', 'b'], '2.03'));
    expect(s.dumps.reduce((x, d) => x + d.tokens, 0)).toBe(8);
    expect(() => applyCommand(ctx, goto(ctx, mkState([makeUnit(def('c', 'allied', 'track', 6), '2.02')], { dumps: [{ id: 'far', side: 'allied', hex: '9.09', tokens: 4 }] }), 'mv.move'), cmd('fuelUnits', ['c'], 'far'))).toThrow(/닿지 않음/);
  });
  it('움직일 때 자동으로 내는 1T도 기록에 낸 저장소가 나옴 (작은 저장소부터)', () => {
    const ctx = ctxOf(synth(), ['2.02']);
    let s = mkState([makeUnit(def('a', 'allied', 'track', 6), '2.02')], { dumps: [{ id: 'small', side: 'allied', hex: '2.03', tokens: 2 }, { id: 'big', side: 'allied', hex: '2.02', tokens: 8 }] });
    s = goto(ctx, s, 'mv.move');
    s = applyCommand(ctx, s, cmd('moveUnits', ['a'], '3.03'));
    expect(s.dumps.find((d) => d.id === 'small')!.tokens).toBe(1);
    expect(s.log.some((l) => /연료 1T — 2\.03 \(단일 유닛, 12\.5c C\)/.test(l))).toBe(true);
  });
});

describe('4.7d: 한 페이즈에 수송 수단 하나', () => {
  it('철도·해상·페리·항공 중 하나를 쓰면 같은 페이즈에 다른 수송은 막히고, 페이즈가 바뀌면 풀림', () => {
    const m = synth();
    const ctx = ctxOf(m, ['2.02']);
    let s = mkState([makeUnit(def('a', 'allied', 'leg', 6), '2.02')]);
    s = goto(ctx, s, 'mv.move');
    expect(landedTransportBlock(s.units[0]!)).toBeNull();
    s.units[0]!.transportUsed = 'sea';
    expect(landedTransportBlock(s.units[0]!)).toMatch(/해상 수송.*4\.7d/);
    expect(() => Actions.rail(ctx, s, ['a'], 0, '2.02', '2.03')).toThrow(/4\.7d/);
    s = goto(ctx, s, 'cb.barrage');
    expect(s.units[0]!.transportUsed).toBeUndefined();
  });
});

describe('돌파 마커는 공격 가능 유닛만 (9.13)', () => {
  it('같은 공격의 공격 불가 유닛은 AR이 넘어도 돌파 마커를 받지 않음', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const a = makeUnit(def('a', 'allied', 'leg', 4, { ar: 4 }), '5.05'); a.orientation = 'combat';
    const h = makeUnit(def('h', 'allied', 'leg', 4, { ar: 4 }), '5.05'); h.orientation = 'combat';
    h.faces = { ...h.faces, combat: { ...h.faces.combat!, attackCapable: false } };
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
    let s = mkState([a, h, d]);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '5.06', attackerIds: ['a', 'h'], defenderIds: ['d'], enemyHexesAtStart: ['5.06'], attackHexes: ['5.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 0, exploit: 3 }, defender: { loss: 0, option: 0 }, text: 'Ae3 D' }, stage: 'attacker', attackerRetreated: false, suppliedAttackers: ['a', 'h'], exploitEligible: true, summary: [] };
    s = Actions.attackerChoice(ctx, s, {});
    expect(s.units.find((u) => u.id === 'a')!.mode).toBe('exploit');
    expect(s.units.find((u) => u.id === 'h')!.mode).toBeNull();
  });
});

describe('노획 (9.14b·d)', () => {
  it('한 헥스의 저장소 여럿은 합쳐서 한 번 굴림', () => {
    const m = synth();
    const ctx = ctxOf(m, ['2.02']);
    const s = mkState([makeUnit(def('a', 'allied', 'leg', 4), '5.04')], { dumps: [{ id: 'd1', side: 'axis', hex: '5.05', tokens: 4 }, { id: 'd2', side: 'axis', hex: '5.05', tokens: 8 }] });
    const n0 = s.log.length;
    specializedCombat(s, ctx, '5.05', 'allied', false);
    expect(s.log.slice(n0).filter((l) => l.includes('보급 저장소 노획')).length).toBe(1);
    expect(s.dumps.filter((d) => d.side === 'axis').reduce((x, d) => x + d.tokens, 0)).toBe(0);
    expect(s.dumps.filter((d) => d.side === 'allied').length).toBeLessThanOrEqual(1);
  });
  it('확장기지는 노획표 없이 보급 범위 안 일반 보급 헥스로 옮겨 수송 포인트로, 옮길 곳이 없으면 그 자리에서 노획 판정', () => {
    const m = synth();
    const ex = () => makeUnit({ id: 'ex', side: 'axis', name: 'Ext', kind: 'extender', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck', throwRange: 5 } } }, '5.05');
    // 보급원 5.08이 확장기지 범위 안 → 옮겨 감
    let ctx = ctxOf(m, ['5.08']);
    let s = mkState([ex(), makeUnit(def('a', 'allied', 'leg', 4), '5.04')]);
    specializedCombat(s, ctx, '5.05', 'allied', false);
    // 옮길 곳이 여럿이면 소유자가 고름 (9.14d) — 그동안 노획 판정에서 빠짐
    expect(s.pendingDisplace?.kind).toBe('extender');
    expect(s.units.find((u) => u.id === 'ex')!.hex).toBe('5.05');
    const to = s.pendingDisplace!.targets[s.pendingDisplace!.targets.length - 1]!;
    chooseDisplace(s, to);
    let e = s.units.find((u) => u.id === 'ex')!;
    expect(e.kind).toBe('transport');
    expect(e.hex).toBe(to);
    expect(e.side).toBe('axis');
    // 보급원 없음 → 그 자리에서 뒤집고 노획 판정
    ctx = ctxOf(m, []);
    s = mkState([ex(), makeUnit(def('a', 'allied', 'leg', 4), '5.04')]);
    specializedCombat(s, ctx, '5.05', 'allied', false);
    e = s.units.find((u) => u.id === 'ex')!;
    expect(e.kind).toBe('transport');
    expect(s.log.some((l) => l.includes('그 자리에서 뒤집고'))).toBe(true);
  });
});

describe('항공 기지 노획 (9.14f)', () => {
  it('살아남은 항공기는 지도 기지가 없어도 항속 2배 안의 아군 항모로 옮겨 비활성', () => {
    const m = synth();
    const ctx = ctxOf(m, ['2.02']);
    const s = mkState([makeUnit(def('a', 'allied', 'leg', 4), '5.04')], {
      airbases: [{ hex: '5.05', side: 'axis', level: 1 }],
      ships: [{ id: 'cv', side: 'axis', name: 'Formidable', kind: 'carrier', hex: '5.09', barrage: 1, barrageDamaged: 1, range: 1, dead: false, damaged: false } as never],
      aircraft: [{ id: 'f', side: 'axis', name: 'CW CV-F Fighter', airType: 'F', range: 3, full: { airCombat: 3, airCombatParen: false, barrage: 1 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0, active: true, base: '5.05', flown: false, dead: false }],
    });
    specializedCombat(s, ctx, '5.05', 'allied', false);
    const f = s.aircraft[0]!;
    expect(f.dead).toBe(false); // 한 번 굴림의 결과는 감소 또는 없음 — 옮길 곳이 있으면 살아남음
    expect(f.base).toBe('5.09');
    expect(f.active).toBe(false);
    expect(s.airbases[0]!.side).toBe('allied');
  });
  it('옮길 기지가 둘 이상이면 소유자가 고름 — 항모 대신 다른 지도 기지로', () => {
    const m = synth();
    const ctx = ctxOf(m, ['2.02']);
    const s = mkState([makeUnit(def('a', 'allied', 'leg', 4), '5.04')], {
      airbases: [{ hex: '5.05', side: 'axis', level: 1 }, { hex: '7.07', side: 'axis', level: 1 }],
      ships: [{ id: 'cv', side: 'axis', name: 'Formidable', kind: 'carrier', hex: '5.09', barrage: 1, barrageDamaged: 1, range: 1, dead: false, damaged: false } as never],
      aircraft: [{ id: 'f', side: 'axis', name: 'CW CV-F Fighter', airType: 'F', range: 3, full: { airCombat: 3, airCombatParen: false, barrage: 1 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0, active: true, base: '5.05', flown: false, dead: false }],
    });
    specializedCombat(s, ctx, '5.05', 'allied', false);
    expect(s.pendingDisplace?.kind).toBe('aircraft');
    expect([...s.pendingDisplace!.targets].sort()).toEqual(['5.09', '7.07']);
    expect(s.aircraft[0]!.active).toBe(false);
    chooseDisplace(s, '7.07');
    expect(s.aircraft[0]!.base).toBe('7.07');
    expect(s.pendingDisplace).toBeNull();
  });
});

describe('철도 수송량: 복선 1/2·항공 저지 2배는 실제 경로로 (13.3a, 14.8b)', () => {
  const line = (multi: boolean[]) => {
    const hs = ['2.02', '2.03', '2.04', '2.05', '2.06'];
    const m = synth({}, hs.slice(0, -1).map((h, i) => ({ hexes: [h, hs[i + 1]!] as [string, string], railroad: true, ...(multi[i] ? { multiTrack: true } : {}) })));
    for (const h of ['2.02', '2.06']) m.hex(h)!.features.settlement = 'village' as never;
    const ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: () => ['2.02'], railCap: () => 10 } };
    return { m, ctx };
  };
  it('전부 복선이면 1/2, 한 구간이라도 단선이면 1, 경로에 항공 저지 구역이 있으면 2배, 멀리 있는 저지 마커는 영향 없음', () => {
    let { ctx } = line([true, true, true, true]);
    let s = mkState([]);
    expect(railRoute(s, ctx, 'allied', '2.02', '2.06')).toMatchObject({ factor: 0.5, multi: true, tz: false });
    s.trainbusting.push({ hex: '2.04', bySide: 'axis' } as never);
    expect(railRoute(s, ctx, 'allied', '2.02', '2.06')).toMatchObject({ factor: 1, tz: true });
    s.trainbusting = [{ hex: '10.10', bySide: 'axis' } as never];
    expect(railRoute(s, ctx, 'allied', '2.02', '2.06')!.factor).toBe(0.5);
    ({ ctx } = line([true, false, true, true]));
    s = mkState([]);
    expect(railRoute(s, ctx, 'allied', '2.02', '2.06')!.factor).toBe(1);
    s.trainbusting.push({ hex: '2.04', bySide: 'axis' } as never);
    expect(railRoute(s, ctx, 'allied', '2.02', '2.06')!.factor).toBe(2);
  });
  it('철도 수송이 경로 배율대로 수송량을 씀', () => {
    const { ctx } = line([true, true, true, true]);
    const u = makeUnit(def('t', 'allied', 'truck', 10), '2.02'); u.orientation = 'move';
    let s = goto(ctx, mkState([u]), 'mv.move');
    const used0 = s.railCapUsed.allied;
    s = Actions.rail(ctx, s, ['t'], 0, '2.02', '2.06');
    expect(s.units[0]!.hex).toBe('2.06');
    expect(s.railCapUsed.allied - used0).toBeCloseTo(0.5); // 1 RE × 1/2
  });
});

describe('후퇴 따라붙기 (9.12d)', () => {
  it('공격측이 옵션을 후퇴로 받으면 같은 헥스의 편제(Organic) 트럭도 함께 후퇴', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05'); a.orientation = 'combat';
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Org Truck', kind: 'transport', points: 1, organic: true, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } } as never, '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
    let s = mkState([a, tr, d]);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '5.06', attackerIds: ['a'], defenderIds: ['d'], enemyHexesAtStart: ['5.06'], attackHexes: ['5.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 1 }, defender: { loss: 0, option: 0 }, text: 'Ao1 D' }, stage: 'attacker', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.attackerChoice(ctx, s, { optionAsLoss: 0 });
    const ah = s.units.find((u) => u.id === 'a')!.hex;
    expect(ah).not.toBe('5.05');
    expect(s.units.find((u) => u.id === 'tr')!.hex).toBe(ah);
  });
});

describe('오버런 비용에 항공 저지 포함 (8.1b, 14.8c)', () => {
  it('3 MP 지형은 오버런 가능, 같은 헥스가 항공 저지 구역이면 4 MP라 불가', () => {
    const m = synth({ '5.06': ['rough'] });
    const ctx = ctxOf(m, ['5.05']);
    const a = makeUnit(def('a', 'allied', 'track', 12), '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
    const s = mkState([a, d]);
    expect(() => previewAttack(s, ctx, ['a'], '5.06', true)).not.toThrow(/8\.1b/);
    s.trainbusting.push({ hex: '5.06', bySide: 'axis' } as never);
    expect(() => previewAttack(s, ctx, ['a'], '5.06', true)).toThrow(/8\.1b/);
    expect(() => previewAttack(s, ctx, ['a'], '5.06', false)).not.toThrow(/8\.1b/); // 일반 공격은 상관없음
  });
});

describe('포위 돌파 (12.8e)', () => {
  it('수송 포인트는 포인트마다 따로 굴려, 살아남은 포인트와 실패한 포인트로 나뉨 (합계는 그대로)', () => {
    const m = synth();
    const ctx = ctxOf(m, []); // 보급원 없음 → 일반 보급 밖
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 6, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } }, '5.05');
    const s = mkState([tr]);
    const line = breakout(s, ctx, s.units[0]!);
    expect(line).toMatch(/포인트마다/);
    const parts = s.units.filter((u) => u.id === 'tr' || u.id.startsWith('tr_bo'));
    expect(parts.reduce((a, u) => a + (u.points ?? 0), 0)).toBe(6);
    for (const u of parts) expect(u.hex).toBeNull();
    for (const u of parts.filter((x) => !x.dead)) expect(u.arrivesTurn).toBeGreaterThan(s.pos.turn);
  });
});

describe('방어 내부 비축은 유닛마다 (12.10c·d)', () => {
  it('보급이 없어 내부 비축으로 방어하면, 비축이 고갈된 유닛만 보급 없이 1/2', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.04']);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05'); a.orientation = 'combat';
    const d1 = makeUnit(def('d1', 'axis', 'leg', 4), '5.06'); d1.orientation = 'combat';
    const d2 = makeUnit(def('d2', 'axis', 'leg', 4), '5.06'); d2.orientation = 'combat'; d2.internal = 'exhausted';
    let s = mkState([a, d1, d2], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }] });
    s = goto(ctx, s, 'cb.combat');
    s = Actions.attack(ctx, s, ['a'], '5.06');
    const p = s.pending ?? s.lastCombat;
    expect(p!.calc!.def).toBeCloseTo(4 + 2); // d1 4 (내부 비축) + d2 4/2 (고갈)
    expect(s.units.find((u) => u.id === 'd1')!.internal).toBe('low');
    expect(p!.summary.some((l) => l.includes('12.10c'))).toBe(true);
  });
});

describe('후퇴하는 HQ는 이동 모드로 (13.1c)', () => {
  it('전투 모드 HQ가 옵션을 후퇴로 받으면 이동 모드 면으로 뒤집힘', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.04']);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05'); a.orientation = 'combat';
    const hq = makeUnit({ id: 'hq', side: 'axis', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } }, '5.06');
    hq.orientation = 'combat';
    let s = mkState([a, hq]);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '5.06', attackerIds: ['a'], defenderIds: ['hq'], enemyHexesAtStart: ['5.05'], attackHexes: ['5.05'], arAttacker: 'a', arDefender: 'hq',
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'A Do1' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.defenderChoice(ctx, s, { optionAsLoss: 0 });
    const h = s.units.find((u) => u.id === 'hq')!;
    expect(h.hex).not.toBe('5.06');
    expect(h.orientation).toBe('move');
  });
});

describe('트럭 적재·하역 (13.2f)', () => {
  it('자기 이동 단계에 MP가 남은 트럭만, MA 10%를 냄', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 2, faces: { move: { strength: 0, attackCapable: false, ma: 45, mobility: 'truck' } } }, '5.05');
    const inf = makeUnit(def('i', 'allied', 'leg', 4), '5.05');
    const base = mkState([tr, inf], { dumps: [{ id: 'd', side: 'allied', hex: '5.05', tokens: 8 }] });
    let s = goto(ctx, base, 'mv.move');
    s = Actions.loadTruck(s, 'tr', 4);
    expect(s.units[0]!.mpSpent).toBe(5); // 45 × 10% = 4.5 → 5
    s = Actions.unloadTruck(ctx, s, 'tr', 2);
    expect(s.units[0]!.mpSpent).toBe(10);
    s.units[0]!.mpSpent = 42; // 남은 3 MP < 5
    expect(() => Actions.loadTruck(s, 'tr', 1)).toThrow(/13\.2f/);
    const c = goto(ctx, base, 'cb.combat');
    expect(() => Actions.loadTruck(c, 'tr', 4)).toThrow(/이동 단계/);
  });
});

describe('하차 가능 헥스는 보급원까지 철도로 이어져야 (13.3c)', () => {
  it('보급원과 끊긴 철도 구간 안에서는 철도 수송 불가', () => {
    const hs = ['2.02', '2.03', '2.04', '2.05', '2.06'];
    const m = synth({}, hs.slice(0, -1).map((h, i) => ({ hexes: [h, hs[i + 1]!] as [string, string], railroad: true })));
    for (const h of ['2.02', '2.06']) m.hex(h)!.features.settlement = 'village' as never;
    const u = () => { const x = makeUnit(def('t', 'allied', 'truck', 10), '2.02'); x.orientation = 'move'; return x; };
    // 보급원이 철도와 떨어진 9.09 → 철도 구간이 보급원에 이어지지 않음
    let ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: () => ['9.09'], railCap: () => 10 } };
    let s = goto(ctx, mkState([u()]), 'mv.move');
    expect(() => Actions.rail(ctx, s, ['t'], 0, '2.02', '2.06')).toThrow(/보급원까지 철도로/);
    // 보급원이 철도 위 2.02 → 가능
    ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: () => ['2.02'], railCap: () => 10 } };
    s = goto(ctx, mkState([u()]), 'mv.move');
    expect(Actions.rail(ctx, s, ['t'], 0, '2.02', '2.06').units[0]!.hex).toBe('2.06');
  });
});

describe('재건 헥스 (13.5a)', () => {
  it('지도 위 육지에만, 적 유닛 헥스는 불가', () => {
    const ctx = ctxOf(synth({ '5.06': ['sea'] }));
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } }, '5.05');
    hq.orientation = 'combat';
    const inf = makeUnit(def('inf', 'allied', 'leg', 4), null); inf.dead = true;
    const en = makeUnit(def('en', 'axis', 'leg', 4), '6.06');
    const g = goto(ctx, mkState([hq, inf, en]), 'reinforcement');
    g.repls.allied = { pax: 9, eq: 9, choice: 9, air: 0 };
    expect(() => Actions.rebuild(ctx, g, 'inf', '5.06')).toThrow(/육지/);
    expect(() => Actions.rebuild(ctx, g, 'inf', '6.06')).toThrow(/적 유닛/);
    expect(Actions.rebuild(ctx, g, 'inf', '5.05').units.find((u) => u.id === 'inf')!.hex).toBe('5.05');
  });
});

describe('증원 도착 (13.6b·c)', () => {
  it('막힌 가장자리 진입 헥스는 가장 가까운 가장자리 헥스로, 편제 트럭은 가득 실은 채 도착', async () => {
    const { placeArrivals } = await import('../src/engine/reinforce');
    const ctx = ctxOf(synth());
    const r = makeUnit(def('r', 'allied', 'leg', 4), '1.05'); r.arrivesTurn = 1;
    const ot = makeUnit({ id: 'ot', side: 'allied', name: 'Org Truck', kind: 'transport', points: 1.5, organic: true, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } } as never, '1.08'); ot.arrivesTurn = 1;
    const e = makeUnit(def('e', 'axis', 'leg', 4), '1.05');
    const s = mkState([r, ot, e]);
    s.pos = { ...s.pos, turn: 1 };
    placeArrivals(s, ctx, 'allied', []);
    const h = s.units.find((u) => u.id === 'r')!.hex!;
    expect(h).not.toBe('1.05');
    expect(m_edge(ctx, h)).toBe(true);
    expect(s.dumps.find((d) => d.onUnitId === 'ot')!.tokens).toBe(6);
  });
});
function m_edge(ctx: Ctx, h: string): boolean { return (ctx.map.hex(h)!.neighbors.length) < 6; }

describe('교량 (13.8b)', () => {
  it('공병 능력 유닛이 있으면 대하천은 소하천 비용, 소하천은 추가 비용 없음', async () => {
    const { stepCost: sc } = await import('../src/engine/movement');
    const cbTerrain = read<TerrainFile>('data/cbgb2/terrain_types.json');
    const hexes: HexRecord[] = [hexId(5, 5), hexId(5, 6)].map((id, i) => ({ id, col: 5, row: 5 + i, px: hexCenter(SICILY2_GRID, 5, 5 + i), terrains: ['open'], features: {}, neighbors: [i ? hexId(5, 5) : hexId(5, 6)] }));
    const mk = (river: string) => new MapData(hexes, { schemaVersion: 1, ferryRoutes: [], hexsides: [{ id: `${hexes[0]!.id}~${hexes[1]!.id}`, hexes: [hexes[0]!.id, hexes[1]!.id], river: river as never }] }, cbTerrain, meta);
    const major = mk('major'), minor = mk('minor');
    expect(sc(major, hexes[0]!.id, hexes[1]!.id, 'track', {})).toBeNull(); // 대하천: 궤도 통행 불가 (P)
    expect(sc(major, hexes[0]!.id, hexes[1]!.id, 'track', { bridged: true })!.cost).toBe(1 + 3); // 교량: 소하천 비용 +3
    expect(sc(minor, hexes[0]!.id, hexes[1]!.id, 'track', { bridged: true })!.cost).toBe(1);
  });
});

describe('항공 저지는 헥스당 페이즈 한 번 (14.8)', () => {
  it('마커가 안 생겼어도 같은 페이즈에 같은 헥스로 다시 보낼 수 없음', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const mkB = (id: string) => ({ id, side: 'allied' as const, name: id, airType: 'T', range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 10 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 5 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false });
    const s0 = mkState([makeUnit(def('tgt', 'axis', 'leg', 4), '5.08')], { airbases: [{ hex: '5.01', side: 'allied', level: 2 }], aircraft: [mkB('b1'), mkB('b2')] as never });
    let g = goto(ctx, s0, 'mv.barrage');
    g = Actions.mission(ctx, g, { type: 'trainbusting', aircraftIds: ['b1'], target: '5.08' });
    g.trainbusting = []; // 첫 임무에서 마커가 생기지 않은 경우
    expect(() => Actions.mission(ctx, g, { type: 'trainbusting', aircraftIds: ['b2'], target: '5.08' })).toThrow(/페이즈 한 번/);
  });
});

describe('항공 수송 용량은 출발 전에 검사 (14.9, 14.4g)', () => {
  it('처음부터 용량을 넘는 짐은 비행 전에 거부, 맞으면 수송', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.01']);
    const tpt = { id: 't', side: 'allied' as const, name: 'C-47', airType: 'Tpt', range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 0, capacityT: 2 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 0, capacityT: 1 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const s0 = mkState([], { airbases: [{ hex: '5.01', side: 'allied', level: 2 }, { hex: '5.06', side: 'allied', level: 2 }], aircraft: [tpt] as never, dumps: [{ id: 'd', side: 'allied', hex: '5.01', tokens: 8 }] });
    const g = goto(ctx, s0, 'mv.move');
    expect(() => Actions.mission(ctx, g, { type: 'transport', aircraftIds: ['t'], target: '5.06', cargoTokens: 3 })).toThrow(/용량 2T 초과/);
    const g2 = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ['t'], target: '5.06', cargoTokens: 2 });
    expect(g2.dumps.filter((d) => d.hex === '5.06').reduce((a, d) => a + d.tokens, 0)).toBe(2);
  });
});

describe('임무측 자발적 이탈 (14.3d A·C)', () => {
  const f = (id: string, side: 'allied' | 'axis', base: string, ac: number) => ({ id, side, name: id, airType: 'F' as const, range: 30, full: { airCombat: ac, airCombatParen: false, barrage: 1 }, reduced: { airCombat: 1, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active: true, base, flown: false, dead: false });
  const setup = () => {
    const ctx = ctxOf(synth());
    const g0 = mkState([], {
      aircraft: [f('m1', 'allied', '5.01', 4), f('m2', 'allied', '5.01', 3), f('d1', 'axis', '5.06', 2)],
      airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.06', side: 'axis', level: 1 }],
    } as Partial<GameState>);
    return { ctx, g: goto(ctx, g0, 'mv.move') };
  };
  it('공중전 전: 하나는 남아야 하고, 뺀 임무기는 기지로 돌아가 비활성', () => {
    const { ctx, g } = setup();
    const s1 = Actions.mission(ctx, g, { type: 'sweep', aircraftIds: ['m1', 'm2'], target: '5.06' });
    expect(s1.pendingIntercept).toMatchObject({ stage: 'abort', side: 'allied', abort: { when: 'before', kind: 'base' } });
    expect(() => Actions.chooseMissionAbort(ctx, s1, [])).toThrow(/14\.3d A/);
    const s2 = Actions.chooseMissionAbort(ctx, s1, ['m1']);
    const m2 = s2.aircraft.find((a) => a.id === 'm2')!;
    expect(m2.active).toBe(false);
    expect(s2.log.some((l) => l.includes('자발적 이탈') && l.includes('m2'))).toBe(true);
  });
  it('공중전 뒤: 살아남은 임무기를 모두 빼면 임무 취소 (기지 포격 임무)', () => {
    const { ctx, g: g0 } = setup();
    // 기지 포격은 포격 단계 임무 — 같은 판을 포격 단계로
    const g = goto(ctx, g0, 'mv.barrage');
    let s = Actions.mission(ctx, g, { type: 'facility', facility: 'airbase', aircraftIds: ['m1', 'm2'], target: '5.06' });
    s = Actions.chooseMissionAbort(ctx, s, ['m1', 'm2']);
    for (let i = 0; i < 8 && s.airCombat; i++) { s = Actions.airAuto(ctx, s, 'allied'); if (s.airCombat) s = Actions.airAuto(ctx, s, 'axis'); }
    expect(s.airCombat).toBeFalsy();
    const alive = ['m1', 'm2'].some((id) => { const a = s.aircraft.find((x) => x.id === id)!; return !a.dead && a.active && a.base === '5.01'; });
    if (s.pendingIntercept?.stage === 'abort') {
      expect(s.pendingIntercept.abort?.when).toBe('after');
      const s2 = Actions.chooseMissionAbort(ctx, s, []);
      expect(s2.pendingIntercept).toBeFalsy();
      expect(s2.log.some((l) => l.includes('임무 취소 (14.3d C)'))).toBe(true);
    } else expect(alive).toBe(false); // 살아남은 임무기가 없으면 물을 것도 없음
  });
  it('전투기 소탕은 공중전 뒤에 묻지 않음 (14.6: 이기든 지든 기지로)', () => {
    const { ctx, g } = setup();
    let s = Actions.mission(ctx, g, { type: 'sweep', aircraftIds: ['m1', 'm2'], target: '5.06' });
    s = Actions.chooseMissionAbort(ctx, s, ['m1', 'm2']);
    for (let i = 0; i < 8 && s.airCombat; i++) { s = Actions.airAuto(ctx, s, 'allied'); if (s.airCombat) s = Actions.airAuto(ctx, s, 'axis'); }
    expect(s.pendingIntercept?.stage).not.toBe('abort');
  });
});

describe('항공 수송기의 귀환 (14.9e·f)', () => {
  const mk = () => {
    const ctx = ctxOf(synth(), ['5.01']);
    const tpt = { id: 't', side: 'allied' as const, name: 'C-47', airType: 'Tpt', range: 6, full: { airCombat: 0, airCombatParen: true, barrage: 0, capacityT: 2 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 0, capacityT: 1 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const s0 = mkState([], { airbases: [{ hex: '5.01', side: 'allied', level: 2 }, { hex: '5.03', side: 'allied', level: 2 }, { hex: '5.06', side: 'allied', level: 2 }], aircraft: [tpt] as never, dumps: [{ id: 'd', side: 'allied', hex: '5.01', tokens: 8 }] });
    return { ctx, g: goto(ctx, s0, 'mv.move') };
  };
  it('보통 거리: 항속 안 아무 기지로 (고를 수 있음)', () => {
    const { ctx, g } = mk();
    const s = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ['t'], target: '5.06', cargoTokens: 1 });
    expect(s.pendingReturn?.ids).toEqual(['t']);
    expect(s.pendingReturn?.maxRange).toBeUndefined();
    expect(Actions.chooseReturn(ctx, s, { t: '5.01' }).aircraft[0]!.base).toBe('5.01');
  });
  it('두 배 거리: 목적지 기지에 비활성으로 남고 고르지 않음', () => {
    const { ctx, g } = mk();
    const s = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ['t'], target: '5.06', cargoTokens: 1, rangeMode: 'double' });
    expect(s.pendingReturn).toBeFalsy();
    expect(s.aircraft[0]).toMatchObject({ base: '5.06', active: false });
  });
  it('절반 거리: 항속의 1/2 안 기지로만 (용량 두 배)', () => {
    const { ctx, g } = mk();
    g.airbases.push({ hex: '5.08', side: 'allied', level: 2 });
    const s = Actions.mission(ctx, g, { type: 'transport', aircraftIds: ['t'], target: '5.03', cargoTokens: 4, rangeMode: 'half' });
    expect(s.pendingReturn?.maxRange?.t).toBe(3);
    expect(() => Actions.chooseReturn(ctx, s, { t: '5.08' })).toThrow(/14\.9e C/); // 5.08은 5헥스 — 항속(6) 안이지만 1/2(3) 밖
    expect(Actions.chooseReturn(ctx, s, { t: '5.06' }).aircraft[0]!.base).toBe('5.06');
  });
});

describe('함선도 6.1g (다른 유닛·함선이 움직이면 앞 함선 이동 끝)', () => {
  it('함선 A → 함선 B 이동 뒤 A는 다시 못 움직이고, 지상 유닛이 움직여도 앞 함선은 끝', () => {
    const sea: Record<string, TerrainKey[]> = {};
    for (let c = 1; c <= 12; c++) for (let r = 8; r <= 12; r++) sea[hexId(c, r)] = ['sea'];
    const m = synth(sea);
    const ctx = ctxOf(m, ['2.02']);
    const ship = (id: string, hex: string) => ({ id, side: 'allied' as const, name: id, kind: 'ship' as const, hex, barrage: 1, barrageDamaged: 1, range: 1, flak: 0, dead: false, damaged: false, firedPhase: false, mpSpent: 0 });
    const inf = makeUnit(def('i', 'allied', 'leg', 4), '2.02');
    let s = goto(ctx, mkState([inf], { ships: [ship('A', '3.10'), ship('B', '6.10')] as never }), 'mv.move');
    s = applyCommand(ctx, s, cmd('moveShip', 'A', '3.11'));
    expect(s.activeShipId).toBe('A');
    s = applyCommand(ctx, s, cmd('moveShip', 'A', '4.11')); // 같은 함선은 계속
    s = applyCommand(ctx, s, cmd('moveShip', 'B', '6.11'));
    expect(s.ships.find((x) => x.id === 'A')!.moveDone).toBe(true);
    expect(() => applyCommand(ctx, s, cmd('moveShip', 'A', '4.12'))).toThrow(/6\.1g/);
    s = applyCommand(ctx, s, cmd('moveUnits', ['i'], '2.03'));
    expect(s.ships.find((x) => x.id === 'B')!.moveDone).toBe(true);
    expect(shipReach(s, ctx, s.ships.find((x) => x.id === 'B')!).size).toBe(1); // 이동을 마쳐 지금 헥스만
  });
});

describe('함선 속도 (18.1f)', () => {
  it('손상된 한 척짜리(항모)는 10, 여러 척 카운터(구축함·순양함)는 손상돼도 20, 상륙정은 10', async () => {
    const { shipSpeed } = await import('../src/engine/logistics');
    const base = { side: 'allied' as const, barrage: 1, barrageDamaged: 1, range: 1, flak: 0, protection: 1, dg: false, hex: '5.05', mpSpent: 0, firedGroundTurn: null, firedPhase: false, dead: false };
    expect(shipSpeed({ ...base, id: 'd', name: 'RN Destroyers', kind: 'ship', slow: true, damaged: true })).toBe(20); // 예전 저장처럼 slow가 켜져 있어도
    expect(shipSpeed({ ...base, id: 'c', name: 'Formidable', kind: 'carrier', slow: true, damaged: true })).toBe(10);
    expect(shipSpeed({ ...base, id: 'k', name: 'Formidable', kind: 'carrier', slow: false, damaged: false })).toBe(20);
    expect(shipSpeed({ ...base, id: 'l', name: 'LST', kind: 'landingCraft', slow: true, damaged: false })).toBe(10);
  });
});

describe('오버런 필수 전진 (8.0, 9.12g D)', () => {
  const run = (seed: number, atkLoss?: number) => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    const a = makeUnit(def('a', 'allied', 'track', 8, { steps: 2, re: 2, ar: 4 }), '5.05');
    a.faces.combat!.strength = 30;
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
    let g = mkState([a, d], { dumps: [{ id: 'sp', side: 'allied', hex: '5.05', tokens: 9 }] });
    g = goto(ctx, g, 'mv.move');
    for (const u of g.units) { u.outOfSupply = false; u.mode = null; u.phaseStartHex = u.hex; }
    g.rng = { seed };
    g = Actions.overrun(ctx, g, ['a'], '5.06', false);
    g = applyCommand(ctx, g, cmd('attackerChoice', atkLoss === undefined ? {} : { optionAsLoss: atkLoss }));
    g = applyCommand(ctx, g, cmd('defenderChoice', {}));
    return { g, A: g.units.find((u) => u.id === 'a')!, D: g.units.find((u) => u.id === 'd')! };
  };
  it('방어측이 없어지면 공격 유닛이 그 헥스로 들어감', () => {
    const { g, A, D } = run(2 * 7919);
    expect(D.dead).toBe(true);
    expect(A.hex).toBe('5.06');
    expect(g.pending).toBeFalsy();
  });
  it('방어측이 후퇴해도 들어가고, 공격측이 옵션을 후퇴로 내면 전진 없이 이동 끝 (8.1f)', () => {
    const r1 = run(27 * 7919);
    expect(r1.D.hex).not.toBe('5.06');
    expect(r1.A.hex).toBe('5.06');
    const r2 = run(27 * 7919, 0);
    expect(r2.A.hex).not.toBe('5.06');
    expect(r2.A.moved).toBe(true);
  });
});

describe('적 항공 기지·저장소 헥스에 들어가도 이동은 이어짐 (9.14)', () => {
  it('항공 기지를 점령하고 남은 MP로 계속 이동', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const a = makeUnit(def('a', 'allied', 'truck', 8), '5.05');
    let s = mkState([a], { airbases: [{ hex: '5.07', side: 'axis', level: 1 }], dumps: [{ id: 'sp', side: 'allied', hex: '5.05', tokens: 4 }] });
    s = goto(ctx, s, 'mv.move');
    for (const u of s.units) { u.outOfSupply = false; u.mode = null; u.phaseStartHex = u.hex; }
    s = moveUnits(ctx, s, ['a'], '5.07');
    const u = s.units[0]!;
    expect(s.airbases[0]!.side).toBe('allied');
    expect(u.moved).toBe(false);
    expect(s.activeIds).toEqual(['a']);
    s = moveUnits(ctx, s, ['a'], '5.08');
    expect(s.units[0]!.hex).toBe('5.08');
  });
});

describe('편제 트럭의 예비 모드 (5.7f)', () => {
  it('예비면 이동 페이즈 1/4, 해제하면 반응 1/2·돌파 전부 — 일반 트럭은 그대로', () => {
    const mk = (organic: boolean) => makeUnit({ id: organic ? 'o' : 'r', side: 'axis', name: 'T', kind: 'transport', organic, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } }, points: 1 } as UnitDef, '5.05');
    const o = mk(true), r = mk(false);
    expect(effectiveMA(o, 'movement')).toBe(20);
    o.mode = 'reserve';
    expect(effectiveMA(o, 'movement')).toBe(5);
    expect(effectiveMA(o, 'reaction')).toBe(0);
    o.mode = null; o.released = true;
    expect(effectiveMA(o, 'reaction')).toBe(10);
    expect(effectiveMA(o, 'exploitation')).toBe(20);
    expect(effectiveMA(r, 'movement')).toBe(20);
    expect(effectiveMA(r, 'reaction')).toBe(0);
  });
});

describe('예비 해제 표시는 그 페이즈 동안만 (5.7b)', () => {
  it('반응 페이즈에 해제한 유닛은 전투 페이즈로 들어가면 해제됨이 지워짐', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '9.09']);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4), '9.09');
    let s = mkState([a, d]);
    s = goto(ctx, s, 're.move');
    const ax = s.units.find((u) => u.id === 'd')!;
    expect(phasingSide(s.pos)).toBe('allied'); // 연합 플레이어 턴의 반응 페이즈 = 추축이 움직임
    ax.mode = 'reserve';
    s = applyCommand(ctx, s, cmd('releaseReserve', 'd'));
    expect(s.units.find((u) => u.id === 'd')!.released).toBe(true);
    s = goto(ctx, s, 'cb.barrage');
    expect(s.units.find((u) => u.id === 'd')!.released).toBe(false);
  });
});

describe('후퇴 경로의 적 비전투 유닛·시설 (9.12f)', () => {
  it('후퇴해 들어간 헥스의 적 보급 저장소는 9.14b 노획표로', () => {
    const m = synth();
    const ctx = ctxOf(m);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.05'); a.orientation = 'combat';
    const d = makeUnit(def('d', 'axis', 'leg', 4, { steps: 2, re: 2 }), '6.06');
    const s0 = mkState([a, d]);
    const dest = retreatOptions(s0, m, [s0.units[1]!], '6.06', 1, ['6.05'])[0]!.dest;
    let s = mkState([a, d], { dumps: [{ id: 'x', side: 'allied', hex: dest, tokens: 8 }] });
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a'], defenderIds: ['d'], enemyHexesAtStart: ['6.05'], attackHexes: ['6.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'A Do1' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.defenderChoice(ctx, s, { optionAsLoss: 0, retreatTo: dest });
    expect(s.units.find((u) => u.id === 'd')!.hex).toBe(dest);
    expect(s.dumps.filter((x) => x.side === 'allied' && x.hex === dest).reduce((t, x) => t + x.tokens, 0)).toBe(0);
    expect(s.log.some((l) => /9\.12f/.test(typeof l === 'string' ? l : JSON.stringify(l)))).toBe(true);
  });
});

describe('DG가 일어난 헥스 (5.10a·c)', () => {
  it('2헥스 후퇴로 DG가 되는 순간 그 헥스에 원래 있던 아군 전투 유닛도 DG, 예비 편제 트럭은 예비 마커를 잃음', () => {
    const m = synth();
    const ctx = ctxOf(m);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.05'); a.orientation = 'combat';
    const d = makeUnit(def('d', 'axis', 'leg', 4, { steps: 2, re: 2 }), '6.06');
    const s0 = mkState([a, d]);
    const opt = retreatOptions(s0, m, [s0.units[1]!], '6.06', 2, ['6.05']).find((o) => o.zocEntries === 0)!;
    const f = makeUnit(def('f', 'axis', 'leg', 4), opt.dest);
    const t = makeUnit({ id: 't', side: 'axis', name: 'T', kind: 'transport', organic: true, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } }, points: 1 } as UnitDef, opt.dest);
    t.mode = 'reserve';
    let s = mkState([a, d, f, t]);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a'], defenderIds: ['d'], enemyHexesAtStart: ['6.05'], attackHexes: ['6.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 2 }, text: 'A Do2' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.defenderChoice(ctx, s, { optionAsLoss: 0, retreatTo: opt.dest });
    const U = (id: string) => s.units.find((u) => u.id === id)!;
    expect(U('d').hex).toBe(opt.dest);
    expect(U('d').mode).toBe('dg');
    expect(U('f').mode).toBe('dg');
    expect(U('t').mode).toBe(null);
    expect(s.log.join(' ')).toMatch(/후퇴 둘째 헥스 → DG \(9\.12a\) — 그 헥스에 있던 .*도 DG \(5\.10a/); // 왜 DG인지 기록에
  });
});

describe('ZOC 무효화에 쓴 유닛 (4.5b)', () => {
  it('트럭이 무효화된 적 ZOC 헥스로 들어가면 거기서 무효화한 아군은 이번 페이즈에 더 못 움직임', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const t = makeUnit(def('t', 'allied', 'truck', 8), '5.06'); t.orientation = 'combat';
    const f = makeUnit(def('f', 'allied', 'leg', 4), '5.07'); f.orientation = 'combat';
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08'); e.orientation = 'combat';
    let s = mkState([t, f, e], { dumps: [{ id: 'sp', side: 'allied', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'mv.move');
    for (const u of s.units) { u.outOfSupply = false; u.mode = null; u.phaseStartHex = u.hex; }
    expect(enemyZoc(s, m, 'allied').has('5.07')).toBe(true);
    s = moveUnits(ctx, s, ['t'], '5.07');
    expect(s.units.find((u) => u.id === 't')!.moved).toBe(false);
    expect(canMove(s, s.units.find((u) => u.id === 'f')!).ok).toBe(false);
    expect(s.negUsed?.hexes).toEqual(['5.07']);
  });
  it('무효화에 쓴 헥스는 아군 전투 유닛 하나만 남으면 되고, 나머지는 나가도 됨 (QA s8 X12)', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05']);
    const t = makeUnit(def('t', 'allied', 'truck', 8), '5.06'); t.orientation = 'combat';
    const f = makeUnit(def('f', 'allied', 'leg', 4), '5.07'); f.orientation = 'combat';
    const g = makeUnit(def('g', 'allied', 'leg', 4), '5.07'); g.orientation = 'combat';
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08'); e.orientation = 'combat';
    let s = mkState([t, f, g, e], { dumps: [{ id: 'sp', side: 'allied', hex: '5.06', tokens: 8 }] });
    s = goto(ctx, s, 'mv.move');
    for (const u of s.units) { u.outOfSupply = false; u.mode = null; u.phaseStartHex = u.hex; }
    s = moveUnits(ctx, s, ['t'], '5.07');
    expect(() => moveUnits(ctx, s, ['f', 'g'], '5.06')).toThrow(/4\.5b/);
    s = moveUnits(ctx, s, ['f'], '5.06');
    expect(canMove(s, s.units.find((u) => u.id === 'g')!).ok).toBe(false);
  });
});

describe('취소된 항공 포격도 헥스의 페이즈당 한 번을 씀 (10.0e A)', () => {
  it('대공으로 임무기가 모두 격파·이탈해도 같은 헥스는 이번 페이즈에 다시 포격 불가', () => {
    const ctx = ctxOf(synth());
    let found = false;
    for (let seed = 1; seed <= 400 && !found; seed++) {
      const b = { id: 'b', side: 'allied' as const, name: 'bomber', airType: 'T' as const, range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 6 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 3 }, stepsLost: 1 as const, active: true, base: '5.01', flown: false, dead: false };
      const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08');
      let g = goto(ctx, mkState([e], { aircraft: [b], airbases: [{ hex: '5.01', side: 'allied', level: 1 }], hedgehogs: [{ hex: '5.08', side: 'axis', level: 4 }] } as Partial<GameState>), 'mv.barrage');
      g.rng = { seed: seed * 7919 };
      g = Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08' });
      if (!g.log.some((l) => /임무 취소/.test(String(l)))) continue;
      found = true;
      expect(g.barragedHexes).toContain('5.08');
      expect(g.log.some((l) => String(l).startsWith('포격 5.08'))).toBe(false);
    }
    expect(found).toBe(true);
  });
});

describe('항공 임무 기록 (화면이 요격부터 귀환까지 한 창에서)', () => {
  it('귀환 기지를 고르기 전에는 진행 중, 고른 뒤에 끝나고 기록을 묶음', () => {
    const ctx = ctxOf(synth());
    const b = { id: 'b', side: 'allied' as const, name: 'bomber', airType: 'T' as const, range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 6 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 3 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08');
    const g = goto(ctx, mkState([e], { aircraft: [b], airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.03', side: 'allied', level: 1 }] } as Partial<GameState>), 'mv.barrage');
    const g1 = applyCommand(ctx, g, cmd('mission', { type: 'barrage', aircraftIds: ['b'], target: '5.08' }));
    expect(g1.pendingReturn).toBeTruthy();
    expect(g1.lastMission).toMatchObject({ type: 'barrage', target: '5.08', done: false });
    const g2 = applyCommand(ctx, g1, cmd('chooseReturn', { b: '5.03' }));
    expect(g2.lastMission?.done).toBe(true);
    expect(g2.lastMission?.lines?.some((l) => l.includes('5.08'))).toBe(true);
  });
});

describe('방어측 지형 고르기 (9.4b)', () => {
  it('고르지 않으면 가장 유리한 지형, 고르면 그 지형으로 판정', () => {
    const m = synth({ '5.06': ['open', 'mountain'] });
    const ctx = ctxOf(m, ['5.05', '5.06']);
    const mk = () => {
      const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05');
      const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
      let g = mkState([a, d], { dumps: [{ id: 'sa', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'sd', side: 'axis', hex: '5.06', tokens: 8 }] });
      g = goto(ctx, g, 'cb.combat');
      for (const u of g.units) { u.outOfSupply = false; u.mode = null; }
      return Actions.attack(ctx, g, ['a'], '5.06', { askDefender: true });
    };
    const auto = Actions.defSupply(ctx, mk(), true);
    expect(auto.pending?.calc?.terrain).toMatch(/산/);
    const open = Actions.defSupply(ctx, mk(), true, undefined, undefined, 'open');
    expect(open.pending?.calc?.terrain).toBe('개활지');
    expect(open.pending?.summary.some((l) => l.includes('9.4b'))).toBe(true);
    expect(() => Actions.defSupply(ctx, mk(), true, undefined, undefined, 'swamp')).toThrow(RuleError);
  });
});

describe('공격측 후퇴 도착지 (9.12c)', () => {
  it('공격 스택이 한 헥스면 고른 도착지로 후퇴', () => {
    const m = synth();
    const ctx = ctxOf(m);
    const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 2, re: 2 }), '6.05'); a.orientation = 'combat';
    const d = makeUnit(def('d', 'axis', 'leg', 4), '6.06');
    const s0 = mkState([a, d]);
    const opts = retreatOptions(s0, m, [s0.units[0]!], '6.05', 1, ['6.06']);
    expect(opts.length).toBeGreaterThan(1);
    const want = opts[opts.length - 1]!.dest;
    let s = mkState([a, d]);
    s.pos = { ...s.pos, playerTurn: 1, stepIndex: PLAYER_TURN.findIndex((x) => x.id === 'cb.combat') };
    s.pending = { kind: 'combat', id: 1, overrun: false, attackerSide: 'allied', defenderHex: '6.06', attackerIds: ['a'], defenderIds: ['d'], enemyHexesAtStart: ['6.05'], attackHexes: ['6.05'], arAttacker: 'a', arDefender: 'd',
      result: { attacker: { loss: 0, option: 1 }, defender: { loss: 0, option: 0 }, text: 'Ao1 D-' }, stage: 'attacker', attackerRetreated: false, suppliedAttackers: ['a'], exploitEligible: false, summary: [] };
    s = Actions.attackerChoice(ctx, s, { optionAsLoss: 0, retreatTo: want });
    expect(s.units.find((u) => u.id === 'a')!.hex).toBe(want);
  });
});

describe('굴린 주사위 기록 (화면이 결과를 보여 주게)', () => {
  it('주사위를 쓰는 명령 뒤 lastRolls에 눈이 남고, 쓰지 않는 명령은 비움', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.05', '5.06']);
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
    let g = mkState([a, d], { dumps: [{ id: 'sa', side: 'allied', hex: '5.05', tokens: 8 }] });
    g = goto(ctx, g, 'cb.combat');
    for (const u of g.units) { u.outOfSupply = false; u.mode = null; }
    const seed0 = g.rng.seed;
    const g1 = applyCommand(ctx, g, cmd('attack', ['a'], '5.06', { askDefender: false }));
    expect(g1.lastRolls?.length).toBeGreaterThanOrEqual(4); // 기습 2 + 전투 2
    expect(g1.lastRolls!.every((v) => v >= 1 && v <= 6)).toBe(true);
    expect(g1.rng.trace).toBeUndefined();
    expect(g.rng.seed).toBe(seed0);
  });
});

describe('탈출 첫 턴 면제 (12.8e)', () => {
  it('지난 보급 페이즈에 지도에서 먹고 버틴 유닛은 첫 턴 면제가 없음 — 수송은 불가, 전투 유닛은 15헥스 조건', () => {
    const m = synth();
    const ctx = ctxOf(m, []);
    const tr = makeUnit({ id: 'tr', side: 'allied', name: 'Truck', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 20, mobility: 'truck' } } }, '5.05');
    const a = makeUnit(def('a', 'allied', 'leg', 4), '6.06');
    const s = mkState([tr, a]);
    s.units[0]!.ateOffMap = true; s.units[1]!.ateOffMap = true;
    expect(() => breakout(s, ctx, s.units[0]!)).toThrow(/첫 턴/);
    expect(() => breakout(s, ctx, s.units[1]!)).toThrow(/12\.8e B/);
  });
});

describe('1대 1 요격 임무를 끝까지 (요격 → 직접 고르기 → 공중전 → 귀환 → 임무 기록 끝)', () => {
  it('엔진이 대신 굴리지 않고, 양쪽이 고른 뒤 끝나며 임무 기록이 닫힘', () => {
    const ctx = ctxOf(synth());
    const b = { id: 'b', side: 'allied' as const, name: 'bomber', airType: 'T' as const, range: 20, full: { airCombat: 1, airCombatParen: true, barrage: 6 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 3 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const f = { id: 'f', side: 'axis' as const, name: 'fighter', airType: 'F' as const, range: 20, full: { airCombat: 3, airCombatParen: false, barrage: 1 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 }, stepsLost: 0 as const, active: true, base: '5.11', flown: false, dead: false };
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08');
    let g = goto(ctx, mkState([e], { aircraft: [b, f], airbases: [{ hex: '5.01', side: 'allied', level: 1 }, { hex: '5.11', side: 'axis', level: 1 }] } as Partial<GameState>), 'mv.barrage');
    g = applyCommand(ctx, g, cmd('mission', { type: 'barrage', aircraftIds: ['b'], target: '5.08' }));
    expect(g.pendingIntercept?.candidates).toEqual(['f']);
    g = applyCommand(ctx, g, cmd('chooseIntercept', 'f'));
    expect(g.airCombat).toBeTruthy(); // 1대 1이어도 멈춤
    expect(g.airCombat!.rounds.length).toBe(0);
    g = applyCommand(ctx, g, cmd('airPick', 'f'));
    expect(g.airCombat?.rounds.length ?? 0).toBe(0); // 방어측이 아직 안 고름
    g = applyCommand(ctx, g, cmd('airPick', 'b'));
    expect(g.airCombat).toBeFalsy();
    expect(g.lastAirCombat?.rounds.length).toBe(1);
    // 남은 결정(중단 여부·귀환)을 끝까지
    for (let i = 0; i < 6 && !g.lastMission?.done; i++) {
      if (g.pendingIntercept?.stage === 'abort') g = applyCommand(ctx, g, cmd('chooseMissionAbort', g.pendingIntercept.candidates));
      else if (g.pendingReturn) g = applyCommand(ctx, g, cmd('chooseReturn', {}));
      else break;
    }
    expect(g.lastMission?.done).toBe(true);
    expect(g.lastMission?.lines?.some((l) => l.includes('공중전'))).toBe(true);
  });
});

describe('탄약 재비축 (12.10e)', () => {
  const hqDef = { id: 'hq', side: 'allied' as const, name: 'HQ', kind: 'hq' as const, faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck' as const, throwRange: 6, throwMobility: 'truck' as const }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck' as const, throwRange: 3, throwMobility: 'truck' as const } } };
  it('모자란 SP도 써야 함 — 3T면 한 유닛 회복, 남은 1T는 버려짐 (C)', () => {
    const ctx = ctxOf(synth({}, [], 12));
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05'); a.internal = 'low';
    const b = makeUnit(def('b', 'allied', 'leg', 4), '5.06'); b.internal = 'low';
    const g = mkState([a, b], { dumps: [{ id: 'd', side: 'allied', hex: '5.05', tokens: 3 }] });
    runSupplyPhase(g, ctx, 'allied');
    expect(g.units.filter((u) => u.internal === 'ok').length).toBe(1);
    expect(g.dumps.reduce((a, d) => a + d.tokens, 0)).toBe(0);
    expect(g.log.some((l) => l.includes('12.10e C'))).toBe(true);
    // 4.9a: 탄약 재비축 줄은 소유자 비공개 — 알림의 공개 줄에 없고, 기록 줄에 진영 표시
    const n = g.notices!.find((x) => /보급 페이즈 결과/.test(x.title))!;
    expect(n.owner).toBe('allied');
    expect(n.lines.some((l) => /재비축/.test(l))).toBe(true);
    expect(n.publicLines!.some((l) => /재비축/.test(l))).toBe(false);
    const i = g.log.findIndex((l) => /재비축/.test(l));
    expect(g.logPriv?.[i]).toBe('allied');
  });
  it('직접 보급과 사령부 보급으로 같은 저장소가 두 번 닿아도 두 배로 세지 않음', () => {
    const ctx = ctxOf(synth({}, [], 12));
    const hq = makeUnit(hqDef, '5.05');
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.06'); a.internal = 'low';
    const g = mkState([hq, a], { dumps: [{ id: 'd', side: 'allied', hex: '5.06', tokens: 1 }] });
    expect(accessibleDumps(g, ctx, 'allied', '5.06', g.units[1]!).length).toBeGreaterThan(1);
    runSupplyPhase(g, ctx, 'allied');
    expect(g.units[1]!.internal).toBe('low'); // 1T로는 회복 못 함 (예전: 2T로 세어 공짜 회복)
    expect(g.dumps.reduce((a, d) => a + d.tokens, 0)).toBe(0); // 버려짐
  });
  it('재비축은 의무 — 체크를 풀어도 SP가 있으면 회복 (A)', () => {
    const ctx = ctxOf(synth({}, [], 12));
    const a = makeUnit(def('a', 'allied', 'leg', 4), '5.05'); a.internal = 'exhausted';
    const g = mkState([a], { dumps: [{ id: 'd', side: 'allied', hex: '5.05', tokens: 4 }] });
    runSupplyPhase(g, ctx, 'allied', new Set(['a']));
    expect(g.units[0]!.internal).toBe('ok');
    expect(g.dumps.reduce((a, d) => a + d.tokens, 0)).toBe(0);
  });
});

describe('연료 공통 보급원·HQ 한 자리 (12.5c A, 12.5e)', () => {
  const hqDef = { id: 'hq', side: 'allied' as const, name: 'HQ', kind: 'hq' as const, faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck' as const, throwRange: 4, throwMobility: 'truck' as const }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck' as const, throwRange: 2, throwMobility: 'truck' as const } } };
  it('편제 연료는 공통 보급원에 닿는 유닛만 — 나머지는 1T씩', async () => {
    const { fuelFormation, hasFuel } = await import('../src/engine/supply');
    const ctx = ctxOf(synth({}, [], 20));
    const a = makeUnit(def('a', 'allied', 'track', 8, { formation: 'X' }), '3.03');
    const b = makeUnit(def('b', 'allied', 'track', 8, { formation: 'X' }), '17.17');
    const g = mkState([a, b], { dumps: [{ id: 'd1', side: 'allied', hex: '3.03', tokens: 4 }, { id: 'd2', side: 'allied', hex: '17.17', tokens: 2 }] });
    const note = fuelFormation(g, ctx, 'allied', 'X');
    expect(note).toContain('12.5c A');
    expect(hasFuel(g, ctx, g.units[0]!)).toBe(true);
    expect(hasFuel(g, ctx, g.units[1]!)).toBe(false); // 다른 저장소에서만 닿음
  });
  it('연료를 낸 HQ는 페이즈에 한 자리에서만 던짐', async () => {
    const { fuelHq, hasFuel, ensureFuel } = await import('../src/engine/supply');
    const ctx = ctxOf(synth({}, [], 20));
    const hq = makeUnit(hqDef, '3.03');
    const a = makeUnit(def('a', 'allied', 'track', 8), '4.04');
    const b = makeUnit(def('b', 'allied', 'track', 8), '15.14');
    const g = mkState([hq, a, b], { dumps: [{ id: 'd1', side: 'allied', hex: '3.03', tokens: 8 }] });
    fuelHq(g, ctx, g.units[0]!);
    expect(ensureFuel(g, ctx, g.units[1]!)).toBeNull(); // HQ 출발 자리에서 던짐 → 자리 고정
    g.units[0]!.hex = '15.15'; // HQ가 움직임
    expect(hasFuel(g, ctx, g.units[2]!)).toBe(false); // 도착 자리에서는 못 던짐
    expect(hasFuel(g, ctx, g.units[1]!)).toBe(true); // 받은 유닛은 이번 페이즈 동안
  });
});

describe('예비 마커는 예비 유닛이 있는 헥스 수로 (5.4a·5.7d)', () => {
  it('전투 결과 등으로 예비가 풀리면 마커가 저절로 돌아옴', async () => {
    const { reserveMarkersFree } = await import('../src/engine/state');
    const ctx = ctxOf(synth());
    const a = makeUnit(def('a', 'allied', 'leg', 4), '2.02');
    const b = makeUnit(def('b', 'allied', 'leg', 4), '8.08');
    const c = makeUnit(def('c', 'allied', 'leg', 4), '2.02');
    let s = mkState([a, b, c]);
    s.reserveMarkers = { allied: 1 };
    s = goto(ctx, beginGame(ctx, s), 'mv.move');
    if (phasingSide(s.pos) !== 'allied') s = goto(ctx, advanceStep(ctx, s), 'mv.move');
    s = changeMode(ctx, s, 'a', 'combat', 'reserve');
    expect(reserveMarkersFree(s, 'allied')).toBe(0);
    s = changeMode(ctx, s, 'c', 'combat', 'reserve'); // 같은 스택은 마커 하나로
    expect(reserveMarkersFree(s, 'allied')).toBe(0);
    expect(() => changeMode(ctx, s, 'b', 'combat', 'reserve')).toThrow(/예비 마커/);
    // 5.7d: 전투 결과로 예비가 풀림 (엔진이 mode만 지움) → 마커가 돌아와 다른 스택에 쓸 수 있음
    for (const u of s.units) if (u.hex === '2.02') u.mode = null;
    expect(reserveMarkersFree(s, 'allied')).toBe(1);
    s = changeMode(ctx, s, 'b', 'combat', 'reserve');
    expect(reserveMarkersFree(s, 'allied')).toBe(0);
  });
  it('옛 저장(남은 수)은 처음 모드를 바꿀 때 전체 수로 바뀜', async () => {
    const { reserveMarkersFree } = await import('../src/engine/state');
    const ctx = ctxOf(synth());
    const a = makeUnit(def('a', 'allied', 'leg', 4), '2.02', 'combat', 'reserve');
    const b = makeUnit(def('b', 'allied', 'leg', 4), '8.08');
    let s = mkState([a, b]);
    s = goto(ctx, beginGame(ctx, s), 'mv.move');
    if (phasingSide(s.pos) !== 'allied') s = goto(ctx, advanceStep(ctx, s), 'mv.move');
    delete s.reservePool; s.reserveMarkers = { allied: 1 }; // 예전 방식: a가 하나 쓰고 1개 남음
    expect(reserveMarkersFree(s, 'allied')).toBe(1);
    s = changeMode(ctx, s, 'b', 'combat', 'reserve');
    expect(s.reservePool).toBe(true);
    expect(s.reserveMarkers!.allied).toBe(2);
    expect(reserveMarkersFree(s, 'allied')).toBe(0);
  });
});

describe('5.7d 결과를 받은 스택의 예비 마커', () => {
  it('방어 헥스의 예비 편제 트럭도 예비가 풀림', () => {
    const ctx = ctxOf(synth(), ['5.05', '5.06']);
    let hit = false;
    for (let seed = 1; seed <= 30 && !hit; seed++) {
      const tr = makeUnit({ id: 'tr', side: 'axis', name: 'Org Truck', kind: 'transport', organic: true, formation: 'F', faces: { move: { strength: 0, attackCapable: false, ma: 18, mobility: 'truck' } }, points: 1 } as UnitDef, '5.06');
      tr.mode = 'reserve'; // 5.7f 예외: 편제 트럭은 예비 가능
      let s = mkState([
        makeUnit(def('a1', 'allied', 'leg', 4, { faces: { combat: { strength: 20, attackCapable: true, ma: 4, mobility: 'leg' }, move: { strength: 5, attackCapable: true, ma: 8, mobility: 'leg' } } }), '5.05'),
        makeUnit(def('d1', 'axis', 'leg', 4, { steps: 3, re: 3 }), '5.06', 'combat', 'reserve'), tr,
      ], { dumps: [{ id: 'da', side: 'allied', hex: '5.05', tokens: 8 }, { id: 'dx', side: 'axis', hex: '5.06', tokens: 8 }] });
      s.rng.seed = seed;
      s = goto(ctx, s, 'cb.combat');
      s = Actions.attack(ctx, s, ['a1'], '5.06');
      const r = s.pending!.result.defender;
      if (!(r.loss || r.option)) continue;
      expect(s.units.find((u) => u.id === 'tr')!.mode).toBe('reserve');
      s = Actions.attackerChoice(ctx, s, { optionAsLoss: 0 });
      s = Actions.defenderChoice(ctx, s, { optionAsLoss: 1 });
      hit = true;
      const t = s.units.find((u) => u.id === 'tr')!;
      if (!t.dead && t.hex === '5.06') expect(t.mode).toBeNull();
      expect(s.units.find((u) => u.id === 'd1')!.mode).not.toBe('reserve');
    }
    expect(hit).toBe(true);
  });
});

describe('게임 전 배치에서 시작 모드 정하기', () => {
  it('배치하는 진영은 지상 유닛을 예비 등으로 — 상대 유닛·배치가 끝난 뒤에는 안 됨', async () => {
    const { buildSicily2Scenario } = await import('../src/scenarios/sicily2-build');
    const { setupSide } = await import('../src/engine/state');
    const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), terrain, meta);
    const ctx: Ctx = { map, rules: SICILY2_RULES };
    let s = beginGame(ctx, buildSicily2Scenario(read<any>('data/sicily2/scenarios/sicily2-1a.json'), read<any>('data/sicily2/counters.json'), map, { seed: 3 }));
    expect(s.setupPhase).toBeTruthy(); // 항공 배치가 없어도 시작 모드를 정할 차례가 있음
    const sd = setupSide(s)!;
    const zoc = enemyZoc(s, map, sd);
    const mine = s.units.find((u) => u.side === sd && onMapUnit(u) && u.kind === 'combat' && u.faces.combat && !zoc.has(u.hex!) && u.mode === null)!;
    const theirs = s.units.find((u) => u.side !== sd && onMapUnit(u) && u.kind === 'combat')!;
    // 5.7g·16.0f: 진지 헥스에서는 예비 모드로 시작할 수 없음
    const hog = { ...s, hedgehogs: [...s.hedgehogs, { hex: mine.hex!, side: sd, level: 1 } as GameState['hedgehogs'][number]] };
    expect(() => changeMode(ctx, hog, mine.id, 'combat', 'reserve')).toThrow(/5\.7g/);
    s = changeMode(ctx, s, mine.id, 'combat', 'reserve');
    expect(s.units.find((u) => u.id === mine.id)!.mode).toBe('reserve');
    expect(s.log.at(-1)).toMatch(/시작 모드/);
    expect(() => changeMode(ctx, s, theirs.id, 'move', null)).toThrow(/배치하는 진영/);
    while (s.setupPhase) s = applyCommand(ctx, s, cmd('finishSetupSide'));
    expect(() => changeMode(ctx, s, mine.id, 'combat', null)).toThrow(RuleError);
  });
});
const onMapUnit = (u: Unit) => !!u.hex && !u.hex.startsWith('box:') && !u.hex.startsWith('off:') && !u.dead;

describe('규칙 툴팁 이름은 지금 타이틀 것만', () => {
  it('다른 타이틀에서는 같은 번호에 Sicily II 이름이 붙지 않음', async () => {
    const { ruleTitle } = await import('../src/ui/ruleTitles');
    expect(ruleTitle('1.8a', SICILY2_RULES.ruleNames)).toMatch(/진영 협력.*시칠리아/);
    expect(ruleTitle('1.8a')).toBe('규칙 1.8a');
    expect(ruleTitle('4.5')).toMatch(/ZOC \(OCS\)/);
    expect(ruleTitle('Sicily II 1.2c', SICILY2_RULES.ruleNames)).toMatch(/항구/);
  });
});

describe('받은 보급은 플레이어가 놓을 곳을 고름 (13.6)', () => {
  it('놓을 곳이 둘 이상이면 기다렸다가 나눠 놓기, 다 놓기 전에는 다음 단계 불가', () => {
    const map = synth();
    const ctx: Ctx = { map, rules: { ...SICILY2_RULES, supplySources: () => ['1.01'], supplyEntryHexes: (_s, _c, side) => (side === 'allied' ? ['1.01', '1.02'] : null) } };
    let s = mkState([makeUnit(def('a', 'allied', 'leg', 4), '3.03'), makeUnit(def('x', 'axis', 'leg', 4), '9.09')], { supplyArrivals: [{ turn: 1, side: 'allied', hex: '5.05', tokens: 8 }] });
    s = beginGame(ctx, s);
    while (s.setupPhase) s = finishSetupSide(s, ctx);
    for (let i = 0; i < 40 && !(currentStep(s.pos).id === 'reinforcement' && phasingSide(s.pos) === 'allied'); i++) s = advanceStep(ctx, s);
    expect(currentStep(s.pos).id).toBe('reinforcement');
    expect(s.supplyToPlace?.[0]).toMatchObject({ side: 'allied', tokens: 8 });
    expect(() => advanceStep(ctx, s)).toThrow(/놓을 곳/);
    const id = s.supplyToPlace![0]!.id;
    expect(() => applyCommand(ctx, s, cmd('placeArrivedSupply', id, '5.05'))).toThrow(RuleError);
    s = applyCommand(ctx, s, cmd('placeArrivedSupply', id, '1.01', 3));
    expect(s.supplyToPlace![0]!.tokens).toBe(5);
    s = applyCommand(ctx, s, cmd('placeArrivedSupply', id, '1.02'));
    expect(s.supplyToPlace).toBeUndefined();
    expect(s.dumps.filter((d) => d.hex === '1.01').reduce((a, d) => a + d.tokens, 0)).toBeGreaterThanOrEqual(3);
    expect(s.dumps.find((d) => d.hex === '1.02')?.tokens).toBe(5);
    expect(() => advanceStep(ctx, s)).not.toThrow();
  });
});

describe('오버런은 공격 가능 유닛만 (8.1)', () => {
  it('HQ가 섞이면 거부, 전투 유닛만이면 됨', () => {
    const ctx = ctxOf(synth(), ['5.05', '5.06']);
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'leg', throwRange: 4, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'leg', throwRange: 2, throwMobility: 'truck' } } } as UnitDef, '5.05');
    const a = makeUnit(def('a', 'allied', 'leg', 4, { steps: 2, re: 2 }), '5.05');
    const d = makeUnit(def('d', 'axis', 'leg', 4), '5.06');
    let g = mkState([hq, a, d], { dumps: [{ id: 'sp', side: 'allied', hex: '5.05', tokens: 8 }] });
    g = goto(ctx, g, 'mv.move');
    for (const u of g.units) { u.outOfSupply = false; u.mode = null; u.phaseStartHex = u.hex; }
    expect(() => Actions.overrun(ctx, g, ['a', 'hq'], '5.06', true)).toThrow(/공격 가능 유닛만/);
    expect(() => Actions.overrun(ctx, g, ['a'], '5.06', true)).not.toThrow();
  });
});

describe('보급 경로는 평상시 지형 비용 (12.3d, 17.0c)', () => {
  it('날씨로 늘어난 비용(진흙)은 보급 범위에 영향 없음, 실제 이동에는 적용', async () => {
    const { dumpDrawArea } = await import('../src/engine/supply');
    const map = synth({}, [], 16);
    const ctx = ctxOf(map);
    const s = mkState([makeUnit(def('t', 'allied', 'truck', 8), '8.08')], { dumps: [{ id: 'd', side: 'allied', hex: '8.08', tokens: 4 }] });
    const clear = dumpDrawArea(s, ctx, 'allied', '8.08').size;
    map.moveLookup = (kind, _k, _m, _at, c) => (c.weather === 'mud' && kind === 'hex' ? 6 : undefined);
    s.weather = 'mud';
    expect(dumpDrawArea(s, ctx, 'allied', '8.08').size).toBe(clear);
    const moved = reachable(s, map, [s.units[0]!], 'movement');
    expect(moved.size).toBeLessThan(clear); // 실제 이동은 진흙 비용 (최소 1헥스만)
  });
});

describe('직접 보급 인접 헥스는 적 전투 유닛 헥스를 통하지 않음 (12.3c·d)', () => {
  it('저장소 옆 적 헥스를 거쳐 그 너머 유닛이 보급받지 않음', async () => {
    const map = synth(Object.fromEntries(['5.04', '4.04', '4.05', '6.04', '6.05'].map((h) => [h, ['mountain']])), [], 12); // 저장소에서 나가는 길은 5.06뿐
    const ctx = ctxOf(map);
    const mk = (withEnemy: boolean) => mkState([
      makeUnit(def('a', 'allied', 'leg', 4), '5.07'),
      ...(withEnemy ? [makeUnit(def('x', 'axis', 'leg', 4), '5.06')] : []),
    ], { dumps: [{ id: 'd', side: 'allied', hex: '5.05', tokens: 4 }] });
    const s0 = mk(false);
    expect(accessibleDumps(s0, ctx, 'allied', '5.07', s0.units[0]!).length).toBeGreaterThan(0);
    const s1 = mk(true);
    // 예전에는 적이 있는 인접 헥스 5.06을 출발점으로 삼아 닿았음
    expect(accessibleDumps(s1, ctx, 'allied', '5.07', s1.units[0]!).length).toBe(0);
  });
});

describe('편제는 같은 HQ·보급원으로 일반 보급 (12.6f)', () => {
  it('편제 유닛이 서로 다른 곳으로만 닿으면 한 곳을 고르고 나머지는 보급 부족', () => {
    const map = synth({}, [], 20);
    const ctx = ctxOf(map, ['1.10']);
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 3, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 2, throwMobility: 'truck' } } } as UnitDef, '6.10');
    const mk = (f?: string) => mkState([hq, makeUnit(def('a', 'allied', 'leg', 4, { formation: f }), '1.15'), makeUnit(def('b', 'allied', 'leg', 4, { formation: f }), '10.10')]);
    // 편제가 아니면 둘 다 보급 (a는 보급원 직접, b는 HQ)
    const s0 = mk(); runSupplyPhase(s0, ctx, 'allied');
    expect(s0.units.filter((u) => u.kind !== 'hq').every((u) => !u.outOfSupply)).toBe(true);
    // 같은 편제면 한 곳(같은 수면 보급원 직접)만 — b는 보급 부족
    const s1 = mk('F'); runSupplyPhase(s1, ctx, 'allied');
    expect(s1.units.find((u) => u.id === 'a')!.outOfSupply).toBe(false);
    expect(s1.units.find((u) => u.id === 'b')!.outOfSupply).toBe(true);
    expect(s1.log.some((l) => l.includes('12.6f'))).toBe(true);
    // 타이틀 훅: 편제 값이 없어도 묶음 (예: 편제 마커 없는 다단위 편제)
    const ctx2: Ctx = { map, rules: { ...ctx.rules, traceFormationOf: (_s, u) => (u.kind === 'hq' ? undefined : 'KG') } };
    const s2 = mk(); runSupplyPhase(s2, ctx2, 'allied');
    expect(s2.units.find((u) => u.id === 'b')!.outOfSupply).toBe(true);
  });
});

describe('탈출 성공 유닛은 스텝 손실만 남김 (12.8e)', () => {
  it('탄약·DG·연료·해제 표시는 떼고 스텝 손실은 유지', () => {
    const ctx = ctxOf(synth({}, [], 16), ['1.01']);
    let ok = false;
    for (let seed = 1; seed <= 40 && !ok; seed++) {
      const u = makeUnit(def('u', 'allied', 'track', 8, { steps: 2, re: 2 }), '12.12');
      u.stepsLost = 1; u.mode = 'dg'; u.internal = 'low'; u.fuel = 'cleanup'; u.released = true; u.exploitAr = 3;
      const s = mkState([u]); s.rng.seed = seed;
      const msg = breakout(s, ctx, s.units[0]!);
      if (!msg.includes(': 성공')) continue;
      ok = true;
      expect(s.units[0]).toMatchObject({ stepsLost: 1, mode: null, internal: 'ok', fuel: 'none', released: false, hex: null });
      expect(s.units[0]!.exploitAr).toBeUndefined();
    }
    expect(ok).toBe(true);
  });
  it('수송 포인트: 성공 굴림을 모두 먼저, 성공한 포인트만 복귀 턴 굴림 (A12)', () => {
    const ctx = ctxOf(synth({}, [], 16), ['1.01']);
    for (let seed = 1; seed <= 20; seed++) {
      const t = makeUnit({ id: 't', side: 'allied', name: 'Tr', kind: 'transport', points: 4, faces: { move: { strength: 0, attackCapable: false, ma: 12, mobility: 'truck' } } } as UnitDef, '12.12', 'move');
      const s = mkState([t]); s.rng.seed = seed;
      const msg = breakout(s, ctx, s.units[0]!);
      const m = msg.match(/① 성공 굴림[^)]*\) ([\d, ]+) → 성공 (\d) · 실패 (\d)/)!;
      expect(m).toBeTruthy();
      const rolls = m[1]!.split(', ').map(Number);
      const ok = rolls.filter((r) => r >= 5).length;
      expect(Number(m[2])).toBe(ok);
      const back = msg.match(/② 복귀 턴 굴림\(성공한 (\d)포인트\) ([\d, ]+)/);
      if (ok) expect(back![2]!.split(', ').length).toBe(ok); else expect(back).toBeNull();
      // 성공 포인트 합 = 복귀 묶음의 포인트 합
      expect(s.units.filter((u) => !u.dead).reduce((a, u) => a + (u.points ?? 0), 0)).toBe(ok);
    }
  });
});

describe('하역할 수 있는 항구 헥스 (13.2f)', () => {
  it('항구가 여럿인 헥스(ports)에도 하역', () => {
    const map = synth({}, [], 12);
    (map.hex('5.05')!.features as any).ports = [{ name: 'A', capacity: 2 }];
    const ctx = ctxOf(map);
    const tr = makeUnit({ id: 't', side: 'allied', name: 'Truck', kind: 'transport', points: 1, faces: { move: { strength: 0, attackCapable: false, ma: 12, mobility: 'truck' } } } as UnitDef, '5.05', 'move');
    let s = goto(ctx, mkState([tr], { dumps: [{ id: 'c', side: 'allied', hex: null, tokens: 4, onUnitId: 't' }] }), 'mv.move');
    s = Actions.unloadTruck(ctx, s, 't', 2);
    expect(s.dumps.find((d) => d.hex === '5.05')?.tokens).toBe(2);
    const t2 = structuredClone(tr); t2.hex = '7.07';
    const s2 = goto(ctx, mkState([t2], { dumps: [{ id: 'c', side: 'allied', hex: null, tokens: 4, onUnitId: 't' }] }), 'mv.move');
    expect(() => Actions.unloadTruck(ctx, s2, 't', 2)).toThrow(/13\.2f/);
  });
});

describe('노획한 수송 포인트의 이동 (13.2i)', () => {
  it('이동 페이즈에 노획하면 새 MP로 바로 움직일 수 있고, 다른 페이즈면 이번에는 못 움직임', () => {
    const ctx = ctxOf(synth());
    const mk = () => { const t = makeUnit({ id: 'tr', side: 'axis', name: 'tr', kind: 'transport', faces: { move: { strength: 0, attackCapable: false, ma: 18, mobility: 'truck' } }, points: 3 } as UnitDef, '5.05'); t.mpSpent = 10; t.moved = true; return mkState([t]); };
    let seen = 0;
    for (let seed = 1; seed <= 30 && seen < 1; seed++) {
      let s = mk(); s.rng.seed = seed; s = goto(ctx, s, 'mv.move');
      if (phasingSide(s.pos) !== 'allied') s = goto(ctx, advanceStep(ctx, s), 'mv.move');
      specializedCombat(s, ctx, '5.05', 'allied', false);
      const cap = s.units.filter((u) => u.side === 'allied' && u.kind === 'transport');
      if (!cap.length) continue;
      seen++;
      for (const u of cap) { expect(u.mpSpent).toBe(0); expect(u.moved).toBe(false); }
      let c = mk(); c.rng.seed = seed; c = goto(ctx, c, 'cb.combat');
      specializedCombat(c, ctx, '5.05', 'allied', false);
      for (const u of c.units.filter((x) => x.side === 'allied' && x.kind === 'transport')) expect(u.moved).toBe(true);
    }
    expect(seen).toBe(1);
  });
});

describe('보충 카운터 (13.5, 21.7)', () => {
  it('받은 Pax를 증원 진입점에 카운터로 놓고(21.7을 쓰는 타이틀은 보급받는 사령부 헥스도), 그 헥스에서 재건에 씀', () => {
    const base = ctxOf(synth(), ['5.05']);
    const entry = (_s: GameState, _c: unknown, side: string) => (side === 'allied' ? ['1.05'] : null);
    // 21.7을 쓰지 않으면 증원 진입점(1.05)만 — 사령부 헥스는 안 됨
    const plain: Ctx = { ...base, rules: { ...base.rules, replCounters: true, replEntryHexes: entry as never, revisedRebuilds: false } };
    const p0 = goto(plain, mkState([makeUnit(def('x', 'allied', 'leg', 4), '9.09')]), 'reinforcement');
    p0.repls.allied = { pax: 1, eq: 0, choice: 0, air: 0 };
    expect(() => applyCommand(plain, p0, cmd('placeRepl', 'pax', '5.05'))).toThrow(/증원 진입점/);
    expect(applyCommand(plain, p0, cmd('placeRepl', 'pax', '1.05')).units.some((u) => u.kind === 'repl' && u.hex === '1.05')).toBe(true);
    const ctx: Ctx = { ...base, rules: { ...base.rules, replCounters: true, replEntryHexes: entry as never, revisedRebuilds: true } };
    const hq = makeUnit({ id: 'hq', side: 'allied', name: 'HQ', kind: 'hq', faces: { combat: { strength: 5, attackCapable: false, ma: 6, mobility: 'truck', throwRange: 6, throwMobility: 'truck' }, move: { strength: 1, attackCapable: false, ma: 12, mobility: 'truck', throwRange: 3, throwMobility: 'truck' } } } as UnitDef, '5.05');
    const inf = makeUnit(def('inf', 'allied', 'leg', 4), null); inf.dead = true;
    let g = goto(ctx, mkState([hq, inf]), 'reinforcement');
    g.repls.allied = { pax: 1, eq: 0, choice: 0, air: 0 };
    expect(() => Actions.rebuild(ctx, g, 'inf', '5.05')).toThrow(/보충 카운터/); // 풀에만 있고 지도에 없음
    expect(() => applyCommand(ctx, g, cmd('placeRepl', 'pax', '7.07'))).toThrow(/사령부 헥스/);
    g = applyCommand(ctx, g, cmd('placeRepl', 'pax', '5.05'));
    expect(g.repls.allied.pax).toBe(0);
    const r = g.units.find((u) => u.kind === 'repl')!;
    expect(r).toMatchObject({ hex: '5.05', type: 'pax', orientation: 'move', re: 0.25 });
    g = Actions.rebuild(ctx, g, 'inf', '5.05');
    expect(g.units.find((u) => u.id === 'inf')!.hex).toBe('5.05');
    expect(g.units.some((u) => u.kind === 'repl')).toBe(false);
  });
});

describe('첫 플레이어 고르기 (2.3)', () => {
  it('굴림에서 이긴 쪽만 고르고, 시나리오·타이틀이 정한 턴에는 뒤집을 수 없음', () => {
    const ctx = ctxOf(synth());
    let s = goto(ctx, mkState([]), 'firstPlayer');
    const r = s.firstPlayerRolls!;
    expect(r).toBeDefined();
    const win = r.axis > r.allied ? 'axis' : 'allied', lose = win === 'axis' ? 'allied' : 'axis';
    expect(actorOf(s, cmd('chooseFirst', lose))).toBe(win);
    s = Actions.chooseFirst(s, lose);
    expect(s.pos.firstPlayer).toBe(lose);
    // 정해진 턴: 굴림 없음
    s = { ...s, firstPlayerRolls: undefined };
    expect(() => Actions.chooseFirst(s, win)).toThrow(RuleError);
    expect(Actions.chooseFirst(s, lose).pos.firstPlayer).toBe(lose);
    expect(actorOf(s, cmd('chooseFirst', win))).toBe('either');
  });
});

describe('할 것이 없는 돌파 페이즈 넘기기 (11.0)', () => {
  it('돌파·예비 모드 유닛·활성 항공기·함선이 없으면 다음 단계가 돌파 페이즈를 넘김, 예비 유닛이 있으면 멈춤 — 옛 판(표시 없음)은 그대로', () => {
    const ctx = ctxOf(synth(), ['3.03', '9.09']); // 보급원이 없으면 보급 페이즈에 유닛이 사라짐
    const mk = () => mkState([makeUnit(def('a1', 'allied', 'leg', 4) as UnitDef, '3.03', 'combat'), makeUnit(def('x1', 'axis', 'leg', 4) as UnitDef, '9.09', 'combat')]);
    const at = goto(ctx, mk(), 'cb.combat');
    expect(at.skipIdleExploit).toBe(true);
    expect(currentStep(advanceSkippingIdle(ctx, at).pos).id).not.toMatch(/^ex\./);
    const withRes = structuredClone(at); withRes.units.find((u) => u.side === phasingSide(at.pos))!.mode = 'reserve'; // 첫 플레이어는 굴림으로 정해짐
    expect(currentStep(advanceSkippingIdle(ctx, withRes).pos).id).toBe('ex.move');
    const old = structuredClone(at); delete old.skipIdleExploit;
    expect(currentStep(advanceSkippingIdle(ctx, old).pos).id).toBe('ex.move');
    // 탈출 단계(12.8e): 보급 부족 유닛이 없으면 넘김, 있으면 멈춤. 옛 판(표시 없음)은 멈춤
    const rf = goto(ctx, mk(), 'reinforcement');
    expect(currentStep(advanceSkippingIdle(ctx, rf).pos).id).toBe('mv.move');
    const oos = structuredClone(rf); oos.units.find((u) => u.side === phasingSide(rf.pos))!.outOfSupply = true;
    expect(currentStep(advanceSkippingIdle(ctx, oos).pos).id).toBe('mv.breakout');
    const old2 = structuredClone(rf); delete old2.skipIdleSteps;
    expect(currentStep(advanceSkippingIdle(ctx, old2).pos).id).toBe('mv.breakout');
    // 포병 포격 단계: 쏠 대상·항공기·함선이 없으면 넘김 (보급 페이즈 뒤 반응 페이즈도 넘어가 전투 단계로)
    const sup = goto(ctx, mk(), 'supply');
    expect(currentStep(advanceSkippingIdle(ctx, sup).pos).id).toBe('cb.combat');
    const oldSup = structuredClone(sup); delete oldSup.skipIdleSteps;
    expect(currentStep(advanceSkippingIdle(ctx, oldSup).pos).id).toBe('cb.barrage');
    // 정비 페이즈(수준 2): 비활성 항공기·공수 유닛이 없으면 넘김. 수준 1로 만든 판은 멈춤
    const fp = goto(ctx, mk(), 'firstPlayer');
    expect(currentStep(advanceSkippingIdle(ctx, fp).pos).id).toBe('reinforcement');
    const lv1 = structuredClone(fp); lv1.skipIdleSteps = true;
    expect(currentStep(advanceSkippingIdle(ctx, lv1).pos).id).toBe('refit');
    const para = structuredClone(fp); para.units.find((u) => u.side === phasingSide({ ...fp.pos, playerTurn: 1, stepIndex: 0 }))!.para = true;
    const planCtx: Ctx = { ...ctx, rules: { ...ctx.rules, airDrop: undefined } }; // Sicily II는 연합 공수 계획을 생략(3.3b) — 계획이 있는 일반 규칙으로
    expect(currentStep(advanceSkippingIdle(planCtx, para).pos).id).toBe('refit');
  });
});

describe('항공 포격을 한 단계씩 (점검 목록 A2 — stepwise)', () => {
  it('요격 없으면 대공 대기 → strikeFlak → 포격 대기 → strikeRoll에서만 포격표를 굴림', () => {
    const ctx = ctxOf(synth());
    const b = { id: 'b', side: 'allied' as const, name: 'bomber', airType: 'T' as const, range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 6 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 3 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const e = makeUnit(def('e', 'axis', 'leg', 4), '5.08');
    let g = goto(ctx, mkState([e], { aircraft: [b], airbases: [{ hex: '5.01', side: 'allied', level: 1 }] } as Partial<GameState>), 'mv.barrage');
    g = Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08', stepwise: true });
    expect(g.airStrike?.stage).toBe('flak');
    expect(g.log.some((l) => /대공 사격 굴림/.test(l))).toBe(false);
    expect(() => Actions.mission(ctx, g, { type: 'barrage', aircraftIds: ['b'], target: '5.08' })).toThrow();
    g = Actions.strikeFlak(ctx, g);
    expect(g.log.some((l) => /대공 사격 굴림/.test(l))).toBe(true);
    if (!g.airStrike) return; // 격추되면 임무 취소 (드묾)
    expect(g.airStrike.stage).toBe('strike');
    const before = g.lastBarrage;
    g = Actions.strikeRoll(ctx, g);
    expect(g.airStrike).toBeNull();
    expect(g.lastBarrage).not.toBe(before);
    expect(g.lastBarrage!.fire).toBe('air');
    expect(g.lastBarrage!.stepwise).toBe(true);
  });
});

describe('공수 강하를 짐마다 하나씩 (점검 목록 A3 — stepwise)', () => {
  it('보급 2T: 비행 뒤 판정 대기, strikeDrop 한 번에 1T씩 굴리고, 끝나면 성공한 만큼 놓고 귀환', () => {
    const m = synth();
    const ctx = ctxOf(m, ['5.01']);
    const tpt = { id: 't', side: 'allied' as const, name: 'C-47', airType: 'Tpt', range: 20, full: { airCombat: 0, airCombatParen: true, barrage: 0, capacityT: 2 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 0, capacityT: 1 }, stepsLost: 0 as const, active: true, base: '5.01', flown: false, dead: false };
    const s0 = mkState([], { airbases: [{ hex: '5.01', side: 'allied', level: 2 }], aircraft: [tpt] as never, dumps: [{ id: 'd', side: 'allied', hex: '5.01', tokens: 8 }] });
    let g = goto(ctx, s0, 'mv.move');
    g = Actions.mission(ctx, g, { type: 'drop', aircraftIds: ['t'], target: '5.06', cargoTokens: 2, stepwise: true });
    expect(g.airStrike?.stage).toBe('drop');
    expect(g.dumps.find((d) => d.id === 'd')!.tokens).toBe(6); // 출발 기지에서 냄
    expect(g.log.filter((l) => /보급 공수 1T/.test(l)).length).toBe(0);
    g = Actions.strikeDrop(ctx, g);
    expect(g.log.filter((l) => /보급 공수 1T/.test(l)).length).toBe(1);
    expect(g.airStrike?.dropIdx).toBe(1);
    g = Actions.strikeDrop(ctx, g);
    expect(g.airStrike).toBeNull();
    const ok = g.lastStrikeDrop!.results.filter((r) => r.ok).length;
    expect(g.dumps.filter((d) => d.hex === '5.06').reduce((a, d) => a + d.tokens, 0)).toBe(ok);
  });
});

describe('자동 보급 지불 순서 (QA s8 X7·L8)', () => {
  const D = (id: string, tokens: number) => ({ id, side: 'allied', hex: '1.01', tokens }) as GameState['dumps'][number];
  it('2헥스 밖 저장소는 가까운 저장소를 다 쓴 뒤에 — 옆 헥스 8T를 두고 9헥스 밖 1T에서 빼지 않음', () => {
    const far = D('far', 1), near = D('near', 8);
    expect(payTokens([{ dump: far, via: 'hq', dist: 9 }, { dump: near, via: null, dist: 1 }], 1)).toBe(true);
    expect([far.tokens, near.tokens]).toEqual([1, 7]);
  });
  it('2헥스 안에서는 작은 저장소부터 (큰 SP를 덜 쪼갬)', () => {
    const a = D('a', 1), b = D('b', 4);
    expect(payTokens([{ dump: b, via: null, dist: 0 }, { dump: a, via: null, dist: 2 }], 1)).toBe(true);
    expect([a.tokens, b.tokens]).toEqual([0, 4]);
  });
});

describe('게임 규칙 훅: railHexUsable · afterMove · onGameStart (Case Blue·GBII 궤간 13.3f용)', () => {
  const hs = ['2.02', '2.03', '2.04', '2.05', '2.06'];
  const mk = (extra: Partial<GameRules>) => {
    const m = synth({}, hs.slice(0, -1).map((h, i) => ({ hexes: [h, hs[i + 1]!] as [string, string], railroad: true })));
    for (const h of ['2.02', '2.06']) m.hex(h)!.features.settlement = 'village' as never;
    const ctx: Ctx = { map: m, rules: { ...SICILY2_RULES, supplySources: () => ['2.02'], railCap: () => 10, ...extra } };
    return ctx;
  };
  const truck = () => { const x = makeUnit(def('t', 'allied', 'truck', 10), '2.02'); x.orientation = 'move'; return x; };
  it('railHexUsable: 경로 중간 헥스를 못 쓰면 철도 경로·하차망에서 빠짐, 경로는 path로', () => {
    const open = mk({});
    expect(railRoutePath(mkState([]), open, 'allied', '2.02', '2.06')!.path).toEqual(hs);
    const cut = mk({ railHexUsable: (_s, side, h) => !(side === 'allied' && h === '2.04') });
    expect(railRoute(mkState([]), cut, 'allied', '2.02', '2.06')).toBeNull();
    expect(railRoute(mkState([]), cut, 'axis', '2.02', '2.06')).not.toBeNull();
    const s = goto(cut, mkState([truck()]), 'mv.move');
    expect(() => Actions.rail(cut, s, ['t'], 0, '2.02', '2.06')).toThrow(/13\.3e/);
  });
  it('railHexUsable의 use: 보급선 추적(trace)은 되고 철도 수송(cargo)은 막을 수 있음 (Case Blue 1.12c)', () => {
    const ctx = mk({ railHexUsable: (_s, _side, h, use) => !(h === '2.04' && use === 'cargo') });
    const s = mkState([]);
    expect(railRoute(s, ctx, 'allied', '2.02', '2.06')).toBeNull();
    expect(railNetwork(s, ctx, 'allied', ['2.02'], true).reached.has('2.06')).toBe(true);
    expect(railNetwork(s, ctx, 'allied', ['2.02'], false).reached.has('2.06')).toBe(false);
  });
  it('afterMove: 철도 수송은 지나간 철도 헥스, 지상 이동은 지나간 헥스를 받고 돌려준 줄을 기록에', () => {
    const seen: Array<{ kind: string; path: string[]; phase: string | null }> = [];
    const ctx = mk({ afterMove: (_s, _c, m) => { seen.push({ kind: m.kind, path: m.path, phase: m.phase }); return [`궤간 시험: ${m.path.length}헥스`]; } });
    let s = goto(ctx, mkState([truck()]), 'mv.move');
    s = Actions.rail(ctx, s, ['t'], 0, '2.02', '2.06');
    expect(seen[0]).toEqual({ kind: 'rail', path: hs, phase: 'movement' });
    expect(s.log.at(-1)).toBe('궤간 시험: 5헥스');
    const g = goto(ctx, mkState([makeUnit(def('m', 'allied', 'leg', 4), '5.05')]), 'mv.move');
    moveUnits(ctx, g, ['m'], '5.07');
    expect(seen[1]!.kind).toBe('ground');
    expect(seen[1]!.path[0]).toBe('5.05');
    expect(seen[1]!.path.at(-1)).toBe('5.07');
  });
  it('onGameStart: 배치가 없으면 beginGame에서 한 번, 다시 부르지 않음', () => {
    let calls = 0;
    const ctx = mk({ onGameStart: () => { calls++; return ['궤간 고정']; } });
    const s = beginGame(ctx, mkState([]));
    expect(calls).toBe(1);
    expect(s.started).toBe(true);
    expect(s.log).toContain('궤간 고정');
  });
});
