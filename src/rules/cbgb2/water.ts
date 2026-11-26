// Case Blue + GBII 물 (규칙서 1.1f·1.1g와 그 각주, 지형 효과표의 Frozen 줄).
//  - 지도의 진한 파랑 헥스변(데이터 lakeSide)은 해안선(Sea Line) 아니면 호수 헥스변 — 해안에 있으면 해안선, 호수의 일부면 호수 헥스변.
//    둘 다 도로가 건너지 않으면 통행 불가 (엔진이 이미 막고, 도로류로는 건넘).
//    해안선은 얼지 않고, 호수 헥스변·작은 호수(1.1f)는 보통 결빙·강한 결빙에 얼어 통행 가능 — 이동 효과 없음(표에 없음), 전투는 'Frozen Lake Hexside' [x1/2].
//  - 큰 호수(1.1g, 헥스 전체가 호수 = terrains 'lake'): 강한 결빙에만 얼어 'Frozen Lake' 칸 (이동 궤도 P·트럭 1·도보 1, 전투 개활지 궤도 P·[x1/2]·[x1/2]).
//  - 1.1g 각주: CB F25.23/26.23, F26.23/27.24, F33.18/34.17, F8.16/8.17은 바다로 막힌 헥스변(해안선)으로 친다 — 데이터에 표시가 없어도 막고 얼지 않음.
//  - 그 밖 결빙의 전투 칸: 늪(Close x1/2 [x1/2] x1), 소하천(ot [x1/2] x1 x1), 대하천(ot [x1/2]·3), 볼가급(ot [x1/4] [x1/3] [x1/2]).
//
// 가정(데이터에 '해안선이냐 호수냐' 표시가 없어서): lakeSide 헥스변을 꼭짓점으로 이어진 덩어리로 묶어, 그 덩어리에 바다 헥스(terrains 'sea')에
// 닿는 헥스변이 하나라도 있으면 해안선, 없으면 호수 헥스변으로 본다 (헥스 편집기 '호수·바다' 연결망과 같은 판정).
// 아직 안 한 것: 1.1h 케르치 해협(얼면 Frozen Lake처럼 — 지도의 줄무늬 헥스가 데이터에 표시돼 있지 않음), 공격측 'P' 헥스변 너머 도로 공격 칸.

import type { HexId } from '../../engine/hexgrid';
import type { MapData, MoveCtx, TerrainRow } from '../../engine/mapdata';
import { cbGroundAt } from './weather';

/** 1.1g 각주: 바다로 막힌 헥스변(Prohibited — sea line)으로 친다 */
export const CB_SEA_LINE_SIDES: ReadonlyArray<readonly [HexId, HexId]> = [
  ['CB F25.23', 'CB F26.23'], ['CB F26.23', 'CB F27.24'], ['CB F33.18', 'CB F34.17'], ['CB F8.16', 'CB F8.17'],
];

/** 지면 상태 번호 (weather.ts CB_GROUND): 4 = 보통 결빙, 5 = 강한 결빙 */
const MOD_FREEZE = 4, DEEP_FREEZE = 5;

const sideKey = (a: HexId, b: HexId) => (a < b ? `${a}~${b}` : `${b}~${a}`);

/** lakeSide 헥스변마다 해안선(sea)인지 호수 헥스변(lake)인지 — 지도마다 한 번 계산 */
const kindCache = new WeakMap<MapData, Map<string, 'sea' | 'lake'>>();
export function lakeSideKinds(map: MapData): Map<string, 'sea' | 'lake'> {
  const hit = kindCache.get(map);
  if (hit) return hit;
  const sides: Array<[HexId, HexId]> = [];
  for (const [a] of map.hexes) for (const b of map.neighbors(a)) if (a < b && map.side(a, b)?.lakeSide) sides.push([a, b]);
  const par = new Map<string, string>();
  for (const [a, b] of sides) par.set(sideKey(a, b), sideKey(a, b));
  const find = (x: string): string => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x)!)!); x = par.get(x)!; } return x; };
  const join = (x: string, y: string) => { if (!par.has(y)) return; const rx = find(x), ry = find(y); if (rx !== ry) par.set(ry, rx); };
  // 두 헥스변이 꼭짓점을 같이 쓰면 이어진 것: a~b의 꼭짓점은 a·b와 둘 다 이웃인 헥스 c와 만나는 곳 → a~c, b~c
  for (const [a, b] of sides) {
    const nb = new Set(map.neighbors(b));
    for (const c of map.neighbors(a)) if (nb.has(c)) { join(sideKey(a, b), sideKey(a, c)); join(sideKey(a, b), sideKey(b, c)); }
  }
  const isSeaHex = (id: HexId) => (map.hex(id)?.terrains ?? []).includes('sea');
  const seaRoot = new Set<string>();
  for (const [a, b] of sides) if (isSeaHex(a) || isSeaHex(b)) seaRoot.add(find(sideKey(a, b)));
  const out = new Map<string, 'sea' | 'lake'>();
  for (const [a, b] of sides) out.set(sideKey(a, b), seaRoot.has(find(sideKey(a, b))) ? 'sea' : 'lake');
  for (const [a, b] of CB_SEA_LINE_SIDES) out.set(sideKey(a, b), 'sea');
  kindCache.set(map, out);
  return out;
}

