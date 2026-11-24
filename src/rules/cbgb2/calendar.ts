// Case Blue + GBII: 턴 번호 ↔ 날짜. 다른 cbgb2 모듈이 모두 기대는 바닥 모듈 (엔진을 모른다)

/** 턴 번호 → 날짜. 1 = 1941년 9월 1일, 한 달 9턴(2월은 8턴) */
const TURN_DATES: Array<[number, number, number]> = [];
for (let y = 1941, m = 9; y < 1943 || m <= 5; m === 12 ? (y++, m = 1) : m++) {
  for (const d of [1, 5, 8, 12, 15, 19, 22, 26, 29]) if (!(m === 2 && d === 29)) TURN_DATES.push([y, m, d]);
}
export function cbDate(turn: number): [number, number, number] | undefined { return TURN_DATES[turn - 1]; }
/** 연·월을 한 수로 (시기 비교용) */
export const ym = (y: number, m: number) => y * 12 + m;
