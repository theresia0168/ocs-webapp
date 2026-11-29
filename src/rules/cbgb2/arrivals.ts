// 1.8 증원 진입: 지도 밖에서 오는 새 증원(유닛·SP)은 정해진 곳으로만 들어온다.
// SP는 보급표(supplyTable.ts)가 그 헥스 가운데 고르게 한다. 여기는 증원 박스의 유닛 — 박스 훅(boxes)으로 진입 헥스만 받는다.
// 진입 헥스 목록은 보급표 쪽과 같은 것을 index.ts가 이어 준다 (기능 모듈은 서로를 모른다).
//
// 앱이 가리지 못하는 것 (플레이어가 지킨다):
//  - 지도 세트 사이의 '이동(transfer)'은 증원이 아니다 (도착 책자의 주 6) — 박스에서는 둘을 가를 수 없어 모두 진입 헥스로 받는다
//  - 1.8b 6 남쪽 끝 박스로 바로 들어오기, 1.8c 한 곳에 턴마다 6 RE(철도가 끊기면 3 RE) 한도
//  - 도착 책자가 헥스를 따로 정한 유닛
// 이런 때는 유닛 패널의 '수동 배치 (규칙 무시)'로 놓는다.
import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side, Unit } from '../../engine/units';
import type { CbFeature } from './feature';

/** 증원 박스 (src/scenarios/cbgb2.ts의 CB_ARRIVAL_BOX와 같다) */
export const ARRIVAL_BOX: Record<Side, string> = { axis: 'box:추축 증원', allied: 'box:소련 증원' };

let entryHexes: (s: GameState, map: MapData, side: Side) => HexId[] = () => [];
/** 진영의 증원 진입 헥스 (1.8) — index.ts가 보급표의 것과 같은 목록을 넣는다 */
export const setArrivalEntryHexes = (f: typeof entryHexes): void => { entryHexes = f; };

const arrived = (s: GameState, id: string): Unit | null => {
  const u = s.units.find((x) => x.id === id);
  return u && !u.dead && u.arrivesTurn === undefined && u.hex === ARRIVAL_BOX[u.side] ? u : null;
};

/** 고른 유닛이 모두 증원 박스에 이미 도착해 있는 한 진영의 유닛인가 (박스 훅이 이쪽으로 넘길지) */
export function isArrivalPick(s: GameState, unitIds: string[]): boolean {
  const us = unitIds.map((id) => arrived(s, id));
  return us.length > 0 && us.every((u) => !!u && u.side === us[0]!.side);
}

/**
 * 증원 박스의 유닛을 놓을 수 있는 헥스 (1.8): 열린 진입 도시와 지도 가장자리 진입 헥스 — 적 유닛이 있는 곳은 뺀다.
 * 고른 것이 증원 박스의 유닛이 아니면 null (다른 박스 규칙으로). 진입 헥스가 하나도 없는 판도 null — 막다른 길을 만들지 않는다
 */
export function arrivalTargets(s: GameState, map: MapData, unitIds: string[]): HexId[] | null {
  if (!isArrivalPick(s, unitIds)) return null;
  const hx = entryHexes(s, map, arrived(s, unitIds[0]!)!.side).filter((h) => map.isLand(h));
  return hx.length ? hx : null;
}

/** 증원 박스에서 고른 유닛을 이 진입 헥스에 놓는다 */
export function arrivalExit(s: GameState, map: MapData, unitIds: string[], hex: HexId): void {
  const ok = arrivalTargets(s, map, unitIds);
  if (!ok) throw new RuleError('증원 박스에 도착해 있는 유닛이 아님');
  if (!ok.includes(hex)) throw new RuleError(`${hex}: 증원 진입 헥스가 아님 — 열린 진입 도시나 지도 가장자리의 철도·도로 헥스로만, 적 유닛이 있는 헥스 불가 (1.8). 책자가 헥스를 따로 정한 유닛은 '수동 배치'로`);
  for (const id of unitIds) {
    const u = arrived(s, id)!;
    logp(s, `[증원 진입 1.8] ${u.name}: ${u.hex!.slice(4)} → ${hex}`);
    u.hex = hex; u.phaseStartHex = hex;
  }
}

/** 기능 목록에 올려 두는 이름표 — 놓기는 박스 훅(boxes)으로 한다 (index.ts) */
export const arrivalsFeature: CbFeature = { name: '1.8 증원 진입 헥스' };
