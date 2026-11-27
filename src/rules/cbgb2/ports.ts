// Case Blue + GBII 1.7 Ports — 항구가 보급원이 되는 조건. 순수 판정 (점유는 control.ts).
//   용량 1 SP 이상인 쓸 수 있는 항구는 그 항구를 가진 쪽의 보급원이다. 다만 바다마다 제한이 있다:
//   1) 지도 F의 흑해: 독일은 세바스토폴을 차지한 뒤에만. 소련은 늘.
//   2) 아조프해: 케르치 해협의 양쪽을 모두 가진 쪽만.
//   3) 지도 J의 흑해: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만. 소련은 늘.
//   4) 카스피해: 소련만.
// 위 제한은 '보급원' 판정에 쓴다 (해상 수송 용량은 그대로).
// 해상 수송 경로 (seaRouteBlocked): 두 항구가 같은 바다여야 한다 — 흑해(지도 F·J)끼리, 카스피해끼리. 아조프해 항구를 드나드는
// 수송은 케르치 해협을 지나야 하므로 해협 양쪽을 가진 쪽만 (1.7 2를 수송에도 적용하는 가정).
// 케르치 해협의 통제 = 줄무늬 해협 헥스 여섯(places.ts KERCH_STRAIT_SIDES)을 모두 차지하거나 마지막으로 지나간 쪽 (1.7 2).
//   아무도 들어간 적 없는 해협 헥스의 처음 주인은 가장 가까운 전투 유닛의 진영 (control.ts의 처음 주인 가정).
// 1.1i 로스토프: 로스토프 항구는 아조프해까지 이어지는 강 물길 가운데 적 전투 유닛과 닿지 않는 것이 하나라도 있어야 쓸 수 있다
//   (케르치 해협 조건에 더해). 물길 = 로스토프 헥스의 대하천 헥스변에서 꼭짓점으로 이어져 바다(해안선 헥스변·바다 헥스)에 닿는 헥스변들,
//   헥스변의 두 헥스 어느 쪽에든 적 전투 유닛이 있으면 그 헥스변은 막힌 것으로 본다.
// 해상 수송량은 바다마다 따로 센다 (표의 'Rail and Sea Caps'): 소련 흑해 4/2 SP·카스피해 3 SP, 독일 흑해 1 SP.
// 남쪽 끝 박스(3.3)는 흑해·카스피해에 3 SP 항구가 하나씩 — 박스를 드나드는 수송은 상대편 항구의 바다로 치고 그 항구 용량을 센다.
// 케르치 해협이 얼면 아조프해 항구는 쓸 수 없다 (1.7의 Important Note) — 보급원도, 해상 수송도.
// 가정: 해협은 큰 호수처럼 남부 날씨가 강한 결빙(Deep Freeze)일 때 언다 (1.1h '얼면 Frozen Lake처럼' — 어는 조건은 규칙에 따로 없음).

import type { GameState } from '../../engine/game';
import type { MapData } from '../../engine/mapdata';
import { cbMap } from './area';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { cbDate } from './calendar';
import { holder } from './control';
import { cbPortAt, KERCH_STRAIT_SIDES, NOVOROSSIYSK, ROSTOV_PORT, SEVASTOPOL, TUAPSE } from './places';
import { cbMarkers, cbPeek } from './state';
import { cbWeatherParse } from './weather';

/** 케르치 해협이 얼었는가 (가정: 남부 날씨가 강한 결빙일 때) */
export const kerchFrozen = (s: GameState): boolean => cbWeatherParse(s.weather)?.south === 5;
const FROZEN = '케르치 해협이 얼어 아조프해 항구는 쓸 수 없음 (1.7)';

