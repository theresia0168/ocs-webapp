// 무작위 자동 플레이가 이동·공격 말고도 해 보는 행동 (모든 타이틀 공용): 모드 바꾸기, 예비 해제, 포병 포격.
// 규칙 위반(RuleError)은 정상 거부로 보고 그대로 둔다 — 그 밖의 예외나 상태 깨짐은 checkInvariants가 잡는다.
import { Actions, changeMode, moveUnits, reachFor, releaseReserve, RuleError, type GameState } from '../../src/engine/state';
import { hedgehogAt } from '../../src/engine/game';
import { barrageTargetHexes } from '../../src/engine/barrage';
import { currentStep, actingSide } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { isCombatUnit, onMap } from '../../src/engine/units';

const tryAct = (s: GameState, f: () => GameState): GameState => { try { return f(); } catch (e) { if (e instanceof RuleError) return s; throw e; } };
const MODES: Array<['combat' | 'move', null | 'reserve' | 'strat']> = [['combat', null], ['move', null], ['move', 'strat'], ['combat', 'reserve'], ['move', 'reserve']];

/** 오버런·전투의 남은 결정을 기본값으로 (방어 보급 냄, 손실·옵션 기본, 전진 없음 — 오버런은 엔진이 필수 전진) */
export function resolveCombat(ctx: Ctx, s: GameState): GameState {
  for (let i = 0; i < 8 && s.pending && s.pending.stage !== 'done'; i++) {
    const p = s.pending, b = s;
    if (p.stage === 'defSupply') s = tryAct(s, () => Actions.defSupply(ctx, s, true));
    else if (p.stage === 'attacker') s = tryAct(s, () => Actions.attackerChoice(ctx, s, {}));
    else if (p.stage === 'defender') s = tryAct(s, () => Actions.defenderChoice(ctx, s, {}));
    else if (p.stage === 'advance') s = tryAct(s, () => Actions.advance(ctx, s, p.overrun ? p.suppliedAttackers : []));
    if (s === b) break;
  }
  return s;
}

/** 항공 임무의 결정을 차례로 (14.5 요격은 반반, 14.3d 이탈 없음, 공중전은 양쪽 자동, 14.1c 귀환 기지는 기본) */
export function resolveAir(ctx: Ctx, s: GameState, r: () => number): GameState {
  for (let i = 0; i < 30; i++) {
    const b = s, p = s.pendingIntercept;
    if (p?.stage === 'abort') { try { s = Actions.chooseMissionAbort(ctx, s, p.missionIds); } catch (e) { throw new Error(`14.3d 이탈 결정 거부: ${(e as Error).message} — missionIds ${JSON.stringify(p.missionIds)} abort ${JSON.stringify(p.abort)} alive ${JSON.stringify(p.missionIds.map((id) => { const a = s.aircraft.find((x) => x.id === id); return a ? `${a.name}:${a.dead ? 'dead' : 'ok'}` : 'none'; }))}`); } }
    else if (p?.stage === 'base') s = tryAct(s, () => Actions.chooseBaseDefense(ctx, s, p.candidates));
    else if (p) s = tryAct(s, () => Actions.chooseIntercept(ctx, s, r() < 0.5 ? p.candidates[0] ?? null : null));
    else if (s.airCombat) { for (const sd of ['axis', 'allied'] as const) if (s.airCombat) s = tryAct(s, () => Actions.airAuto(ctx, s, sd)); }
    else if (s.pendingReturn) s = tryAct(s, () => Actions.chooseReturn(ctx, s, {}));
    else break;
    if (s === b) throw new Error(`항공 임무 결정이 진행되지 않음: ${p ? `요격 ${p.stage ?? 'intercept'}` : s.airCombat ? '공중전' : '귀환 기지'}`);
  }
  return s;
}

