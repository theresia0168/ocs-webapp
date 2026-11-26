// Case Blue + GBII 3.5i NKVD Border Regiments. 순수 판정.
//   NKVD 국경 연대('Bdr'이 붙은 것만 — 다른 NKVD 유닛은 아님)는 방어할 때 자기 AR을 스택에 적용해야 한다 (공격 AR에는 영향 없음).
//   대가: 방어측 옵션은 모두 손실로 받는다 (공격측이 물러나 무시할 수 있었을 옵션까지). NKVD 유닛은 그 헥스에서 마지막으로 손실을 받는다.
//   NKVD 유닛이 헥스에 혼자면 AR 0으로 방어한다.
// 엔진의 '방어측 AR을 정하는' 훅(defenderAr)에 꽂는다.
//   소모 판정에서도 국경 연대가 AR을 내면 0이다 — 엔진은 스택의 최고 AR을 쓰므로, 국경 연대의 몫을 0으로 친다 (다른 유닛이 있으면 그 AR).
// 가정: 한 헥스에 국경 연대가 여럿이면 AR이 가장 높은 것을 쓴다. '혼자'는 방어하는 전투 유닛이 그 연대뿐일 때.

import type { GameRules } from '../../engine/game';
import { effectiveAR } from '../../engine/units';

/** NKVD 국경 연대인가 (카운터 이름에 'NKVD Bdr') */
export const isNkvdBorder = (u: { name: string; side?: string }): boolean => /\bNKVD Bdr\b/.test(u.name);

/** 소모 판정에서 내는 AR: 국경 연대는 0 */
export const nkvdAttritionAr: NonNullable<GameRules['attritionAr']> = (u) => (u.side === 'allied' && isNkvdBorder(u) ? 0 : u.ar);

export const nkvdDefenderAr: NonNullable<GameRules['defenderAr']> = (_s, defenders) => {
  const live = defenders.filter((u) => !u.dead);
  const bdr = live.filter((u) => u.side === 'allied' && isNkvdBorder(u)).sort((a, b) => effectiveAR(b) - effectiveAR(a))[0];
  if (!bdr) return null;
  const alone = live.length === 1;
  return {
    unitId: bdr.id, ar: alone ? 0 : effectiveAR(bdr), lossLast: true, optionsAsLosses: true,
    rule: alone ? 'NKVD 국경 연대가 혼자 방어 → AR 0, 옵션은 모두 손실 (3.5i)' : 'NKVD 국경 연대의 AR을 스택에 적용, 옵션은 모두 손실·연대는 마지막에 손실 (3.5i)',
  };
};