const ROSTOV_CUT = '로스토프 항구: 아조프해까지 적 전투 유닛과 닿지 않는 강 물길이 없음 (1.1i)';
/** 강 헥스변 [a, b]들이 꼭짓점을 같이 쓰는가: 한 헥스를 같이 쓰고 나머지 두 헥스가 이웃 */
function meet(map: MapData, x: readonly [HexId, HexId], y: readonly [HexId, HexId]): boolean {
  const shared = x.filter((h) => y.includes(h));
  if (shared.length !== 1) return false;
  const p = x.find((h) => h !== shared[0])!, q = y.find((h) => h !== shared[0])!;
  return map.neighbors(p).includes(q);
}
const riverCache = new WeakMap<MapData, { sides: Array<[HexId, HexId]>; next: number[][]; start: number[]; goal: boolean[] }>();
/** 로스토프에서 바다까지의 강 헥스변 그물 (지도마다 한 번 계산) */
function rostovRiver(map: MapData) {
  let g = riverCache.get(map);
  if (g) return g;
  // 로스토프 둘레의 대하천 헥스변만 본다 (돈 강 하구) — 꼭짓점으로 이어진 것을 12헥스 안에서
  const near = [...map.hexes.keys()].filter((h) => h.startsWith('CB G') && map.hex(h)!.q !== undefined && Math.abs(map.hex(h)!.q! - map.hex(ROSTOV_PORT)!.q!) <= 12 && Math.abs(map.hex(h)!.r! - map.hex(ROSTOV_PORT)!.r!) <= 12);
  const sides: Array<[HexId, HexId]> = [];
  for (const a of near) for (const b of map.neighbors(a)) if (a < b && map.side(a, b)?.river === 'major') sides.push([a, b]);
  const next = sides.map((x, i) => sides.map((y, j) => (i !== j && meet(map, x, y) ? j : -1)).filter((j) => j >= 0));
  const wet = (h: HexId) => { const t = map.hex(h)?.terrains ?? []; return t.includes('sea'); };
  const start = sides.map((x, i) => (x.includes(ROSTOV_PORT) ? i : -1)).filter((i) => i >= 0);
  // 바다에 닿는 헥스변: 꼭짓점을 같이 쓰는 헥스가 바다이거나, 해안선(lakeSide) 헥스변과 꼭짓점을 같이 쓴다
  const goal = sides.map(([a, b]) => {
    const third = map.neighbors(a).filter((c) => map.neighbors(b).includes(c));
    return wet(a) || wet(b) || third.some((c) => wet(c) || !!map.side(a, c)?.lakeSide || !!map.side(b, c)?.lakeSide);
  });
  g = { sides, next, start, goal };
  riverCache.set(map, g);
  return g;
}
/** 1.1i: 로스토프에서 아조프해까지 이 진영에게 열린 강 물길이 있는가. 강 데이터가 없으면(물길을 못 찾으면) 막지 않는다 */
export function rostovRiverOpen(s: GameState, side: Side): boolean {
  const map = cbMap();
  if (!map || !map.hex(ROSTOV_PORT)) return true;
  const g = rostovRiver(map);
  if (!g.start.length || !g.goal.some(Boolean)) return true;
  const enemy = new Set(s.units.filter((u) => u.side !== side && !u.dead && !!u.hex && u.kind === 'combat').map((u) => u.hex!));
  const ok = (i: number) => !enemy.has(g.sides[i]![0]) && !enemy.has(g.sides[i]![1]);
  const seen = new Set<number>(), q = g.start.filter(ok);
  for (const i of q) seen.add(i);
  while (q.length) {
    const i = q.pop()!;
    if (g.goal[i]) return true;
    for (const j of g.next[i]!) if (!seen.has(j) && ok(j)) { seen.add(j); q.push(j); }
  }
  return false;
}

export type SeaBody = 'black' | 'caspian';
const body = (sea: string): SeaBody => (sea === 'caspian' ? 'caspian' : 'black'); // 아조프해는 해협으로 흑해와 이어진다
const BODY_KO: Record<SeaBody, string> = { black: '흑해', caspian: '카스피해' };
/** 남쪽 끝 박스(3.3): 흑해와 카스피해에 각각 3 SP 항구가 있는 것으로 친다 */
export const SOUTH_BOX_ID = 'box:South Edge';
export const SOUTH_BOX_PORT_T = 12;

/** 이 경로가 지나는 바다 (박스는 양쪽 바다에 다 항구가 있으므로 상대편 항구의 바다). 모르면 null */
export function routeBody(from: string, to: string): SeaBody | null {
  const a = cbPortAt(from), b = cbPortAt(to);
  if (a && b) return body(a.sea) === body(b.sea) ? body(a.sea) : null;
  const p = a ?? b;
  return p && (from === SOUTH_BOX_ID || to === SOUTH_BOX_ID) ? body(p.sea) : null;
}

/** 바다별 해상 수송량 (SP, 표의 'Rail and Sea Caps'): 소련 흑해 4(1941)/2, 카스피해 3. 독일 흑해 1 — 세바스토폴을 가진 뒤에만 */
export function seaCapBy(s: GameState, side: Side, b: SeaBody, year: number): number {
  if (side === 'allied') return b === 'caspian' ? 3 : year <= 1941 ? 4 : 2;
  return b === 'black' && all(s, SEVASTOPOL, 'axis') ? 1 : 0;
}

const usedT = (s: GameState, key: string): number => { const u = cbPeek(s)?.sea; return u && u.turn === s.pos.turn ? u.used[key] ?? 0 : 0; };
/** 이번 턴에 이 진영이 이 바다에서 쓴 해상 수송량(T) */
export const seaUsedT = (s: GameState, side: Side, b: SeaBody): number => usedT(s, `${side}:${b}`);

