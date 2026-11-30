// Case Blue + GBII — 분견 연대 (시리즈 20.0 Breakdown Regiments)의 카운터 장수.
//   분견 연대의 형판(국적·AR별)은 시나리오를 만들 때 카운터 목록에서 넣는다 (src/scenarios/cbgb2.ts — 엔진의 breakdownTemplates).
//   전에는 형판이 없어서 합본에서는 분견 연대를 아예 만들 수 없었다.
//   여기는 장수의 한도: 모듈의 'Breakdown Regiments' 풀에 있는 카운터 수 + 시작 때 지도에 놓여 있던 수까지만 (카운터가 떨어지면 못 만든다).
//   엔진은 다 쓴 형판을 빼고 부모 AR 이하에서 가장 높은 AR의 것을 고른다 (20.0b).
// 가정: 죽은 분견 연대의 카운터는 다시 쓸 수 있다 — 살아 있는 것(지도·박스·증원 대기)만 센다 (Sicily II의 처리와 같다).
//   풀이 기록되지 않은 판(작은 시나리오 등)은 한도를 두지 않는다.
// 1.2a: 'von Stumpfeld' 사단(Ost)은 독일 분견 연대를 쓴다 — 국적이 독일이 아니면 엔진이 형판을 못 찾는다 (아직 안 넣음).

import type { GameRules } from '../../engine/game';
import { cbPeek } from './state';

export const cbBreakdownLimit: NonNullable<GameRules['breakdownLimit']> = (s, tpl) => {
  const max = cbPeek(s)?.breakdownMax?.[tpl.name];
  if (max === undefined) return null;
  const used = s.units.filter((u) => u.name === tpl.name && !u.dead).length;
  return used >= max ? `${tpl.name}: 카운터 ${max}장을 모두 쓰고 있음 (20.0)` : null;
};
