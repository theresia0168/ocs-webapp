// 게임 진행: 단계 전환 시 자동 처리, 그리고 모든 행동(액션)의 진입점.
// 모든 액션은 새 상태를 돌려준다(되돌리기·리플레이·네트워크 대전을 쉽게 하려고). 규칙 위반이면 RuleError.

import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import {
  logp, notify, RuleError, unitById, enemyNonCombatAt, dumpHex,
  type GameRules, type GameState,
  type NoticeStep,
} from './game';
import { enemyZoc, pathTo, reachable, type ReachNode } from './movement';
import { d6, newRng } from './rng';
import { actingSide, currentStep, nextPos, phasingSide, type TurnPos } from './sequence';
import { ensureFuel, inTraceSupply, runSupplyPhase, planSupplyPhase, breakout as doBreakout, fuelHq, fuelFormation, needsFuel, type Ctx } from './supply';
import * as C from './combat';
import * as B from './barrage';
import * as A from './air';
import * as L from './logistics';
import * as R from './reinforce';
import { autoAssignSetup, autoStartActive, confirmStartActive, islandArrivalPorts, maybeStartAirActivation, scenarioStartRolls } from './setup';
import {
  airFace, effectiveMA, isCombatUnit, onMap, otherSide,
  type Aircraft, type ModeMarker, type Orientation, type Side, type Unit,
} from './units';

export { RuleError };
export type { GameState };

const clone = <T>(x: T): T => structuredClone(x);

export function describeStep(s: GameState): string {
  const st = currentStep(s.pos);
  const side = phasingSide(s.pos);
  const who = side ? (side === 'axis' ? '추축' : '연합') + ' 턴 · ' : '';
  return `${s.pos.turn}턴 ${who}${st.phaseKo}${st.segmentKo ? ' / ' + st.segmentKo : ''}`;
}

export interface NewGameInput {
  scenarioId: string;
  rulesId: string;
  firstPlayer: Side;
  turn: number;
  lastTurn: number;
  seed?: number;
  units: Unit[];
  aircraft?: Aircraft[];
  ships?: GameState['ships'];
  dumps?: GameState['dumps'];
  airbases?: GameState['airbases'];
  hedgehogs?: GameState['hedgehogs'];
  control?: GameState['control'];
  ports?: GameState['ports'];
  supplyArrivals?: GameState['supplyArrivals'];
  breakdownTemplates?: GameState['breakdownTemplates'];
}

export function newGame(i: NewGameInput): GameState {
  const pos: TurnPos = { turn: i.turn, firstPlayer: i.firstPlayer, playerTurn: 0, stepIndex: 0 };
  const s: GameState = {
    scenarioId: i.scenarioId, rulesId: i.rulesId, pos, lastTurn: i.lastTurn, rng: newRng(i.seed),
    units: i.units, dumps: i.dumps ?? [], aircraft: i.aircraft ?? [], ships: i.ships ?? [],
    airbases: i.airbases ?? [], hedgehogs: i.hedgehogs ?? [], ports: i.ports ?? {}, trainbusting: [],
    control: i.control ?? {}, weather: '맑음', fueledFormations: { axis: [], allied: [] },
    railCapUsed: { axis: 0, allied: 0 }, seaCapUsed: { axis: 0, allied: 0 },
    barragedHexes: [], attackedHexes: [],
    repls: { axis: { pax: 0, eq: 0, air: 0, choice: 0 }, allied: { pax: 0, eq: 0, air: 0, choice: 0 } },
    dropPlans: [], pending: null, activeIds: [], log: [], nextId: 1000,
    supplyArrivals: i.supplyArrivals ?? [], breakdownTemplates: i.breakdownTemplates ?? {},
  };
  logp(s, `게임 시작: ${describeStep(s)}`);
  return s;
}

// ---------------- 단계 전환 ----------------

function finishActive(s: GameState): void {
  for (const id of s.activeIds) {
    const u = s.units.find((x) => x.id === id);
    if (u && u.mpSpent > 0) u.moved = true;
  }
  s.activeIds = [];
}

function resetPhase(s: GameState): void {
  for (const u of s.units) {
    u.mpSpent = 0; u.moved = false; u.phaseStartHex = u.hex; u.fired = false; u.constructed = false;
    if (u.fuel === 'phase') u.fuel = 'none';
  }
  for (const a of s.aircraft) a.flown = false;
  for (const sh of s.ships) { sh.firedPhase = false; sh.mpSpent = 0; }
  for (const p of Object.values(s.ports)) p.usedT = 0;
  for (const b of s.airbases) b.unloadedT = 0;
  for (const d of s.dumps) { d.unloadedThisPhase = false; d.movedBy = undefined; }
  s.barragedHexes = [];
  s.barrageClearedHexes = [];
}

function onEnterStep(s: GameState, ctx: Ctx, prevPhase: string | null): void {
  const st = currentStep(s.pos);
  const ph = phasingSide(s.pos);
  if (st.phase !== prevPhase) { R.absorbBreakdowns(s); resetPhase(s); }
  switch (st.id) {
    case 'weather': {
      if (s.scenario && s.pos.turn > s.scenario.startTurn) {
        const lines = [...(ctx.rules.turnEndEvents?.(s, s.pos.turn - 1) ?? []), ...(ctx.rules.victory?.atTurnEnd?.(s, ctx, s.pos.turn - 1) ?? [])];
        if (lines.length) { for (const l of lines) logp(s, `턴 끝 이벤트 (도착표): ${l}`); notify(s, `${s.pos.turn - 1}턴 끝 — 도착표 이벤트`, lines); }
      }
      ctx.rules.onTurnStart?.(s, ctx); R.rollWeather(s, ctx); R.rollGroundSupport(s, ctx); break;
    }
    case 'firstPlayer':
      // Sicily II 6.0 a): 시나리오가 첫 턴의 첫 플레이어를 정한다. 이후는 일반 규칙
      if (s.scenario && s.pos.turn === s.scenario.startTurn) {
        s.pos.firstPlayer = s.scenario.firstPlayer; s.firstPlayerRolls = undefined;
        logp(s, `첫 플레이어: ${s.scenario.firstPlayer === 'axis' ? '추축' : '연합'} (시나리오 지정, 6.0 a)`);
        notify(s, `${s.pos.turn}턴 첫 플레이어`, [`${s.scenario.firstPlayer === 'axis' ? '추축' : '연합'} (시나리오가 정함, 6.0 a)`]);
      } else {
        const fx = ctx.rules.fixedFirstPlayer?.(s);
        if (fx) {
          s.pos.firstPlayer = fx.side; s.firstPlayerRolls = undefined;
          logp(s, `첫 플레이어: ${fx.side === 'axis' ? '추축' : '연합'} (${fx.why})`);
          notify(s, `${s.pos.turn}턴 첫 플레이어`, [`${fx.side === 'axis' ? '추축' : '연합'} — ${fx.why}`]);
        } else R.rollFirstPlayer(s);
      }
      break;
    case 'refit': for (const b of s.airbases) b.refitted = false; s.offMapRefitUsed = {}; break;
    case 'reinforcement':
      { const n = ctx.rules.beforeArrivals?.(s, ph!); if (n) notify(s, n.title, n.lines, 'roll', n.steps); }
      R.placeArrivals(s, ctx, ph!, s.supplyArrivals);
      if (s.scenario?.noRepl) logp(s, '보충 굴림 없음 (시나리오 특별 규칙)');
      else R.rollRepls(s, ctx, ph!);
      break;
    case 'mv.breakout': break;
    case 'mv.move': s.railCapUsed[ph!] = 0; s.seaCapUsed[ph!] = 0; s.ferryUsed = {}; break;
    case 'supply': s.supplyPlan = planSupplyPhase(s, ctx, ph!); break; // 처리는 단계를 나갈 때 (플레이어가 후보를 고른 뒤)
    case 're.move': case 'ex.move': for (const u of s.units) u.released = false; break;
    case 'cb.combat': case 'ex.combat': s.attackedHexes = []; for (const u of s.units) u.attacked = false; break;
    case 'cleanup': {
      let n = 0;
      for (const u of s.units) {
        if (u.side !== ph) continue;
        if (u.mode === 'dg' || u.mode === 'exploit') { u.mode = null; u.exploitAr = undefined; n++; }
        if (u.fuel === 'cleanup') u.fuel = 'none';
        u.hqFuelMarker = false; u.released = false;
      }
      s.fueledFormations[ph!] = [];
      const before = s.trainbusting.length;
      s.trainbusting = s.trainbusting.filter((t) => t.bySide === ph); // 비페이즈측이 놓은 마커 제거 (2.3)
      for (const sh of s.ships) if (sh.side === ph) sh.dg = false; // 18.1d
      logp(s, `정리: 혼란·돌파 ${n}개, 연료 마커, 항공 저지 ${before - s.trainbusting.length}개 제거 (2.3)`);
      break;
    }
  }
  if (s.pos.playerTurn === 0 && s.pos.stepIndex === 0 && s.pos.turn > s.lastTurn) {
    s.over = true; logp(s, '마지막 턴이 끝났습니다 — 승리 판정: ' + (s.scenario?.victory.join(' / ') ?? '게임 규칙 확인'));
    const v = ctx.rules.victory?.evaluate(s, ctx);
    notify(s, `게임 종료 — ${v?.verdict ?? '승리 조건으로 판정'}`, v ? v.lines : (s.scenario?.victory ?? []), 'warn');
  }
}

