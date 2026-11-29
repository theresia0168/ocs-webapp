// 무작위 자동 플레이가 이동·공격 말고도 해 보는 행동 (모든 타이틀 공용): 모드 바꾸기, 예비 해제, 포병 포격.
// 규칙 위반(RuleError)은 정상 거부로 보고 그대로 둔다 — 그 밖의 예외나 상태 깨짐은 checkInvariants가 잡는다.
import { Actions, changeMode, releaseReserve, RuleError, type GameState } from '../../src/engine/state';
import { barrageTargetHexes } from '../../src/engine/barrage';
import { currentStep, actingSide } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { onMap } from '../../src/engine/units';

const tryAct = (s: GameState, f: () => GameState): GameState => { try { return f(); } catch (e) { if (e instanceof RuleError) return s; throw e; } };
const MODES: Array<['combat' | 'move', null | 'reserve' | 'strat']> = [['combat', null], ['move', null], ['move', 'strat'], ['combat', 'reserve'], ['move', 'reserve']];

/** 이 단계에 맞는 무작위 행동 몇 개. counts는 해 본 횟수(성공한 것만)를 더함 */
export function randomExtras(ctx: Ctx, s: GameState, r: () => number, counts: Record<string, number>): GameState {
  const st = currentStep(s.pos), side = actingSide(s.pos);
  if (!side || s.pending || s.pendingLoss || s.pendingDisplace || s.airCombat) return s;
  const bump = (k: string, b: GameState, a: GameState) => { if (a !== b) counts[k] = (counts[k] ?? 0) + 1; return a; };
  // 이동 페이즈 처음: 아직 움직이지 않은 유닛 몇의 모드를 바꿈 (5.4 — 적 ZOC·마커 수 제한은 엔진이 거부)
  if (st.groundMove === 'movement') {
    const mine = s.units.filter((u) => u.side === side && onMap(u) && !u.moved && u.mpSpent === 0 && u.kind !== 'transport');
    for (let i = 0; i < Math.min(3, mine.length); i++) {
      const u = mine[Math.floor(r() * mine.length)]!, [o, m] = MODES[Math.floor(r() * MODES.length)]!;
      s = bump('mode', s, tryAct(s, () => changeMode(ctx, s, u.id, o, m)));
    }
  }
  // 반응·돌파 페이즈: 예비 유닛 하나를 해제 (5.7b)
  if (st.groundMove === 'reaction' || st.groundMove === 'exploitation') {
    const res = s.units.filter((u) => u.side === side && onMap(u) && u.mode === 'reserve');
    if (res.length && r() < 0.7) { const u = res[Math.floor(r() * res.length)]!; s = bump('release', s, tryAct(s, () => releaseReserve(s, u.id))); }
  }
  // 포격 단계: 포병으로 쏠 수 있는 적 헥스 몇 곳에 (10.0) — 손실 고르기는 호출한 쪽의 autoLoss가 정리
  if (st.id.endsWith('barrage')) {
    const tg = [...barrageTargetHexes(s, side)].filter(([, t]) => t.arts.length);
    for (let i = 0; i < Math.min(2, tg.length); i++) {
      const [hex, t] = tg[Math.floor(r() * tg.length)]!;
      if (r() < 0.6) s = bump('barrage', s, tryAct(s, () => Actions.artillery(ctx, s, t.arts.map((u) => u.id), hex)));
      if (s.pendingLoss || s.pendingDisplace) break;
    }
  }
  return s;
}
