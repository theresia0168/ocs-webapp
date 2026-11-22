// 뼈대 확인용 가짜 시나리오.
// ⚠ 유닛 이름·수치·배치는 실제 Sicily II 카운터·시나리오가 아니다. VASSAL 카운터를 추출하면 교체한다.

import { makeUnit, type Aircraft, type Ship, type UnitDef, type UnitFace } from '../engine/units';
import { newGame } from '../engine/state';
import type { GameState } from '../engine/game';

const f = (strength: number, ma: number, mobility: UnitFace['mobility'], extra: Partial<UnitFace> = {}): UnitFace => ({ strength, ma, mobility, attackCapable: true, ...extra });

type D = Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'>;
const defs: Array<[D, string]> = [
  // 연합 (겔라·리카타 상륙 지역)
  [{ id: 'A1', side: 'allied', name: 'TEST 보병연대 A', nationality: 'American', type: 'inf', ar: 3, faces: { combat: f(5, 4, 'leg'), move: f(2, 10, 'truck') } }, '40.07'],
  [{ id: 'A2', side: 'allied', name: 'TEST 전차대대 A', nationality: 'American', type: 'arm', combatClass: 'armor', at: 'heavy', ar: 4, re: 0.5, faces: { combat: f(6, 8, 'track'), move: f(3, 14, 'track') } }, '40.07'],
  [{ id: 'A3', side: 'allied', name: 'TEST 보병사단 B', nationality: 'American', type: 'inf', ar: 3, re: 3, steps: 3, faces: { combat: f(12, 4, 'leg'), move: f(6, 8, 'leg') } }, '34.07'],
  [{ id: 'A4', side: 'allied', name: 'TEST 포병대대 A', nationality: 'American', type: 'art', kind: 'artillery', ar: 2, re: 0.5, range: 4, faces: { combat: f(1, 6, 'truck', { barrage: 8 }), move: f(1, 10, 'truck', { barrage: 4 }) } }, '41.07'],
  [{ id: 'AHQ', side: 'allied', name: 'TEST 군단 HQ', nationality: 'American', type: 'hq', kind: 'hq', faces: { combat: f(5, 6, 'truck', { throwRange: 8, throwMobility: 'truck' }), move: f(1, 12, 'truck', { throwRange: 4, throwMobility: 'truck' }) } }, '41.07'],
  [{ id: 'AT1', side: 'allied', name: 'TEST 트럭 2', nationality: 'American', type: 'trk', kind: 'transport', points: 2, faces: { move: f(0, 30, 'truck', { attackCapable: false }) } }, '40.07'],
  // 추축
  [{ id: 'X1', side: 'axis', name: 'TEST 보병연대 X', nationality: 'Italian', type: 'inf', ar: 2, faces: { combat: f(4, 4, 'leg'), move: f(2, 7, 'leg') } }, '40.10'],
  [{ id: 'X2', side: 'axis', name: 'TEST 기갑척탄병 X', nationality: 'German', type: 'mech', combatClass: 'mech', at: 'light', ar: 4, faces: { combat: f(7, 8, 'track'), move: f(3, 14, 'track') } }, '38.17'],
  [{ id: 'X3', side: 'axis', name: 'TEST 해안경비대대 X', nationality: 'Italian', type: 'inf', ar: 1, re: 0.5, faces: { combat: f(1, 2, 'leg'), move: f(1, 4, 'leg') } }, '52.18'],
  [{ id: 'XHQ', side: 'axis', name: 'TEST 군 HQ', nationality: 'German', type: 'hq', kind: 'hq', faces: { combat: f(5, 6, 'truck', { throwRange: 8, throwMobility: 'truck' }), move: f(1, 12, 'truck', { throwRange: 4, throwMobility: 'truck' }) } }, '38.17'],
  [{ id: 'X4', side: 'axis', name: 'TEST 포병대대 X', nationality: 'German', type: 'art', kind: 'artillery', ar: 3, re: 0.5, range: 3, faces: { combat: f(1, 6, 'truck', { barrage: 6 }), move: f(1, 10, 'truck', { barrage: 3 }) } }, '40.11'],
];

const fighter = (id: string, side: 'axis' | 'allied', name: string, nat: string, base: string): Aircraft => ({
  id, side, name, nationality: nat, airType: 'F', range: 25,
  full: { airCombat: 4, airCombatParen: false, barrage: 2 }, reduced: { airCombat: 2, airCombatParen: false, barrage: 1 },
  stepsLost: 0, active: true, base, flown: false, dead: false,
});
const bomber = (id: string, side: 'axis' | 'allied', name: string, nat: string, base: string): Aircraft => ({
  id, side, name, nationality: nat, airType: 'T', range: 20,
  full: { airCombat: 1, airCombatParen: true, barrage: 8 }, reduced: { airCombat: 0, airCombatParen: true, barrage: 4 },
  stepsLost: 0, active: true, base, flown: false, dead: false,
});