/** 첫 단계의 자동 처리 실행 (newGame 직후 한 번) */
export function beginGame(ctx: Ctx, prev: GameState): GameState {
  actCtx = ctx;
  const s = clone(prev);
  onEnterStep(s, ctx, null);
  // 규칙서 6.0 시나리오 5: 연합 이동 페이즈 도중에서 시작 — 앞 단계는 처리하되 항공 정비·증원은 이미 끝난 것으로
  if (s.scenario?.startStep) {
    for (let i = 0; i < 40 && !(currentStep(s.pos).id === s.scenario.startStep && phasingSide(s.pos) === s.scenario.firstPlayer); i++) {
      const before = currentStep(s.pos);
      s.pos = nextPos(s.pos);
      const st = currentStep(s.pos);
      if (st.id === 'refit' || st.id === 'reinforcement') continue;
      onEnterStep(s, ctx, st.phase === before.phase ? st.phase : null);
    }
    logp(s, `시나리오 시작 단계: ${describeStep(s)} (규칙서 6.0)`);
  }
  if (s.scenario) {
    notify(s, s.scenarioTitle ?? s.scenario.name, [
      `${s.pos.turn}턴부터 ${s.lastTurn}턴까지 · 첫 플레이어 ${s.scenario.firstPlayer === 'axis' ? '추축' : '연합'}`,
      ...s.scenario.victory.map((v) => `승리: ${v}`),
      ...(s.setupGroups && Object.keys(s.setupGroups).length && s.aircraft.some((a) => a.setup) ? [`게임 전 배치: ${(s.scenario.setupOrder ?? ['axis', 'allied']).map((x) => (x === 'axis' ? '추축' : '연합')).join(' → ')} 순서로 지도 아래 칸의 배치 대기 항공기를 기지에 놓습니다 (규칙서 시나리오 배치 순서)`] : []),
    ]);
    s.notices!.at(-1)!.intro = true;
    s.notices!.unshift(s.notices!.pop()!); // 시나리오 소개가 맨 앞
    // 게임 전 배치: 플레이어가 놓을 것(시작 배치 항공기)이 있으면 시나리오의 배치 순서대로 한 진영씩
    if (s.aircraft.some((a) => a.setup && !a.dead) || s.scenario.axisAirActivation) {
      const order = s.scenario.setupOrder ?? ['axis', 'allied'];
      s.setupPhase = { order, idx: 0 };
      skipEmptySetupSides(s);
    }
    scenarioStartRolls(s, ctx);
  }
  return s;
}

/** 배치할 것이 없는 진영은 건너뛴다. 모든 진영이 끝나면 활성 항공 굴림(있으면) 뒤 배치 단계 끝 */
function skipEmptySetupSides(s: GameState): void {
  const ph = s.setupPhase;
  if (!ph) return;
  while (ph.idx < ph.order.length && !s.aircraft.some((a) => a.setup && !a.dead && s.setupGroups?.[a.setup]?.side === ph.order[ph.idx])) ph.idx++;
  if (ph.idx >= ph.order.length) {
    maybeStartAirActivation(s);
    if (!s.airActivation || s.airActivation.done) s.setupPhase = undefined;
  }
}

/** 지금 배치하는 진영 (게임 전 배치 중이 아니면 null) */
export function setupSide(s: GameState): 'allied' | 'axis' | null {
  const ph = s.setupPhase;
  if (!ph) return null;
  return ph.idx < ph.order.length ? ph.order[ph.idx]! : 'axis'; // 마지막은 추축 활성 항공 선택
}

/** 이 진영의 배치를 마침 → 다음 진영 (또는 활성 항공 굴림) */
export function finishSetupSide(prev: GameState): GameState {
  const s = clone(prev);
  const ph = s.setupPhase;
  if (!ph || ph.idx >= ph.order.length) throw new RuleError('지금은 배치 차례가 아님');
  const side = ph.order[ph.idx]!;
  const left = s.aircraft.filter((a) => a.setup && !a.dead && s.setupGroups?.[a.setup]?.side === side);
  if (left.length) throw new RuleError(`${side === 'axis' ? '추축' : '연합'} 배치 대기 항공기 ${left.length}기를 먼저 놓으세요`);
  logp(s, `게임 전 배치: ${side === 'axis' ? '추축' : '연합'} 배치 완료`);
  ph.idx++;
  skipEmptySetupSides(s);
  return s;
}

/** 게임 전 배치를 자동으로 끝낸다 (첫 허용 기지, 활성 항공 자동 선택) — 테스트·빠른 시작용 */
export function autoSetupAll(ctx: Ctx, prev: GameState): GameState {
  let s = prev;
  for (let i = 0; i < 6 && s.setupPhase; i++) {
    const ph = s.setupPhase;
    if (ph.idx < ph.order.length) { s = autoAssignSetup(ctx, s, ph.order[ph.idx]); s = finishSetupSide(s); }
    else if (s.airActivation && !s.airActivation.done) s = confirmStartActive(autoStartActive(s));
    else break;
  }
  return s;
}

