// 게임 진행: 단계 전환 시 자동 처리, 그리고 모든 행동(액션)의 진입점.
// 모든 액션은 새 상태를 돌려준다(되돌리기·리플레이·네트워크 대전을 쉽게 하려고). 규칙 위반이면 RuleError.

import { coreOn } from './options';
import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import {
  logp, notify, RuleError, unitById, enemyNonCombatAt, dumpHex, hedgehogAt, stackRE,
  type GameRules, type GameState,
  type NoticeStep,
} from './game';
import { enemyZoc, negatedHexes, pathTo, reachable, type ReachNode } from './movement';
import { d6, newRng } from './rng';
import { actingSide, currentStep, nextPos, phasingSide, type TurnPos } from './sequence';
import { ensureFuel, inTraceSupply, supplyCoverage, runSupplyPhase, planSupplyPhase, breakout as doBreakout, fuelHq, fuelFormation, fuelUnitsFrom, needsFuel, type Ctx } from './supply';
import * as C from './combat';
import * as B from './barrage';
import * as A from './air';
import * as L from './logistics';
import * as R from './reinforce';
import { autoAssignSetup, autoStartActive, confirmStartActive, maybeStartAirActivation, scenarioStartRolls } from './setup';
import {
  airFace, currentRE, effectiveMA, face, isCombatUnit, onMap, otherSide,
  type Aircraft, type ModeMarker, type Orientation, type Side, type Unit,
} from './units';

export { RuleError };
export type { GameState };

const clone = <T>(x: T): T => structuredClone(x);

export function describeStep(s: GameState): string {
  const st = currentStep(s.pos);
  const side = phasingSide(s.pos);
  const who = side ? (side === 'axis' ? '추축' : '연합') + ' 턴 · ' : '';
  if (s.over && s.pos.turn > s.lastTurn) return `${s.lastTurn}턴 끝 — 게임 종료`; // 마지막 턴 뒤의 '다음 턴 준비 순서'를 보이지 않음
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
    reservePool: true, skipIdleExploit: true, skipIdleSteps: 2,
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
    u.mpSpent = 0; u.zocHalt = undefined; u.landedMp = undefined; u.transportUsed = undefined; u.moved = false; u.phaseStartHex = u.hex; u.fired = false; u.constructed = false;
    if (u.fuel === 'phase') u.fuel = 'none';
  }
  delete s.hqFuelFrom; // 12.5e: 페이즈마다 한 자리
  for (const a of s.aircraft) a.flown = false;
  for (const sh of s.ships) { sh.firedPhase = false; sh.mpSpent = 0; sh.moveDone = false; }
  s.activeShipId = undefined; s.activeShipIds = undefined;
  for (const p of Object.values(s.ports)) p.usedT = 0;
  for (const b of s.airbases) b.unloadedT = 0;
  for (const d of s.dumps) { d.unloadedThisPhase = false; d.movedBy = undefined; }
  s.barragedHexes = [];
  s.barrageClearedHexes = [];
}

function onEnterStep(s: GameState, ctx: Ctx, prevPhase: string | null): void {
  const tn = (t: number): string => ctx.rules.turnName?.(t) ?? `${t}턴`; // 알림 제목: 타이틀이 날짜를 주면 날짜로
  const st = currentStep(s.pos);
  const ph = phasingSide(s.pos);
  if (st.phase !== prevPhase) { R.absorbBreakdowns(s); resetPhase(s); }
  switch (st.id) {
    case 'weather': {
      if (s.scenario && s.pos.turn > s.scenario.startTurn) {
        const lines = [...(ctx.rules.turnEndEvents?.(s, s.pos.turn - 1) ?? []), ...(ctx.rules.victory?.atTurnEnd?.(s, ctx, s.pos.turn - 1) ?? [])];
        if (lines.length) { for (const l of lines) logp(s, `턴 끝 이벤트 (도착표): ${l}`); notify(s, `${tn(s.pos.turn - 1)} 끝 — 도착표 이벤트`, lines); }
      }
      // 마지막 턴이 끝나 게임이 끝나는 때에는 앞 턴의 끝 이벤트만 — 없는 다음 턴의 날씨·지상 지원 굴림은 하지 않음
      if (s.pos.turn > s.lastTurn) break;
      ctx.rules.onTurnStart?.(s, ctx); R.rollWeather(s, ctx); R.rollGroundSupport(s, ctx); break;
    }
    case 'firstPlayer':
      // Sicily II 6.0 a): 시나리오가 첫 턴의 첫 플레이어를 정한다. 이후는 일반 규칙
      if (s.scenario && s.pos.turn === s.scenario.startTurn) {
        s.pos.firstPlayer = s.scenario.firstPlayer; s.firstPlayerRolls = undefined;
        logp(s, `첫 플레이어: ${s.scenario.firstPlayer === 'axis' ? '추축' : '연합'} (시나리오 지정, 6.0 a)`);
        notify(s, `${tn(s.pos.turn)} 첫 플레이어`, [`${s.scenario.firstPlayer === 'axis' ? '추축' : '연합'} (시나리오가 정함, 6.0 a)`]);
      } else {
        const fx = ctx.rules.fixedFirstPlayer?.(s);
        if (fx) {
          s.pos.firstPlayer = fx.side; s.firstPlayerRolls = undefined;
          logp(s, `첫 플레이어: ${fx.side === 'axis' ? '추축' : '연합'} (${fx.why})`);
          notify(s, `${tn(s.pos.turn)} 첫 플레이어`, [`${fx.side === 'axis' ? '추축' : '연합'} — ${fx.why}`]);
        } else R.rollFirstPlayer(s, ctx);
      }
      break;
    case 'refit': for (const b of s.airbases) b.refitted = false; s.offMapRefitUsed = {}; s.carrierRefitUsed = {}; break;
    case 'reinforcement':
      { const n = ctx.rules.beforeArrivals?.(s, ph!); if (n) notify(s, n.title, n.lines, 'roll', n.steps); }
      R.placeArrivals(s, ctx, ph!, s.supplyArrivals);
      if (s.caches) {
        // 21.10 (변경 노트): 증원 페이즈마다 1d6 ≤ 타이틀 수면 보급 캐시 하나
        const fixed = ctx.rules.supplyCacheArrivals?.(s, ph!) ?? null;
        if (fixed !== null) {
          // 타이틀이 정한 고정 도착 — 굴리지 않음, 0이면 기록도 없음
          if (fixed > 0) { s.caches[ph!] = (s.caches[ph!] ?? 0) + fixed; logp(s, `보급 캐시 ${fixed}개 도착 (고정 증원), 가진 수 ${s.caches[ph!]} (21.10)`); }
        } else {
          const n = ctx.rules.supplyCaches?.(s) ?? 1, r = d6(s.rng);
          if (r <= n) s.caches[ph!] = (s.caches[ph!] ?? 0) + 1;
          logp(s, `보급 캐시 굴림 ${r} (${n} 이하면 받음) → ${r <= n ? '하나 받음' : '없음'}, 가진 수 ${s.caches[ph!]} (21.10)`);
        }
      }
      if (s.scenario?.noRepl || s.scenario?.noReplTurns?.[ph!]?.includes(s.pos.turn)) logp(s, `보충 굴림 없음 (시나리오 특별 규칙${s.scenario?.noRepl ? '' : `: ${s.pos.turn}턴 ${ph === 'axis' ? '추축' : '연합'}`})`);
      else R.rollRepls(s, ctx, ph!);
      break;
    case 'mv.breakout': break;
    case 'mv.move': s.railCapUsed[ph!] = 0; s.seaCapUsed[ph!] = 0; s.ferryUsed = {}; break;
    case 'supply': s.supplyPlan = planSupplyPhase(s, ctx, ph!); break; // 처리는 단계를 나갈 때 (플레이어가 후보를 고른 뒤)
    // 5.7b: '해제됨'은 그 반응·돌파 페이즈 동안만 — 반응 페이즈가 끝나 전투 페이즈로 들어가면 지움 (표시가 남지 않게)
    case 're.move': case 'ex.move': case 'cb.barrage': for (const u of s.units) u.released = false; break;
    case 'cb.combat': case 'ex.combat': s.attackedHexes = []; for (const u of s.units) u.attacked = false; break;
    case 'cleanup': {
      let n = 0;
      const dgOff: string[] = [], exOff: string[] = [];
      for (const u of s.units) {
        if (u.side !== ph) continue;
        // 죽었거나 지도 밖으로 나간 유닛은 목록에 넣지 않음 (QA s8 X4 — 표시만 떼어 둠)
        if (u.mode === 'dg' || u.mode === 'exploit') { if (!u.dead && onMap(u)) { (u.mode === 'dg' ? dgOff : exOff).push(u.name); n++; } u.mode = null; u.exploitAr = undefined; }
        if (u.fuel === 'cleanup') u.fuel = 'none';
        u.hqFuelMarker = false; u.released = false;
      }
      s.fueledFormations[ph!] = [];
      if (s.formationFuelSrc) for (const k of Object.keys(s.formationFuelSrc)) if (k.startsWith(`${ph}|`)) delete s.formationFuelSrc[k];
      const before = s.trainbusting.length;
      s.trainbusting = s.trainbusting.filter((t) => t.bySide === ph); // 비페이즈측이 놓은 마커 제거 (2.3)
      for (const sh of s.ships) if (sh.side === ph) sh.dg = false; // 18.1d
      logp(s, `정리: 혼란·돌파 ${n}개, 연료 마커, 항공 저지 ${before - s.trainbusting.length}개 제거 (2.3)`);
      // 정리 페이즈에서 뗀 것을 알림으로 (기록에만 남으면 무엇이 풀렸는지 놓침) — 뗀 것이 있을 때만
      const shipDg = s.ships.filter((sh) => sh.side === ph && !sh.dead).length;
      const tbOff = before - s.trainbusting.length;
      if (n || tbOff) {
        const few = (xs: string[]) => (xs.length > 6 ? `${xs.slice(0, 6).join(', ')} 외 ${xs.length - 6}` : xs.join(', '));
        const tail = [...(tbOff ? [`상대가 놓은 항공 저지 마커 ${tbOff}개 제거`] : []), `연료 마커·HQ 연료 표시·해제 표시${shipDg ? '·함선 DG' : ''}도 뗌`];
        notify(s, `${ph === 'axis' ? '추축' : '연합'} 정리 페이즈 (2.3)`, [
          ...(dgOff.length ? [`DG 해제 ${dgOff.length}: ${few(dgOff)}`] : []),
          ...(exOff.length ? [`돌파 표시 해제 ${exOff.length}: ${few(exOff)}`] : []),
          ...tail,
        ]);
        // 4.9a: 상대는 어느 유닛인지 모름 — 안개일 때 상대에게는 개수만
        const nt = s.notices![s.notices!.length - 1]!;
        nt.owner = ph!; nt.publicLines = [...(dgOff.length ? [`DG 해제 ${dgOff.length}개`] : []), ...(exOff.length ? [`돌파 표시 해제 ${exOff.length}개`] : []), ...tail];
      }
      break;
    }
  }
  // 1/2턴 시나리오: 마지막 턴의 첫 플레이어 턴이 끝나면 (둘째 플레이어 턴이 시작될 때) 끝
  const halfOver = !!s.scenario?.halfTurn && s.pos.turn === s.lastTurn && s.pos.playerTurn === 2 && s.pos.stepIndex === 0;
  if (!s.over && (halfOver || (s.pos.playerTurn === 0 && s.pos.stepIndex === 0 && s.pos.turn > s.lastTurn))) {
    s.over = true; logp(s, '마지막 턴이 끝났습니다 — 승리 판정: ' + (s.scenario?.victory.join(' / ') ?? '게임 규칙 확인'));
    const v = ctx.rules.victory?.evaluate(s, ctx);
    notify(s, `게임 종료 — ${v?.verdict ?? '승리 조건으로 판정'}`, v ? v.lines : (s.scenario?.victory ?? []), 'warn');
  }
}

