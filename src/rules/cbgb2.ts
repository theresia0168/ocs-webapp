// Case Blue (OCS #10) + Guderian's Blitzkrieg II (OCS #4-08) 게임 규칙.
// 출처: MMP/OCS/GB II/Case-Blue-Rules-v2.04-12-2015.pdf (두 게임 공용 규칙서 v2.04), GBII-Reprint-Rules-only.pdf.
// ⚠ MMP 저작물 요약 — 공개 저장소에서는 분리할 것.
//
// 구현한 것
//   1.6a·b 지도 가장자리 보급원 (추축: 서쪽 가장자리 철도 헥스 / 소련: 동쪽 가장자리 철도·도로·소로 헥스 + 살스크·엘리스타·프롤로보)
//   1.7    항구는 1 SP 이상이면 점유 측 보급원 (해역 제한은 미구현)
//   2.1·3.4a 힙 샷: 독일만
//   지형 효과표(보통 날씨), 하천 종류(소·대·볼가급), 호수 헥스변
// 아직 수동·미구현 (docs/cbgb2.md 참고)
//   1.3 날씨·진창·결빙 지형, 1.5 보급표, 1.9 경제, 1.10 Tree Bark Soup, 1.11 Sausages, 1.12 철도 궤간·구역별 수송량,
//   1.13 보충표, 1.14 비상 풀, 2.x·3.x·4.x 특별 규칙(대량 공격, 파르티잔, 스탈린 등), 5.0 승리 점수
// 값이 규칙서에 없어 가정한 것은 '가정'이라고 적었다.

import type { GameRules, GameState } from '../engine/game';
import type { HexId } from '../engine/hexgrid';
import type { MapData } from '../engine/mapdata';
import type { Side } from '../engine/units';

/** 지도 가장자리 보급원 헥스 (지도 데이터에서 한 번 계산) */
const edgeCache = new WeakMap<MapData, Record<Side, HexId[]>>();

/** 1.6a 살스크, 엘리스타, 프롤로보 — 독일 전투 유닛이 없으면 소련 보급원. 엘리스타는 추축이 점유하면 추축 보급원(1.6b) */
const SALSK = 'CB G49.21', ELISTA = 'CB H16.19', FROLOVO = 'EatG C43.15';
/** 1.6b 헤르손 근처 철도 진입 헥스 */
const KHERSON_RAIL = 'CB F12.35';

/** 시나리오가 쓰는 지도 범위 (규칙서 'Map Area'). zones = 인쇄 지도 구역('GB C' 등), boards = VASSAL 보드 */
export interface CbArea { zones?: string[]; boards?: string[] }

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

function supplySources(s: GameState, map: MapData, side: Side): HexId[] {
  // 저장한 게임을 불러온 경우에도 플레이 구역이 맞도록
  setCbPlayArea(map, (s.scenario as { area?: CbArea } | undefined)?.area, s.scenarioId);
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
    for (const [hex, p] of Object.entries(s.ports)) if (p.owner === side && CBGB2_RULES.portCapacityT(map, hex, p.hits) >= 4) out.add(hex);
  }
  return [...out];
}

/** 턴 번호 → 날짜. 1 = 1941년 9월 1일, 한 달 9턴(2월은 8턴) */
const TURN_DATES: Array<[number, number, number]> = [];
for (let y = 1941, m = 9; y < 1943 || m <= 5; m === 12 ? (y++, m = 1) : m++) {
  for (const d of [1, 5, 8, 12, 15, 19, 22, 26, 29]) if (!(m === 2 && d === 29)) TURN_DATES.push([y, m, d]);
}
export function cbDate(turn: number): [number, number, number] | undefined { return TURN_DATES[turn - 1]; }

export const CBGB2_RULES: GameRules = {
  id: 'cbgb2',
  name: 'Case Blue + GBII',
  turnName: (t) => { const d = cbDate(t); return d ? `${d[0]}년 ${d[1]}월 ${d[2]}일` : `${t}턴`; },
  supplySources,
  // 1.12a 수송량은 지도 구역(GBII / EatG / CB)마다 따로이고 도착표·주공(1.5a)에 따라 달라진다 — 표 미입력. 시나리오 값이 없으면 0 (수동)
  railCap: (s, side) => (s.scenario as { railCap?: Partial<Record<Side, number>> } | undefined)?.railCap?.[side] ?? 0,
  seaCap: (s, side) => (s.scenario as { seaCap?: Partial<Record<Side, number>> } | undefined)?.seaCap?.[side] ?? 0,
  hipShootNationalities: ['German'], // 2.1 독일만. 3.4a 소련 공군은 불가
  // 지도 일부만 쓰는 시나리오: 구역 밖으로는 못 나간다 (1.4b: 지도 밖으로 밀려난 유닛은 제거 — 여기서는 진입 자체를 막음)
  forbiddenHex: (_side, hex) => !!playArea && !playArea.hexes.has(hex),
  // 상륙표: 이 게임은 소련 해상 강습(3.2)만 있고 표가 다르다 — 미구현. 엔진 기본 형식만 채움 (가정)
  alt: { open: [2, 4] },
  altModifiers: () => [],
  replGroups: { axis: ['Axis'], allied: ['Soviet'] },
  // 1.13 보충표(CB Axis/Soviet Repl Table)는 아직 옮기지 않았다 → 굴림 결과 없음. 필요한 보충은 수동으로
  rollRepl: () => ({ air: 0, paxOrEq: 0, pax: 0 }),
  rebuildCost(u) {
    // 공용 재건표(1.2d)를 옮기기 전의 임시 값 (가정): 기갑·기계화·포병 = Eq 1, 그 밖 = Pax 1 (스텝당)
    if (u.combatClass === 'armor' || u.combatClass === 'mech' || u.kind === 'artillery') return { eq: 1, pax: 0 };
    return { eq: 0, pax: 1 };
  },
  replsExpireEndOfPhase: false,
  airStripsAllowed: true, // 가정값 (시리즈 규칙 15.3)
  // 항구 용량이 지도에 인쇄돼 있으나 헥스 데이터에 아직 없다 → features.port.capacity가 있으면 쓰고 없으면 0
  portCapacityT(map, hex, hits) {
    const p = map.hex(hex)?.features.port;
    const cap = p ? Number(String(p.capacity).replace(/[^\d.]/g, '')) || 0 : 0;
    return Math.max(0, cap * 4 - hits * 4);
  },
};
