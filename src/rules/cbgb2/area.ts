// Case Blue + GBII 지도 쪽 규칙: 시나리오의 플레이 구역(Map Area), 1.6a·b 지도 가장자리 보급원, 1.7 항구.
// forbiddenHex 훅이 상태를 받지 않아 '지금 게임의 구역'을 모듈에 둔다 — 시나리오를 만들 때와 보급원 계산 때 맞춘다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { cbScenario, type CbArea } from './state';
import { applyCbPlaces, SOUTH_EDGE_STARS_K } from './places';
import { installCbWeatherTerrain } from './weather';
import { installCbWater } from './water';

/** 지금 쓰는 지도 (보급표가 진입 헥스를 찾을 때). 시나리오를 만들 때·보급원 계산 때 맞춘다 */
let boundMap: MapData | null = null;
export const cbMap = (): MapData | null => boundMap;
/** 지도를 이 타이틀 규칙에 묶는다: 날씨 이동 칸·물(결빙·막힌 헥스변) 훅을 꽂고 지도를 기억 */
export function bindCbMap(map: MapData): void { boundMap = map; installCbWeatherTerrain(map); installCbWater(map); applyCbPlaces(map); }

/** 지도 가장자리 보급원 헥스 (지도 데이터에서 한 번 계산) */
const edgeCache = new WeakMap<MapData, Record<Side, HexId[]>>();

/** 1.6a 살스크, 엘리스타, 프롤로보 — 독일 전투 유닛이 없으면 소련 보급원. 엘리스타는 추축이 점유하면 추축 보급원(1.6b) */
const SALSK = 'CB G49.21', ELISTA = 'CB H16.19', FROLOVO = 'EatG C43.15';
const CB_ONLY_AXIS_SOURCE = 'CB G21.35';
/** 1.6b 헤르손 근처 철도 진입 헥스 */
const KHERSON_RAIL = 'CB F12.35';

/**
 * 플레이 구역 (null = 지도 전체). 시나리오마다 한 번 계산해 둔다 (열쇠 = 시나리오 id).
 * 게임 상태를 받는 호출은 그 상태의 시나리오로 구역을 찾는다 — '지금 게임'에 기대지 않으므로 한 번에 여러 판을 다뤄도 섞이지 않는다.
 * 상태 없이 부르는 옛 호출(시나리오를 만드는 도중)만 마지막에 맞춘 구역(current)을 쓴다
 */
interface PlayArea { hexes: Set<HexId>; sources: Record<Side, HexId[]> }
const areaCache = new Map<string, PlayArea | null>();
let current: string | null = null;

function areaOf(s?: GameState): PlayArea | null {
  if (!s) return current ? areaCache.get(current) ?? null : null;
  if (!areaCache.has(s.scenarioId) && boundMap) computeArea(boundMap, cbScenario(s)?.area, s.scenarioId);
  return areaCache.get(s.scenarioId) ?? null;
}

export function cbPlayArea(s?: GameState): ReadonlySet<HexId> | null { return areaOf(s)?.hexes ?? null; }

/** 시나리오의 구역을 계산해 두고 '지금 구역'으로 삼는다 */
export function setCbPlayArea(map: MapData, area: CbArea | undefined, key: string): void {
  computeArea(map, area, key);
  current = key;
}

function computeArea(map: MapData, area: CbArea | undefined, key: string): void {
  if (areaCache.has(key)) return;
  if (!area) { areaCache.set(key, null); return; }
  const rects = (area.boards ?? []).map((b) => map.meta.tiles?.boards.find((x) => x.name === b)).filter((b): b is NonNullable<typeof b> => !!b);
  const zones = new Set(area.zones ?? []);
  const hexes = new Set<HexId>();
  for (const [id, h] of map.hexes) {
    if (zones.has(h.zone ?? '') || rects.some((r) => h.px.x >= r.x && h.px.x < r.x + r.w && h.px.y >= r.y && h.px.y < r.y + r.h)) hexes.add(id);
  }
  for (const h of area.hexes ?? []) if (map.hex(h)) hexes.add(h);
  areaCache.set(key, { hexes, sources: edgeSourcesOf(map, hexes) });
}