export function advanceStep(ctx: Ctx, prev: GameState): GameState {
  actCtx = ctx;
  const s = clone(prev);
  if (s.pending) throw new RuleError('처리 중인 전투를 먼저 끝내세요');
  if (s.pendingIntercept) throw new RuleError('항공 임무: 방어측의 요격 결정을 먼저 기다리세요 (14.5)');
  if (s.setupPhase) throw new RuleError('게임 전 배치를 먼저 끝내세요 (왼쪽 패널의 "배치 완료")');
  if (s.airActivation && !s.airActivation.done) throw new RuleError('시작 배치: 활성 추축 항공 유닛을 먼저 고르고 확정하세요 (왼쪽 패널)');
  if (s.aircraft.some((a) => a.setup && !a.dead)) throw new RuleError('시작 배치: 배치 대기 중인 항공기의 기지를 먼저 고르세요 (지도 아래 배치 대기 칸)');
  if (currentStep(s.pos).id === 'mv.move' && (s.pendingLandings?.length || s.pendingDrops?.length)) {
    throw new RuleError(`시나리오 5: 상륙 대기 ${s.pendingLandings?.length ?? 0}곳·공수 강하 대기 ${s.pendingDrops?.length ?? 0}곳을 먼저 판정하세요 (왼쪽 패널 — 판정하지 않으면 그 유닛과 SP가 지도에 올라오지 못함)`);
  }
  finishActive(s);
  const st = currentStep(s.pos);
  if (st.id !== 'reinforcement') {
    const over = L.overstacked(s);
    // 4.8a: 소유자가 유닛을 골라 제거해야 한다. 카운터 크기(RE) 판독에 불확실한 값(Grp 등)이 있어 진행은 막지 않고 경고만 남긴다.
    if (over.length) logp(s, `⚠ 스택 초과 (10 RE, 4.8a): ${over.map((o) => `${o.hex}(${o.re} RE)`).join(', ')} — 소유자가 유닛을 제거해야 함`);
  }
  if (st.id === 'supply') {
    const plan = s.supplyPlan;
    runSupplyPhase(s, ctx, plan?.side ?? phasingSide(s.pos)!, new Set(plan?.skip ?? []));
    s.supplyPlan = undefined;
  }
  if (st.id === 'reinforcement' && ctx.rules.replsExpireEndOfPhase) {
    const p = s.repls[phasingSide(s.pos)!];
    if (p.pax || p.eq || p.air || p.choice) logp(s, '쓰지 않은 보충 소멸 (저장 불가)');
    s.repls[phasingSide(s.pos)!] = { pax: 0, eq: 0, air: 0, choice: 0 };
  }
  const prevKey = `${s.pos.playerTurn}:${st.phase}`;
  s.pos = nextPos(s.pos);
  // 게임 규칙이 건너뛰게 한 단계 (같은 플레이어 턴 안에서만)
  for (let i = 0, why = ctx.rules.skipStep?.(s); why && i < 4; i++, why = ctx.rules.skipStep?.(s)) {
    logp(s, `건너뜀: ${currentStep(s.pos).phaseKo}${currentStep(s.pos).segmentKo ? ' ' + currentStep(s.pos).segmentKo : ''} — ${why}`);
    s.pos = nextPos(s.pos);
  }
  const nst = currentStep(s.pos);
  const newKey = `${s.pos.playerTurn}:${nst.phase}`;
  logp(s, `→ ${describeStep(s)}`);
  const early = !s.over && ctx.rules.victory?.earlyEnd?.(s, ctx);
  if (early) {
    s.over = true; logp(s, early);
    const v = ctx.rules.victory!.evaluate(s, ctx);
    notify(s, `게임 종료 — ${v.verdict}`, [early, ...v.lines], 'warn');
  }
  onEnterStep(s, ctx, newKey === prevKey ? nst.phase : null);
  return s;
}

// ---------------- 이동 ----------------

export function moveContext(s: GameState): { phase: 'movement' | 'reaction' | 'exploitation'; side: Side } | null {
  const st = currentStep(s.pos);
  const side = actingSide(s.pos);
  if (!st.groundMove || !side) return null;
  return { phase: st.groundMove, side };
}

export function canMove(s: GameState, u: Unit): { ok: boolean; reason?: string } {
  if (s.pending) return { ok: false, reason: '전투 처리 중' };
  if (s.pendingIntercept) return { ok: false, reason: '요격 결정 대기 중' };
  const ctx = moveContext(s);
  if (!ctx) return { ok: false, reason: '지상 이동 단계가 아님' };
  if (u.side !== ctx.side) return { ok: false, reason: '이 단계에 움직일 수 없는 진영 (6.3a)' };
  if (!onMap(u)) return { ok: false, reason: '지도 위에 없음' };
  if (u.moved) return { ok: false, reason: '이미 이동을 마침 (6.1g)' };
  if (u.kind === 'extender') return { ok: false, reason: '확장기지은 이동 불가 (12.7)' };
  if (effectiveMA(u, ctx.phase) <= 0) {
    if (ctx.phase !== 'movement') return { ok: false, reason: '해제된 예비·돌파 모드만 이동 가능 (7.0a, 11.0)' };
    return { ok: false, reason: '이동력 0' };
  }
  return { ok: true };
}

export function reachFor(ctx: Ctx, s: GameState, unitIds: string[]): Map<HexId, ReachNode> {
  const mc = moveContext(s);
  const units = unitIds.map((id) => s.units.find((u) => u.id === id)).filter(Boolean) as Unit[];
  if (!mc || !units.length || units.some((u) => !canMove(s, u).ok)) return new Map();
  return reachable(s, ctx.map, units, mc.phase, ctx.rules.forbiddenHex);
}

export function moveUnits(ctx: Ctx, prev: GameState, unitIds: string[], to: HexId): GameState {
  const s = clone(prev);
  const units = unitIds.map((id) => unitById(s, id));
  for (const u of units) { const c = canMove(s, u); if (!c.ok) throw new RuleError(`${u.name}: ${c.reason}`); }
  if (s.activeIds.length && !unitIds.every((id) => s.activeIds.includes(id))) finishActive(s);
  const mc = moveContext(s)!;
  const reach = reachable(s, ctx.map, units, mc.phase, ctx.rules.forbiddenHex);
  const node = reach.get(to);
  if (!node || to === units[0]!.hex) throw new RuleError('갈 수 없는 헥스');
  // 연료 (12.5a)
  for (const u of units) if (needsFuel(u)) { const n = ensureFuel(s, ctx, u); if (n) logp(s, n); }
  const path = pathTo(reach, to);
  const from = units[0]!.hex;
  for (const u of units) {
    const own = reachable(s, ctx.map, [u], mc.phase, ctx.rules.forbiddenHex).get(to);
    u.hex = to;
    u.mpSpent = own?.spent ?? node.spent;
    if (node.stop) u.moved = true;
  }
  // 5.8b Strat는 일반 보급 가능한 헥스에서 끝나야 함
  for (const u of units) if (u.mode === 'strat' && !inTraceSupply(s, ctx, u)) throw new RuleError(`${u.name}: 전략 이동 모드는 일반 보급 가능한 헥스에서 끝나야 함 (5.8b)`);
  for (const h of path.slice(1)) if (units.some(isCombatUnit)) s.control[h] = units[0]!.side; // 13.3h
  s.activeIds = node.stop ? [] : unitIds;
  const why = node.why === 'zoc' ? ' — 적 ZOC 진입으로 정지 (4.5a)' : node.why === 'minimum' ? ' — 최소 1헥스 이동 (6.1c)' : node.why === 'all' ? " — 'All' 지형" : '';
  logp(s, `${units.map((u) => u.name).join(', ')}: ${from} → ${to} (${path.length - 1}헥스, MP ${node.spent})${why}`);
  if (enemyNonCombatAt(s, ctx.map, to, units[0]!.side)) C.specializedCombat(s, ctx, to, units[0]!.side, false);
  return s;
}

export function endMove(prev: GameState): GameState {
  const s = clone(prev);
  finishActive(s);
  return s;
}