/**
 * 해상 수송 경로를 막는 이유 (엔진의 seaRouteBlocked 훅). 표에 없는 항구가 끼면 간섭하지 않는다.
 * 바다가 같아야 하고, 그 바다의 수송량(흑해·카스피해를 따로 센다)과 남쪽 끝 박스의 그 바다 항구 용량(3 SP)을 넘지 못한다.
 */
export function seaRouteBlocked(s: GameState, side: Side, from: string, to: string, loadT = 0): string | null {
  const a = cbPortAt(from), b = cbPortAt(to);
  if (a && b && body(a.sea) !== body(b.sea)) return `${a.name}와 ${b.name}는 다른 바다 — 흑해·아조프해와 카스피해는 배로 이어져 있지 않음`;
  if ((a?.sea === 'azov' || b?.sea === 'azov') && kerchFrozen(s)) return FROZEN;
  if ((from === ROSTOV_PORT || to === ROSTOV_PORT) && !rostovRiverOpen(s, side)) return ROSTOV_CUT;
  if ((a?.sea === 'azov' || b?.sea === 'azov') && !all(s, KERCH_STRAIT_SIDES, side)) return '아조프해 항구를 드나드는 해상 수송은 케르치 해협의 양쪽을 모두 가진 쪽만 (1.7 2)';
  const rb = routeBody(from, to);
  if (!rb) return null;
  const d = cbDate(s.pos.turn);
  const capT = seaCapBy(s, side, rb, d?.[0] ?? 1942) * 4, left = capT - seaUsedT(s, side, rb);
  if (loadT > left) return `${BODY_KO[rb]} 해상 수송량 부족 — 남음 ${Math.max(0, left)}T / ${capT}T, 필요 ${loadT}T (흑해와 카스피해는 따로 셈)`;
  if (from === SOUTH_BOX_ID || to === SOUTH_BOX_ID) {
    const used = usedT(s, `box:${rb}`);
    // 19.0a처럼 큰 유닛 하나는 항구를 아직 안 썼으면 용량을 넘어도 된다
    if (used > 0 && used + loadT > SOUTH_BOX_PORT_T) return `남쪽 끝 박스의 ${BODY_KO[rb]} 항구 용량 부족 — 3 SP 가운데 ${used}T 씀, 필요 ${loadT}T (3.3)`;
  }
  return null;
}

/** 해상 수송 뒤: 바다별 수송량과 박스 항구 사용량을 적는다 (엔진의 afterSeaShip 훅) */
export function afterSeaShip(s: GameState, side: Side, from: string, to: string, loadT: number): void {
  const rb = routeBody(from, to);
  if (!rb) return;
  const cb = cbMarkers(s);
  if (cb.sea?.turn !== s.pos.turn) cb.sea = { turn: s.pos.turn, used: {} };
  const add = (k: string) => { cb.sea!.used[k] = (cb.sea!.used[k] ?? 0) + loadT; };
  add(`${side}:${rb}`);
  if (from === SOUTH_BOX_ID || to === SOUTH_BOX_ID) add(`box:${rb}`);
}

const all = (s: GameState, hexes: readonly HexId[], side: Side): boolean => hexes.every((h) => holder(s, h) === side);

/** 이 항구를 이 진영이 보급원으로 쓰지 못하는 이유 (쓸 수 있으면 null). 항구가 아닌 헥스는 null */
export function portSourceBlocked(s: GameState, hex: HexId, side: Side): string | null {
  const p = cbPortAt(hex);
  if (!p) return null;
  switch (p.sea) {
    case 'caspian': return side === 'allied' ? null : '카스피해 항구는 소련만 (1.7 4)';
    case 'blackF': return side === 'allied' || all(s, SEVASTOPOL, 'axis') ? null : '지도 F의 흑해 항구: 독일은 세바스토폴을 차지한 뒤에만 (1.7 1)';
    case 'blackJ': return side === 'allied' || (all(s, SEVASTOPOL, 'axis') && all(s, NOVOROSSIYSK, 'axis') && all(s, TUAPSE, 'axis')) ? null : '지도 J의 흑해 항구: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만 (1.7 3)';
    case 'azov': return kerchFrozen(s) ? FROZEN : hex === ROSTOV_PORT && !rostovRiverOpen(s, side) ? ROSTOV_CUT : all(s, KERCH_STRAIT_SIDES, side) ? null : '아조프해 항구: 케르치 해협의 양쪽을 모두 가진 쪽만 (1.7 2)';
  }
}
