// Sicily II 3.3d '쓰지 않으면 잃는다'와 공수 BG 교환.
// 엔진 훅으로 꽂힌다: onAirDrop(강하 수 세기), onTurnStart(7월 14일 턴 끝 확인), titleCommand('airborneTrade'·'airborneSkip'), titleTodos(할 일 패널).

import { logp, notify, RuleError, unitById, type GameRules, type GameState, type TitleTodo } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { enemyZoc } from '../../engine/movement';
import { islandArrivalPorts } from '../../engine/setup';
import type { Ctx } from '../../engine/supply';
import type { Unit } from '../../engine/units';
import { sicily, sicilyPeek } from './state';

/** 첫 두 턴 동안 편제별로 강하해야 할 BG 수 (4 Para가 살아 있으면 6, 아니면 5) */
export const USE_IT_OR_LOSE_IT = {
  formations: ['82.Abn', '1.Abn'],
  need: (s: GameState): number => (s.units.some((u) => u.name === 'CW 1.Abn 4 Para' && !u.dead) ? 6 : 5),
  byTurn: 2,
};
const TUNISIA = 'box:Tunisia';

/** 첫 두 턴 동안 BG급(1 RE 이상) 공수 유닛의 낙하산·글라이더 강하 수 (성공·실패·산개 제거 모두) */
export function countDrop(s: GameState, u: Unit): void {
  if (!u.formation || u.re < 1) return;
  const d = (sicily(s).airborneDropped ??= {});
  d[u.formation] = (d[u.formation] ?? 0) + 1;
}

/** 7월 14일 턴이 끝났을 때(다음 턴 시작) BG를 덜 강하한 공수 사단은 게임에서 빠진다. 1턴에 시작한 시나리오만 */
export function checkUseItOrLoseIt(s: GameState): void {
  const rule = USE_IT_OR_LOSE_IT;
  if (s.pos.turn !== rule.byTurn + 1 || !s.scenario || s.scenario.startTurn !== 1) return;
  const need = rule.need(s);
  const dropped = sicilyPeek(s).airborneDropped ?? {};
  const lines: string[] = [];
  for (const f of rule.formations) {
    const n = dropped[f] ?? 0;
    if (n >= need) { lines.push(`${f}: BG ${n}개 강하 — 조건 충족`); continue; }
    const out = s.units.filter((u) => u.formation === f && !u.dead);
    for (const u of out) { u.dead = true; u.hex = null; u.noRebuild = true; u.arrivesTurn = undefined; }
    lines.push(`${f}: BG ${n}개만 강하 (필요 ${need}) → 사단 전체 ${out.length}개 유닛 철수`);
  }
  for (const l of lines) logp(s, `쓰지 않으면 잃는다 (3.3d) ${l}`);
  // 튀니지에 남은 '여분' BG는 죽은 BG 하나와 1:1로 바꿀 수 있다 (AR·전투력·진영 무관)
  const kept = rule.formations.filter((f) => (dropped[f] ?? 0) >= need); // 철수한 사단은 제외
  const extras = s.units.filter((u) => kept.includes(u.formation ?? '') && u.para && u.kind === 'combat' && !u.dead && u.hex === TUNISIA).map((u) => u.id);
  const deadBG = tradeableDead(s, kept);
  if (extras.length && deadBG.length) {
    sicily(s).airborneTrade = { turn: s.pos.turn, extras, formations: kept };
    lines.push(`튀니지에 남은 여분 BG ${extras.length}개 — 이번 턴 동안 죽은 BG ${deadBG.length}개 중 하나와 1:1 교환 가능 (연합 '할 일' 패널)`);
  }
  notify(s, "'쓰지 않으면 잃는다' 확인 (3.3d)", lines, lines.some((l) => l.includes('철수')) ? 'warn' : 'info');
}

/** 교환으로 재건할 수 있는 죽은 공수 BG (공수 BG는 평소 재건 불가여도 이 교환은 허용, 철수한 사단은 제외) */
export function tradeableDead(s: GameState, formations: string[]): Unit[] {
  return s.units.filter((u) => formations.includes(u.formation ?? '') && u.para && u.kind === 'combat' && u.dead && u.arrivesTurn === undefined);
}