/** 자발적 모드 변경 (5.3, 5.4): 이동 페이즈에서 움직이기 전에만 */
export function changeMode(ctx: Ctx, prev: GameState, unitId: string, orientation: Orientation, mode: ModeMarker): GameState {
  const s = clone(prev);
  const u = unitById(s, unitId);
  const st = currentStep(s.pos);
  if (st.groundMove !== 'movement') throw new RuleError('자발적 모드 변경은 이동 페이즈에만 (5.4)');
  if (u.side !== phasingSide(s.pos)) throw new RuleError('페이즈측 유닛만 (5.4)');
  if (u.mpSpent > 0 || u.moved) throw new RuleError('움직이기 시작할 때만 바꿀 수 있음 (5.4)');
  if (u.kind === 'transport' || u.kind === 'extender') {
    if (!(u.organic && mode === 'reserve')) throw new RuleError('수송 유닛는 항상 이동 모드 (13.2d)');
  }
  if (orientation === 'combat' && !u.faces.combat) throw new RuleError('전투 모드 면이 없는 유닛 (5.5c, 5.6b)');
  if (u.mode === 'dg') { u.orientation = orientation; logp(s, `${u.name}: 혼란 모드 유지, ${orientation === 'combat' ? '전투 모드면' : '이동 모드면'}으로 뒤집음`); return s; }
  if (mode === 'dg' || mode === 'exploit') throw new RuleError('비자발적 모드는 고를 수 없음 (5.3)');
  if (u.mode === 'exploit') throw new RuleError('돌파 마커는 정리 페이즈에만 제거 (5.4)');
  const inZoc = enemyZoc(s, ctx.map, u.side).has(u.hex!);
  if (mode === 'reserve' && inZoc) throw new RuleError('적 ZOC 안에서는 예비 모드 불가 (5.7c)');
  // 5.7: 예비 마커 하나가 한 스택(헥스)을 덮는다. 그 헥스에 아직 마커가 없으면 하나 쓴다
  const markers = s.reserveMarkers?.[u.side];
  const hexHasReserve = (h: HexId | null) => !!h && s.units.some((x) => x.side === u.side && x.hex === h && x.mode === 'reserve' && x.id !== u.id);
  if (mode === 'reserve' && u.mode !== 'reserve' && markers !== undefined && !hexHasReserve(u.hex)) {
    if (markers <= 0) throw new RuleError('남은 예비 마커가 없음 (5.7, 시나리오 Reserve Markers)');
    s.reserveMarkers![u.side] = markers - 1;
  }
  if (u.mode === 'reserve' && mode !== 'reserve' && markers !== undefined && !hexHasReserve(u.hex)) s.reserveMarkers![u.side] = markers + 1;
  if (mode === 'strat') {
    if (ctx.rules.noStratMode?.includes(u.side)) throw new RuleError('이 진영은 전략 이동 모드를 쓸 수 없음 (Sicily II 2.5)');
    if (inZoc) throw new RuleError('적 ZOC 안에서는 전략 이동 모드 불가 (5.8a)');
    if (orientation !== 'move') throw new RuleError('전략 이동 모드는 Move 면이어야 함 (5.8)');
    if (u.kind === 'transport') throw new RuleError('수송은 전략 이동 모드 불가 (5.8c)');
  }
  u.orientation = orientation;
  u.mode = mode;
  logp(s, `${u.name}: ${({ reserve: '예비 모드', strat: '전략 이동 모드' } as Record<string, string>)[mode ?? ''] ?? (orientation === 'combat' ? '전투 모드' : '이동 모드')}${mode === 'reserve' ? (orientation === 'combat' ? ' (전투 모드면)' : ' (이동 모드면)') : ''}로 변경 (5.4)`);
  return s;
}

export function releaseReserve(prev: GameState, unitId: string): GameState {
  const s = clone(prev);
  const u = unitById(s, unitId);
  const st = currentStep(s.pos);
  if (st.groundMove !== 'reaction' && st.groundMove !== 'exploitation' && st.id !== 're.barrage' && st.id !== 'ex.barrage') throw new RuleError('해제는 반응·돌파 페이즈에만 (5.7b)');
  if (u.side !== actingSide(s.pos)) throw new RuleError('이 단계의 행동측 유닛이 아님');
  if (u.mode !== 'reserve') throw new RuleError('예비 모드가 아님');
  u.mode = null; u.released = true;
  logp(s, `${u.name}: 예비 모드 해제 (5.7b)`);
  // 그 스택에 예비 유닛이 더 없으면 마커를 돌려받는다 (5.7)
  if (s.reserveMarkers && s.reserveMarkers[u.side] !== undefined && !s.units.some((x) => x.side === u.side && x.hex === u.hex && x.mode === 'reserve')) s.reserveMarkers[u.side] = s.reserveMarkers[u.side]! + 1;
  return s;
}

export function eliminateUnit(prev: GameState, unitId: string): GameState {
  const s = clone(prev);
  const u = unitById(s, unitId);
  if (u.side !== actingSide(s.pos) && u.side !== phasingSide(s.pos)) throw new RuleError('자기 유닛만');
  u.dead = true; u.hex = null;
  logp(s, `${u.name}: 소유자가 제거 (4.8a)`);
  return s;
}

// ---------------- 그 밖의 모든 액션: 복제 → 실행 ----------------

function act(prev: GameState, f: (s: GameState) => void, duringIntercept = false): GameState {
  // 14.5: 방어측 요격 결정을 기다리는 동안에는 다른 행동을 막는다
  if (prev.pendingIntercept && !duringIntercept) throw new RuleError('항공 임무: 방어측의 요격 결정을 먼저 기다리세요 (14.5)');
  const s = clone(prev);
  f(s);
  L.syncDukws(s);
  if (actCtx) shipReturns(s, actCtx);
  return s;
}
let actCtx: Ctx | null = null;
/** 저장한 게임을 불러올 때 (beginGame 없이 이어서 진행) 규칙 문맥을 묶는다 */
export function bindCtx(ctx: Ctx): void { actCtx = ctx; }

/** Sicily II 3.2c C: 제거된 LST는 1–6턴 뒤 Floating Forces 박스로 증원 */
export function shipReturns(s: GameState, ctx: Ctx): void {
  for (const sh of s.ships) {
    if (!sh.dead || sh.portDeployed) continue;
    const r = ctx.rules.shipReturns?.(sh);
    if (!r) continue;
    const d = d6(s.rng);
    sh.dead = false; sh.damaged = false; sh.dg = false; sh.hex = r.box; sh.arrivesTurn = s.pos.turn + d;
    logp(s, `${sh.name} 제거 → 주사위 ${d}: ${sh.arrivesTurn}턴에 ${r.box.slice(4)} 박스로 돌아옴 (3.2c C)`);
    notify(s, `${sh.name} 복귀 예정 (3.2c C)`, [`주사위 ${d} → ${sh.arrivesTurn}턴에 Floating Forces 박스로 증원`], 'roll', [{ place: `${sh.name} (제거됨)`, dice: [d], result: `${sh.arrivesTurn}턴 복귀`, severity: 1 }]);
  }
}

function needSide(s: GameState): Side {
  const side = actingSide(s.pos);
  if (!side) throw new RuleError('지금은 행동하는 진영이 없음');
  return side;
}

