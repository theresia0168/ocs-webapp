// Sicily II 2.4 독일 전투단: KG Ens(104 PG 연대)와 KG Fullreide(129 PG 연대)도 다단위 편제다.
//  편제 마커가 없어 편제 연료(12.5c A)는 못 쓰지만(2.4), 12.6f(같은 HQ·보급원으로 일반 보급)는 받는다.
// 엔진 훅으로 꽂힌다: traceFormationOf (12.6f 묶음 전용 — 연료는 계속 u.formation만 봄).
// 4.4 추축 배치를 켜면 두 전투단은 KG Krnr에 합쳐져 formation이 이미 'KG Krnr'이므로 그대로 쓴다.

import type { GameRules } from '../../engine/game';

export const traceFormationOf: NonNullable<GameRules['traceFormationOf']> = (_s, u) => {
  if (u.formation) return u.formation;
  if (u.side !== 'axis') return undefined;
  if (/^Ge Ens /.test(u.name)) return 'KG Ens';
  if (/^Ge Flrd /.test(u.name)) return 'KG Flrd';
  return undefined;
};