/** 첫 단계의 자동 처리 실행 (newGame 직후 한 번) */
/**
 * 불러온 판(예전 저장·온라인으로 받은 판)을 지금 규칙에 맞춤 — 판의 진행은 바꾸지 않음.
 * 18.2: 아직 항모에 안 묶인 탑재기를 묶어 같은 헥스의 항모마다 별개 기지로 (전에는 첫 명령 때 묶여, 그때까지 한 헥스에 섞여 보였음)
 */
export function prepareLoaded(ctx: Ctx, s: GameState): GameState {
  // 이 표시가 생기기 전 저장: 배치가 끝난 판이면 이미 시작한 것으로 (onGameStart를 다시 부르지 않음)
  if (s.started === undefined && !inSetup(s) && s.log.length) s.started = true;
  if (!A.unattachedCarrierPlanes(s)) return s;
  const t = clone(s);
  A.syncCarrierPlanes(ctx, t, t);
  return t;
}

/** 21.6 Convention Tempo (선택 규칙): 시작 때 한 번 — a 지도 위 SP 2배(편제 트럭에 실린 것 제외), b 수송 포인트 2배, c 증원 보급 1.5배 (철도·해상 수송량은 railCapOf·seaCapOf) */
function conventionTempo(s: GameState, ctx: Ctx): void {
  const onMapHex = (h: string | null | undefined) => !!h && !!ctx.map.hex(h);
  let sp = 0, tp = 0, rs = 0;
  for (const d of s.dumps) {
    if (d.unlimited || d.tokens <= 0) continue;
    const carrier = d.onUnitId ? s.units.find((u) => u.id === d.onUnitId) : undefined;
    if (d.onUnitId ? !carrier || carrier.organic || !onMapHex(carrier.hex) : !onMapHex(d.hex)) continue;
    sp += d.tokens; d.tokens *= 2;
  }
  for (const u of s.units) if (u.kind === 'transport' && !u.dead && u.arrivesTurn === undefined && onMapHex(u.hex) && u.points) { tp += u.points; u.points *= 2; }
  for (const a of s.supplyArrivals) { const n = Math.floor(a.tokens * 1.5); rs += n - a.tokens; a.tokens = n; }
  logp(s, `21.6 Convention Tempo: 지도 위 보급 ${sp}T → ${sp * 2}T, 수송 포인트 ${tp} → ${tp * 2}, 증원 보급 +${rs}T, 철도 수송량 2배·해상 수송량 1.5배`);
}

export function beginGame(ctx: Ctx, prev: GameState): GameState {
  actCtx = ctx;
  const s = clone(prev);
  if (s.optionals?.includes('21.6')) conventionTempo(s, ctx);
  if (s.optionals?.includes('21.10')) { const n = ctx.rules.supplyCaches?.(s) ?? 1; s.caches = { axis: n, allied: n }; logp(s, `21.10 Supply Caches: 진영마다 보급 캐시 ${n}개로 시작${ctx.rules.supplyCacheArrivals ? ' — 도착은 게임 규칙대로' : ` — 증원 페이즈마다 1d6 ≤ ${n}이면 하나 더`}`); }
  // 18.2: 시작 배치에서 항모 헥스에 놓인 탑재기를 처음부터 그 항모에 묶음 (같은 헥스의 항모가 여럿이면 항모마다 따로 — 화면도 항모별 기지로)
  if (A.unattachedCarrierPlanes(s)) A.syncCarrierPlanes(ctx, s, s);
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
      `게임 전 배치: ${(s.scenario.setupOrder ?? ['axis', 'allied']).map((x) => (x === 'axis' ? '추축' : '연합')).join(' → ')} 순서로${s.setupGroups && Object.keys(s.setupGroups).length && s.aircraft.some((a) => a.setup) ? ' 지도 아래 칸의 배치 대기 항공기를 기지에 놓고,' : ''} 지상 유닛의 시작 모드(전투·이동·예비·전략 이동)를 정합니다 (규칙서 시나리오 배치 순서)`,
    ]);
    s.notices!.at(-1)!.intro = true;
    s.notices!.unshift(s.notices!.pop()!); // 시나리오 소개가 맨 앞
    // 게임 전 배치: 플레이어가 놓을 것(시작 배치 항공기)이 있으면 시나리오의 배치 순서대로 한 진영씩
    // 지도 위 지상 유닛이 있으면 그 진영도 — 시작 모드(예비 등)를 정함 (13.6b·시나리오 배치: 아무 자발적 모드로)
    if (s.aircraft.some((a) => a.setup && !a.dead) || s.scenario.axisAirActivation || s.units.some((u) => onMap(u) && isCombatUnit(u))) {
      const order = s.scenario.setupOrder ?? ['axis', 'allied'];
      s.setupPhase = { order, idx: 0 };
      skipEmptySetupSides(s);
    }
    scenarioStartRolls(s, ctx);
  }
  if (!inSetup(s)) markStarted(s, ctx); // 게임 전 배치가 없으면 지금 시작
  return s;
}

/** 게임 전 배치(활성 항공 고르기 포함) 중인가 */
export function inSetup(s: GameState): boolean {
  return !!s.setupPhase || (!!s.airActivation && !s.airActivation.done);
}

/** 게임이 시작되는 순간 한 번: GameRules.onGameStart (예: 시작 전선으로 궤간 고정). 배치가 끝날 때 applyCommand가, 배치가 없으면 beginGame이 부름 */
export function markStarted(s: GameState, ctx: Ctx): void {
  if (s.started) return;
  s.started = true;
  for (const l of ctx.rules.onGameStart?.(s, ctx) ?? []) logp(s, l);
}

/** 배치할 것이 없는 진영은 건너뛴다. 모든 진영이 끝나면 활성 항공 굴림(있으면) 뒤 배치 단계 끝 */
function skipEmptySetupSides(s: GameState): void {
  const ph = s.setupPhase;
  if (!ph) return;
  while (ph.idx < ph.order.length && !s.aircraft.some((a) => a.setup && !a.dead && s.setupGroups?.[a.setup]?.side === ph.order[ph.idx]) && !s.units.some((u) => u.side === ph.order[ph.idx] && onMap(u) && isCombatUnit(u))) ph.idx++;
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
export function finishSetupSide(prev: GameState, ctx?: Ctx): GameState {
  const s = clone(prev);
  const ph = s.setupPhase;
  if (!ph || ph.idx >= ph.order.length) throw new RuleError('지금은 배치 차례가 아님');
  const side = ph.order[ph.idx]!;
  { const why = ctx?.rules.setupBlock?.(s, side); if (why) throw new RuleError(why); }
  if (ctx) { const over = setupOverstack(ctx, s, side); if (over.length) throw new RuleError(`쌓기 한도(10 RE, 4.8a)를 넘는 헥스: ${over.map((o) => `${o.hex}(${o.re} RE)`).join(', ')} — 범위 안에서 유닛을 나눠 놓으세요`); }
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
    if (ph.idx < ph.order.length) {
      s = autoAssignSetup(ctx, s, ph.order[ph.idx]);
      if (ctx.rules.autoSetupTitle) { const side = ph.order[ph.idx]!; s = clone(s); ctx.rules.autoSetupTitle(s, side); }
      if (ctx.rules.setupMove) { const side = ph.order[ph.idx]!; s = clone(s); autoSpreadSetup(ctx, s, side); }
      s = finishSetupSide(s, ctx);
    }
    else if (s.airActivation && !s.airActivation.done) s = confirmStartActive(autoStartActive(s));
    else break;
  }
  return s;
}

// ---------------- 게임 전 배치: N헥스 안에 펼치기 (GameRules.setupMove) ----------------

