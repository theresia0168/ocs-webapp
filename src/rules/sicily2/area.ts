// Sicily II 시나리오의 지도 구역 (규칙서 6.0 'Map Area'): 시나리오 1·2·3은 지도 일부만 쓴다.
// 엔진 훅으로 꽂힌다: forbiddenHex(지상 유닛이 구역 밖으로 못 감 — 1.2d 이탈리아 끝 금지와 함께), playArea(화면이 구역 밖을 어둡게).

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';

/** 열(xx.)·행(.yy) 범위, 경계 포함. 행 번호는 남쪽으로 갈수록 작다 (예: 시나리오 3 'xx.20 남쪽' = 행 20 이하) */
export interface Sicily2Area { minCol?: number; maxCol?: number; minRow?: number; maxRow?: number }

const areaOf = (s: GameState | undefined): Sicily2Area | undefined => (s?.scenario as { area?: Sicily2Area } | undefined)?.area;

export function inArea(a: Sicily2Area, hex: HexId): boolean {
  const [c, r] = hex.split('.').map(Number) as [number, number];
  return (a.minCol === undefined || c >= a.minCol) && (a.maxCol === undefined || c <= a.maxCol)
    && (a.minRow === undefined || r >= a.minRow) && (a.maxRow === undefined || r <= a.maxRow);
}

/** 시나리오 구역 밖인가 (구역이 없으면 false) */
export function outsideArea(s: GameState | undefined, hex: HexId): boolean {
  const a = areaOf(s);
  return !!a && !inArea(a, hex);
}

const cache = new WeakMap<object, { a: Sicily2Area; set: Set<HexId> }>();
/** 화면용 구역 헥스 (null = 지도 전체) */
export function sicilyPlayArea(s: GameState, map: MapData): ReadonlySet<HexId> | null {
  const a = areaOf(s);
  if (!a) return null;
  const hit = cache.get(map);
  if (hit && JSON.stringify(hit.a) === JSON.stringify(a)) return hit.set;
  const set = new Set([...map.hexes.keys()].filter((h) => inArea(a, h)));
  cache.set(map, { a, set });
  return set;
}