/** 오프맵 박스·증원 대기 유닛을 헥스(또는 다른 박스)에 수동으로 놓는다. 진입 규칙은 시나리오 규칙서 확인 필요 */
export function placeFromBox(ctx: Ctx, prev: GameState, unitIds: string[], shipIds: string[], hex: HexId): GameState {
  const s = clone(prev);
  const target = ctx.map.hex(hex);
  if (!target) throw new RuleError('지도 헥스를 고르세요');
  for (const id of unitIds) {
    const u = unitById(s, id);
    if (!u.hex?.startsWith('box:') || u.dead || u.arrivesTurn !== undefined) throw new RuleError(`${u.name}: 오프맵 박스에 있는 유닛이 아님`);
    if (!ctx.map.isLand(hex)) throw new RuleError('지상 유닛은 육지 헥스에만');
    logp(s, `[수동 배치] ${u.name}: ${u.hex.slice(4)} → ${hex}`);
    u.hex = hex; u.phaseStartHex = hex;
  }
  for (const id of shipIds) {
    const sh = s.ships.find((x) => x.id === id);
    if (!sh || !sh.hex?.startsWith('box:')) throw new RuleError('오프맵 박스에 있는 함선이 아님');
    if (ctx.map.isLand(hex) && !(sh.kind === 'landingCraft' && target.coastal)) throw new RuleError('함선은 바다 헥스에만');
    logp(s, `[수동 배치] ${sh.name}: ${sh.hex.slice(4)} → ${hex}`);
    sh.hex = hex;
  }
  return s;
}

export const ISLAND_ARRIVAL_BOX = 'box:섬 도착 (항구 배치)';

/** 보급 페이즈: 이 유닛에 SP를 쓸지 켜고 끔 */
export function toggleSupplySkip(prev: GameState, unitId: string): GameState {
  const s = clone(prev);
  if (!s.supplyPlan) throw new RuleError('보급 페이즈가 아님');
  const sk = s.supplyPlan.skip;
  s.supplyPlan.skip = sk.includes(unitId) ? sk.filter((x) => x !== unitId) : [...sk, unitId];
  return s;
}

/** 보급 지출을 먼저 할 저장소 헥스를 켜고 끔 (12.0: 어느 저장소에서 낼지는 소유자가 고름) */
export function toggleSupplyPrefer(prev: GameState, hex: HexId): GameState {
  const s = clone(prev);
  const list = s.supplyPrefer ?? [];
  s.supplyPrefer = list.includes(hex) ? list.filter((h) => h !== hex) : [...list, hex];
  logp(s, `보급 지출 순서: ${hex} 저장소 ${s.supplyPrefer.includes(hex) ? '먼저 씀 (★)' : '표시 해제'}`);
  return s;
}

/** 시나리오 5: 대기 중인 상륙을 ALT로 판정 (18.5) */
export function resolvePendingLanding(ctx: Ctx, prev: GameState, hex: HexId): GameState {
  const s = clone(prev);
  const i = (s.pendingLandings ?? []).findIndex((x) => x.hex === hex);
  if (i < 0) throw new RuleError('대기 중인 상륙이 없음');
  if (currentStep(s.pos).id !== 'mv.move') throw new RuleError('ALT 상륙은 이동 페이즈에만 (18.5d)');
  const pl = s.pendingLandings![i]!;
  s.pendingLandings!.splice(i, 1);
  // 짐을 실은 상륙정 하나로 판정 (상륙정이 없으면 DUKW만의 상륙 — 임시 상륙정)
  let lc = s.ships.find((x) => x.id === pl.lcIds[0]);
  let temp = false;
  if (!lc) {
    temp = true;
    lc = { id: `tmpLC${s.nextId++}`, side: pl.side, name: 'DUKW 상륙', kind: 'landingCraft', barrage: 0, barrageDamaged: 0, range: 0, flak: 0, protection: 1, slow: true, damaged: false, dg: false, hex, mpSpent: 0, firedGroundTurn: null, firedPhase: false, capacity: 0, dead: false } as GameState['ships'][number];
    s.ships.push(lc);
  }
  // 18.4e: DUKW는 같은 ALT 굴림으로 트럭(수송 포인트)이 되어 SP를 해안으로 나름 — 실을 수 있는 만큼 DUKW에, 나머지는 상륙정에
  const dukws = pl.unitIds.map((id) => unitById(s, id)).filter((u) => /DUKW/.test(u.name));
  let left = pl.tokens;
  const onDukw = new Map<string, number>();
  for (const d of dukws) { const t = Math.min(left, Math.round((d.points ?? 1) * 4)); if (t > 0) { onDukw.set(d.id, t); left -= t; } }
  lc.hex = hex; lc.cargoUnits = [...pl.unitIds]; lc.cargoTokens = left;
  const logStart = s.log.length;
  const alt = L.amphibiousLanding(s, ctx, lc.id, hex);
  for (const [id, t] of onDukw) {
    const d = unitById(s, id);
    if (d.dead) { logp(s, `  ${d.name}에 실린 보급 ${t}T 상실`); continue; }
    s.dumps.push({ id: `D${s.nextId++}`, side: pl.side, hex: null, tokens: t, onUnitId: d.id });
    logp(s, `  ${d.name}: 트럭으로 바뀌어 보급 ${t}T를 해안에 (18.4e)`);
  }
  // 같은 상륙의 다른 상륙정: 파괴된 묶음 수만큼 (전부 파괴면 전부)
  const others = pl.lcIds.slice(1).map((id) => s.ships.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x && !x.dead);
  const killN = lc.dead ? others.length : Math.round((others.length * alt.lost) / Math.max(1, alt.loads));
  for (const o of others.slice(0, killN)) { o.dead = true; o.hex = null; logp(s, `  ${o.name} 파괴 (ALT)`); }
  // 성공한 상륙의 SP는 해안 헥스의 상륙정에 남음 (18.5e)
  if (temp) { for (const d of s.dumps) if (d.onUnitId === lc.id) { d.onUnitId = undefined; d.hex = hex; } s.ships = s.ships.filter((x) => x !== lc); }
  shipReturns(s, ctx);
  const lines = s.log.slice(logStart).filter((l) => l.startsWith('ALT') || l.includes('✖') || l.includes('보급'));
  const RES_KO = { ok: '성공', mixed: '혼합 — 상륙정 파괴, 유닛 DG', fail: '실패 — 상륙정과 화물 절반 이상 파괴, 유닛 DG' } as const;
  const TER_KO: Record<string, string> = { open: '개활지', village: '마을', lowhills: '낮은 구릉', hills: '구릉', rough: '험지·산지', city: '도시', port: '항구' };
  const steps: NoticeStep[] = alt.rolls.map((r, i) => ({
    hex, place: `${hex} 상륙 (ALT${alt.rolls.length > 1 ? ` ${i + 1}/${alt.rolls.length}` : ''}) · ${r.units.join(', ') || '보급만'}`,
    dice: r.dice, mod: `${r.drm ? `수정 ${r.drm > 0 ? '+' : ''}${r.drm}${r.mods ? ` (${r.mods})` : ''} = ${r.total}` : `= ${r.total}`} · ALT 표 ${TER_KO[r.terrain] ?? r.terrain}`,
    result: RES_KO[r.res], detail: [r.killed.length ? `제거: ${r.killed.join(', ')}` : '', i === alt.rolls.length - 1 && (alt.keptT || alt.lostT) ? `보급: 상륙정에 남음 ${alt.keptT}T${alt.lostT ? `, 상실 ${alt.lostT}T` : ''}` : ''].filter(Boolean).join(' · ') || undefined,
    severity: r.res === 'ok' ? 0 : r.res === 'mixed' ? 2 : 3,
  }));
  notify(s, `ALT 상륙 판정 — ${hex}`, lines, 'roll', steps);
  return s;
}

