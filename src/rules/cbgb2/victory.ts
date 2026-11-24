// Case Blue + GBII 4.6 GBII 독립 플레이 승리 점수: 독일만 점수를 센다 — 가진 도시의 지도 점수 합.
// 시나리오마다 '독일 VP 합계가 N보다 크면 독일 승리' (src/scenarios/cbgb2.ts의 승리 조건 글에서 N을 읽는다).
// 아직 안 넣은 것: 선택 규칙 비용, 스탈린 포획·피난 점수 (4.5), 5.0 전략 승리 (EatG·CB 지도를 쓰는 캠페인).

import type { GameRules, GameState } from '../../engine/game';
import { axisVpCities, updateControl } from './control';
import { cbScenario } from './state';

/** 시나리오 승리 조건 글에서 기준 점수 */
function threshold(s: GameState): number | null {
  for (const line of s.scenario?.victory ?? []) {
    const m = /VP 합계가 (\d+)보다 크면/.exec(line);
    if (m) return Number(m[1]);
  }
  return null;
}

/** 이 판이 4.6으로 승패를 가리는가: GBII 지도만 쓰는 시나리오 */
const usesGbVp = (s: GameState): boolean => { const sets = cbScenario(s)?.mapSets; return !!sets && sets.length === 1 && sets[0] === 'GBII'; };

export const cbVictory: NonNullable<GameRules['victory']> = {
  evaluate(s) {
    if (!usesGbVp(s)) return { lines: ['이 시나리오는 4.6 GBII 승리 점수를 쓰지 않음 (5.0 전략 승리 — 미구현)'], verdict: '판정 없음' };
    const held = axisVpCities(s);
    const vp = held.reduce((n, c) => n + c.vp, 0);
    const need = threshold(s);
    const lines = [
      `독일 승리 점수 ${vp} (4.6): ${held.length ? held.map((c) => `${c.name} ${c.vp}`).join(', ') : '가진 도시 없음'}`,
      need === null ? '이 시나리오의 기준 점수를 읽지 못함 — 승리 조건 글과 직접 비교하세요' : `기준: ${need}보다 크면 독일 승리`,
      '선택 규칙 비용과 스탈린 점수(4.5)는 포함하지 않음. 도시 주인은 턴 시작과 증원 페이즈에 확인한 것',
    ];
    return { lines, vp, verdict: need === null ? `독일 ${vp}점` : vp > need ? `독일 승리 (${vp} > ${need})` : `소련 승리 (${vp} ≤ ${need})` };
  },
  // 턴 끝마다 도시 주인을 다시 확인한다 (알림은 없음)
  atTurnEnd(s) { updateControl(s); return []; },
};