const forced = new Set(CB_SEA_LINE_SIDES.map(([a, b]) => sideKey(a, b)));

/** 이 헥스변이 지금 얼어 건널 수 있는 호수 헥스변인지 (해안선은 얼지 않음) */
export function frozenLakeSide(map: MapData, a: HexId, b: HexId, weather: string | undefined): boolean {
  if (!map.side(a, b)?.lakeSide || lakeSideKinds(map).get(sideKey(a, b)) !== 'lake') return false;
  const g = cbGroundAt(map, b, weather);
  return g !== null && g >= MOD_FREEZE;
}

/** 큰 호수 헥스(전부 호수)가 강한 결빙으로 얼었는지 */
export function frozenLakeHex(map: MapData, id: HexId, weather: string | undefined): boolean {
  const t = map.hex(id)?.terrains ?? [];
  if (!t.length || !t.every((x) => x === 'lake')) return false;
  return cbGroundAt(map, id, weather) === DEEP_FREEZE;
}

type CombatRow = Pick<TerrainRow, 'nameKo' | 'combatLine' | 'mod'>;
const row = (nameKo: string, combatLine: string, armor: string, mech: string, other: string): CombatRow => ({ nameKo, combatLine, mod: { armor, mech, other } });
// 표의 'P'(궤도 공격 불가)는 공격측만 0배로: '[x0]'
const FROZEN_LAKE = row('결빙 호수', 'Open', '[x0]', '[x1/2]', '[x1/2]');
const FROZEN_SWAMP = row('결빙 늪', 'Close', 'x1/2', '[x1/2]', 'x1');
const FROZEN_MINOR = row('결빙 소하천', 'ot', '[x1/2]', 'x1', 'x1');
const FROZEN_MAJOR = row('결빙 대하천', 'ot', '[x1/2]', '[x1/2]', '[x1/2]');
const FROZEN_VOLGA = row('결빙 볼가급 하천', 'ot', '[x1/4]', '[x1/3]', '[x1/2]');
const FROZEN_LAKE_SIDE = row('결빙 호수 헥스변', 'ot', '[x1/2]', '[x1/2]', '[x1/2]');

/** 결빙에 따른 전투 칸 (Terrain Effects on Combat의 Frozen 줄). 엔진의 combatLookup 훅 */
export function cbCombatLookup(map: MapData, kind: 'hex' | 'line', key: string, at: HexId, c: MoveCtx): CombatRow | undefined {
  const g = cbGroundAt(map, at, c.weather);
  if (g === null || g < MOD_FREEZE) return undefined;
  if (kind === 'hex') {
    if (key === 'swamp') return FROZEN_SWAMP;
    if (key === 'lake' && g === DEEP_FREEZE) return FROZEN_LAKE;
    return undefined;
  }
  if (key === 'minorRiver') return FROZEN_MINOR;
  if (key === 'lakeSide') return FROZEN_LAKE_SIDE; // 엔진은 얼어서 건널 수 있는 헥스변일 때만 묻는다
  if (g !== DEEP_FREEZE) return undefined;
  if (key === 'majorRiver') return FROZEN_MAJOR;
  if (key === 'volgaRiver') return FROZEN_VOLGA;
  return undefined;
}

/** 지도에 물 훅을 꽂는다 (bindCbMap에서) */
export function installCbWater(map: MapData): void {
  if (map.waterSideLookup) return;
  map.waterSideLookup = (a, b, c) => {
    if (forced.has(sideKey(a, b))) return 'blocked';
    return frozenLakeSide(map, a, b, c.weather) ? 'open' : undefined;
  };
  map.frozenWaterHex = (id, c) => frozenLakeHex(map, id, c.weather);
  map.combatLookup = (kind, key, at, c) => cbCombatLookup(map, kind, key, at, c);
}
