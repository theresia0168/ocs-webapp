// 테스트 도우미: Sicily II 시나리오 5 상륙·공수 대기 (s.sicily 안에 있음)
import { applyCommand, cmd } from '../src/engine/commands';
import type { GameState } from '../src/engine/game';
import type { Ctx } from '../src/engine/supply';
import { sicily, sicilyPeek, type PendingDrop, type PendingLanding } from '../src/rules/sicily2/state';

export const resolvePendingLanding = (ctx: Ctx, s: GameState, hex: string): GameState => applyCommand(ctx, s, cmd('titleCmd', 'landPending', hex));
export const resolvePendingDrop = (ctx: Ctx, s: GameState, hex: string): GameState => applyCommand(ctx, s, cmd('titleCmd', 'dropPending', hex));
export const pendL = (s: GameState): PendingLanding[] => sicilyPeek(s).pendingLandings ?? [];
export const pendD = (s: GameState): PendingDrop[] => sicilyPeek(s).pendingDrops ?? [];
/** 대기를 비운다 (상륙 판정은 따로 시험할 때) */
export const clearPending = (s: GameState): void => { const x = sicily(s); x.pendingLandings = []; x.pendingDrops = []; };