/** 시나리오 5: 남은 상륙·공수 대기를 모두 차례로 판정하고, 알림을 하나로 묶는다 (시작 항구 피해처럼 한 곳씩 보여 줌) */
export function resolveAllPending(ctx: Ctx, prev: GameState): GameState {
  let s = prev;
  const n0 = prev.notices?.length ?? 0;
  for (const p of [...(s.pendingLandings ?? [])]) s = resolvePendingLanding(ctx, s, p.hex);
  for (const p of [...(s.pendingDrops ?? [])]) s = resolvePendingDrop(ctx, s, p.hex);
  if (s === prev) throw new RuleError('판정할 상륙·공수 대기가 없음');
  const added = (s.notices ?? []).slice(n0);
  if (added.length > 1) {
    s.notices = [...(s.notices ?? []).slice(0, n0), {
      title: `상륙·공수 판정 (규칙서 6.0, 18.5, 3.3e)`, tone: 'roll',
      lines: added.flatMap((x) => [`— ${x.title}`, ...x.lines]),
      steps: added.flatMap((x) => x.steps ?? []),
    }];
  }
  return s;
}

/** 시나리오 5: 이미 놓인 공수 임무를 판정 (요격 14.5·대공 14.4 → 산개·성공 굴림) */
export function resolvePendingDrop(ctx: Ctx, prev: GameState, hex: HexId): GameState {
  const s = clone(prev);
  const i = (s.pendingDrops ?? []).findIndex((x) => x.hex === hex);
  if (i < 0) throw new RuleError('대기 중인 공수 강하가 없음');
  if (currentStep(s.pos).id !== 'mv.move') throw new RuleError('유닛 공수는 이동 페이즈에만 (14.10b)');
  const pd = s.pendingDrops![i]!;
  s.pendingDrops!.splice(i, 1);
  let units = pd.unitIds.map((id) => unitById(s, id));
  // 요격(14.5)·대공(14.4): 이탈한 수송기의 화물은 기지로 돌아가고, 대공으로 줄어든 수송량만큼 화물을 잃는다 (14.4g, 화물 쪽으로 반올림)
  const planes = pd.aircraftIds.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a && !a.dead);
  const cap = (list: typeof planes) => list.reduce((x, a) => x + (a.dead ? 0 : airFace(a).capacityT ?? 0), 0);
  const cap0 = cap(planes);
  const aborted: typeof planes = [];
  const logStart = s.log.length;
  const alive = planes.length ? A.defendMission(s, ctx, pd.side, planes, hex, 'drop', 'auto', (a) => { aborted.push(a); }) : [];
  if (cap0 > 0 && planes.length) {
    const n = units.length;
    const back = Math.floor((n * cap(aborted)) / cap0);
    const lost = Math.floor((n * Math.max(0, cap0 - cap(aborted) - cap(alive))) / cap0);
    const home = aborted[0]?.base ? (ctx.rules.airBaseBox?.[aborted[0].base] ?? aborted[0].base) : null;
    for (const u of units.slice(n - back)) { u.hex = home; logp(s, `  ${u.name}: 수송기 이탈 → ${home ?? '기지'}로 돌아감 (14.5)`); }
    units = units.slice(0, n - back);
    for (const u of units.slice(units.length - lost)) { u.dead = true; u.hex = null; logp(s, `  ✖ ${u.name}: 대공으로 수송량 감소 → 화물 상실 (14.4g)`); }
    units = units.slice(0, units.length - lost);
    const lines = s.log.slice(logStart);
    if (lines.length) notify(s, `공수 강하 ${hex}: 요격·대공`, lines, 'roll');
  }
  A.dropUnitsAt(s, ctx, pd.side, hex, units, (u) => /Gldr/.test(u.name));
  for (const id of pd.aircraftIds) { const a = s.aircraft.find((x) => x.id === id); if (a) a.flown = true; }
  return s;
}

/**
 * 규칙에 따른 박스 → 지도 이동 (Sicily II):
 *  - '섬 도착' 증원(2.1b): 자기 증원 페이즈에, 적 ZOC 밖의 사용 가능한 항구(1.2c)로
 *  - The Toe 박스(1.2d): 자기 이동 단계에, 이탈리아 끝의 아무 헥스로 1 MP
 *  - Floating Forces 박스의 함선(1.5b): 자기 이동 단계에, 아무 NRP 헥스로 0 MP
 *  그 밖의 박스 유닛은 항공·해상 수송이 필요하다 (1.4a).
 */
export function boxToMap(ctx: Ctx, prev: GameState, unitIds: string[], shipIds: string[], hex: HexId): GameState {
  const s = clone(prev);
  const st = currentStep(s.pos);
  const side = actingSide(s.pos);
  const h = ctx.map.hex(hex);
  if (!h) throw new RuleError('지도 헥스를 고르세요');
  for (const id of unitIds) {
    const u = unitById(s, id);
    if (u.side !== side) throw new RuleError(`${u.name}: 지금 행동하는 진영이 아님`);
    if (u.hex === ISLAND_ARRIVAL_BOX) {
      if (st.id !== 'reinforcement') throw new RuleError('섬 도착 증원은 자기 증원 페이즈에 배치 (2.1b)');
      const ok = islandArrivalPorts(s, ctx, u.side, enemyZoc(s, ctx.map, u.side));
      if (!ok.includes(hex)) throw new RuleError('적 ZOC 밖의 사용 가능한 아군 항구에만 (2.1b, 1.2c)');
      logp(s, `증원 배치: ${u.name} → ${hex} (2.1b)`);
      u.hex = hex; u.phaseStartHex = hex;
    } else if (u.hex === 'box:The Toe') {
      if (st.groundMove !== 'movement' && st.groundMove !== 'exploitation' && st.groundMove !== 'reaction') throw new RuleError('이탈리아 끝 박스에서 나가기는 자기 이동 단계에 (1.2d)');
      if (!(h.col >= 58 && ctx.map.isLand(hex))) throw new RuleError('이탈리아 끝 박스에서는 이탈리아 끝의 헥스로만 (1.2d)');
      u.hex = hex; u.phaseStartHex = hex; u.mpSpent += 1;
      logp(s, `${u.name}: 이탈리아 끝 박스 → ${hex} (1 MP, 1.2d)`);
    } else throw new RuleError(`${u.name}: 오프맵 박스와 지도 사이는 항공·해상 수송으로만 (1.4a) — '해상 수송' 또는 항공 수송 임무를 쓰세요`);
  }
  for (const id of shipIds) {
    const sh = s.ships.find((x) => x.id === id);
    if (!sh || sh.side !== side) throw new RuleError('지금 행동하는 진영의 함선이 아님');
    if (sh.hex !== 'box:Floating Forces') throw new RuleError(`${sh.name}: Floating Forces 박스의 함선이 아님`);
    if (!st.groundMove) throw new RuleError('함선은 자기 이동 단계에 (18.1e)');
    if (!h.features.nrp) throw new RuleError('Floating Forces 박스에서는 NRP 헥스로만 (1.5b)');
    const nrp = h.features.nrp as boolean | { restrictedUse?: boolean };
    if (typeof nrp === 'object' && nrp.restrictedUse && !(s.ports['6.19']?.owner === 'allied' && s.ports['5.15']?.owner === 'allied')) throw new RuleError('18.28 NRP는 연합이 트라파니·마르살라를 장악한 뒤에만 (1.5b)');
    sh.hex = hex;
    logp(s, `${sh.name}: Floating Forces → NRP ${hex} (0 MP, 1.5b)`);
  }
  return s;
}

