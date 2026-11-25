// Case Blue + GBII 1.5 보급표, 1.12a 철도·해상 수송량 (VASSAL 모듈 CB Axis/Soviet Supply Tables.jpg).

import type { GameRules, GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { logp } from '../../engine/game';
import { roll2d6 } from '../../engine/rng';
import { cbDate, ym } from './calendar';
import { cbEdgeSources, cbMap } from './area';
import { halve, moscowFallen } from './control';
import { cbScenario, type CbMapSet } from './state';
import type { CbFeature } from './feature';

/** 2d6 → 표의 행 (2–3, 4–5, 6–8, 9–10, 11–12) */
const diceRow = (r: number): number => (r <= 3 ? 0 : r <= 5 ? 1 : r <= 8 ? 2 : r <= 10 ? 3 : 4);
/** 독일 보급표: 보급 상태 1 이하 … 13 이상 */
const GE_SUPPLY = [
  [1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13],
  [2, 2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 15, 18],
  [2, 3, 4, 5, 6, 8, 10, 11, 12, 13, 15, 18, 21],
  [2, 3, 5, 6, 7, 9, 12, 13, 14, 15, 17, 20, 24],
  [3, 4, 5, 6, 8, 10, 13, 14, 16, 18, 20, 24, 28],
];
/** 소련 보급표: 보급 상태 1 이하 … 12 이상 */
const SV_SUPPLY = [
  [1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14],
  [2, 3, 5, 6, 8, 10, 11, 13, 14, 16, 18, 19],
  [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24],
  [2, 5, 7, 9, 12, 14, 16, 18, 21, 23, 25, 28],
  [3, 5, 8, 10, 13, 15, 18, 20, 23, 25, 28, 30],
];
/** 독일 보급 상태의 시기: 0 = 41년 10–11월(9월 포함), 1 = 41년 12월–42년 1월, 2 = 42년 2–3월, 3 = 42년 4–12월, 4 = 43년 1월 이후 */
const gePeriod = (y: number, m: number): number => (ym(y, m) <= ym(1941, 11) ? 0 : ym(y, m) <= ym(1942, 1) ? 1 : ym(y, m) <= ym(1942, 3) ? 2 : ym(y, m) <= ym(1942, 12) ? 3 : 4);
const GE_STATUS: Record<CbMapSet, number[]> = { GBII: [6, 4, 5, 5, 4], EatG: [2, 1, 2, 3, 4], CB: [0, 1, 1, 2, 2] };
const SV_STATUS: Record<CbMapSet, number[]> = { GBII: [5, 5], EatG: [3, 5], CB: [1, 2] }; // 1941 / 1942–43
/** 철도 수송량: 독일은 41년 10–11월 / 12–1월 / 42년 2–3월 / 4월 이후, 소련은 1941 / 1942 이후 */
const GE_RAIL: Record<CbMapSet | 'main', number[]> = { GBII: [4, 0, 4, 5], EatG: [2, 0, 2, 4], CB: [0, 0, 1, 2], main: [5, 3, 3, 4] };
const SV_RAIL: Record<CbMapSet | 'main', number[]> = { GBII: [9, 10], EatG: [4, 6], CB: [2, 2], main: [6, 8] };

/** 도착표의 '역사상 주공(Schwerpunkt / Main Effort)' — 1.5a: 전체 캠페인이 아니면 이 배정을 따른다 */
export function cbMainEffort(side: Side, y: number, m: number): CbMapSet {
  const t = ym(y, m);
  if (side === 'axis') return t <= ym(1942, 5) ? 'GBII' : 'EatG';
  if (t <= ym(1942, 3)) return 'GBII';
  if (t === ym(1942, 6)) return 'GBII';
  return 'EatG';
}

/** 보급 상태 (지도 세트 합계 + 수정). 유전·모스크바·아스트라한 수정은 아직 넣지 않았다 */
export function cbSupplyStatus(side: Side, sets: CbMapSet[], y: number, m: number, d: number, noMain = false): number {
  let st = 0;
  for (const k of sets) st += side === 'axis' ? GE_STATUS[k][gePeriod(y, m)]! : SV_STATUS[k][y <= 1941 ? 0 : 1]!;
  if (!noMain && sets.includes(cbMainEffort(side, y, m))) st += 2;
  // 소련 '스탈린그라드 수송' −1: 1942년 11월 19일 – 1943년 1월 29일, 그 지역(EatG)이 게임에 없을 때
  if (side === 'allied' && !sets.includes('EatG')) {
    const day = ym(y, m) * 100 + d;
    if (day >= ym(1942, 11) * 100 + 19 && day <= ym(1943, 1) * 100 + 29) st -= 1;
  }
  return st;
}

/** 보급표 값: 2d6 합과 보급 상태 → SP */
export function cbSupplyRoll(side: Side, dice: number, status: number): number {
  const t = side === 'axis' ? GE_SUPPLY : SV_SUPPLY;
  return t[diceRow(dice)]![Math.max(1, Math.min(t[0]!.length, status)) - 1]!;
}

export function cbRailCap(side: Side, sets: CbMapSet[], y: number, m: number, noMain = false): number {
  const t = side === 'axis' ? GE_RAIL : SV_RAIL;
  const i = side === 'axis' ? Math.min(3, gePeriod(y, m)) : y <= 1941 ? 0 : 1;
  let cap = 0;
  for (const k of sets) cap += t[k][i]!;
  if (!noMain && sets.includes(cbMainEffort(side, y, m))) cap += t.main[i]!;
  return cap;
}

/** 새 SP가 놓일 곳: 1.8의 '지도 가장자리 철도·도로 헥스' 가운데 아군 사령부에 가장 가깝고 적이 없는 곳 (도시 진입 헥스 선택은 수동) */
function supplyEntryHex(s: GameState, map: MapData, side: Side): HexId | null {
  const src = cbEdgeSources(map, s)[side].filter((h) => !s.units.some((u) => u.side !== side && u.hex === h && !u.dead));
  if (!src.length) return null;
  const hqs = s.units.filter((u) => u.side === side && u.kind === 'hq' && u.hex && !u.dead && map.hex(u.hex));
  if (!hqs.length) return src[0]!;
  let best = src[0]!, bd = Infinity;
  for (const h of src) {
    const a = map.hex(h)!;
    for (const q of hqs) { const b = map.hex(q.hex!)!; const d = Math.abs(a.q! - b.q!) + Math.abs(a.r! - b.r!) + Math.abs(a.q! + a.r! - b.q! - b.r!); if (d < bd) { bd = d; best = h; } }
  }
  return best;
}

/** 증원 페이즈의 보급표 굴림 (1.5). 시나리오가 턴당 SP를 정했으면 굴리지 않는다 */
function supplyRoll(s: GameState, side: Side): string[] {
  const sc = cbScenario(s);
  const d = cbDate(s.pos.turn);
  const map = cbMap();
  const fixed = sc?.supplyStatus;
  if (!sc || (!sc.mapSets?.length && fixed === undefined) || sc.spPerTurn?.[side] !== undefined || !d || !map) return [];
  const sets = sc.mapSets ?? [];
  const main = cbMainEffort(side, d[0], d[1]);
  const status = fixed ?? cbSupplyStatus(side, sets, d[0], d[1], d[2], sc.noMainEffort);
  // 4.7a: 모스크바가 넘어가 있으면 소련 보급표 굴림은 늘 2 (표의 최저 줄)
  const plum = side === 'allied' && moscowFallen(s);
  const r = plum ? 2 : roll2d6(s.rng).total;
  let sp = cbSupplyRoll(side, r, status);
  const f = sc.supplyFactor;
  if (f) sp = f.round === 'up' ? Math.ceil(sp * f.mult) : Math.floor(sp * f.mult);
  const who = side === 'axis' ? '추축' : '소련';
  const hex = supplyEntryHex(s, map, side);
  const why = fixed !== undefined ? '시나리오가 정한 칸' : `지도 세트 ${sets.join('·')}, ${sc.noMainEffort ? '주공 없음' : `주공 ${main}${sets.includes(main) ? ' +2' : ''}`}`;
  const lines = [`보급 상태 ${status} (${why}) · 2d6 = ${r}${plum ? ' (모스크바 함락: 굴리지 않고 2, 4.7a)' : ''} → ${sp} SP${f ? ` (시나리오: ×${f.mult})` : ''}`];
  if (hex && sp > 0) {
    s.dumps.push({ id: `D${s.nextId++}`, side, hex, tokens: sp * 4 });
    lines.push(`${hex}에 놓음 — 지도 가장자리 진입 헥스(1.8). 도시 진입 헥스로 받으려면 직접 옮기세요`);
  } else if (sp > 0) lines.push('놓을 진입 헥스가 없음 — 직접 배치하세요');
  lines.push('유전·모스크바·아스트라한 수정은 아직 자동으로 넣지 않음');
  logp(s, `${who} 보급표 (1.5): 상태 ${status}, 2d6 ${r} → ${sp} SP${hex ? ` → ${hex}` : ''}`);
  return lines;
}

/** 1.12a 철도 수송량: 지도 세트별 값 + 주공 보너스. 엔진은 수송량이 하나라 쓰는 세트의 합계로 둔다 (세트별 한도·목적지 세트 규칙은 수동) */
export const cbRailCapOf: GameRules['railCap'] = (s, side) => {
  const sc = cbScenario(s);
    if (sc?.railCap?.[side] !== undefined) return sc.railCap[side]!;
    const d = cbDate(s.pos.turn);
    if (!sc?.mapSets?.length || !d) return 0;
    const base = cbRailCap(side, sc.mapSets, d[0], d[1], sc.noMainEffort);
    const f = sc.supplyFactor;
    const cap = f ? (f.round === 'up' ? Math.ceil(base * f.mult) : Math.floor(base * f.mult)) : base;
    // 4.7a: 모스크바가 넘어가 있으면 소련 철도 수송량은 절반
    return side === 'allied' && moscowFallen(s) ? halve(cap) : cap;
};

/** 해상 수송: 소련 흑해 4(1941)/2(1942 이후) — Case Blue 지도를 쓸 때. 독일 흑해 1은 세바스토폴 점령 조건이라 0으로 둠 (수동). 카스피해 3은 따로 (미구현) */
export const cbSeaCapOf: GameRules['seaCap'] = (s, side) => {
  const sc = cbScenario(s);
    const d = cbDate(s.pos.turn);
    if (side !== 'allied' || !sc?.mapSets?.includes('CB') || !d) return 0;
    return d[0] <= 1941 ? 4 : 2;
};

export const supplyTableFeature: CbFeature = { name: '1.5 보급표', beforeArrivals: supplyRoll };
