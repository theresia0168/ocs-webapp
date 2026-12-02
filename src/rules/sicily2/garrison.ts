// Sicily II 4.5 연합 항구 수비대 (선택 규칙, 시나리오 5·6): 8월부터 게임 끝까지 연합은 용량 1 이상인 항구마다
// 전투 유닛 하나를 둔다. 섬 어디서든 바로 옮겨 놓을 수 있고, 되도록 공수 유닛을 쓴다.
// 엔진 훅으로 꽂힌다: blockAdvance(연합 정리 페이즈를 마치기 전에 확인), titleTodos(빈 항구마다 버튼), titleCommand('garrison').
// ⚠ 해석: '용량 1 이상' = 지금 피해를 반영한 용량이 1 SP 이상인 섬의 연합 항구 (이탈리아 끝 제외)

import { logp, RuleError, unitById, type GameRules, type GameState, type TitleTodo } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Ctx } from '../../engine/supply';
import { isCombatUnit, onMap, type Unit } from '../../engine/units';
import { sicilyPeek } from './state';

/** 8월 첫 턴 (8월 3일) */
const AUGUST = 8;

const active = (s: GameState): boolean => !!sicilyPeek(s).portGarrison && s.pos.turn >= AUGUST;
const isToe = (ctx: Ctx, hex: HexId): boolean => { const h = ctx.map.hex(hex); return !!h && h.col >= 58; };
const combatAt = (s: GameState, hex: HexId): Unit[] => s.units.filter((u) => u.side === 'allied' && u.hex === hex && !u.dead && isCombatUnit(u));

/** 수비대가 없는 연합 항구 */
export function ungarrisoned(s: GameState, ctx: Ctx): HexId[] {
  const out: HexId[] = [];
  for (const [hex, p] of Object.entries(s.ports)) {
    if (p.owner !== 'allied' || isToe(ctx, hex) || !ctx.map.hex(hex)) continue;
    if (ctx.rules.portCapacityT(ctx.map, hex, p.hits ?? 0) < 4) continue;
    if (!combatAt(s, hex).length) out.push(hex);
  }
  return out.sort();
}

/** 수비대로 옮길 수 있는 유닛: 섬 위의 연합 전투 유닛 가운데 다른 항구의 유일한 수비대가 아닌 것. 공수 유닛 먼저 */
function candidates(s: GameState, ctx: Ctx): Unit[] {
  const ports = new Set(Object.entries(s.ports).filter(([h, p]) => p.owner === 'allied' && ctx.rules.portCapacityT(ctx.map, h, p.hits ?? 0) >= 4).map(([h]) => h));
  return s.units
    .filter((u) => u.side === 'allied' && onMap(u) && isCombatUnit(u) && !isToe(ctx, u.hex!) && !(ports.has(u.hex!) && combatAt(s, u.hex!).length === 1))
    .sort((a, b) => Number(!!b.para) - Number(!!a.para) || a.name.localeCompare(b.name));
}

export function placeGarrison(s: GameState, ctx: Ctx, hex: HexId, unitId: string): void {
  if (!active(s)) throw new RuleError('항구 수비대는 8월부터 (4.5, 선택 규칙)');
  if (!ungarrisoned(s, ctx).includes(hex)) throw new RuleError(`${hex}: 수비대가 필요한 연합 항구가 아님`);
  const u = unitById(s, unitId);
  if (!candidates(s, ctx).some((x) => x.id === unitId)) throw new RuleError(`${u.name}: 섬 위의 연합 전투 유닛만 (다른 항구의 유일한 수비대는 안 됨)`);
  const from = u.hex;
  u.hex = hex; u.phaseStartHex = hex;
  logp(s, `항구 수비대 (4.5): ${u.name} ${from} → ${hex}`);
}

/** 연합 정리 페이즈를 마치기 전에 빈 항구가 없어야 함 */
export const garrisonBlock: NonNullable<GameRules['blockAdvance']> = (s, ctx) => {
  if (!ctx || !active(s) || phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'cleanup') return null;
  const empty = ungarrisoned(s, ctx);
  return empty.length ? `항구 수비대 (4.5): 연합 항구 ${empty.join(', ')}에 전투 유닛을 하나씩 두어야 정리 페이즈를 마칠 수 있음 (헥스·유닛 탭의 '할 일')` : null;
};

export const garrisonTodos: NonNullable<GameRules['titleTodos']> = (s, ctx) => {
  if (!active(s) || phasingSide(s.pos) !== 'allied') return [];
  const empty = ungarrisoned(s, ctx);
  if (!empty.length) return [];
  const cand = candidates(s, ctx);
  const choices = cand.map((u): [string, string] => [`${u.name}${u.para ? ' (공수)' : ''} — ${u.hex}`, u.id]);
  const todo: TitleTodo = {
    side: 'allied',
    text: `▶ 항구 수비대 (4.5): 8월부터 연합 항구마다 전투 유닛 하나 — 섬 어디서든 바로 옮겨 놓음, 되도록 공수 유닛. 비어 있는 항구 ${empty.length}곳`,
    buttons: empty.map((hex) => ({ label: `${hex}에 수비대`, cmd: 'garrison', args: [hex, { pick: 'choice' as const, title: `${hex} 수비대로 보낼 유닛`, choices }] })),
    note: cand.length ? undefined : '옮길 수 있는 유닛이 없음',
  };
  return [todo];
};

export const garrisonCommands: Record<string, (s: GameState, ctx: Ctx, args: unknown[]) => void> = {
  garrison: (s, ctx, [hex, unitId]) => placeGarrison(s, ctx, String(hex), String(unitId)),
};