/** 지도 → 박스: 이탈리아 끝 헥스의 유닛 → 이탈리아 끝 박스(1 MP, 1.2d), NRP의 함선 → Floating Forces (1.5b) */
export function mapToBox(ctx: Ctx, prev: GameState, unitIds: string[], shipIds: string[], box: string): GameState {
  const s = clone(prev);
  const st = currentStep(s.pos);
  const side = actingSide(s.pos);
  for (const id of unitIds) {
    const u = unitById(s, id);
    if (u.side !== side || !onMap(u)) throw new RuleError(`${u.name}: 지금 움직일 수 있는 지도 위 유닛이 아님`);
    if (box !== 'box:The Toe' || !(ctx.map.hex(u.hex!)!.col >= 58)) throw new RuleError('지상 유닛은 이탈리아 끝의 헥스에서 이탈리아 끝 박스로만 직접 갈 수 있음 (1.2d) — 다른 박스는 수송 필요 (1.4a)');
    if (!st.groundMove) throw new RuleError('자기 이동 단계에만');
    u.hex = box; u.mpSpent += 1; u.moved = true;
    logp(s, `${u.name} → 이탈리아 끝 박스 (1 MP, 1.2d)`);
  }
  for (const id of shipIds) {
    const sh = s.ships.find((x) => x.id === id);
    if (!sh || sh.side !== side || !sh.hex) throw new RuleError('지금 행동하는 진영의 함선이 아님');
    if (box !== 'box:Floating Forces' || !ctx.map.hex(sh.hex)?.features.nrp) throw new RuleError('함선은 NRP 헥스에서 Floating Forces 박스로만 (1.5b)');
    sh.hex = box;
    logp(s, `${sh.name}: NRP → Floating Forces (1.5b)`);
  }
  return s;
}

export const Actions = {
  // 전투
  attack: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, o: Parameters<typeof C.declareAttack>[4] = {}) => act(p, (s) => { finishActive(s); C.declareAttack(s, ctx, ids, hex, o); }),
  beach: (ctx: Ctx, p: GameState, lcId: string, hex: HexId, o: Parameters<typeof C.beachAssault>[4] = {}) => act(p, (s) => { finishActive(s); C.beachAssault(s, ctx, lcId, hex, o); }),
  /** 타이틀 전용 명령 (GameRules.titleCommand) */
  titleCmd: (ctx: Ctx, p: GameState, id: string, ...args: Array<string | number>) => {
    if (!ctx.rules.titleCommand) throw new RuleError('이 타이틀에는 그 행동이 없음');
    return act(p, (s) => ctx.rules.titleCommand!(s, ctx, id, args));
  },
  defSupply: (ctx: Ctx, p: GameState, pay: boolean, arDefender?: string) => act(p, (s) => C.defenderSupplyChoice(s, ctx, pay, arDefender)),
  overrun: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, askDefender = false) => act(p, (s) => {
    const mc = moveContext(s); if (!mc) throw new RuleError('오버런은 이동 단계에만 (9.1a)');
    for (const id of ids) { const c = canMove(s, unitById(s, id)); if (!c.ok) throw new RuleError(c.reason); }
    if (s.activeIds.length && !ids.every((id) => s.activeIds.includes(id))) finishActive(s);
    C.overrun(s, ctx, ids, hex, mc.phase, askDefender);
  }),
  attackerChoice: (ctx: Ctx, p: GameState, ch: C.SideChoice) => act(p, (s) => C.attackerChoice(s, ctx, ch)),
  defenderChoice: (ctx: Ctx, p: GameState, ch: C.SideChoice) => act(p, (s) => C.defenderChoice(s, ctx, ch)),
  advance: (ctx: Ctx, p: GameState, ids: string[]) => act(p, (s) => C.advanceAfterCombat(s, ctx, ids)),
  // 포격
  artillery: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, target: 'units' | B.FacilityTarget = 'units') => act(p, (s) => B.artilleryBarrage(s, ctx, ids, hex, target)),
  naval: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, target: Parameters<typeof B.navalBarrage>[4]) => act(p, (s) => B.navalBarrage(s, ctx, ids, hex, target)),
  // 항공
  refit: (ctx: Ctx, p: GameState, base: string, ids: string[]) => act(p, (s) => A.refit(s, ctx, base, ids)),
  mission: (ctx: Ctx, p: GameState, o: A.MissionOpts) => act(p, (s) => A.flyMission(s, ctx, o)),
  /** 방어측 요격 결정 (14.5): 전투기 id, null = 요격 안 함 */
  chooseIntercept: (ctx: Ctx, p: GameState, fighterId: string | null) => act(p, (s) => A.chooseIntercept(s, ctx, fighterId), true),
  planDrop: (p: GameState, unitId: string, hex: HexId, turn: number) => act(p, (s) => A.planDrop(s, unitId, hex, turn)),
  // 보급
  fuelHq: (ctx: Ctx, p: GameState, hqId: string) => act(p, (s) => logp(s, fuelHq(s, ctx, unitById(s, hqId)))),
  fuelFormation: (ctx: Ctx, p: GameState, formation: string) => act(p, (s) => logp(s, fuelFormation(s, ctx, needSide(s), formation))),
  breakout: (ctx: Ctx, p: GameState, unitId: string) => act(p, (s) => {
    if (currentStep(s.pos).id !== 'mv.breakout') throw new RuleError('탈출 단계에만 (12.8e)');
    const u = unitById(s, unitId);
    if (u.side !== phasingSide(s.pos)) throw new RuleError('페이즈측 유닛만');
    logp(s, doBreakout(s, ctx, u));
  }),
  // 수송
  rail: (ctx: Ctx, p: GameState, ids: string[], tokens: number, from: HexId, to: HexId) => act(p, (s) => L.railMove(s, ctx, ids, tokens, from, to)),
  sea: (ctx: Ctx, p: GameState, ids: string[], tokens: number, from: HexId, to: HexId) => act(p, (s) => L.seaShip(s, ctx, ids, tokens, from, to)),
  lstPort: (ctx: Ctx, p: GameState, lstId: string) => act(p, (s) => L.convertLstToPort(s, ctx, lstId)),
  ferry: (ctx: Ctx, p: GameState, unitId: string, route: number) => act(p, (s) => L.ferryCross(s, ctx, unitId, route)),
  loadTruck: (p: GameState, id: string, t: number) => act(p, (s) => L.loadTruck(s, id, t)),
  unloadTruck: (ctx: Ctx, p: GameState, id: string, t: number) => act(p, (s) => L.unloadTruck(s, ctx.map, id, t)),
  makeExtender: (ctx: Ctx, p: GameState, id: string) => act(p, (s) => L.makeExtender(s, ctx, id)),
  collapseExtender: (p: GameState, id: string) => act(p, (s) => L.collapseExtender(s, id)),
  blowDump: (p: GameState, hex: HexId, t?: number) => act(p, (s) => L.blowDump(s, hex, t)),
  moveShip: (ctx: Ctx, p: GameState, id: string, to: HexId) => act(p, (s) => L.moveShip(s, ctx, id, to)),
  loadLC: (ctx: Ctx, p: GameState, lc: string, ids: string[], t: number) => act(p, (s) => L.loadLandingCraft(s, ctx, lc, ids, t)),
  land: (ctx: Ctx, p: GameState, lc: string, hex: HexId) => act(p, (s) => L.amphibiousLanding(s, ctx, lc, hex)),
  mergeLC: (p: GameState, ids: string[]) => act(p, (s) => { L.mergeLandingCraft(s, ids); }),
  splitLC: (p: GameState, id: string, points: number) => act(p, (s) => { L.splitLandingCraft(s, id, points); }),
  dukwToSea: (ctx: Ctx, p: GameState, unitId: string) => act(p, (s) => { finishActive(s); L.dukwToSea(s, ctx, unitId); }),
  dukwToLand: (ctx: Ctx, p: GameState, shipId: string, hex: HexId) => act(p, (s) => { L.dukwToLand(s, ctx, shipId, hex); }),
  // 공사
  buildHedgehog: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.buildHedgehog(s, ctx, hex, ids)),
  reduceHedgehog: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.reduceHedgehog(s, ctx, hex, ids)),
  buildAirbase: (ctx: Ctx, p: GameState, hex: HexId, ids: string[], strip = false) => act(p, (s) => L.buildAirbase(s, ctx, hex, ids, strip)),
  reduceAirbase: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.reduceAirbase(s, ctx, hex, ids)),
  repairPort: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.repairPort(s, ctx, hex, ids)),
  damagePort: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.damagePort(s, ctx, hex, ids)),
  /** 지도 위 항구 피해 표에서 카운터를 직접 옮김 (규칙 검사 없음, 기록에 남김) */
  setPortHits: (ctx: Ctx, p: GameState, hex: HexId, hits: number) => act(p, (s) => L.setPortHits(s, ctx, hex, hits)),
  /** 지도 트랙에서 남은 해상 수송량(토큰)을 직접 정함 */
  setShipping: (ctx: Ctx, p: GameState, side: Side, remainingT: number) => act(p, (s) => L.setShipping(s, ctx, side, remainingT)),
  /** 지도 트랙에서 남은 지상 지원 폭격 횟수를 직접 정함 */
  setGroundSupport: (p: GameState, side: Side, n: number) => act(p, (s) => A.setGroundSupport(s, side, n)),
  // 증원·보충
  chooseFirst: (p: GameState, side: Side) => act(p, (s) => R.chooseFirstPlayer(s, side)),
  rebuild: (ctx: Ctx, p: GameState, id: string, hex: HexId, steps = 1) => act(p, (s) => R.rebuildUnit(s, ctx, id, hex, steps)),
  rebuildAir: (p: GameState, id: string, base: string) => act(p, (s) => R.rebuildAircraft(s, id, base)),
  /** 13.9 부대 통합: 다단계 유닛 (증원 페이즈) */
  consolidate: (p: GameState, keepId: string, otherId: string) => act(p, (s) => R.consolidateUnits(s, keepId, otherId)),
  /** 13.9 (4) 감소한 항공기 둘 → 완편 하나 (어느 페이즈든) */
  consolidateAir: (p: GameState, keepId: string, otherId: string) => act(p, (s) => A.consolidateAircraft(s, keepId, otherId)),
  breakdown: (p: GameState, id: string) => act(p, (s) => {
    const u = unitById(s, id);
    const tpl = s.breakdownTemplates[u.nationality ?? ''];
    if (!tpl) throw new RuleError('이 국적의 분견대 형판이 시나리오에 없음');
    R.createBreakdown(s, id, tpl);
  }),
};

