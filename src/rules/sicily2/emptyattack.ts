// Sicily II 3.3f (= OCS 21.8c): 공수 강하한 전투 유닛은 내린 턴에 '빈 헥스 공격'(21.8)을 할 수 있다 — 보급 비용 없음.
// 21.8a·b: 적 유닛이 없는 헥스를 공격하면 전투표 굴림 없이 그 헥스로 전진 (돌파 결과 없음).
// 엔진 훅으로 꽂힌다: onAirDrop(내린 턴 기록), titleTodos(전투 단계 버튼), titleCommand('emptyAttack').

import * as C from '../../engine/combat';
import { enemyNonCombatAt, logp, RuleError, unitById, type GameRules, type GameState, type TitleTodo } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { canEnterForCombat } from '../../engine/movement';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Ctx } from '../../engine/supply';
import { face, isCombatUnit, onMap, type Unit } from '../../engine/units';
import { sicily, sicilyPeek } from './state';

/** 공수 강하로 내린 턴 기록 (성공해 지도에 있는 전투 유닛만) */
export function noteLanding(s: GameState, u: Unit): void {
  if (u.dead || !u.hex || !isCombatUnit(u)) return;
  (sicily(s).droppedTurn ??= {})[u.id] = s.pos.turn;
}

const COMBAT_STEPS = ['cb.combat', 'ex.combat'];

/** 이번 전투 단계에 빈 헥스 공격을 할 수 있는 공수 유닛 */
function eligible(s: GameState): Unit[] {
  const side = phasingSide(s.pos);
  if (!side || !COMBAT_STEPS.includes(currentStep(s.pos).id)) return [];
  const landed = sicilyPeek(s).droppedTurn ?? {};
  // 21.8a: 그 전투 단계에 원래 공격할 수 있는 유닛만 — 돌파 페이즈에는 해제된 예비·돌파 모드 유닛만 (11.0a, 코어 공격과 같음)
  const exploit = currentStep(s.pos).id === 'ex.combat';
  return s.units.filter((u) => u.side === side && onMap(u) && !u.dead && landed[u.id] === s.pos.turn && !u.attacked && face(u).attackCapable && (!exploit || u.released || u.mode === 'exploit'));
}

/** 그 유닛이 들어갈 수 있는 인접한 빈 헥스 (적 유닛 없음, 육지) */
function targets(s: GameState, ctx: Ctx, u: Unit): HexId[] {
  return ctx.map.neighbors(u.hex!).filter((h) => ctx.map.isLand(h)
    && !s.units.some((x) => x.hex === h && x.side !== u.side && !x.dead)
    && !ctx.rules.forbiddenHex?.(u.side, h, s)
    && canEnterForCombat(ctx.map, u.hex!, h, face(u).mobility, false));
}

export function emptyAttack(s: GameState, ctx: Ctx, unitId: string, hex: HexId): void {
  const u = unitById(s, unitId);
  if (!eligible(s).some((x) => x.id === unitId)) throw new RuleError(`${u.name}: 이번 턴에 공수 강하한, 아직 공격하지 않은 전투 유닛만 (3.3f, 전투 단계 — 돌파 페이즈에는 해제된 예비·돌파 모드만, 11.0a)`);
  if (!targets(s, ctx, u).includes(hex)) throw new RuleError(`${hex}: 인접한, 적 유닛이 없는 들어갈 수 있는 헥스만 (21.8a)`);
  const from = u.hex;
  u.hex = hex; u.attacked = true;
  logp(s, `빈 헥스 공격 (3.3f·21.8): ${u.name} ${from} → ${hex} — 보급 비용 없음, 전투 굴림·돌파 없음`);
  // 9.14f: 전진해 들어간 헥스의 적 저장소·항공 기지·항구 노획 (코어 전투 전진과 같음)
  if (enemyNonCombatAt(s, ctx.map, hex, u.side)) C.specializedCombat(s, ctx, hex, u.side, false);
}

/** 지도 카운터 칩: 이번 턴 공수 강하해 아직 공격하지 않은 유닛 — 전투 단계에 빈 헥스 공격 가능 (3.3f) */
export const emptyAttackChips: NonNullable<GameRules['unitChips']> = (s, u) =>
  (sicilyPeek(s).droppedTurn ?? {})[u.id] === s.pos.turn && !u.attacked && !u.dead && face(u).attackCapable ? [{ t: '빈헥스공격', k: 'act' }] : [];

export const emptyAttackTodos: NonNullable<GameRules['titleTodos']> = (s, ctx) => {
  const list = eligible(s).map((u) => ({ u, hx: targets(s, ctx, u) })).filter((x) => x.hx.length);
  if (!list.length) return [];
  const todo: TitleTodo = {
    side: phasingSide(s.pos)!,
    text: '▶ 공수 강하한 유닛의 빈 헥스 공격 (3.3f·21.8c): 인접한 빈 헥스로 보급 없이 전진할 수 있음 (전투 굴림·돌파 없음)',
    buttons: list.map(({ u, hx }) => ({ label: `${u.name} → 빈 헥스`, cmd: 'emptyAttack', args: [u.id, { pick: 'hex' as const, title: `${u.name}: 들어갈 빈 헥스`, hexes: hx }] })),
  };
  return [todo];
};

export const emptyAttackCommands: Record<string, (s: GameState, ctx: Ctx, args: unknown[]) => void> = {
  emptyAttack: (s, ctx, [unitId, hex]) => emptyAttack(s, ctx, String(unitId), String(hex)),
};
