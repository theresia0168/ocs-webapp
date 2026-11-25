// Case Blue + GBII 4.1 Start Dates. 1941년 10월 1일 턴에만 적용.
//   - 구데리안의 제2기갑집단(간단히: GBII 지도 C에서 시작하는 모든 독일 유닛)은 하루 이틀 먼저 출발했다
//     → 그 턴에 움직일 수 있는 모든 페이즈에서 인쇄 MA의 133% (가장 가까운 정수로 반올림). 추가 페이즈·전투는 없음.
//     1턴 증원은 지도 C로 들어와도 받지 못한다.
//   - GBII 지도 A·B의 독일 유닛은 10월 2일에 출발했다 → 예비 모드인(또는 예비 모드로 들어가는) 유닛은
//     독일 이동 페이즈의 ¼ MA 이동을 못 한다 (반응·돌파 페이즈는 평소대로).
// 엔진에는 유닛의 maRule(이동력 조정)만 알린다 — 누가 왜 받는지는 여기서만 안다.
// 가정: '독일 유닛'은 추축 진영 전체로 본다 (GBII에는 독일군뿐). 수송 유닛(트럭·마차)도 지도 C에서 시작했으면 133%.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import { onMap, type Unit } from '../../engine/units';
import { cbDate } from './calendar';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const GUDERIAN_MULT = 4 / 3;
const isOct1 = (turn: number): boolean => { const d = cbDate(turn); return !!d && d[0] === 1941 && d[1] === 10 && d[2] === 1; };
const german = (u: Unit): boolean => u.side === 'axis' && !u.dead && onMap(u);

function setRule(u: Unit, mult: number | undefined, noReserveMove: boolean): void {
  if (mult === undefined && !noReserveMove) { delete u.maRule; return; }
  u.maRule = { ...(mult !== undefined ? { mult } : {}), ...(noReserveMove ? { noReserveMove } : {}) };
}

/** 지금 지도 위 유닛에 4.1을 건다 (10월 1일 턴 동안 단계마다 다시 — 예비 모드 제한은 지금 A·B에 있는 유닛 기준) */
function apply(s: GameState): void {
  const fast = new Set(cbPeek(s)?.startDates?.fast ?? []);
  for (const u of s.units) {
    if (!german(u)) continue;
    const onAB = u.hex!.startsWith('GB A') || u.hex!.startsWith('GB B');
    setRule(u, fast.has(u.id) ? GUDERIAN_MULT : undefined, onAB);
  }
}

/** 시나리오를 만들 때: 10월 1일에 시작하는 판이면 지도 C에서 시작하는 독일 유닛을 적어 둔다 */
export function startDatesInit(s: GameState): void {
  if (!isOct1(s.pos.turn)) return;
  const fast = s.units.filter((u) => german(u) && u.arrivesTurn === undefined && u.hex!.startsWith('GB C')).map((u) => u.id);
  const onAB = s.units.some((u) => german(u) && (u.hex!.startsWith('GB A') || u.hex!.startsWith('GB B')));
  if (!fast.length && !onAB) return; // GBII 지도를 안 쓰는 판
  cbMarkers(s).startDates = { turn: s.pos.turn, fast };
  apply(s);
  logp(s, `4.1 시작 날짜: 지도 C에서 시작하는 독일 유닛 ${fast.length}개는 이번 턴 MA 133% · 지도 A·B의 독일 예비 모드 유닛은 이동 페이즈에 ¼ MA 이동 불가`);
}

function onStepEnter(s: GameState): void {
  const sd = cbPeek(s)?.startDates;
  if (!sd || sd.done) return;
  if (s.pos.turn === sd.turn) { apply(s); return; }
  // 10월 1일 턴이 끝났다: 조정을 모두 걷는다
  for (const u of s.units) if (u.side === 'axis' && u.maRule) delete u.maRule;
  sd.done = true;
  logp(s, '4.1 시작 날짜: 첫 턴의 이동력 조정 끝');
}

export const startDatesFeature: CbFeature = { name: '4.1 시작 날짜 (구데리안의 이른 출발)', onStepEnter };