const nowSetupSide = (s: GameState): Side | null => { const ph = s.setupPhase; return ph && ph.idx < ph.order.length ? ph.order[ph.idx]! : null; };

/** 그 유닛이 배치 중 갈 수 있는 헥스 (지금 헥스 포함). 옮길 수 없는 유닛이면 null */
function setupMoveHexes(ctx: Ctx, s: GameState, u: Unit): Set<HexId> | null {
  const r = ctx.rules.setupMove?.(s, u);
  if (!r || !onMap(u) || u.dead) return null;
  const out = new Set<HexId>();
  // 지형과 상관없는 헥스 거리 — 다중 맵 타이틀도 되게 이웃을 따라 센다
  let ring: HexId[] = [r.center]; const seen = new Set<HexId>(ring);
  for (let d = 0; d <= r.radius && ring.length; d++) {
    const next: HexId[] = [];
    for (const h of ring) {
      if (ctx.map.isLand(h) && !ctx.rules.forbiddenHex?.(u.side, h, s) && !s.units.some((x) => x.hex === h && x.side !== u.side && !x.dead)) out.add(h);
      if (d < r.radius) for (const n of ctx.map.neighbors(h)) if (!seen.has(n)) { seen.add(n); next.push(n); }
    }
    ring = next;
  }
  out.add(u.hex!);
  return out;
}

/** 고른 유닛들이 함께 갈 수 있는 헥스 (각자 범위의 교집합). 배치 중이 아니거나 옮길 수 없는 유닛이 끼면 null */
export function setupMoveTargets(ctx: Ctx, s: GameState, ids: string[]): Set<HexId> | null {
  const side = nowSetupSide(s);
  if (!side || !ctx.rules.setupMove || !ids.length) return null;
  let ok: Set<HexId> | null = null;
  for (const id of ids) {
    const u = s.units.find((x) => x.id === id);
    if (!u || u.side !== side) return null;
    const h = setupMoveHexes(ctx, s, u);
    if (!h) return null;
    ok = ok ? new Set([...(ok as Set<HexId>)].filter((x) => h.has(x))) : h;
  }
  return ok;
}

/** 배치 중 고른 유닛을 범위 안의 헥스로 (MP를 쓰지 않음, 움직인 것으로 치지 않음) */
export function setupMoveUnits(ctx: Ctx, prev: GameState, ids: string[], hex: HexId): GameState {
  const t = setupMoveTargets(ctx, prev, ids);
  if (!t) throw new RuleError('지금 배치 범위 안에서 옮길 수 있는 유닛이 아님');
  if (!t.has(hex)) throw new RuleError(`${hex}는 고른 유닛의 배치 범위 밖이거나 들어갈 수 없는 헥스 (육지·적 없음)`);
  const s = clone(prev);
  const us = ids.map((id) => s.units.find((x) => x.id === id)!).filter((u) => u.hex !== hex);
  if (!us.length) return prev;
  const from = us[0]!.hex;
  for (const u of us) { u.hex = hex; u.phaseStartHex = hex; }
  // 실린 보급은 유닛을 따라감 (저장소의 hex는 dumpHex가 onUnitId로 구함)
  logp(s, `[배치] ${us.map((u) => u.name).join(', ')}: ${from} → ${hex} (배치 범위 안)`);
  return s;
}

/** 배치 범위 유닛이 있는 헥스 가운데 쌓기 한도(4.8a)를 넘는 곳 — 시나리오 데이터 그대로인 헥스는 보지 않음 */
export function setupOverstack(ctx: Ctx, s: GameState, side: Side): Array<{ hex: HexId; re: number }> {
  if (!ctx.rules.setupMove) return [];
  const hexes = new Set(s.units.filter((u) => u.side === side && onMap(u) && !u.dead && ctx.rules.setupMove!(s, u)).map((u) => u.hex!));
  return [...hexes].map((hex) => ({ hex, re: stackRE(s, hex, side) })).filter((x) => x.re > 10);
}

/** 자동 배치: 넘치는 헥스의 배치 범위 유닛을 범위 안 덜 찬 헥스로 옮겨 풀기 (가까운 헥스부터, 결정론적) */
function autoSpreadSetup(ctx: Ctx, s: GameState, side: Side): void {
  for (let guard = 0; guard < 200; guard++) {
    const over = setupOverstack(ctx, s, side)[0];
    if (!over) return;
    const movable = s.units.filter((u) => u.hex === over.hex && u.side === side && !u.dead && isCombatUnit(u) && ctx.rules.setupMove!(s, u))
      .sort((a, b) => currentRE(a) - currentRE(b) || a.id.localeCompare(b.id));
    let moved = false;
    for (const u of movable) {
      const cand = [...(setupMoveHexes(ctx, s, u) ?? [])].filter((h) => h !== over.hex && stackRE(s, h, side) + currentRE(u) <= 10)
        .sort((a, b) => hexDistance(over.hex, a) - hexDistance(over.hex, b) || (a < b ? -1 : 1));
      if (!cand.length) continue;
      logp(s, `[자동 배치] ${u.name}: ${over.hex} → ${cand[0]} (쌓기 한도 4.8a)`);
      u.hex = cand[0]!; u.phaseStartHex = cand[0]!; moved = true; break;
    }
    if (!moved) return; // 범위가 모두 찼음 — 배치 완료에서 알림
  }
}

