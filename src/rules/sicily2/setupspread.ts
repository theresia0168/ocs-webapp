// Sicily II 시나리오 배치표의 'xx.yy, within N hex(es)': 그 헥스에 적힌 유닛을 게임 전 배치 때 그 헥스에서 N헥스 안에 놓는다.
// 시나리오 데이터는 중심 헥스에만 놓으므로, 시나리오 생성 때 유닛마다 중심·반경을 기록하고 엔진 훅 setupMove로 돌려준다.
// ⚠ 해석:
//  - 범위 안 어디든 육지·적 유닛 없는 헥스 (엔진이 거른다). 쌓기 한도(4.8a)는 배치를 마칠 때 지킨다.
//  - 배치표의 SP(보급)는 중심 헥스에 그대로 둔다 (유닛만 옮김).
//  - 시나리오 6의 추축 배치는 시나리오 5와 같다. 4.4 추축 배치로 대기 칸에 간 유닛은 기록하지 않는다.

import type { GameRules } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { GameState } from '../../engine/game';
import type { Side } from '../../engine/units';
import { sicily, sicilyPeek } from './state';

type Spread = [Side, HexId, number];
const S5_AXIS: Spread[] = [['axis', '13.16', 1], ['axis', '34.14', 1], ['axis', '38.17', 1], ['axis', '43.12', 1], ['axis', '49.09', 1], ['axis', '49.19', 1], ['axis', '57.33', 1]];

/** 시나리오 번호 → 배치표의 'within' 항목 (규칙서 시나리오 배치표) */
export const SETUP_SPREAD: Record<string, Spread[]> = {
  '1': [['allied', '28.10', 1]],
  '2': [['allied', '42.06', 2], ['allied', '43.05', 2]],
  '3': [['axis', '52.14', 1]],
  '4': [
    ['axis', '37.25', 1], ['axis', '39.20', 1], ['axis', '43.29', 1], ['axis', '42.19', 1], ['axis', '46.20', 2], ['axis', '50.19', 2], ['axis', '56.32', 1],
    ['allied', '16.22', 1], ['allied', '35.21', 1], ['allied', '43.17', 1], ['allied', '47.17', 1], ['allied', '52.16', 1],
  ],
  '5': S5_AXIS,
  '6': S5_AXIS,
};

/** 시나리오 생성: 'within' 중심 헥스에 놓인 유닛마다 중심·반경을 기록. 기록한 유닛 수를 돌려줌 */
export function recordSetupSpread(s: GameState, scenarioId: string): number {
  const list = SETUP_SPREAD[/^sicily2-(\d)/.exec(scenarioId)?.[1] ?? ''];
  if (!list) return 0;
  const out: Record<string, [HexId, number]> = {};
  for (const [side, hex, r] of list) {
    for (const u of s.units) if (!u.dead && u.side === side && u.hex === hex) out[u.id] = [hex, r];
  }
  if (Object.keys(out).length) sicily(s).setupSpread = out;
  return Object.keys(out).length;
}

/** 엔진 훅: 게임 전 배치 중 이 유닛을 옮길 수 있는 범위 */
export const setupMove: NonNullable<GameRules['setupMove']> = (s, u) => {
  if (!s.setupPhase) return null;
  const e = sicilyPeek(s).setupSpread?.[u.id];
  return e ? { center: e[0], radius: e[1] } : null;
};
