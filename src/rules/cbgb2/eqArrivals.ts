// Case Blue + GBII: 추축 도착표의 'Eq Repl'(장비 보충) 도착과 선택 규칙 6.2e.
//   도착표에는 날짜별 증원 목록 끝에 'Eq Repl'이 적혀 있다 — 모듈(시나리오 파일)에는 Pax 카운터만 있고 Eq는 없어 게임에 오지 않았다.
//   그 날짜의 증원 페이즈 시작에 추축 보충 풀의 Eq에 더한다 (그 지도 세트를 쓰는 판에서만). 소련 도착표에는 Eq Repl 항목이 없다.
// 선택 규칙 6.2e Hitler Hold on German Tank Production: 1941년에 시작하는 캠페인에서 독일은 Eq 6을 처음부터 갖고(원할 때 씀),
//   그 대신 1942년 4월 1일 전의 도착표 Eq는 받지 않는다 (같은 전차다).
// 가정: '원할 때 증원으로 들여온다' = 처음부터 보충 풀에 넣어 둔다 (엔진의 보충은 풀에서 원할 때 쓴다).
//   시작 턴까지의 도착표 Eq는 시작 배치에 반영된 것으로 보고 주지 않는다 (다른 도착표 항목과 같은 기준 — ooa.ts).
//   보충이 없는 판(noRepl)에는 아무것도 주지 않는다.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { Side } from '../../engine/units';
import { cbDate } from './calendar';
import { cbMarkers, cbOptionOn, cbScenario } from './state';
import type { CbFeature } from './feature';

/** 추축 도착표의 Eq Repl: [yyyymmdd, 지도 세트(어느 하나라도 쓰는 판), 수] */
export const EQ_OOA: ReadonlyArray<readonly [number, readonly string[], number]> = [
  [19420122, ['GBII'], 1],
  [19420208, ['GBII'], 1],
  [19420215, ['GBII'], 1],
  [19420226, ['GBII'], 2],
  [19420305, ['GBII'], 1],
  [19420512, ['GBII'], 4],
  [19420522, ['EatG', 'CB'], 6], // 'Anywhere on either Case Blue and/or EatG Maps'
];
export const TANK_HOLD_OPTION = '6.2e';
export const TANK_HOLD_EQ = 6;
const HOLD_UNTIL = 19420401;
const dayOf = (turn: number): number | null => { const d = cbDate(turn); return d ? d[0] * 10000 + d[1] * 100 + d[2] : null; };
const hasRepls = (s: GameState): boolean => !cbScenario(s)?.noRepl;

/** 이번 턴까지 온 도착표의 Eq를 추축 보충 풀에 (증원 페이즈 시작) */
function arrive(s: GameState, side: Side): string[] {
  if (side !== 'axis' || !hasRepls(s)) return [];
  const now = dayOf(s.pos.turn), start = dayOf(s.scenario?.startTurn ?? s.pos.turn);
  const sets: readonly string[] = cbScenario(s)?.mapSets ?? [];
  if (!now || !start || !sets.length) return [];
  const cb = cbMarkers(s);
  const done = (cb.eqDone ??= []);
  const hold = cbOptionOn(s, TANK_HOLD_OPTION) && start < 19420101;
  let n = 0;
  for (const [day, where, count] of EQ_OOA) {
    if (day > now || day <= start || done.includes(day)) continue;
    done.push(day);
    if (!where.some((w) => sets.includes(w))) continue;
    if (hold && day < HOLD_UNTIL) continue; // 6.2e: 이미 받은 전차다
    n += count;
  }
  if (!n) return [];
  s.repls.axis.eq += n;
  const line = `도착표의 보충: Eq ${n} — 보충 풀에 (지금 Eq ${s.repls.axis.eq})`;
  logp(s, `추축 ${line}`);
  return [line];
}

/** 6.2e: 1941년에 시작하는 캠페인의 첫 단계에 Eq 6을 추축 보충 풀에 */
function onStepEnter(s: GameState): void {
  if (!cbOptionOn(s, TANK_HOLD_OPTION) || !hasRepls(s)) return;
  const cb = cbMarkers(s);
  if (cb.tankHold) return;
  cb.tankHold = true;
  const start = dayOf(s.scenario?.startTurn ?? s.pos.turn);
  if (!start || start >= 19420101) return;
  s.repls.axis.eq += TANK_HOLD_EQ;
  logp(s, `선택 규칙 6.2e: 추축 보충 풀에 Eq ${TANK_HOLD_EQ} (1942년 4월 1일 전의 도착표 Eq는 받지 않음)`);
}

export const eqArrivalsFeature: CbFeature = { name: '도착표의 Eq 보충 · 선택 6.2e', beforeArrivals: arrive, onStepEnter };
