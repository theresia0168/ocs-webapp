// Case Blue + GBII 지도 쪽 규칙: 시나리오의 플레이 구역(Map Area), 1.6a·b 지도 가장자리 보급원, 1.7 항구.
// forbiddenHex 훅이 상태를 받지 않아 '지금 게임의 구역'을 모듈에 둔다 — 시나리오를 만들 때와 보급원 계산 때 맞춘다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { cbScenario, type CbArea } from './state';
import { applyCbPlaces } from './places';
import { installCbWeatherTerrain } from './weather';

/** 지금 쓰는 지도 (보급표가 진입 헥스를 찾을 때). 시나리오를 만들 때·보급원 계산 때 맞춘다 */
let boundMap: MapData | null = null;
export const cbMap = (): MapData | null => boundMap;
/** 지도를 이 타이틀 규칙에 묶는다: 날씨 이동 칸을 꽂고 지도를 기억 */
export function bindCbMap(map: MapData): void { boundMap = map; installCbWeatherTerrain(map); applyCbPlaces(map); }

/** 지도 가장자리 보급원 헥스 (지도 데이터에서 한 번 계산) */
const edgeCache = new WeakMap<MapData, Record<Side, HexId[]>>();

/** 1.6a 살스크, 엘리스타, 프롤로보 — 독일 전투 유닛이 없으면 소련 보급원. 엘리스타는 추축이 점유하면 추축 보급원(1.6b) */
const SALSK = 'CB G49.21', ELISTA = 'CB H16.19', FROLOVO = 'EatG C43.15';
/** 1.6b 헤르손 근처 철도 진입 헥스 */
const KHERSON_RAIL = 'CB F12.35';

/** 지금 게임의 플레이 구역 헥스 (null = 지도 전체). forbiddenHex가 상태를 받지 않아 모듈에 둔다 — 시나리오를 만들 때와 보급원 계산 때 맞춘다 */
let playArea: { key: string; hexes: Set<HexId>; sources: Record<Side, HexId[]> } | null = null;

export function cbPlayArea(): ReadonlySet<HexId> | null { return playArea?.hexes ?? null; }

export function setCbPlayArea(map: MapData, area: CbArea | undefined, key: string): void {
  if (!area) { playArea = null; return; }
  if (playArea?.key === key) return;
  const rects = (area.boards ?? []).map((b) => map.meta.tiles?.boards.find((x) => x.name === b)).filter((b): b is NonNullable<typeof b> => !!b);
  const zones = new Set(area.zones ?? []);
  const hexes = new Set<HexId>();
  for (const [id, h] of map.hexes) {
    if (zones.has(h.zone ?? '') || rects.some((r) => h.px.x >= r.x && h.px.x < r.x + r.w && h.px.y >= r.y && h.px.y < r.y + r.h)) hexes.add(id);
  }
  playArea = { key, hexes, sources: edgeSourcesOf(map, hexes) };
}

/** 구역의 서쪽·동쪽 가장자리 보급원 (1.6a·b: 가장자리는 '쓰는 지도' 기준) */
function edgeSourcesOf(map: MapData, area: ReadonlySet<HexId> | null): Record<Side, HexId[]> {
  const out: Record<Side, HexId[]> = { axis: [], allied: [] };
  for (const [id, h] of map.hexes) {
    if (area && !area.has(id)) continue;
    if (!map.isLand(id)) continue;
    const nb = h.neighbors.filter((n) => !area || area.has(n));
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

function edgeSources(map: MapData): Record<Side, HexId[]> {
  if (playArea) return playArea.sources;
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
  setCbPlayArea(map, cbScenario(s)?.area, s.scenarioId);
  return cbPlayArea();
}

/** 구역 밖 헥스인가 (지도 일부만 쓰는 시나리오) */
export const cbOutsideArea = (hex: HexId): boolean => !!playArea && !playArea.hexes.has(hex);

/** 항구 용량(T). 지도에 인쇄돼 있으나 헥스 데이터에 아직 없다 → features.port.capacity가 있으면 쓰고 없으면 0 */
export function cbPortCapacityT(map: MapData, hex: HexId, hits: number): number {
  const p = map.hex(hex)?.features.port;
  const cap = p ? Number(String(p.capacity).replace(/[^\d.]/g, '')) || 0 : 0;
  return Math.max(0, cap * 4 - hits * 4);
}

/** 1.6a·b, 1.7 보급원 (마커 같은 기능별 보급원은 index.ts가 더한다) */
export function cbBaseSupplySources(s: GameState, map: MapData, side: Side): HexId[] {
  bindCbMap(map);
  // 저장한 게임을 불러온 경우에도 플레이 구역이 맞도록
  setCbPlayArea(map, cbScenario(s)?.area, s.scenarioId);
  const sc = s.scenario?.supplySources?.[side];
  const out = new Set<HexId>(sc ?? edgeSources(map)[side]);
  if (!sc) {
    const axisAt = (h: HexId) => s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead);
    const inArea = (h: HexId) => !!map.hex(h) && (!playArea || playArea.hexes.has(h));
    if (side === 'allied') for (const h of [SALSK, ELISTA, FROLOVO]) if (inArea(h) && !axisAt(h)) out.add(h);
    if (side === 'axis' && inArea(ELISTA) && axisAt(ELISTA)) out.add(ELISTA);
  }
  // 1.7 항구 (1 SP 이상, 점유 측)
  if (s.scenario?.portsAreSources?.[side] !== false) {
    for (const [hex, p] of Object.entries(s.ports)) if (p.owner === side && cbPortCapacityT(map, hex, p.hits) >= 4) out.add(hex);
  }
  return [...out];
}
