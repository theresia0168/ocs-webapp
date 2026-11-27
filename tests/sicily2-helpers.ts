// 테스트 도우미: Sicily II 시나리오 5 상륙·공수 대기 (s.sicily 안에 있음)
import { applyCommand, cmd } from '../src/engine/commands';
import type { GameState } from '../src/engine/game';
import type { Ctx } from '../src/engine/supply';
import { sicily, sicilyPeek, type PendingDrop, type PendingLanding } from '../src/rules/sicily2/state';

/** 시나리오 5: 함선 이동(과 소탕)을 마쳤다고 확인 — 그래야 ALT 판정 (규칙서 6.0). 이미 했거나 시나리오 5가 아니면 그대로 */
export const shipsDone = (ctx: Ctx, s: GameState): GameState => (sicilyPeek(s).s5?.shipsDone === false ? applyCommand(ctx, s, cmd('titleCmd', 's5ShipsDone')) : s);
export const resolvePendingLanding = (ctx: Ctx, s: GameState, hex: string): GameState => applyCommand(ctx, shipsDone(ctx, s), cmd('titleCmd', 'landPending', hex));
/** 공수 강하 판정. 방어측 요격 결정(14.5)을 기다리면 가장 센 후보로 요격 (예전 자동 요격과 같음) */
export const resolvePendingDrop = (ctx: Ctx, s: GameState, hex: string): GameState => answerIntercept(ctx, applyCommand(ctx, s, cmd('titleCmd', 'dropPending', hex)));
export const answerIntercept = (ctx: Ctx, s: GameState, pick: 'first' | 'none' = 'first'): GameState => {
  const w = sicilyPeek(s).dropIntercept;
  let g = w && s.titleWait ? applyCommand(ctx, s, cmd('titleCmd', 'dropIntercept', pick === 'first' ? w.candidates[0]! : '')) : s;
  // 고른 요격기로 라운드마다 고르는 공중전(14.3e)이 열리면 양쪽 모두 자동으로
  for (const side of ['axis', 'allied'] as const) if (g.airCombat) g = applyCommand(ctx, g, cmd('airAuto', side));
  return g;
};
export const pendL = (s: GameState): PendingLanding[] => sicilyPeek(s).pendingLandings ?? [];
export const pendD = (s: GameState): PendingDrop[] => sicilyPeek(s).pendingDrops ?? [];
/** 대기를 비운다 (상륙 판정은 따로 시험할 때) */
export const clearPending = (s: GameState): void => { const x = sicily(s); x.pendingLandings = []; x.pendingDrops = []; };