export function advanceStep(ctx: Ctx, prev: GameState): GameState {
  actCtx = ctx;
  const s = clone(prev);
  if (s.pending) throw new RuleError('처리 중인 전투를 먼저 끝내세요');
  if (s.pendingIntercept) throw new RuleError('항공 임무: 방어측의 요격 결정을 먼저 기다리세요 (14.5)');
  if (s.airCombat) throw new RuleError('공중전이 진행 중입니다 — 공중전 창에서 먼저 끝내세요 (14.3)');
  if (s.pendingReturn) throw new RuleError('항공 임무: 돌아갈 기지를 먼저 고르세요 (14.1c)');
  if (s.pendingDisplace) throw new RuleError(`${s.pendingDisplace.from}의 수송 포인트가 이탈할 곳을 먼저 고르세요 (9.14c)`);
  if (s.pendingLoss) throw new RuleError(`${s.pendingLoss.hex} 손실 ${s.pendingLoss.n}스텝을 낼 유닛을 먼저 고르세요 (${LOSS_RULE[s.pendingLoss.kind ?? 'barrage']})`);
  if (s.titleWait) throw new RuleError(s.titleWait.text);
  if (s.supplyToPlace?.length) { const it = s.supplyToPlace[0]!; throw new RuleError(`받은 보급 ${it.tokens % 4 ? `${it.tokens}T` : `${it.tokens / 4} SP`}(${it.why})을 놓을 곳을 먼저 고르세요 — 지도의 초록 헥스 (13.6)`); }
  if (s.setupPhase) throw new RuleError('게임 전 배치를 먼저 끝내세요 (진행 탭 배치 창의 "배치 완료")');
  if (s.airActivation && !s.airActivation.done) throw new RuleError('시작 배치: 활성 추축 항공 유닛을 먼저 고르고 확정하세요 (진행 탭 배치 창)');
  if (s.aircraft.some((a) => a.setup && !a.dead)) throw new RuleError('시작 배치: 배치 대기 중인 항공기의 기지를 먼저 고르세요 (지도 아래 배치 대기 칸)');
  { const why = ctx.rules.blockAdvance?.(s, ctx); if (why) throw new RuleError(why); }
  // 5.7g: 이동 단계가 끝날 때 예비 모드 유닛은 진지와 같은 헥스에 있을 수 없다 (이 단계에 움직이는 진영)
  if (['mv.move', 're.move', 'ex.move'].includes(currentStep(s.pos).id)) {
    const mover = actingSide(s.pos);
    const bad = s.units.filter((u) => u.side === mover && onMap(u) && !u.dead && u.mode === 'reserve' && hedgehogAt(s, u.hex!));
    if (bad.length) throw new RuleError(`예비 모드 유닛은 이동 단계가 끝날 때 진지와 같은 헥스에 있을 수 없음 (5.7g): ${bad.map((u) => `${u.name}(${u.hex})`).join(', ')} — 진지 밖으로 옮기거나 예비를 풀고 넘어가세요`);
    const strat = s.units.filter((u) => u.side === mover && onMap(u) && !u.dead && u.mode === 'strat');
    // 21.12c Strat Column Spacing (선택 규칙): 한 헥스에서 단계를 끝내는 전략 이동 모드 유닛은 3 RE까지 — 다단계 유닛 하나·편제 하나면 예외
    if (coreOn(s, '21.12c')) {
      const byHex = new Map<string, Unit[]>();
      for (const u of strat) (byHex.get(u.hex!) ?? byHex.set(u.hex!, []).get(u.hex!)!).push(u);
      const over = [...byHex].filter(([, us]) => {
        if (us.length === 1 || (us[0]!.formation && us.every((u) => u.formation === us[0]!.formation))) return false;
        return us.reduce((a, u) => a + currentRE(u), 0) > 3;
      });
      if (over.length) throw new RuleError(`전략 이동 모드 유닛은 한 헥스에 3 RE까지 (21.12c): ${over.map(([h, us]) => `${h} ${+us.reduce((a, u) => a + currentRE(u), 0).toFixed(2)} RE`).join(', ')} — 흩어 놓거나 모드를 바꾸고 넘어가세요 (넘치면 소유자가 골라 제거)`);
    }
    // 21.12d Strat Direct Draw (선택 규칙): 전략 이동 모드 유닛은 보급원에서 직접 보급(12.3a)이 닿는 헥스에서 이동을 끝냄 — 사령부 보급·현지 조달은 안 됨
    if (coreOn(s, '21.12d') && strat.length) {
      const cov = supplyCoverage(s, ctx, mover!);
      const far = strat.filter((u) => !cov.sources.has(u.hex!) && !cov.draw.has(u.hex!));
      if (far.length) throw new RuleError(`전략 이동 모드 유닛은 보급원에서 직접 보급이 닿는 헥스에서 끝내야 함 (21.12d): ${far.map((u) => `${u.name}(${u.hex})`).join(', ')} — 사령부 보급으로는 안 됨`);
    }
  }
  finishActive(s);
  const st = currentStep(s.pos);
  if (s.airStrike) throw new RuleError(`항공 임무(${s.airStrike.target})의 판정을 먼저 끝내세요 — 진행 탭`);
  if (s.altRun || s.altQueue?.length) throw new RuleError(`상륙 대기 ${new Set((s.altQueue ?? []).map((q) => q.hex)).size || 1}헥스 — 다음 단계 전에 'ALT 굴리기'로 굴리세요 (18.5f)`);
  if (st.id !== 'reinforcement') {
    const over = L.overstacked(s);
    // 4.8a: 단계·페이즈가 끝날 때 10 RE를 넘으면 소유자가 고른 유닛을 제거 — 고를 때까지 다음 단계로 가지 않음 (이동 중 잠시 넘는 것은 괜찮음)
    // 타이틀이 RE 판독을 믿을 수 있다고 하면(stackingEnforced) 막고, 아니면 경고만 (카운터 크기 판독이 불확실한 타이틀)
    const txt = over.map((o) => `${o.hex} ${o.side === 'allied' ? '연합' : '추축'} ${+o.re.toFixed(2)} RE`).join(', ');
    if (over.length && ctx.rules.stackingEnforced) throw new RuleError(`스택 초과 (10 RE, 4.8a): ${txt} — 단계를 끝내기 전에 소유자가 그 헥스에서 제거할 유닛을 고르세요 (유닛 칸의 '제거', 또는 옮길 수 있으면 옮기기)`);
    if (over.length) logp(s, `⚠ 스택 초과 (10 RE, 4.8a): ${txt} — 소유자가 유닛을 제거해야 함`);
  }
  if (st.id === 'supply' && s.supplyRan !== `${s.pos.turn}.${s.pos.playerTurn}`) {
    const plan = s.supplyPlan;
    runSupplyPhase(s, ctx, plan?.side ?? phasingSide(s.pos)!, new Set(plan?.skip ?? []));
    s.supplyPlan = undefined;
    // 12.8b: 보급 부족 손실을 소유자가 고를 것이 남으면 보급 페이즈에 머묾 — 다 고른 뒤 '다음 단계'로 (보급 페이즈를 다시 돌리지 않음, QA s8 X10)
    s.supplyRan = `${s.pos.turn}.${s.pos.playerTurn}`;
    if (s.pendingLoss) return s;
  }
  if (st.id === 'reinforcement' && ctx.rules.replsExpireEndOfPhase) {
    const side = phasingSide(s.pos)!;
    const groups = ctx.rules.replGroupOf ? ctx.rules.replGroups[side] : [];
    const pools = [s.repls[side], ...groups.map((g) => s.replsGroup?.[g]).filter((x): x is NonNullable<typeof x> => !!x)];
    const unused = pools.reduce((a, p) => ({ pax: a.pax + p.pax, eq: a.eq + p.eq, air: a.air + p.air, choice: a.choice + p.choice }), { pax: 0, eq: 0, air: 0, choice: 0 });
    if (unused.pax || unused.eq || unused.air || unused.choice) logp(s, `쓰지 않은 보충 소멸 (저장 불가): ${[["Pax", unused.pax], ["Eq", unused.eq], ["Air", unused.air], ["선택", unused.choice]].filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ')}`);
    s.repls[side] = { pax: 0, eq: 0, air: 0, choice: 0 };
    for (const g of groups) if (s.replsGroup?.[g]) s.replsGroup[g] = { pax: 0, eq: 0, air: 0, choice: 0 };
    // 보충 카운터도 이 페이즈가 끝나면 사라짐 (저장 불가)
    const left = s.units.filter((u) => u.side === side && u.kind === 'repl' && !u.dead);
    if (left.length) { const ids = new Set(left.map((u) => u.id)); s.units = s.units.filter((u) => !ids.has(u.id)); logp(s, `쓰지 않은 보충 카운터 ${left.length}개 소멸 (저장 불가)`); }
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

const LOSS_RULE = { barrage: '10.0a', attrition: '12.8b', retreat: '9.12e' } as const;

/** 4.5b 무효화 기록의 페이즈 키 */
function negKey(s: GameState): string { return `${s.pos.turn}.${s.pos.playerTurn}.${currentStep(s.pos).phase}`; }
/** 4.5b: 이 유닛들이 이 헥스를 떠나면 무효화에 쓴 헥스에 MP를 쓰지 않은 아군 전투 유닛이 하나도 남지 않는가 */
export function negLeaveBlock(s: GameState, ids: string[]): string | null {
  if (s.negUsed?.key !== negKey(s)) return null;
  const moving = new Set(ids);
  for (const h of s.negUsed.hexes) {
    const here = s.units.filter((n) => n.hex === h && onMap(n) && isCombatUnit(n) && !n.dead);
    const leaving = here.filter((n) => moving.has(n.id));
    if (!leaving.length) continue;
    const stay = here.filter((n) => !moving.has(n.id) && n.side === leaving[0]!.side && !n.mpSpent && !n.moved);
    if (!stay.length) return `${h}: 이번 페이즈에 적 ZOC 무효화에 쓴 헥스 — MP를 쓰지 않은 아군 전투 유닛이 하나는 남아야 함 (4.5b). 다른 유닛은 나가도 됨`;
  }
  return null;
}

export function canMove(s: GameState, u: Unit, o: { overrun?: boolean } = {}): { ok: boolean; reason?: string } {
  if (s.pending) return { ok: false, reason: '전투 처리 중' };
  if (s.pendingIntercept) return { ok: false, reason: '요격 결정 대기 중' };
  if (s.airCombat) return { ok: false, reason: '공중전 중' };
  if (s.pendingReturn) return { ok: false, reason: '귀환 기지 고르기 중' };
  if (s.titleWait) return { ok: false, reason: s.titleWait.text };
  const ctx = moveContext(s);
  if (!ctx) return { ok: false, reason: '지상 이동 단계가 아님' };
  if (u.side !== ctx.side) return { ok: false, reason: '이 단계에 움직일 수 없는 진영 (6.3a)' };
  if (!onMap(u)) return { ok: false, reason: '지도 위에 없음' };
  if (u.moved) return { ok: false, reason: '이미 이동을 마침 (6.1g)' };
  if (u.zocHalt && !o.overrun) return { ok: false, reason: '트럭 이동으로 적 ZOC에 들어와 이동 끝 — 이 헥스에서 오버런만 할 수 있음 (4.5a A)' };
  { const nb = isCombatUnit(u) && !u.mpSpent ? negLeaveBlock(s, [u.id]) : null; if (nb) return { ok: false, reason: nb }; }
  if (u.landedMp !== undefined && (s.altRun || (s.altQueue ?? []).some((q) => q.side === u.side))) return { ok: false, reason: '상륙 후 이동은 이번 페이즈의 ALT 굴림이 모두 끝난 뒤 (18.5f D)' };
  if (u.kind === 'extender') return { ok: false, reason: '확장기지은 이동 불가 (12.7)' };
  if (effectiveMA(u, ctx.phase) <= 0) {
    if (ctx.phase !== 'movement') return { ok: false, reason: '해제된 예비·돌파 모드만 이동 가능 (7.0a, 11.0)' };
    return { ok: false, reason: '이동력 0' };
  }
  return { ok: true };
}

/** 이 묶음의 지상 이동에서 못 들어가는 헥스: 진영 공통(forbiddenHex) + 유닛별(unitForbiddenHex — 묶음의 누구라도 못 가면 못 간다) */
export function moveForbidden(ctx: Ctx, s: GameState, units: Unit[]): ((side: Side, hex: HexId, st?: GameState) => boolean) | undefined {
  const base = ctx.rules.forbiddenHex, per = ctx.rules.unitForbiddenHex;
  if (!per) return base;
  return (side, hex, st) => !!base?.(side, hex, st) || units.some((u) => per(st ?? s, u, hex));
}

export function reachFor(ctx: Ctx, s: GameState, unitIds: string[]): Map<HexId, ReachNode> {
  const mc = moveContext(s);
  const units = unitIds.map((id) => s.units.find((u) => u.id === id)).filter(Boolean) as Unit[];
  if (!mc || !units.length || units.some((u) => !canMove(s, u).ok)) return new Map();
  return reachable(s, ctx.map, units, mc.phase, moveForbidden(ctx, s, units));
}

export function moveUnits(ctx: Ctx, prev: GameState, unitIds: string[], to: HexId): GameState {
  const s = clone(prev);
  const units = unitIds.map((id) => unitById(s, id));
  for (const u of units) { const c = canMove(s, u); if (!c.ok) throw new RuleError(`${u.name}: ${c.reason}`); }
  { const nb = negLeaveBlock(s, units.filter((u) => isCombatUnit(u) && !u.mpSpent).map((u) => u.id)); if (nb) throw new RuleError(nb); }
  // 6.1f: 함께 움직이는 묶음은 한 헥스에서 출발 — 서로 다른 헥스의 유닛을 한 번에 보내면 '갈 수 없는 헥스' 대신 이유를
  if (new Set(units.map((u) => u.hex)).size > 1) throw new RuleError(`고른 유닛이 서로 다른 헥스에 있음 (${[...new Set(units.map((u) => u.hex))].join(', ')}) — 한 스택씩 옮기세요 (6.1f)`);
  if (s.activeIds.length && !unitIds.every((id) => s.activeIds.includes(id))) finishActive(s);
  const mc = moveContext(s)!;
  const reach = reachable(s, ctx.map, units, mc.phase, moveForbidden(ctx, s, units));
  const node = reach.get(to);
  if (!node || to === units[0]!.hex) throw new RuleError('갈 수 없는 헥스');
  // 연료 (12.5a)
  for (const u of units) if (needsFuel(u)) { const n = ensureFuel(s, ctx, u); if (n) logp(s, n); }
  const path = pathTo(reach, to);
  const from = units[0]!.hex;
  // 9.14: 적 비전투 유닛·저장소·항공 기지·항구 헥스에 들어가도 이동은 이어짐 (추가 MP 없음) — 경로 계산만 거기서 끊김
  const halt = node.stop && node.why !== 'capture';
  for (const u of units) {
    const own = reachable(s, ctx.map, [u], mc.phase, moveForbidden(ctx, s, [u])).get(to);
    u.hex = to;
    u.mpSpent = own?.spent ?? node.spent;
    // 4.5a A: 트럭 MP로 적 ZOC에 들어오면 이동을 끝내거나 오버런 — 오버런할 수 있게 '이동 끝'은 다른 유닛이 움직이거나 페이즈가 끝날 때
    if (halt && node.why === 'zoc') u.zocHalt = true;
    else if (halt) u.moved = true;
  }
  // 5.8b Strat는 일반 보급 가능한 헥스에서 끝나야 함
  for (const u of units) if (u.mode === 'strat' && !inTraceSupply(s, ctx, u)) throw new RuleError(`${u.name}: 전략 이동 모드는 일반 보급 가능한 헥스에서 끝나야 함 (5.8b)`);
  for (const h of path.slice(1)) if (units.some(isCombatUnit)) s.control[h] = units[0]!.side; // 13.3h
  // 4.5b: 트럭 이동으로 무효화된 적 ZOC를 지났으면, 그 헥스에서 무효화한 아군 전투 유닛은 이번 페이즈에 더는 MP를 쓸 수 없음
  if (units.some((u) => face(u).mobility === 'truck')) {
    const zoc = enemyZoc(s, ctx.map, units[0]!.side);
    const ids = new Set(unitIds);
    // 헥스를 '무효화에 쓰임'으로 기록 — 그 헥스의 아군 전투 유닛 중 마지막 하나(MP를 쓰지 않은)만 남아 있으면 됨. 나머지는 나가도 됨 (사용자 판정, QA s8 X12)
    const used: HexId[] = [];
    for (const h of path.slice(1)) {
      if (!zoc.has(h)) continue;
      if (s.units.some((n) => n.hex === h && n.side === units[0]!.side && !ids.has(n.id) && onMap(n) && isCombatUnit(n))) used.push(h);
    }
    if (used.length) {
      const key = negKey(s);
      if (s.negUsed?.key !== key) s.negUsed = { key, hexes: [] };
      for (const h of used) if (!s.negUsed.hexes.includes(h)) s.negUsed.hexes.push(h);
      logp(s, `  적 ZOC 무효화 (4.5b): ${used.join(', ')} — 이번 페이즈 동안 그 헥스에 MP를 쓰지 않은 아군 전투 유닛이 하나는 남아야 함`);
    }
  }
  s.activeIds = halt && node.why !== 'zoc' ? [] : unitIds;
  const why = node.why === 'zoc' ? ' — 적 ZOC 진입으로 정지 (4.5a A — 여기서 오버런만 할 수 있음)' : node.why === 'minimum' ? ' — 최소 1헥스 이동 (6.1c)' : node.why === 'all' ? " — 'All' 지형" : '';
  logp(s, `${units.map((u) => u.name).join(', ')}: ${from} → ${to} (${path.length - 1}헥스, MP ${node.spent})${why}`);
  // 게임 규칙: 지상 이동으로 지나간 헥스 (예: 13.3f B 철도 공병의 궤간 전환)
  for (const l of ctx.rules.afterMove?.(s, ctx, { side: units[0]!.side, unitIds, path, kind: 'ground', phase: mc.phase }) ?? []) logp(s, l);
  // 5.7g: 예비 모드 유닛은 이동 단계가 끝날 때 진지 헥스에 있을 수 없다 — 이동력을 다 써서 진지 헥스에 들어가면 빠져나올 수도 모드를 바꿀 수도 없어
  // 그 단계를 끝낼 수 없게 되므로 미리 막음 (지나가거나, MP가 남아 다시 나갈 수 있으면 됨)
  if (hedgehogAt(s, to)?.side === units[0]!.side) {
    const stuck = units.filter((u) => u.mode === 'reserve' && effectiveMA(u, mc.phase) - (Number.isFinite(u.mpSpent) ? u.mpSpent : Infinity) <= 0);
    if (stuck.length) throw new RuleError(`예비 모드 유닛은 이동 단계가 끝날 때 진지 헥스에 있을 수 없음 (5.7g) — ${stuck.map((u) => u.name).join(', ')}은 여기서 이동력이 남지 않아 다시 나갈 수 없음`);
  }
  if (enemyNonCombatAt(s, ctx.map, to, units[0]!.side)) C.specializedCombat(s, ctx, to, units[0]!.side, false);
  return s;
}

export function endMove(prev: GameState): GameState {
  const s = clone(prev);
  finishActive(s);
  return s;
}

/** 5.4a: 예비 마커 하나가 한 스택의 예비 유닛을 모두 덮음 — 쓰는 중인 마커 = 예비 유닛이 있는 헥스 수 */
export function reserveHexCount(s: GameState, side: Side): number {
  return new Set(s.units.filter((u) => u.side === side && !u.dead && u.hex && u.mode === 'reserve').map((u) => u.hex!)).size;
}

/** 남은 예비 마커 (5.7). 제한 없으면 undefined. 전투 결과(5.7d)·혼란·제거로 예비가 풀리면 저절로 돌아옴 */
export function reserveMarkersFree(s: GameState, side: Side): number | undefined {
  const t = s.reserveMarkers?.[side];
  if (t === undefined) return undefined;
  return s.reservePool ? t - reserveHexCount(s, side) : t;
}

/** 옛 저장(남은 수)을 전체 수로 */
function ensureReservePool(s: GameState): void {
  if (s.reservePool) return;
  s.reservePool = true;
  if (s.reserveMarkers) for (const sd of ['axis', 'allied'] as const) if (s.reserveMarkers[sd] !== undefined) s.reserveMarkers[sd] = s.reserveMarkers[sd]! + reserveHexCount(s, sd);
}

/** 자발적 모드 변경 (5.3, 5.4): 이동 페이즈에서 움직이기 전에만 */
export function changeMode(ctx: Ctx, prev: GameState, unitId: string, orientation: Orientation, mode: ModeMarker): GameState {
  const s = clone(prev);
  const u = unitById(s, unitId);
  const st = currentStep(s.pos);
  // 게임 전 배치: 배치하는 진영은 자기 지상 유닛을 아무 자발적 모드로 둘 수 있음 (예비 마커·적 ZOC 제한은 그대로)
  const setup = !!s.setupPhase && s.setupPhase.idx < s.setupPhase.order.length;
  if (setup) {
    if (u.side !== setupSide(s)) throw new RuleError('지금 배치하는 진영의 유닛만');
    if (!onMap(u) || !isCombatUnit(u) && !(u.kind === 'transport' && u.organic)) throw new RuleError('지도 위 지상 유닛만');
  }
  { const why = orientation !== u.orientation ? ctx.rules.orientBlocked?.(s, u, orientation) : null; if (why) throw new RuleError(why); } // 타이틀 규칙 (예: Case Blue 1.12h 도라)
  if (!setup) {
    if (st.groundMove !== 'movement') throw new RuleError('자발적 모드 변경은 이동 페이즈에만 (5.4)');
    if (u.side !== phasingSide(s.pos)) throw new RuleError('페이즈측 유닛만 (5.4)');
  }
  // 18.5c·h: ALT로 막 상륙해 아직 상륙 후 이동을 시작하지 않은 유닛은 전투·이동 모드 사이에서 고를 수 있음 (남은 이동력은 새 MA의 1/2)
  const landed = u.landedMp !== undefined && u.mpSpent === u.landedMp && !u.moved;
  if (!setup && !landed && (u.mpSpent > 0 || u.moved)) throw new RuleError('움직이기 시작할 때만 바꿀 수 있음 (5.4)');
  if (landed && mode !== null && u.mode !== 'dg') throw new RuleError('상륙한 유닛은 전투 모드나 이동 모드로만 (18.5c)');
  const relanded = () => { if (landed) { u.mpSpent = effectiveMA(u, 'movement') / 2; u.landedMp = u.mpSpent; } };
  if (u.kind === 'transport' || u.kind === 'extender') {
    if (!(u.organic && mode === 'reserve')) throw new RuleError('수송 유닛는 항상 이동 모드 (13.2d)');
  }
  if (orientation === 'combat' && !u.faces.combat) throw new RuleError('전투 모드 면이 없는 유닛 (5.5c, 5.6b)');
  if (u.mode === 'dg') { u.orientation = orientation; relanded(); logp(s, `${u.name}: 혼란 모드 유지, ${orientation === 'combat' ? '전투 모드면' : '이동 모드면'}으로 뒤집음`); return s; }
  if (mode === 'dg' || mode === 'exploit') throw new RuleError('비자발적 모드는 고를 수 없음 (5.3)');
  if (u.mode === 'exploit') throw new RuleError('돌파 마커는 정리 페이즈에만 제거 (5.4)');
  const inZoc = enemyZoc(s, ctx.map, u.side).has(u.hex!);
  if (mode === 'reserve' && inZoc) throw new RuleError('적 ZOC 안에서는 예비 모드 불가 (5.7c)');
  // 5.7g·16.0f: 예비 모드 유닛은 진지 헥스에서 페이즈를 끝낼 수 없다 — 게임 전 배치에서는 움직여 빠질 기회가 없으므로 바로 막음
  // (게임 중에는 이동 단계 끝에 검사 — 예비로 바꾼 뒤 진지 밖으로 움직일 수 있음)
  if (setup && mode === 'reserve' && hedgehogAt(s, u.hex!)) throw new RuleError('진지가 있는 헥스에서는 예비 모드로 시작할 수 없음 (5.7g, 16.0f)');
  // 5.7: 예비 마커 하나가 한 스택(헥스)을 덮는다. 그 헥스에 아직 마커가 없으면 하나 쓴다 (돌려받기는 헥스 수로 저절로)
  ensureReservePool(s);
  const free = reserveMarkersFree(s, u.side);
  const hexHasReserve = (h: HexId | null) => !!h && s.units.some((x) => x.side === u.side && x.hex === h && x.mode === 'reserve' && x.id !== u.id);
  if (mode === 'reserve' && u.mode !== 'reserve' && free !== undefined && !hexHasReserve(u.hex) && free <= 0) throw new RuleError('남은 예비 마커가 없음 (5.7, 시나리오 Reserve Markers)');
  if (mode === 'strat') {
    if (ctx.rules.noStratMode?.includes(u.side)) throw new RuleError('이 진영은 전략 이동 모드를 쓸 수 없음 (Sicily II 2.5)');
    if (inZoc) throw new RuleError('적 ZOC 안에서는 전략 이동 모드 불가 (5.8a)');
    if (orientation !== 'move') throw new RuleError('전략 이동 모드는 Move 면이어야 함 (5.8)');
    if (u.kind === 'transport') throw new RuleError('수송은 전략 이동 모드 불가 (5.8c)');
  }
  u.orientation = orientation;
  u.mode = mode;
  relanded();
  logp(s, `${setup ? '[시작 모드] ' : ''}${u.name}: ${({ reserve: '예비 모드', strat: '전략 이동 모드' } as Record<string, string>)[mode ?? ''] ?? (orientation === 'combat' ? '전투 모드' : '이동 모드')}${mode === 'reserve' ? (orientation === 'combat' ? ' (전투 모드면)' : ' (이동 모드면)') : ''}로 ${setup ? '배치' : '변경'} (${setup ? '게임 전 배치' : landed ? '18.5c 상륙 직후 — 남은 이동력은 새 MA의 1/2' : '5.4'})`);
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
  // 그 스택에 예비 유닛이 더 없으면 마커가 돌아옴 (5.7) — 헥스 수로 셈
  if (!s.reservePool && s.reserveMarkers && s.reserveMarkers[u.side] !== undefined && !s.units.some((x) => x.side === u.side && x.hex === u.hex && x.mode === 'reserve')) s.reserveMarkers[u.side] = s.reserveMarkers[u.side]! + 1;
  return s;
}

export function eliminateUnit(prev: GameState, unitId: string): GameState {
  const s = clone(prev);
  const u = unitById(s, unitId);
  if (u.side !== actingSide(s.pos) && u.side !== phasingSide(s.pos)) throw new RuleError('자기 유닛만');
  u.dead = true; u.hex = null; u.selfLost = true; // 13.5e: 스스로 없앤 트럭은 재건 불가
  // 실린 보급은 같이 사라진다 (전투 손실과 같음, supply.ts applyStepLosses) — 전에는 없는 트럭에 남아 셈이 어긋났음
  const lost = s.dumps.filter((d) => d.onUnitId === u.id && d.tokens > 0).reduce((a, d) => a + d.tokens, 0);
  for (const d of s.dumps) if (d.onUnitId === u.id) d.tokens = 0;
  logp(s, `${u.name}: 소유자가 제거 (4.8a)${lost ? ` — 실린 보급 ${lost}T도 잃음` : ''}`);
  return s;
}

// ---------------- 그 밖의 모든 액션: 복제 → 실행 ----------------

function act(prev: GameState, f: (s: GameState) => void, duringIntercept = false): GameState {
  // 14.5: 방어측 요격 결정을 기다리는 동안에는 다른 행동을 막는다
  if (prev.pendingIntercept && !duringIntercept) throw new RuleError('항공 임무: 방어측의 요격 결정을 먼저 기다리세요 (14.5)');
  if (prev.airCombat && !duringIntercept) throw new RuleError('공중전이 진행 중입니다 — 공중전 창에서 먼저 끝내세요 (14.3)');
  if (prev.pendingReturn && !duringIntercept) throw new RuleError('항공 임무: 돌아갈 기지를 먼저 고르세요 (14.1c)');
  // 타이틀 규칙의 결정 대기: 타이틀 명령(titleCmd)만 통과 — 타이틀이 자기 명령을 검증한다
  if (prev.titleWait && !duringIntercept) throw new RuleError(prev.titleWait.text);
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
    notify(s, `${sh.name} 복귀 예정 (3.2c C)`, [`주사위 ${d} → ${sh.arrivesTurn}턴에 Floating Forces 박스로 증원`], 'roll', [{ place: `${sh.name} (제거됨)`, dice: [d], result: `${sh.arrivesTurn}턴 복귀`, severity: 1 }], true);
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


/** 보급 페이즈: 이 유닛에 SP를 쓸지 켜고 끔 */
export function toggleSupplySkip(prev: GameState, unitId: string): GameState {
  const s = clone(prev);
  if (!s.supplyPlan) throw new RuleError('보급 페이즈가 아님');
  const sk = s.supplyPlan.skip;
  s.supplyPlan.skip = sk.includes(unitId) ? sk.filter((x) => x !== unitId) : [...sk, unitId];
  return s;
}

/** 보급 페이즈: 이 유닛이 SP를 먼저 낼 저장소 (null = 엔진 추천 순서) */
export function setSupplySrc(prev: GameState, unitId: string, dumpId: string | null): GameState {
  const s = clone(prev);
  const p = s.supplyPlan;
  if (!p) throw new RuleError('보급 페이즈가 아님');
  if (dumpId && !s.dumps.some((d) => d.id === dumpId && d.side === p.side)) throw new RuleError('없는 저장소');
  const m = { ...(p.src ?? {}) };
  if (dumpId) m[unitId] = dumpId; else delete m[unitId];
  p.src = m;
  return s;
}

/** 보급 페이즈: 이 사령부의 Forage(21.10b, 보급 캐시 하나)를 켜고 끔 */
export function toggleForage(prev: GameState, hqId: string): GameState {
  const s = clone(prev);
  const p = s.supplyPlan;
  if (!p?.forageCand?.includes(hqId)) throw new RuleError('Forage를 쓸 수 있는 사령부가 아님 (21.10b)');
  const f = p.forage ?? [];
  if (!f.includes(hqId) && f.length >= (s.caches?.[p.side] ?? 0)) throw new RuleError(`보급 캐시가 ${s.caches?.[p.side] ?? 0}개뿐 (21.10)`);
  p.forage = f.includes(hqId) ? f.filter((x) => x !== hqId) : [...f, hqId];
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

/** 박스 → 지도: 수송 없이 오가는 규칙은 타이틀이 정한다 (GameRules.boxes). 없으면 박스와 지도 사이는 항공·해상 수송으로만 */
export function boxToMap(ctx: Ctx, prev: GameState, unitIds: string[], shipIds: string[], hex: HexId): GameState {
  if (!ctx.rules.boxes) throw new RuleError('오프맵 박스와 지도 사이는 항공·해상 수송으로만');
  return act(prev, (s) => ctx.rules.boxes!.exit(s, ctx, unitIds, shipIds, hex));
}

/** 지도 → 박스 (GameRules.boxes.enter) */
export function mapToBox(ctx: Ctx, prev: GameState, unitIds: string[], shipIds: string[], box: string): GameState {
  if (!ctx.rules.boxes?.entryBoxes.includes(box)) throw new RuleError('그 박스로는 수송으로만 갈 수 있음');
  return act(prev, (s) => ctx.rules.boxes!.enter(s, ctx, unitIds, shipIds, box));
}

export const Actions = {
  // 전투
  attack: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, o: Parameters<typeof C.declareAttack>[4] = {}) => act(p, (s) => { finishActive(s); C.declareAttack(s, ctx, ids, hex, o); }),
  attackEmpty: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, plan?: Parameters<typeof C.attackEmpty>[4]) => act(p, (s) => { finishActive(s); C.attackEmpty(s, ctx, ids, hex, plan); }),
  beach: (ctx: Ctx, p: GameState, lcId: string, hex: HexId, o: Parameters<typeof C.beachAssault>[4] = {}) => act(p, (s) => { finishActive(s); C.beachAssault(s, ctx, lcId, hex, o); }),
  /** 타이틀 전용 명령 (GameRules.titleCommand) */
  titleCmd: (ctx: Ctx, p: GameState, id: string, ...args: Array<string | number>) => {
    if (!ctx.rules.titleCommand) throw new RuleError('이 타이틀에는 그 행동이 없음');
    return act(p, (s) => ctx.rules.titleCommand!(s, ctx, id, args), true);
  },
  defSupply: (ctx: Ctx, p: GameState, pay: boolean, arDefender?: string, plan?: Record<string, number>, defTerrain?: string, stepwise?: boolean) => act(p, (s) => C.defenderSupplyChoice(s, ctx, pay, arDefender, plan, defTerrain, !!stepwise)),
  /** 기습 굴림 (9.8) — 한 단계씩 진행하는 전투 */
  rollSurprise: (_ctx: Ctx, p: GameState) => act(p, (s) => C.rollSurprise(s)),
  /** 전투 굴림 (9.9) */
  rollCombat: (_ctx: Ctx, p: GameState) => act(p, (s) => C.rollCombat(s)),
  /** 9.14c 수송 포인트 이탈 위치 (소유자) */
  chooseDisplace: (_ctx: Ctx, p: GameState, hex: HexId) => act(p, (s) => C.chooseDisplace(s, hex), true),
  /** 받은 보충 하나를 카운터로 (13.5, 21.7) */
  placeRepl: (ctx: Ctx, p: GameState, kind: R.ReplKind, hex: HexId, group?: string) => act(p, (s) => R.placeRepl(s, ctx, kind, hex, group)),
  /** 받은 보급을 고른 헥스에 (13.6) — tokens 생략 = 남은 것 전부 */
  placeArrivedSupply: (ctx: Ctx, p: GameState, id: string, hex: HexId, tokens?: number) => act(p, (s) => R.placeArrivedSupply(s, id, hex, tokens, ctx)),
  /** 포격 손실 고르기 (10.0a, 목표 쪽) */
  chooseLoss: (_ctx: Ctx, p: GameState, ids: string[]) => act(p, (s) => B.chooseBarrageLoss(s, ids), true),
  /** 결과 적용 한 단계 (손실 → 옵션 → 후퇴) */
  resultStep: (ctx: Ctx, p: GameState, a: C.ResultAct) => act(p, (s) => C.resultStep(s, ctx, a)),
  /** 21.1 정찰: 이동 단계에 인접 적 헥스 */
  recon: (ctx: Ctx, p: GameState, id: string, hex: HexId) => act(p, (s) => {
    const mc = moveContext(s); if (!mc) throw new RuleError('정찰은 유닛이 움직이는 단계에만 (21.1)');
    const c = canMove(s, unitById(s, id)); if (!c.ok) throw new RuleError(c.reason);
    if (s.activeIds.length && !s.activeIds.includes(id)) finishActive(s);
    C.recon(s, ctx, id, hex, mc.phase);
  }),
  overrun: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, askDefender = false, plan?: Record<string, number>, arAttacker?: string) => act(p, (s) => {
    const mc = moveContext(s); if (!mc) throw new RuleError('오버런은 이동 단계에만 (9.1a)');
    for (const id of ids) { const c = canMove(s, unitById(s, id), { overrun: true }); if (!c.ok) throw new RuleError(c.reason); }
    if (s.activeIds.length && !ids.every((id) => s.activeIds.includes(id))) finishActive(s);
    C.overrun(s, ctx, ids, hex, mc.phase, askDefender, plan, arAttacker);
    // 전투 없이 끝난 오버런 (예: 방어 유닛이 모두 항복 — Sicily II 2.6b): 적 ZOC가 없어졌으면 다시 움직일 수 있음 (4.5a A)
    if (!s.pending) {
      const zoc = enemyZoc(s, ctx.map, unitById(s, ids[0]!).side), neg = negatedHexes(s, unitById(s, ids[0]!).side, new Set(ids));
      for (const id of ids) { const u = unitById(s, id); if (u.zocHalt && (!u.hex || !zoc.has(u.hex) || neg.has(u.hex))) u.zocHalt = undefined; }
    }
  }),
  attackerChoice: (ctx: Ctx, p: GameState, ch: C.SideChoice) => act(p, (s) => C.attackerChoice(s, ctx, ch)),
  defenderChoice: (ctx: Ctx, p: GameState, ch: C.SideChoice) => act(p, (s) => C.defenderChoice(s, ctx, ch)),
  advance: (ctx: Ctx, p: GameState, ids: string[]) => act(p, (s) => C.advanceAfterCombat(s, ctx, ids)),
  // 포격
  artillery: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, target: 'units' | B.FacilityTarget = 'units', plan?: Record<string, number>, shells = 0, partial?: number) => act(p, (s) => B.artilleryBarrage(s, ctx, ids, hex, target, plan, shells, partial)),
  naval: (ctx: Ctx, p: GameState, ids: string[], hex: HexId, target: Parameters<typeof B.navalBarrage>[4]) => act(p, (s) => B.navalBarrage(s, ctx, ids, hex, target)),
  // 항공
  refit: (ctx: Ctx, p: GameState, base: string, ids: string[], plan?: Record<string, number>) => act(p, (s) => A.refit(s, ctx, base, ids, plan)),
  mission: (ctx: Ctx, p: GameState, o: A.MissionOpts) => act(p, (s) => A.flyMission(s, ctx, o)),
  // 단계별 항공 임무 (A2·A3·A4): 대공 굴림 → 포격 굴림 / 공수 짐 하나씩
  strikeFlak: (ctx: Ctx, p: GameState) => act(p, (s) => A.strikeFlak(s, ctx)),
  strikeRoll: (ctx: Ctx, p: GameState) => act(p, (s) => A.strikeRoll(s, ctx)),
  strikeDrop: (ctx: Ctx, p: GameState) => act(p, (s) => A.strikeDrop(s, ctx)),
  /** 방어측 요격 결정 (14.5): 전투기 id, null = 요격 안 함 */
  chooseIntercept: (ctx: Ctx, p: GameState, fighterId: string | null) => act(p, (s) => A.chooseIntercept(s, ctx, fighterId), true),
  /** 방어측 자발적 이탈 (14.3d A): 남아 싸울 기지 항공기 */
  chooseBaseDefense: (ctx: Ctx, p: GameState, keepIds: string[]) => act(p, (s) => A.chooseBaseDefense(s, ctx, keepIds), true),
  chooseMissionAbort: (ctx: Ctx, p: GameState, keepIds: string[]) => act(p, (s) => A.chooseMissionAbort(s, ctx, keepIds), true),
  /** 공중전 (14.3e): 이번 라운드에 나설 기체 고르기 */
  airPick: (ctx: Ctx, p: GameState, aircraftId: string) => act(p, (s) => A.airCombatPick(s, ctx, aircraftId), true),
  /** 공중전: 이 진영의 남은 고르기를 자동으로 */
  airAuto: (ctx: Ctx, p: GameState, side: Side) => act(p, (s) => A.airCombatAuto(s, ctx, side), true),
  /** 귀환 기지 고르기 (14.1c) */
  chooseReturn: (ctx: Ctx, p: GameState, choices: Record<string, string>) => act(p, (s) => A.chooseReturn(s, ctx, choices), true),
  planDrop: (p: GameState, unitId: string, hex: HexId, turn: number) => act(p, (s) => A.planDrop(s, unitId, hex, turn, actCtx?.rules)),
  changeDropPlan: (p: GameState, unitId: string, how: 'delay' | 'cancel') => act(p, (s) => A.changeDropPlan(s, unitId, how)),
  // 보급
  fuelHq: (ctx: Ctx, p: GameState, hqId: string) => act(p, (s) => logp(s, fuelHq(s, ctx, unitById(s, hqId)))),
  fuelUnits: (ctx: Ctx, p: GameState, ids: string[], dumpId: string) => act(p, (s) => { for (const l of fuelUnitsFrom(s, ctx, ids.map((id) => unitById(s, id)), dumpId)) logp(s, l); }),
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
  /** 13.2c 수송 포인트 나누기·합치기 */
  splitTransport: (_ctx: Ctx, p: GameState, id: string, pts: number) => act(p, (s) => L.splitTransport(s, id, pts)),
  combineTransports: (_ctx: Ctx, p: GameState, ids: string[]) => act(p, (s) => L.combineTransports(s, ids)),
  unloadTruck: (ctx: Ctx, p: GameState, id: string, t: number) => act(p, (s) => L.unloadTruck(s, ctx.map, id, t)),
  makeExtender: (ctx: Ctx, p: GameState, id: string) => act(p, (s) => L.makeExtender(s, ctx, id)),
  collapseExtender: (p: GameState, id: string) => act(p, (s) => L.collapseExtender(s, id)),
  blowDump: (p: GameState, hex: HexId, t?: number) => act(p, (s) => L.blowDump(s, hex, t)),
  moveShip: (ctx: Ctx, p: GameState, id: string, to: HexId) => act(p, (s) => L.moveShip(s, ctx, id, to)),
  moveShips: (ctx: Ctx, p: GameState, ids: string[], to: HexId) => act(p, (s) => L.moveShips(s, ctx, ids, to)),
  loadLC: (ctx: Ctx, p: GameState, lc: string, ids: string[], t: number) => act(p, (s) => L.loadLandingCraft(s, ctx, lc, ids, t)),
  land: (ctx: Ctx, p: GameState, lc: string, hex: HexId) => act(p, (s) => {
    // 18.5e: 수송 포인트는 ALT 상륙으로 내리지 못함 — 아군 항구에서 '항구 하역'(18.5g)으로
    const ship = s.ships.find((x) => x.id === lc);
    const trucks = (ship?.cargoUnits ?? []).map((id) => s.units.find((u) => u.id === id)).filter((u) => u && (u.kind === 'transport' || u.kind === 'extender'));
    if (trucks.length) throw new RuleError(`수송 포인트는 ALT 상륙으로 내리지 못함: ${trucks.map((u) => u!.name).join(', ')} — 아군 항구에서 '항구 하역'으로 (18.5e·18.5g)`);
    const side = ship?.side;
    L.amphibiousLanding(s, ctx, lc, hex);
    // 9.14: 상륙한 공격 가능 유닛이 적 비전투 유닛·저장소·진지·항공 기지·항구가 있는 헥스에 들어가면 노획 (이동으로 들어갈 때와 같음)
    if (side && s.units.some((u) => u.hex === hex && u.side === side && !u.dead && face(u).attackCapable) && enemyNonCombatAt(s, ctx.map, hex, side)) C.specializedCombat(s, ctx, hex, side, false);
  }),
  // 18.5f: 상륙 대기 → 헥스마다 묶음 확정 → 묶음별 굴림 (옛 기보의 'land'는 바로 굴리는 그대로 둠)
  queueLand: (ctx: Ctx, p: GameState, lc: string, hex: HexId) => act(p, (s) => { finishActive(s); L.queueLanding(s, ctx, lc, hex); }),
  startAlt: (ctx: Ctx, p: GameState, hex: HexId, groups?: string[][]) => act(p, (s) => { finishActive(s); L.startAlt(s, ctx, hex, groups); }),
  rollAlt: (ctx: Ctx, p: GameState) => act(p, (s) => {
    const hex = s.altRun?.hex, side = s.altRun?.side;
    L.rollAlt(s, ctx);
    // 18.5f E: 적 비전투 유닛이 있는 헥스는 ALT 뒤 노획 (9.14) — 헥스의 마지막 묶음을 굴린 뒤
    if (hex && side && !s.altRun && s.units.some((u) => u.hex === hex && u.side === side && !u.dead && face(u).attackCapable) && enemyNonCombatAt(s, ctx.map, hex, side)) C.specializedCombat(s, ctx, hex, side, false);
  }),
  portUnload: (ctx: Ctx, p: GameState, lc: string, hex: HexId) => act(p, (s) => L.portUnload(s, ctx, lc, hex)),
  mergeLC: (ctx: Ctx, p: GameState, ids: string[]) => act(p, (s) => { L.mergeLandingCraft(s, ids, ctx); }),
  splitLC: (p: GameState, id: string, points: number) => act(p, (s) => { L.splitLandingCraft(s, id, points); }),
  dukwToSea: (ctx: Ctx, p: GameState, unitId: string) => act(p, (s) => { finishActive(s); L.dukwToSea(s, ctx, unitId); }),
  dukwToLand: (ctx: Ctx, p: GameState, shipId: string, hex: HexId) => act(p, (s) => { L.dukwToLand(s, ctx, shipId, hex); }),
  // 공사
  buildHedgehog: (ctx: Ctx, p: GameState, hex: HexId, ids: string[], src?: string) => act(p, (s) => L.buildHedgehog(s, ctx, hex, ids, src)),
  reduceHedgehog: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.reduceHedgehog(s, ctx, hex, ids)),
  buildAirbase: (ctx: Ctx, p: GameState, hex: HexId, ids: string[], strip = false, src?: string) => act(p, (s) => L.buildAirbase(s, ctx, hex, ids, strip, src)),
  reduceAirbase: (ctx: Ctx, p: GameState, hex: HexId, ids: string[]) => act(p, (s) => L.reduceAirbase(s, ctx, hex, ids)),
  repairPort: (ctx: Ctx, p: GameState, hex: HexId, ids: string[], src?: string) => act(p, (s) => L.repairPort(s, ctx, hex, ids, src)),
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
  rebuildAir: (ctx: Ctx, p: GameState, id: string, base: string) => act(p, (s) => R.rebuildAircraft(s, id, base, ctx)),
  /** 13.9 부대 통합: 다단계 유닛 (증원 페이즈) */
  consolidate: (p: GameState, keepId: string, otherId: string) => act(p, (s) => R.consolidateUnits(s, keepId, otherId)),
  /** 13.9 (2)·(3) 다른 편제의 죽은 같은 유닛과 맞바꾸기 (증원 페이즈) */
  swapFormation: (p: GameState, liveId: string, deadId: string) => act(p, (s) => R.swapFormationUnit(s, liveId, deadId)),
  /** 13.9 (4) 감소한 항공기 둘 → 완편 하나 (어느 페이즈든) */
  consolidateAir: (p: GameState, keepId: string, otherId: string) => act(p, (s) => A.consolidateAircraft(s, keepId, otherId)),
  breakdown: (ctx: Ctx, p: GameState, id: string) => act(p, (s) => {
    const u = unitById(s, id);
    { const why = ctx.rules.breakdownBlock?.(s, u); if (why) throw new RuleError(why); }
    const t0 = s.breakdownTemplates[u.nationality ?? ''];
    const list = Array.isArray(t0) ? t0 : t0 ? [t0] : [];
    if (!list.length) throw new RuleError('이 국적의 분견대 형판이 시나리오에 없음');
    // 20.0b: AR이 같거나 낮은 분견대 — 그중 가장 높은 AR
    const fit = list.filter((x) => x.ar <= u.ar).sort((a, b) => b.ar - a.ar);
    if (!fit.length) throw new RuleError(`${u.name}: AR ${u.ar} 이하인 분견대 카운터가 없음 (20.0b)`);
    const why = fit.map((x) => ctx.rules.breakdownLimit?.(s, x) ?? null);
    const tpl = fit.find((_, i) => !why[i]);
    if (!tpl) throw new RuleError(why.join(' · '));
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
  if (B.barrageTargetHexes(s, side, ctx.rules).size) return false;
  const enemy = s.units.filter((u) => u.side !== side && onMap(u) && !u.dead && isCombatUnit(u)).map((u) => u.hex!);
  for (const d of s.dumps) {
    const h = d.side === side && d.tokens > 0 && !d.onUnitId ? dumpHex(s, d) : null;
    if (h && ctx.map.hex(h) && enemy.some((e) => hexDistance(e, h) <= 2)) return false;
  }
  return true;
}

/** 돌파 페이즈 (11.0)에 페이즈측이 할 수 있는 것이 하나도 없는가:
 * 돌파 모드·예비 모드(해제할 수 있음)·해제된 예비 유닛 (11.0a·b), 활성 항공기·지도 위 함선 (11.0d), 타이틀 할 일 */
export function exploitIdle(ctx: Ctx, s: GameState, side: Side): boolean {
  if (s.units.some((u) => u.side === side && onMap(u) && !u.dead && (u.mode === 'exploit' || u.mode === 'reserve' || u.released))) return false;
  if (s.aircraft.some((a) => a.side === side && !a.dead && a.active && !a.flown && a.base && a.arrivesTurn === undefined)) return false;
  if (s.ships.some((x) => x.side === side && !x.dead && x.hex && !x.hex.includes(':') && x.arrivesTurn === undefined)) return false;
  if ((ctx.rules.titleTodos?.(s, ctx) ?? []).length) return false;
  return true;
}

/** 이 단계에 그 진영이 할 수 있는 것이 없어 넘겨도 되는가 — 넘기면 기록에 남길 이유 (넘길 수 없으면 null). 판의 표시로 새 판에만 켠 것은 옛 기록 리플레이를 바꾸지 않음 */
function idleSkipReason(ctx: Ctx, s: GameState, stepId: string, side: Side): { key: string; why: string } | null {
  const air = () => s.aircraft.some((a) => a.side === side && !a.dead && a.active && !a.flown && a.base && a.arrivesTurn === undefined);
  const ships = () => s.ships.some((x) => x.side === side && !x.dead && x.hex && !x.hex.includes(':') && x.arrivesTurn === undefined);
  const todos = () => (ctx.rules.titleTodos?.(s, ctx) ?? []).length > 0;
  if ((stepId === 're.move' || stepId === 're.barrage') && reactionIdle(ctx, s, side))
    return { key: 're', why: `반응 페이즈: ${sideKo(side)}에 반응할 것이 없어 넘김 (예비 모드 유닛·활성 항공기·함선·포격 대상·위협받는 저장소 없음, 7.0)` };
  if (stepId.startsWith('ex.') && s.skipIdleExploit && exploitIdle(ctx, s, side))
    return { key: 'ex', why: `돌파 페이즈: ${sideKo(side)}에 움직이거나 싸울 것이 없어 넘김 (돌파·예비 모드 유닛·활성 항공기·함선 없음, 11.0)` };
  if (!s.skipIdleSteps || todos()) return null;
  if (stepId === 'mv.breakout' && !s.units.some((u) => u.side === side && onMap(u) && !u.dead && u.outOfSupply))
    return { key: 'mv.breakout', why: `탈출 단계: ${sideKo(side)}에 보급 부족 유닛이 없어 넘김 (12.8e)` };
  if (stepId === 'mv.barrage' && !air() && !ships())
    return { key: 'mv.barrage', why: `항공/함선 포격 단계: ${sideKo(side)}에 활성 항공기·지도 위 함선이 없어 넘김` };
  if (stepId === 'cb.barrage' && !air() && !ships() && !B.barrageTargetHexes(s, side, ctx.rules).size)
    return { key: 'cb.barrage', why: `포병 포격 단계: ${sideKo(side)}에 쏠 수 있는 적 헥스·활성 항공기·함선이 없어 넘김 (10.0)` };
  // 2: 정비할 비활성 항공기도, 세우거나 고칠 공수 강하 계획(14.10b·c)도 없으면 정비 페이즈를 넘김
  if (stepId === 'refit' && Number(s.skipIdleSteps) >= 2) {
    const inactive = s.aircraft.some((a) => a.side === side && !a.dead && !a.active && a.base && a.arrivesTurn === undefined);
    const planning = !ctx.rules.airDrop?.noPlanning?.includes(side)
      && (s.units.some((u) => u.side === side && u.para && !u.dead) || s.dropPlans.some((p) => s.units.find((u) => u.id === p.unitId)?.side === side));
    if (!inactive && !planning) return { key: 'refit', why: `항공 유닛 정비 페이즈: ${sideKo(side)}에 정비할 비활성 항공기·공수 강하 계획이 없어 넘김 (15.0, 14.10b)` };
  }
  return null;
}

/** 다음 단계로. 할 것이 없는 반응 페이즈, (새 판이면) 할 것이 없는 돌파 페이즈·탈출 단계·포격 단계는 넘기고 기록에 한 줄씩 남긴다 */
export function advanceSkippingIdle(ctx: Ctx, prev: GameState): GameState {
  let s = advanceStep(ctx, prev);
  const logged = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const st = currentStep(s.pos), side = actingSide(s.pos);
    if (!side || s.pending || s.pendingLoss || s.pendingDisplace || s.airCombat || s.over) break;
    const r = idleSkipReason(ctx, s, st.id, side);
    if (!r) break;
    if (!logged.has(r.key)) { logp(s, r.why); logged.add(r.key); }
    s = advanceStep(ctx, s);
  }
  return s;
}
