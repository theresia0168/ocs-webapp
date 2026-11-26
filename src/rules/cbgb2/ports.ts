// Case Blue + GBII 1.7 Ports — 항구가 보급원이 되는 조건. 순수 판정 (점유는 control.ts).
//   용량 1 SP 이상인 쓸 수 있는 항구는 그 항구를 가진 쪽의 보급원이다. 다만 바다마다 제한이 있다:
//   1) 지도 F의 흑해: 독일은 세바스토폴을 차지한 뒤에만. 소련은 늘.
//   2) 아조프해: 케르치 해협의 양쪽을 모두 가진 쪽만.
//   3) 지도 J의 흑해: 독일은 세바스토폴·노보로시스크·투압세를 모두 가진 뒤에만. 소련은 늘.
//   4) 카스피해: 소련만.
// 위 제한은 '보급원' 판정에 쓴다 (해상 수송 용량은 그대로).
// 해상 수송 경로 (seaRouteBlocked): 두 항구가 같은 바다여야 한다 — 흑해(지도 F·J)끼리, 카스피해끼리. 아조프해 항구를 드나드는
// 수송은 케르치 해협을 지나야 하므로 해협 양쪽을 가진 쪽만 (1.7 2를 수송에도 적용하는 가정).
// 가정: 케르치 해협의 양쪽은 케르치(F52.10)와 타만(F55.08) 항구 헥스의 주인으로 본다 (줄무늬 해협 헥스 데이터가 없음).
// 아직 안 넣은 것: 케르치 해협이 얼면 아조프해 항구는 못 쓴다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { holder } from './control';
import { cbPortAt, KERCH_STRAIT_SIDES, NOVOROSSIYSK, SEVASTOPOL, TUAPSE } from './places';

/** 해상 수송 경로를 막는 이유 (엔진의 seaRouteBlocked 훅). 박스나 표에 없는 항구가 끼면 간섭하지 않는다 */
export function seaRouteBlocked(s: GameState, side: Side, from: string, to: string): string | null {
  const a = cbPortAt(from), b = cbPortAt(to);
  if (!a || !b) return null;
  const body = (sea: string) => (sea === 'caspian' ? 'caspian' : 'black'); // 아조프해는 해협으로 흑해와 이어진다
  if (body(a.sea) !== body(b.sea)) return `${a.name}와 ${b.name}는 다른 바다 — 흑해·아조프해와 카스피해는 배로 이어져 있지 않음`;
  if ((a.sea === 'azov' || b.sea === 'azov') && !all(s, KERCH_STRAIT_SIDES, side)) return '아조프해 항구를 드나드는 해상 수송은 케르치 해협의 양쪽을 모두 가진 쪽만 (1.7 2)';
  return null;
}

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
