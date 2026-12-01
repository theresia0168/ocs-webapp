// Case Blue + GBII 지도 쪽 규칙: 시나리오의 플레이 구역(Map Area), 1.6a·b 지도 가장자리 보급원, 1.7 항구.
// forbiddenHex 훅이 상태를 받지 않아 '지금 게임의 구역'을 모듈에 둔다 — 시나리오를 만들 때와 보급원 계산 때 맞춘다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { cbPeek, cbScenario, type CbArea } from './state';
import { applyCbPlaces, cbPortAt, SOUTH_EDGE_STARS } from './places';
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
interface PlayArea { hexes: Set<HexId> & { half?: ReadonlySet<HexId> }; sources: Record<Side, HexId[]>; half: Set<HexId> }
/** 북쪽·남쪽 가장자리 (1.6a): 가장자리 헥스 전부와, 그 가운데 철도·도로·소로가 지나는 육지 헥스 */
interface NsEdge { all: HexId[]; road: HexId[] }
const nsCache = new Map<string, { north: NsEdge; south: NsEdge }>();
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
  const half = zoneEdgeRows(map, zones, hexes);
  // 화면(지도 보기)이 반쪽 헥스를 반만 밝히고 경계를 일자로 그리도록 집합에 붙여 준다
  (hexes as Set<HexId> & { half?: ReadonlySet<HexId> }).half = half;
  areaCache.set(key, { hexes, half, sources: edgeSourcesOf(map, hexes) });
}

/**
 * 종이 지도의 위·아래 테두리는 헥스 격자가 아니라 일자다. 지도마다 홀수 열은 xx.01–xx.35가 온전하고, 테두리 선은 맨 윗줄(xx.35)의
 * 윗변과 맨 아랫줄(xx.01)의 아랫변을 지난다 — 그 선 위에 중심이 놓인 짝수 열 헥스는 반만 지도에 들어온다.
 * 이웃 지도와 겹치는 줄은 데이터에 한쪽 지도의 이름으로만 들어 있으므로(위쪽 지도의 xx.01 = 아래쪽 지도의 xx.35),
 * 구역(zone) 이름만으로 고르면 그 줄이 빠진다. 그래서 지도마다 행 번호로 테두리 선의 높이를 구해, 그 사이의 헥스를 모두 넣는다.
 * hexes에 더하고(상태를 고친다), 테두리 선에 걸쳐 반만 들어오는 헥스의 집합을 돌려준다.
 * 지도 끝에 따로 넣어 둔 반쪽 헥스(partial)는 건드리지 않는다.
 */
function zoneEdgeRows(map: MapData, zones: ReadonlySet<string>, hexes: Set<HexId>): Set<HexId> {
  const dy = map.grid.dy, TOL = dy / 8; // 지도 이음매에서 격자가 몇 픽셀 어긋나 있다
  const median = (v: number[]) => { const t = [...v].sort((p, q) => p - q); return t[Math.floor(t.length / 2)]!; };
  const rects: Array<{ x0: number; x1: number; top: number; bot: number }> = [];
  for (const z of zones) {
    const own = [...map.hexes.values()].filter((h) => h.zone === z && !h.partial);
    const odd = own.filter((h) => h.col % 2 === 1 && h.row >= 1);
    if (!odd.length) continue;
    // 테두리 선은 가까운 줄에서 잰다 (지도 그림마다 행 간격이 조금씩 달라, 멀리서 환산하면 몇 픽셀씩 밀린다)
    const rows = odd.filter((h) => h.row <= 35).map((h) => h.row);
    const minRow = Math.min(...rows), maxRow = Math.max(...rows);
    const yRow = (row: number) => median(odd.filter((h) => h.row === row).map((h) => h.px.y));
    // 온전한 지도는 홀수 열 35행. 겹치는 줄이 이웃 지도의 이름으로 들어가 한 줄 모자랄 수 있고(2행부터, 34행까지), 반 높이 지도는 있는 줄까지만
    const bot = yRow(minRow) + (minRow <= 2 ? (minRow - 1) * dy : 0) + dy / 2;
    const top = yRow(maxRow) - (maxRow >= 34 ? (35 - maxRow) * dy : 0) - dy / 2;
    const xs = own.map((h) => h.px.x);
    rects.push({ x0: Math.min(...xs) - TOL * 3, x1: Math.max(...xs) + TOL * 3, top, bot });
  }
  const half = new Set<HexId>();
  for (const [id, h] of map.hexes) {
    if (h.partial) continue;
    const { x, y } = h.px;
    const inRects = rects.filter((r) => x >= r.x0 && x <= r.x1 && y >= r.top - TOL && y <= r.bot + TOL);
    if (!inRects.length) continue;
    hexes.add(id);
    // 어느 지도의 안쪽에도 들지 않고 테두리 선 위에 놓인 헥스 = 반쪽
    if (!inRects.some((r) => y > r.top + TOL && y < r.bot - TOL)) half.add(id);
  }
  return half;
}


