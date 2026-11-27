// Case Blue + GBII: 시나리오 파일(VASSAL 모듈)에 놓인 'Replacement Pax' 카운터의 도착.
//   이 카운터는 유닛이 아니라 Pax 보충이다. 시나리오를 만들 때 시작 시점의 것은 보충 풀에 더하고,
//   도착표에 따라 나중에 올 것은 턴별로 적어 둔다 — 여기서는 그 턴의 증원 페이즈 시작에 보충 풀에 더한다.
//   (전에는 1 RE 전투 유닛으로 지도에 올라 스택 초과를 내거나, 증원으로 수십 개가 들어왔다.)
// 가정: 지도 위의 자리(예: 세바스토폴의 소련 Pax 10개)는 버리고 진영의 보충 풀 하나로 합친다 — 엔진의 보충은 자리가 없다.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { Side } from '../../engine/units';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

/** 이번 턴까지 온 Pax를 보충 풀에 더한다 (증원 페이즈 시작) */
function arrive(s: GameState, side: Side): string[] {
  const due = cbPeek(s)?.paxArrivals;
  if (!due) return [];
  let n = 0;
  const table = cbMarkers(s).paxArrivals!;
  for (const [turn, by] of Object.entries(table)) {
    if (Number(turn) > s.pos.turn || !by[side]) continue;
    n += by[side]!;
    delete by[side];
    if (!by.axis && !by.allied) delete table[Number(turn)];
  }
  if (!n) return [];
  s.repls[side].pax += n;
  const line = `도착표의 보충: Pax ${n} — 보충 풀에 (지금 Pax ${s.repls[side].pax})`;
  logp(s, `${side === 'axis' ? '추축' : '소련'} ${line}`);
  return [line];
}

export const paxArrivalsFeature: CbFeature = { name: '도착표의 Pax 보충', beforeArrivals: arrive };