export function makeCtx(map: Ctx['map'], rules: GameRules): Ctx { return { map, rules }; }
export { otherSide };

// ---------------- 고를 것이 없는 단계 넘기기 (핫시트 차례 가림이 쓸데없이 오가지 않게) ----------------

const sideKo = (x: Side) => (x === 'axis' ? '추축' : '연합');

/** 고를 것이 없는 전투 단계는 바로 처리한다. UI는 사용자의 행동 바로 뒤에 불러 같은 되돌리기 한 번에 묶는다.
 * - 방어측 보급 (9.5): 낼 SP도 내부 비축도 없고, AR 유닛을 고를 것도 없으면 '보급 없음'뿐
 * - 공격측·방어측 결과: 옵션이 없고, 손실이 없거나 손실을 입을 유닛이 하나뿐 */
export function autoResolveTrivial(ctx: Ctx, s0: GameState): GameState {
  let s = s0;
  for (let i = 0; i < 4; i++) {
    const p = s.pending;
    if (!p || p.stage === 'done') return s;
    const alive = (ids: string[]) => ids.map((id) => s.units.find((u) => u.id === id)).filter((u) => u && !u.dead);
    if (p.stage === 'defSupply' && p.pre) {
      if (p.pre.defAvailT >= p.pre.defCost || p.pre.defInternal.length || alive(p.defenderIds).length > 1) return s;
      s = Actions.defSupply(ctx, s, false);
      logp(s, '  방어측: 낼 보급이 없어 자동으로 보급 없음 (9.5)');
    } else if (p.stage === 'attacker' || p.stage === 'defender') {
      const r = p.stage === 'attacker' ? p.result.attacker : p.result.defender;
      const n = alive(p.stage === 'attacker' ? p.attackerIds : p.defenderIds).length;
      if (r.option > 0 || (r.loss > 0 && n > 1)) return s;
      s = p.stage === 'attacker' ? Actions.attackerChoice(ctx, s, {}) : Actions.defenderChoice(ctx, s, {});
    } else return s;
  }
  return s;
}

/** 반응 페이즈 (7.0)에 반응측이 할 수 있는 것이 하나도 없는가:
 * 예비 모드 유닛(5.7), 활성 항공기, 지도 위 함선(18.1e), 포병·함포 포격 대상, 적 전투 유닛 2헥스 안의 저장소(12.11a 폭파) */
export function reactionIdle(ctx: Ctx, s: GameState, side: Side): boolean {
  if (s.units.some((u) => u.side === side && onMap(u) && !u.dead && u.mode === 'reserve')) return false;
  if (s.aircraft.some((a) => a.side === side && !a.dead && a.active && !a.flown && a.base && a.arrivesTurn === undefined)) return false;
  if (s.ships.some((x) => x.side === side && !x.dead && x.hex && !x.hex.includes(':') && x.arrivesTurn === undefined)) return false;
  if (B.barrageTargetHexes(s, side).size) return false;
  const enemy = s.units.filter((u) => u.side !== side && onMap(u) && !u.dead && isCombatUnit(u)).map((u) => u.hex!);
  for (const d of s.dumps) {
    const h = d.side === side && d.tokens > 0 && !d.onUnitId ? dumpHex(s, d) : null;
    if (h && ctx.map.hex(h) && enemy.some((e) => hexDistance(e, h) <= 2)) return false;
  }
  return true;
}

/** 다음 단계로. 반응측이 할 것이 없는 반응 페이즈는 넘기고 기록에 한 줄 남긴다 */
export function advanceSkippingIdle(ctx: Ctx, prev: GameState): GameState {
  let s = advanceStep(ctx, prev);
  let logged = false;
  for (let i = 0; i < 3; i++) {
    const st = currentStep(s.pos), side = actingSide(s.pos);
    if ((st.id !== 're.move' && st.id !== 're.barrage') || !side || s.pending || !reactionIdle(ctx, s, side)) break;
    if (!logged) logp(s, `반응 페이즈: ${sideKo(side)}에 반응할 것이 없어 넘김 (예비 모드 유닛·활성 항공기·함선·포격 대상·위협받는 저장소 없음, 7.0)`);
    logged = true;
    s = advanceStep(ctx, s);
  }
  return s;
}