/** 이 단계에 맞는 무작위 행동 몇 개. counts는 해 본 횟수(성공한 것만)를 더함 */
export function randomExtras(ctx: Ctx, s: GameState, r: () => number, counts: Record<string, number>): GameState {
  const st = currentStep(s.pos), side = actingSide(s.pos);
  if (!side || s.pending || s.pendingLoss || s.pendingDisplace || s.airCombat) return s;
  const bump = (k: string, b: GameState, a: GameState) => { if (a !== b) counts[k] = (counts[k] ?? 0) + 1; return a; };
  // 증원 페이즈: 남은 증원을 타이틀 자동 배치로 (GameRules.autoArrivals — 다 놓아야 넘어가는 타이틀)
  if (st.id === 'reinforcement' && ctx.rules.autoArrivals) {
    const b0 = s; try { const t = structuredClone(s); ctx.rules.autoArrivals(t, ctx, side); s = t; } catch (e) { if (!(e instanceof RuleError)) throw e; }
    if (JSON.stringify(b0.units.map((u) => u.hex)) !== JSON.stringify(s.units.map((u) => u.hex))) counts.arrivals = (counts.arrivals ?? 0) + 1;
  }
  // 5.7g: 이동 단계가 끝날 때 예비 모드 유닛은 진지와 같은 헥스에 있을 수 없음 — 사람처럼 정리 (해제·모드 바꾸기·진지 밖으로)
  if (st.groundMove) {
    for (const u of s.units.filter((x) => x.side === side && onMap(x) && !x.dead && x.mode === 'reserve' && hedgehogAt(s, x.hex!))) {
      const b0 = s;
      if (st.groundMove !== 'movement') s = tryAct(s, () => releaseReserve(s, u.id));
      if (s === b0) s = tryAct(s, () => changeMode(ctx, s, u.id, u.orientation, null));
      if (s === b0) { const to = [...reachFor(ctx, s, [u.id]).keys()].find((h) => h !== u.hex && !hedgehogAt(s, h)); if (to) s = tryAct(s, () => moveUnits(ctx, s, [u.id], to)); }
      bump('tidy5.7g', b0, s);
    }
  }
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
  // 이동 단계: 아직 움직이지 않은 유닛 하나로 이웃 적 헥스에 오버런 (8.0) — 조건이 안 되면 엔진이 거부
  if (st.groundMove && r() < 0.5) {
    const mine = s.units.filter((u) => u.side === side && onMap(u) && !u.moved && isCombatUnit(u));
    const enemyHex = new Set(s.units.filter((u) => u.side !== side && onMap(u) && isCombatUnit(u)).map((u) => u.hex!));
    const cands = mine.flatMap((u) => ctx.map.neighbors(u.hex!).filter((h) => enemyHex.has(h)).map((h) => [u, h] as const));
    if (cands.length) {
      const [u, h] = cands[Math.floor(r() * cands.length)]!;
      s = bump('overrun', s, tryAct(s, () => Actions.overrun(ctx, s, [u.id], h)));
      s = resolveCombat(ctx, s);
    }
  }
  // 포격 단계: 활성 항공기 한두 기로 적 헥스에 항공 포격 (14.0) — 요격·이탈·공중전·귀환 기지는 자동으로
  if (st.id.endsWith('barrage') && r() < 0.5) {
    const planes = s.aircraft.filter((a) => a.side === side && !a.dead && a.active && !a.flown && a.base && a.arrivesTurn === undefined && !a.setup);
    const enemy = [...new Set(s.units.filter((u) => u.side !== side && onMap(u) && isCombatUnit(u)).map((u) => u.hex!))];
    if (planes.length && enemy.length) {
      const pick = planes.slice(0, 1 + Math.floor(r() * Math.min(2, planes.length)));
      const target = enemy[Math.floor(r() * enemy.length)]!;
      s = bump('air', s, tryAct(s, () => Actions.mission(ctx, s, { type: 'barrage', aircraftIds: pick.map((a) => a.id), target })));
      s = resolveAir(ctx, s, r);
    }
  }
  // 포격 단계: 포병으로 쏠 수 있는 적 헥스 몇 곳에 (10.0) — 손실 고르기는 호출한 쪽의 autoLoss가 정리
  if (st.id.endsWith('barrage') && !s.pendingIntercept && !s.airCombat && !s.pendingReturn) {
    const tg = [...barrageTargetHexes(s, side)].filter(([, t]) => t.arts.length);
    for (let i = 0; i < Math.min(2, tg.length); i++) {
      const [hex, t] = tg[Math.floor(r() * tg.length)]!;
      if (r() < 0.6) s = bump('barrage', s, tryAct(s, () => Actions.artillery(ctx, s, t.arts.map((u) => u.id), hex)));
      if (s.pendingLoss || s.pendingDisplace) break;
    }
  }
  return s;
}