/** 구역의 서쪽·동쪽 가장자리 보급원 (1.6a·b: 가장자리는 '쓰는 지도' 기준) */
function edgeSourcesOf(map: MapData, area: ReadonlySet<HexId> | null): Record<Side, HexId[]> {
  const out: Record<Side, HexId[]> = { axis: [], allied: [] };
  for (const [id, h] of map.hexes) {
    if (area && !area.has(id)) continue;
    if (!map.isLand(id) || h.partial) continue;
    // 지도 끝의 반쪽 헥스(partial)는 없는 것으로 친다: 철도·도로는 온전한 헥스까지만 그려져 있다
    const nb = h.neighbors.filter((n) => (!area || area.has(n)) && !map.hex(n)?.partial);
    if (nb.length >= 6) continue;
    // 이웃이 빠진 방향 = 구역 밖. 서쪽이 비면 서쪽 가장자리, 동쪽이 비면 동쪽 가장자리
    let west = true, east = true;
    for (const n of nb) { const o = map.hex(n); if (!o) continue; if (o.px.x < h.px.x - 40) west = false; if (o.px.x > h.px.x + 40) east = false; }
    const sides = nb.map((n) => map.side(id, n));
    const rail = sides.some((s) => s?.railroad);
    const anyRoad = rail || sides.some((s) => s?.road || s?.track);
    if (west && rail) out.axis.push(id);
    if (east && anyRoad) out.allied.push(id);
  }
  if (map.hex(KHERSON_RAIL) && (!area || area.has(KHERSON_RAIL))) out.axis.push(KHERSON_RAIL);
  return out;
}

function edgeSources(map: MapData, s?: GameState): Record<Side, HexId[]> {
  const a = areaOf(s);
  if (a) return a.sources;
  const hit = edgeCache.get(map);
  if (hit) return hit;
  const o = edgeSourcesOf(map, null);
  edgeCache.set(map, o);
  return o;
}
export const cbEdgeSources = edgeSources;
/** 이 게임의 플레이 구역 (GameRules.playArea 훅 — 지도 화면이 구역 밖을 어둡게 그림). 불러온 판도 시나리오에 맞춰 구역을 다시 정한다 */
export function cbPlayAreaOf(s: GameState, map: MapData): ReadonlySet<HexId> | null {
  bindCbMap(map);
  return cbPlayArea(s);
}

/** 구역 밖 헥스인가 (지도 일부만 쓰는 시나리오) */
export const cbOutsideArea = (hex: HexId, s?: GameState): boolean => { const a = areaOf(s); return !!a && !a.hexes.has(hex); };

/** 항구 용량(T). 지도에 인쇄돼 있으나 헥스 데이터에 아직 없다 → features.port.capacity가 있으면 쓰고 없으면 0 */
export function cbPortCapacityT(map: MapData, hex: HexId, hits: number): number {
  const p = map.hex(hex)?.features.port;
  const cap = p ? Number(String(p.capacity).replace(/[^\d.]/g, '')) || 0 : 0;
  return Math.max(0, cap * 4 - hits * 4);
}

/** 1.6a·b, 1.7 보급원 (마커 같은 기능별 보급원은 index.ts가 더한다) */
export function cbBaseSupplySources(s: GameState, map: MapData, side: Side): HexId[] {
  bindCbMap(map);
  const playArea = areaOf(s); // 불러온 판도 그 판의 시나리오로 구역을 찾는다
  const sc = s.scenario?.supplySources?.[side];
  const out = new Set<HexId>(sc ?? edgeSources(map, s)[side]);
  if (!sc) {
    const axisAt = (h: HexId) => s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead);
    const inArea = (h: HexId) => !!map.hex(h) && (!playArea || playArea.hexes.has(h));
    if (side === 'allied') for (const h of [SALSK, ELISTA, FROLOVO]) if (inArea(h) && !axisAt(h)) out.add(h);
    if (side === 'axis' && inArea(ELISTA) && axisAt(ELISTA)) out.add(ELISTA);
    // 1.6a: 남쪽 끝 박스로 이어지는 별 표시 헥스도 소련 보급원 (독일 전투 유닛이 차지하면 아님)
    if (side === 'allied') for (const h of SOUTH_EDGE_STARS_K) if (inArea(h) && !s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead && u.kind === 'combat')) out.add(h);
    // 1.6b: Case Blue 지도만 쓰는 판에서는 G21.35도 독일 보급원
    const sets = cbScenario(s)?.mapSets;
    if (side === 'axis' && sets?.length === 1 && sets[0] === 'CB' && inArea(CB_ONLY_AXIS_SOURCE) && !s.units.some((u) => u.side === 'allied' && u.hex === CB_ONLY_AXIS_SOURCE && !u.dead && u.kind === 'combat')) out.add(CB_ONLY_AXIS_SOURCE);
  }
  // 시나리오가 더한 보급원 (적 전투 유닛이 차지하고 있으면 못 쓴다)
  for (const h of cbScenario(s)?.extraSources?.[side] ?? []) {
    if (map.hex(h) && !s.units.some((u) => u.side !== side && u.hex === h && !u.dead && u.kind === 'combat')) out.add(h);
  }
  // 1.7 항구 (1 SP 이상, 점유 측)
  if (s.scenario?.portsAreSources?.[side] !== false) {
    for (const [hex, p] of Object.entries(s.ports)) if (p.owner === side && cbPortCapacityT(map, hex, p.hits) >= 4) out.add(hex);
  }
  return [...out];
}
