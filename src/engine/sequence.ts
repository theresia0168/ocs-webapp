// 턴 순서 (OCS 4.3 2.2 Outline Sequence of Play, 2.3 Narrative)

import { otherSide, type Side } from './units';

export type Actor = 'phasing' | 'nonphasing' | 'either';

export interface Step {
  id: string;
  phase: string;
  phaseKo: string;
  segment?: string;
  segmentKo?: string;
  actor: Actor;
  rule: string;
  /** 이 단계에서 지상 이동이 가능하면 그 종류 */
  groundMove?: 'movement' | 'reaction' | 'exploitation';
  /** 엔진에 실제 처리가 있으면 true. false면 지금은 그냥 넘어가는 자리 */
  implemented: boolean;
}

export const PRE_TURN: Step[] = [
  { id: 'weather', phase: 'Pre-Turn', phaseKo: '턴 준비 순서', segment: 'Weather Determination', segmentKo: '날씨 결정 단계', actor: 'either', rule: '2.3', implemented: false },
  { id: 'firstPlayer', phase: 'Pre-Turn', phaseKo: '턴 준비 순서', segment: 'First Player Determination', segmentKo: '제1플레이어 결정 단계', actor: 'either', rule: '2.3', implemented: false },
];

export const PLAYER_TURN: Step[] = [
  { id: 'refit', phase: 'Aircraft Refit', phaseKo: '항공 유닛 정비 페이즈', actor: 'phasing', rule: '2.3', implemented: false },
  { id: 'reinforcement', phase: 'Reinforcement', phaseKo: '증원 페이즈', actor: 'phasing', rule: '2.3', implemented: false },
  { id: 'mv.breakout', phase: 'Movement', phaseKo: '이동 페이즈', segment: 'Breakout', segmentKo: '탈출 단계', actor: 'phasing', rule: '2.2', implemented: false },
  { id: 'mv.move', phase: 'Movement', phaseKo: '이동 페이즈', segment: 'Movement', segmentKo: '이동 단계', actor: 'phasing', rule: '2.2, 6.0', groundMove: 'movement', implemented: true },
  { id: 'mv.barrage', phase: 'Movement', phaseKo: '이동 페이즈', segment: 'Air/Naval Barrage', segmentKo: '항공/함선 포격/폭격 단계', actor: 'phasing', rule: '2.2', implemented: false },
  { id: 'supply', phase: 'Supply', phaseKo: '보급 페이즈', actor: 'phasing', rule: '2.3', implemented: false },
  { id: 're.move', phase: 'Reaction', phaseKo: '반응 페이즈', segment: 'Movement', segmentKo: '이동 단계', actor: 'nonphasing', rule: '2.2, 7.0', groundMove: 'reaction', implemented: true },
  { id: 're.barrage', phase: 'Reaction', phaseKo: '반응 페이즈', segment: 'Barrage', segmentKo: '포격/폭격 단계', actor: 'nonphasing', rule: '2.2, 7.0b', implemented: false },
  { id: 'cb.barrage', phase: 'Combat', phaseKo: '전투 페이즈', segment: 'Artillery Barrage', segmentKo: '포병 포격 단계', actor: 'phasing', rule: '2.2', implemented: false },
  { id: 'cb.combat', phase: 'Combat', phaseKo: '전투 페이즈', segment: 'Combat', segmentKo: '전투 단계', actor: 'phasing', rule: '2.2, 9.0', implemented: false },
  { id: 'ex.move', phase: 'Exploitation', phaseKo: '돌파 페이즈', segment: 'Movement', segmentKo: '이동 단계', actor: 'phasing', rule: '2.2, 11.0', groundMove: 'exploitation', implemented: true },
  { id: 'ex.barrage', phase: 'Exploitation', phaseKo: '돌파 페이즈', segment: 'Barrage', segmentKo: '포격/폭격 단계', actor: 'phasing', rule: '2.2', implemented: false },
  { id: 'ex.combat', phase: 'Exploitation', phaseKo: '돌파 페이즈', segment: 'Combat', segmentKo: '전투 단계', actor: 'phasing', rule: '2.2', implemented: false },
  { id: 'cleanup', phase: 'Clean Up', phaseKo: '정리 페이즈', actor: 'phasing', rule: '2.3', implemented: true },
];

export interface TurnPos {
  turn: number;
  firstPlayer: Side;
  /** 0 = 턴 준비, 1 = 첫 플레이어 턴, 2 = 둘째 플레이어 턴 */
  playerTurn: 0 | 1 | 2;
  stepIndex: number;
}

export function currentStep(p: TurnPos): Step {
  const list = p.playerTurn === 0 ? PRE_TURN : PLAYER_TURN;
  return list[p.stepIndex]!;
}

export function phasingSide(p: TurnPos): Side | null {
  if (p.playerTurn === 0) return null;
  return p.playerTurn === 1 ? p.firstPlayer : otherSide(p.firstPlayer);
}

/** 지금 행동하는 쪽 */
export function actingSide(p: TurnPos): Side | null {
  const ph = phasingSide(p);
  if (!ph) return null;
  return currentStep(p).actor === 'nonphasing' ? otherSide(ph) : ph;
}

export function nextPos(p: TurnPos): TurnPos {
  const list = p.playerTurn === 0 ? PRE_TURN : PLAYER_TURN;
  if (p.stepIndex + 1 < list.length) return { ...p, stepIndex: p.stepIndex + 1 };
  if (p.playerTurn === 0) return { ...p, playerTurn: 1, stepIndex: 0 };
  if (p.playerTurn === 1) return { ...p, playerTurn: 2, stepIndex: 0 };
  // Turn End: 턴 마커 전진 (2.3)
  return { ...p, turn: p.turn + 1, playerTurn: 0, stepIndex: 0 };
}
