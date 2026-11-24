// Case Blue + GBII: 규칙이 이름으로 부르는 곳의 헥스. 바닥 모듈 (엔진 타입만 본다).
// 지도 데이터(data/cbgb2/hexes.json)는 색으로 자동 분류한 것이라 큰 도시를 놓친 곳이 있다 — 규칙에 꼭 필요한 곳은 여기 적고,
// 지도를 이 타이틀에 묶을 때(area.ts bindCbMap) 메모리의 지도에 덧씌운다. 데이터 파일은 고치지 않는다.

import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';

/**
 * 모스크바의 대도시 헥스 7개 (4.6 '모스크바의 대도시 헥스 일곱', 4.7 '7개 가운데 4개').
 * 근거: GBII 시나리오 책 배치 'E2.27: Stalin' (4.5 스탈린은 크렘린에) + 지도의 대도시 색이 E2.27과 둘레 여섯 헥스에 몰려 있음.
 * 인쇄 지도를 헥스 번호로 대조한 것은 아님 — 가정
 */
export const KREMLIN: HexId = 'GB E2.27';
export const MOSCOW: readonly HexId[] = ['GB E2.27', 'GB E1.27', 'GB E1.28', 'GB E2.26', 'GB E2.28', 'GB E3.27', 'GB E3.28'];

/** 자동 분류가 놓친 정착지를 메모리의 지도에 덧씌운다 (지도마다 한 번) */
const patched = new WeakSet<MapData>();
export function applyCbPlaces(map: MapData): void {
  if (patched.has(map)) return;
  patched.add(map);
  for (const id of MOSCOW) {
    const h = map.hex(id);
    if (h) h.features.settlement = 'majorCity';
  }
}

export const isMoscow = (hex: HexId): boolean => MOSCOW.includes(hex);