/** 구역의 서쪽·동쪽 가장자리 보급원 (1.6a·b: 가장자리는 '쓰는 지도' 기준) */
function edgeSourcesOf(map: MapData, area: ReadonlySet<HexId> | null): Record<Side, HexId[]> {
  const out: Record<Side, HexId[]> = { axis: [], allied: [] };
  for (const [id, h] of map.hexes) {
    if (area && !area.has(id)) continue;
    if (!map.isLand(id) || h.partial) continue;
    // 지도 끝에 따로 넣은 반쪽 헥스(partial)는 없는 것으로 친다: 철도·도로는 온전한 헥스까지만 그려져 있다.
    // 테두리 선에 걸친 반쪽 헥스(half)는 지도에 번호가 인쇄된 진짜 헥스라 그대로 센다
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

/** 일멘호의 동쪽 끝 (GBII 지도 A 맨 위, 14–19열에 호숫가가 걸린다): 북쪽 가장자리 보급원은 이보다 동쪽만 (1.6a) */
const ILMEN_EAST = 'GB A19.35';

/** 구역의 북쪽·남쪽 가장자리: 바로 위(아래)에 온전한 헥스가 없는 헥스. 들쭉날쭉한 구역은 가장자리가 여러 군데 생긴다 */
function nsEdgesOf(map: MapData, area: ReadonlySet<HexId> | null): { north: NsEdge; south: NsEdge } {
  const out = { north: { all: [] as HexId[], road: [] as HexId[] }, south: { all: [] as HexId[], road: [] as HexId[] } };
  const ilmenX = map.hex(ILMEN_EAST)?.px.x ?? -Infinity;
  for (const [id, h] of map.hexes) {
    if ((area && !area.has(id)) || h.partial) continue;
    const nb = h.neighbors.filter((n) => (!area || area.has(n)) && !map.hex(n)?.partial);
    if (nb.length >= 6) continue;
    let up = false, down = false;
    for (const n of nb) { const o = map.hex(n)!; if (Math.abs(o.px.x - h.px.x) < 40) { if (o.px.y < h.px.y) up = true; else down = true; } }
    if (up && down) continue;
    // '지도로 들어오는' 철도·도로: 지도 밖으로 이어지는 선은 데이터에 헥스변이 없으므로, 가장자리 헥스에서 한쪽으로만 이어진(막다른) 선을 그렇게 본다.
    // 가장자리를 따라 달리는 도로(양쪽으로 이어짐)는 지도로 들어오는 길이 아니다 — 가정
    const links = nb.filter((n) => { const e = map.side(id, n); return !!(e?.railroad || e?.road || e?.track); }).length;
    const road = map.isLand(id) && links === 1;
    if (!up) { out.north.all.push(id); if (road && !(id.startsWith('GB A') && h.px.x <= ilmenX)) out.north.road.push(id); }
    if (!down) { out.south.all.push(id); if (road) out.south.road.push(id); }
  }
  return out;
}

function nsEdges(map: MapData, s: GameState): { north: NsEdge; south: NsEdge } {
  const key = areaOf(s) ? s.scenarioId : '(whole map)';
  let hit = nsCache.get(key);
  if (!hit) { hit = nsEdgesOf(map, areaOf(s)?.hexes ?? null); nsCache.set(key, hit); }
  return hit;
}

/** 독일 보병 사단인가 (카운터 이름 'Ge 167 ID') */
const germanInfDiv = (u: { name: string; nationality?: string }): boolean => u.nationality === 'German' && /\bID\b/.test(u.name);

/**
 * 1.6a 소련의 북쪽·남쪽 가장자리 보급원: 철도·도로·소로가 지나는 가장자리 헥스. 다만 그 가장자리에서 5헥스 안에 있는
 * '보급 중인 독일 보병 사단' 가운데 가장 동쪽 것보다 더 동쪽이어야 한다.
 * 가정: '보급 중'은 그 사단의 보급 부족 표시(지난 보급 페이즈의 판정)로 본다 — 여기서 보급선을 다시 그으면 보급원 계산이 서로 물린다.
 */
function sovietNorthSouthSources(s: GameState, map: MapData): HexId[] {
  const e = nsEdges(map, s);
  const divs = s.units.filter((u) => u.side === 'axis' && !u.dead && !!u.hex && !u.hex.startsWith('box:') && !u.outOfSupply && germanInfDiv(u) && !!map.hex(u.hex));
  const out: HexId[] = [];
  for (const edge of [e.north, e.south]) {
    if (!edge.road.length) continue;
    let limit = -Infinity;
    for (const u of divs) {
      const x = map.hex(u.hex!)!.px.x;
      if (x > limit && edge.all.some((h) => hexDistance(h, u.hex!) <= 5)) limit = x;
    }
    for (const h of edge.road) if (map.hex(h)!.px.x > limit && !s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead && u.kind === 'combat')) out.push(h);
  }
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

/**
 * 1.8a 8·1.8b 12 증원(유닛·SP) 진입 가장자리: 추축은 서쪽, 소련은 동쪽 지도 가장자리의 철도·도로(소로 포함) 헥스.
 * 보급원(1.6)과 다르다 — 추축 보급원은 서쪽 가장자리의 철도 헥스뿐이지만, 진입은 도로·소로 헥스로도 된다.
 * 소련의 북쪽·남쪽 가장자리 보급원은 진입 헥스가 아니다.
 */
const entryEdgeCache = new WeakMap<object, Record<Side, HexId[]>>();
export function cbEntryEdges(map: MapData, s?: GameState): Record<Side, HexId[]> {
  const area = areaOf(s)?.hexes ?? null;
  const key: object = area ?? map;
  const hit = entryEdgeCache.get(key);
  if (hit) return hit;
  const out: Record<Side, HexId[]> = { axis: [], allied: [] };
  for (const [id, h] of map.hexes) {
    if ((area && !area.has(id)) || !map.isLand(id) || h.partial) continue;
    const nb = h.neighbors.filter((n) => (!area || area.has(n)) && !map.hex(n)?.partial);
    if (nb.length >= 6) continue;
    let west = true, east = true;
    for (const n of nb) { const o = map.hex(n); if (!o) continue; if (o.px.x < h.px.x - 40) west = false; if (o.px.x > h.px.x + 40) east = false; }
    if (!west && !east) continue;
    const sides = nb.map((n) => map.side(id, n));
    if (!sides.some((x) => x?.railroad || x?.road || x?.track)) continue;
    if (west) out.axis.push(id);
    if (east) out.allied.push(id);
  }
  entryEdgeCache.set(key, out);
  return out;
}
/** 이 게임의 플레이 구역 (GameRules.playArea 훅 — 지도 화면이 구역 밖을 어둡게 그림). 불러온 판도 시나리오에 맞춰 구역을 다시 정한다 */
export function cbPlayAreaOf(s: GameState, map: MapData): ReadonlySet<HexId> | null {
  bindCbMap(map);
  return cbPlayArea(s);
}

/** 구역 밖 헥스인가 (지도 일부만 쓰는 시나리오) */
export const cbOutsideArea = (hex: HexId, s?: GameState): boolean => { const a = areaOf(s); return !!a && !a.hexes.has(hex); };
/** 구역 테두리에 걸쳐 반만 들어온 헥스인가 (종이 지도의 일자 테두리가 한가운데를 지나는 헥스) */
export const cbHalfHex = (hex: HexId, s?: GameState): boolean => !!areaOf(s)?.half.has(hex);

/** 항구 용량(T): places.ts의 항구 표. 피해 1마다 1 SP 줄고, 세바스토폴은 지도의 피해 표(8·6·5·3·2 SP)를 따른다 */
export function cbPortCapacityT(_map: MapData, hex: HexId, hits: number): number {
  const p = cbPortAt(hex);
  if (!p) return 0;
  if (p.byHitsSp) return (p.byHitsSp[Math.min(hits, p.byHitsSp.length - 1)] ?? 0) * 4;
  return Math.max(0, p.capT - hits * 4);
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
    // 1.6a: 북쪽(일멘호 동쪽)·남쪽 가장자리의 철도·도로 헥스 — 그 가장자리 가까이의 독일 보병 사단보다 동쪽만
    if (side === 'allied') for (const h of sovietNorthSouthSources(s, map)) out.add(h);
    // 1.6a: 남쪽 끝 박스로 이어지는 별 표시 헥스도 소련 보급원 (독일 전투 유닛이 차지하면 아님)
    if (side === 'allied') for (const h of SOUTH_EDGE_STARS) if (inArea(h) && !s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead && u.kind === 'combat')) out.add(h);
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

/** 4.5: 스탈린이 이 판의 지도 위에 있으면 그 헥스 (포획·지도 밖·이 판이 쓰지 않는 지도면 null) — 재건 때 사령부 노릇을 한다 */
export function cbStalinHex(s: GameState): string | null {
  const st = cbPeek(s)?.stalin;
  return st?.hex && !st.captured && !st.offMap && /^(GB|EatG|CB) /.test(st.hex) && !cbOutsideArea(st.hex, s) ? st.hex : null;
}