const ships: Ship[] = [
  { id: 'S1', side: 'allied', name: 'TEST 순양함', kind: 'ship', barrage: 12, barrageDamaged: 6, range: 3, flak: 1, protection: 2, slow: false, damaged: false, dg: false, hex: '40.05', mpSpent: 0, firedGroundTurn: null, firedPhase: false, dead: false },
];

export function demoScenario(seed?: number): GameState {
  const units = defs.map(([d, hex]) => makeUnit(d, hex));
  return newGame({
    scenarioId: 'sicily2-demo', rulesId: 'sicily2', firstPlayer: 'allied', turn: 1, lastTurn: 20, seed,
    units,
    dumps: [
      { id: 'DA1', side: 'allied', hex: '40.07', tokens: 12 },
      { id: 'DX1', side: 'axis', hex: '38.17', tokens: 12 },
    ],
    aircraft: [
      fighter('AF1', 'allied', 'TEST Spitfire', 'Commonwealth', 'off:Malta'),
      bomber('AB1', 'allied', 'TEST B-25', 'American', 'off:Tunisia'),
      fighter('XF1', 'axis', 'TEST Bf 109', 'German', '45.12'),
      bomber('XB1', 'axis', 'TEST Ju 87', 'German', '45.12'),
    ],
    airbases: [{ hex: '45.12', side: 'axis', level: 2 }],
    ships,
    ports: { '40.07': { owner: 'allied', hits: 0, usedT: 0 }, '34.07': { owner: 'allied', hits: 0, usedT: 0 }, '52.18': { owner: 'axis', hits: 0, usedT: 0 }, '57.33': { owner: 'axis', hits: 0, usedT: 0 } },
    supplyArrivals: [{ turn: 2, side: 'allied', hex: '40.07', tokens: 8 }],
  });
}

export const DEMO_HEXES = defs.map(([, h]) => h);

// ---------------- 실제 카운터 + 가짜 배치 ----------------
// 카운터 수치·이미지는 data/sicily2/counters.json (실물). 배치·보급량은 확인용 가짜 (시나리오 .vsav 미적용).

import { aircraftFromCounter, shipFromCounter, unitFromCounter, type CounterFile } from './counters';

const DEMO_PLACEMENT: Array<[number, string]> = [
  // 연합 (겔라·리카타·시라쿠사)
  [23, '40.07'], [9, '40.07'], [3, '40.07'], [43, '41.07'], [36, '41.07'], [26, '45.06'], [33, '40.08'],
  [24, '34.07'], [78, '52.03'], [91, '52.03'],
  // 추축
  [198, '40.10'], [147, '40.11'], [156, '38.17'], [158, '38.17'], [179, '38.17'], [135, '34.14'], [199, '52.18'], [226, '43.05'],
];

export function demoFromCounters(cf: CounterFile, seed?: number): GameState {
  const byN = new Map(cf.units.map((u) => [u.n, u]));
  const units = DEMO_PLACEMENT.map(([n, hex]) => unitFromCounter(byN.get(n)!, hex));
  const airN = new Map(cf.aircraft.map((a) => [a.n, a]));
  const shipN = new Map(cf.ships.map((s) => [s.n, s]));
  return newGame({
    scenarioId: 'sicily2-demo-real', rulesId: 'sicily2', firstPlayer: 'allied', turn: 1, lastTurn: 20, seed,
    units,
    dumps: [
      { id: 'DA1', side: 'allied', hex: '40.07', tokens: 16 },
      { id: 'DA2', side: 'allied', hex: '52.03', tokens: 8 },
      { id: 'DX1', side: 'axis', hex: '38.17', tokens: 16 },
    ],
    aircraft: [
      aircraftFromCounter(airN.get(112)!, 'off:Malta'),
      aircraftFromCounter(airN.get(52)!, 'off:Tunisia'),
      aircraftFromCounter(airN.get(180)!, '45.12'),
      aircraftFromCounter(airN.get(185)!, '45.12'),
    ],
    airbases: [{ hex: '45.12', side: 'axis', level: 2 }],
    ships: [shipFromCounter(shipN.get(125)!, '40.05'), shipFromCounter(shipN.get(124)!, '51.02')],
    ports: { '40.07': { owner: 'allied', hits: 0, usedT: 0 }, '34.07': { owner: 'allied', hits: 0, usedT: 0 }, '52.03': { owner: 'allied', hits: 0, usedT: 0 }, '52.18': { owner: 'axis', hits: 0, usedT: 0 }, '57.33': { owner: 'axis', hits: 0, usedT: 0 } },
    supplyArrivals: [{ turn: 2, side: 'allied', hex: '40.07', tokens: 8 }],
  });
}

export const DEMO_REAL_HEXES = DEMO_PLACEMENT.map(([, h]) => h);
