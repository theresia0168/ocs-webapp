// Case Blue + GBII 3.5e Soviet Artillery.
//   한 번의 포격에 힘을 합치려면, 쏘는 소련 포병 유닛이 모두 같은 헥스에 쌓여 있어야 한다.
//   (한 헥스의 포병만 쏘는 포격·독일 포병에는 영향 없음)
// 선택 규칙 6.3a Red God of War를 켠 판에서는 이 제한이 없다.
// 순수 판정 — 엔진의 '포격을 막는 이유' 훅(barrageBlocked)에 그대로 꽂는다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side, Unit } from '../../engine/units';
import { cbOptionOn } from './state';

export function sovietArtilleryBlocked(s: GameState, m: { side: Side; firers: Unit[]; hex: HexId }): string | null {
  if (m.side !== 'allied' || m.firers.length < 2 || cbOptionOn(s, '6.3a')) return null;
  const hexes = new Set(m.firers.map((u) => u.hex));
  return hexes.size > 1 ? `소련 포병은 같은 헥스에 쌓인 유닛끼리만 한 포격에 합칠 수 있음 — 지금 ${hexes.size}개 헥스 (3.5e)` : null;
}
