// Case Blue + GBII 2.2a Nikolayev Off Map Air Bases — EatG 지도의 남서쪽 구석 밖, 니콜라예프의 추축 항공 기지.
//   추축은 어느 항공기든 여기에 둘 수 있다. 레벨 3 항공 기지 둘이고 정비는 공짜.
//   박스를 드나드는 데 거리는 들지 않지만, 거리는 EatG B1.25 또는 Case Blue F25.35에서 센다.
//   지상 유닛은 박스에 있을 수 없고, 항공 수송에 쓸 보급도 박스에 없다.
// 엔진의 오프맵 항공 기지(offMapBases·offMapBaseRange·offMapRefitLimit)에 꽂는다 — 오프맵 기지의 정비는 엔진에서 이미 공짜다.
// 가정: 정비 한도는 레벨 3 기지 둘 × 레벨당 2기 = 페이즈에 12기. 기준 헥스 둘 가운데 플레이 구역 안의 것만 쓰고,
//   둘 다 구역 밖인 판(GBII만 쓰는 판 등)에서는 거리가 무한 — 박스에 닿을 수 없다.
// 아직 안 넣은 것: 박스의 수용 한도(레벨 3 기지 둘의 활성 항공기 수), 화면의 Airbase 1·2 칸 구분(한 칸으로 묶음).

import { hexDistance, type HexId } from '../../engine/hexgrid';
import type { GameRules } from '../../engine/game';
import type { Side } from '../../engine/units';
import { cbOutsideArea } from './area';

export const NIKOLAYEV = 'Nikolayev';
/** 거리를 세는 기준 헥스 (2.2a) */
export const NIKOLAYEV_ENTRIES: readonly HexId[] = ['EatG B1.25', 'CB F25.35'];
export const NIKOLAYEV_BASES: Record<Side, string[]> = { axis: [NIKOLAYEV], allied: [] };
export const NIKOLAYEV_REFIT: Record<string, number> = { [NIKOLAYEV]: 12 };

/** 니콜라예프 박스 ↔ 지도 헥스의 거리: 구역 안의 기준 헥스에서 센다 */
export const nikolayevRange: NonNullable<GameRules['offMapBaseRange']> = (map, base, target) => {
  if (base !== NIKOLAYEV) return Infinity;
  let best = Infinity;
  for (const e of NIKOLAYEV_ENTRIES) if (map.hex(e) && !cbOutsideArea(e)) best = Math.min(best, hexDistance(e, target));
  return best;
};

/** 이 판에서 니콜라예프 박스를 쓸 수 있는가: 거리를 세는 기준 헥스가 하나라도 플레이 구역 안에 있어야 한다 (GBII만 쓰는 판 등에는 없다) */
export const nikolayevInPlay = (map: { hex(h: HexId): unknown }, s?: import('../../engine/game').GameState): boolean => NIKOLAYEV_ENTRIES.some((e) => !!map.hex(e) && !cbOutsideArea(e, s));

export const NIKOLAYEV_NAMES: Record<string, string> = { [`off:${NIKOLAYEV}`]: '니콜라예프 항공 기지 (Nikolayev Box)' };
export const NIKOLAYEV_HELP: Record<string, string> = {
  [`off:${NIKOLAYEV}`]: '추축 전용 오프맵 항공 기지 (2.2a) — 레벨 3 기지 둘, 정비 공짜(페이즈에 12기까지). 거리는 EatG B1.25 또는 Case Blue F25.35에서 셈. 지상 유닛·보급은 둘 수 없음',
};
