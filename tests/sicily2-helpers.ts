// 테스트 도우미: Sicily II 시나리오 5 상륙·공수 대기 (s.sicily 안에 있음)
import { autoPlaceSupply } from '../src/engine/reinforce';
import { applyCommand, cmd } from '../src/engine/commands';
import type { GameState } from '../src/engine/game';
import type { Ctx } from '../src/engine/supply';
import { sicily, sicilyPeek, type PendingDrop, type PendingLanding } from '../src/rules/sicily2/state';
import { isCombatUnit, stepsLeft } from '../src/engine/units';

/** 손실 고르기 대기(10.0a 포격·12.8b 보급 부족)가 있으면 앞 유닛부터 자동으로 고름 (진행 테스트용) */
export function autoLoss(ctx: Ctx, s: GameState): GameState {
  let t = s;
  if (t.supplyToPlace?.length) { t = structuredClone(t); autoPlaceSupply(t); } // 받은 보급 놓을 곳 고르기 (13.6): 첫째 곳에
  for (let i = 0; i < 50 && t.pendingDisplace; i++) t = applyCommand(ctx, t, cmd('chooseDisplace', t.pendingDisplace.targets[0]!)); // 9.14c·d·f: 가장 가까운 곳
  for (let i = 0; i < 50 && t.pendingLoss; i++) {
    const pl = t.pendingLoss;
    const us = t.units.filter((u) => u.hex === pl.hex && u.side === pl.side && !u.dead && isCombatUnit(u) && (!pl.unitIds || pl.unitIds.includes(u.id)));
    const left = new Map(us.map((u) => [u.id, stepsLeft(u)]));
    const ids: string[] = [];
    while (ids.length < pl.n) { const u = us.find((x) => (left.get(x.id) ?? 0) > 0); if (!u) break; ids.push(u.id); left.set(u.id, left.get(u.id)! - 1); }
    t = applyCommand(ctx, t, cmd('chooseLoss', ids));
  }
  return t;
}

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
