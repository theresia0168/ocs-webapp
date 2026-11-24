// Sicily II 2.2c 고유 대공 (Intrinsic Flak): 메시나·레조의 핵심 항구는 4, 근처 몇 헥스는 2 (지도 표시 → hexes.json features.flak).
// 추축 것이라 연합 임무에만 쏜다. 전투력·크기가 없고 공격·포격 대상이 아니며, 적(연합) 전투 유닛이 그 헥스에 들어가면 영구히 없어진다.
// 엔진 훅으로 꽂힌다: mapFlak(대공 굴림), onTurnStart(없어진 대공 기록).
// ⚠ 해석: '들어가면'을 대공을 쓸 때와 턴 시작 때 연합 전투 유닛이 그 헥스에 있는지로 확인한다 (지나가기만 한 경우는 못 잡음)

import { logp, type GameRules, type GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { isCombatUnit } from '../../engine/units';
import { sicily, sicilyPeek } from './state';

const flakOf = (map: MapData, hex: HexId): number => (map.hex(hex)?.features.flak as number | undefined) ?? 0;
const alliedIn = (s: GameState, hex: HexId): boolean => s.units.some((u) => u.side === 'allied' && u.hex === hex && !u.dead && isCombatUnit(u));

/** 연합 전투 유닛이 있는 고유 대공 헥스를 영구히 없앤 것으로 기록 */
export function noteFlakLoss(s: GameState, map: MapData): void {
  const gone = sicilyPeek(s).flakGone ?? [];
  for (const [hex] of map.hexes) {
    if (!flakOf(map, hex) || gone.includes(hex) || !alliedIn(s, hex)) continue;
    (sicily(s).flakGone ??= []).push(hex);
    logp(s, `고유 대공 제거 (2.2c): ${hex} — 연합 전투 유닛이 들어옴`);
  }
}

/** 이 헥스의 지도 대공: 추축 고유 대공은 연합 임무에만, 없어졌으면 0 */
export const mapFlak: NonNullable<GameRules['mapFlak']> = (s, map, hex, missionSide) => {
  const f = flakOf(map, hex);
  if (!f || missionSide !== 'allied') return 0;
  noteFlakLoss(s, map);
  return (sicilyPeek(s).flakGone ?? []).includes(hex) ? 0 : f;
};