/** 튀니지의 여분 BG 하나를 없애고 죽은 BG 하나를 적 ZOC 밖 사용 가능 항구(1.2c)에 재건 */
export function tradeAirborne(s: GameState, ctx: Ctx, extraId: string, deadId: string, port: HexId): void {
  const tr = sicily(s).airborneTrade;
  if (!tr || tr.turn !== s.pos.turn || !tr.extras.includes(extraId)) throw new RuleError('지금은 공수 BG 교환을 할 수 없음 (3.3d: 7월 14일 끝)');
  const ex = unitById(s, extraId), dead = unitById(s, deadId);
  if (ex.dead || ex.hex !== TUNISIA) throw new RuleError(`${ex.name}: 튀니지 박스에 있어야 함`);
  if (!tradeableDead(s, tr.formations).some((u) => u.id === deadId)) throw new RuleError(`${dead.name}: 재건할 수 있는 죽은 공수 BG가 아님`);
  const ports = islandArrivalPorts(s, ctx, 'allied', enemyZoc(s, ctx.map, 'allied'));
  if (!ports.includes(port)) throw new RuleError('적 ZOC 밖의 사용 가능한 아군 항구만 (1.2c)');
  ex.dead = true; ex.hex = null; ex.noRebuild = true;
  dead.dead = false; dead.hex = port; dead.stepsLost = 0; dead.mode = null; dead.internal = 'ok'; dead.outOfSupply = false; dead.moved = false; dead.mpSpent = 0;
  tr.extras = tr.extras.filter((id) => id !== extraId);
  if (!tr.extras.length) sicily(s).airborneTrade = undefined;
  logp(s, `공수 BG 교환 (3.3d): ${ex.name} 제거 → ${dead.name} ${port}에 재건`);
}

export function skipAirborneTrade(s: GameState): void {
  sicily(s).airborneTrade = undefined;
  logp(s, '공수 BG 교환 안 함 (3.3d)');
}

/** 할 일 패널: 교환할 수 있으면 여분 BG마다 버튼 (죽은 BG 고르기 → 항구 고르기) */
export const airborneTodos: NonNullable<GameRules['titleTodos']> = (s, ctx) => {
  const tr = sicilyPeek(s).airborneTrade;
  if (!tr || tr.turn !== s.pos.turn) return [];
  const dead = tradeableDead(s, tr.formations);
  const ex = tr.extras.map((id) => s.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && !u.dead && u.hex === TUNISIA);
  if (!ex.length || !dead.length) return [];
  const ports = islandArrivalPorts(s, ctx, 'allied', enemyZoc(s, ctx.map, 'allied'));
  const todo: TitleTodo = {
    text: '▶ 공수 BG 교환 (3.3d): 튀니지의 여분 BG 하나를 없애고, 죽은 BG 하나를 적 ZOC 밖 사용 가능 항구에 재건합니다 (부대 등급·전투력·진영은 달라도 됨). 이번 턴 동안 가능',
    note: `재건 가능: ${dead.map((u) => u.name).join(', ')}`,
    buttons: [
      ...ex.map((u) => ({
        label: `${u.name} → 교환`, cmd: 'airborneTrade',
        args: [u.id, { pick: 'choice' as const, title: `${u.name}와 바꿔 재건할 BG`, choices: dead.map((d): [string, string] => [d.name, d.id]) },
          { pick: 'hex' as const, title: '재건 항구 (1.2c, 적 ZOC 밖)', hexes: ports, empty: '적 ZOC 밖의 사용 가능한 연합 항구가 없음 (1.2c)' }],
      })),
      { label: '교환 안 함', cmd: 'airborneSkip', args: [] },
    ],
  };
  return [todo];
};

/** 타이틀 명령 */
export const airborneCommands: Record<string, (s: GameState, ctx: Ctx, args: unknown[]) => void> = {
  airborneTrade: (s, ctx, [extraId, deadId, port]) => tradeAirborne(s, ctx, String(extraId), String(deadId), String(port)),
  airborneSkip: (s) => skipAirborneTrade(s),
};
