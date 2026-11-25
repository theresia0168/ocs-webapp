// Sicily II 1.7b 분견대 카운터 장수: 카운터 시트에 있는 만큼만 분견대를 만들 수 있다.
// 엔진 훅으로 꽂힌다: breakdownLimit (엔진은 다 쓴 형판을 빼고 부모 AR 이하에서 가장 높은 것을 고름 — 20.0b).
// ⚠ 해석:
//  - 장수는 사용자가 알려 준 카운터 시트 수. 죽은(제거된) 분견대 카운터는 다시 쓸 수 있음 — 살아 있는(지도·박스·증원 대기) 것만 셈.
//  - 이탈리아 4-1-3·4-4-3은 산악 표시가 있지만, 산악 유닛에서만 뗀다는 제한은 넣지 않음 (AR로만 고름).

import type { GameRules } from '../../engine/game';

export const BREAKDOWN_COUNTERS: Record<string, number> = {
  'US 5-4-3 Brkdwn': 2,
  'US 5-3-3 Brkdwn': 6,
  'CW 5-4-3 Brkdwn': 8,
  'CW 5-3-3 Brkdwn': 2,
  'CW Can 5-4-3 Brkdwn': 2,
  'Italian 4-1-3 Breakdown': 1,
  'Italian 4-3-3 Breakdown': 3,
  'Italian 4-4-3 Breakdown': 1,
};

export const breakdownLimit: NonNullable<GameRules['breakdownLimit']> = (s, tpl) => {
  const max = BREAKDOWN_COUNTERS[tpl.name];
  if (max === undefined) return null;
  const used = s.units.filter((u) => u.name === tpl.name && !u.dead).length;
  return used >= max ? `${tpl.name}: 카운터 ${max}장을 모두 쓰고 있음 (1.7b)` : null;
};
