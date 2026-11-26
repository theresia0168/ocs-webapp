// Case Blue + GBII 1.7 Ports — 항구가 보급원이 되는 조건. 순수 판정 (점유는 control.ts).
//   용량 1 SP 이상인 쓸 수 있는 항구는 그 항구를 가진 쪽의 보급원이다. 다만 바다마다 제한이 있다:
//   1) 지도 F의 흑해: 독일은 세바스토폴을 차지한 뒤에만. 소련은 늘.
//   2) 아조프해: 케르치 해협의 양쪽을 모두 가진 쪽만.
//   3) 지도 J의 흑해: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만. 소련은 늘.
//   4) 카스피해: 소련만.
// 이 제한은 '보급원' 판정에만 쓴다 (해상 수송 용량은 그대로).
// 가정: 케르치 해협의 양쪽은 케르치(F52.10)와 타만(F55.08) 항구 헥스의 주인으로 본다 (줄무늬 해협 헥스 데이터가 없음).
// 아직 안 넣은 것: 케르치 해협이 얼면 아조프해 항구는 못 쓴다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { holder } from './control';
import { cbPortAt, KERCH_STRAIT_SIDES, NOVOROSSIYSK, SEVASTOPOL, TUAPSE } from './places';

const all = (s: GameState, hexes: readonly HexId[], side: Side): boolean => hexes.every((h) => holder(s, h) === side);

/** 이 항구를 이 진영이 보급원으로 쓰지 못하는 이유 (쓸 수 있으면 null). 항구가 아닌 헥스는 null */
export function portSourceBlocked(s: GameState, hex: HexId, side: Side): string | null {
  const p = cbPortAt(hex);
  if (!p) return null;
  switch (p.sea) {
    case 'caspian': return side === 'allied' ? null : '카스피해 항구는 소련만 (1.7 4)';
    case 'blackF': return side === 'allied' || all(s, SEVASTOPOL, 'axis') ? null : '지도 F의 흑해 항구: 독일은 세바스토폴을 차지한 뒤에만 (1.7 1)';
    case 'blackJ': return side === 'allied' || (all(s, SEVASTOPOL, 'axis') && all(s, NOVOROSSIYSK, 'axis') && all(s, TUAPSE, 'axis')) ? null : '지도 J의 흑해 항구: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만 (1.7 3)';
    case 'azov': return all(s, KERCH_STRAIT_SIDES, side) ? null : '아조프해 항구: 케르치 해협의 양쪽을 모두 가진 쪽만 (1.7 2)';
  }
}
