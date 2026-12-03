// 명령: 플레이어가 하는 모든 행동을 JSON 데이터 { t, a }로 (docs/multiplayer.md 0단계).
// - 화면은 함수를 직접 부르지 않고 명령을 만들어 applyCommand로 실행한다 → 같은 명령을 네트워크로 보내거나 기록해 다시 재생할 수 있다.
// - 엔진은 결정론적이다 (주사위 = GameState.rng). 같은 상태 + 같은 명령 → 같은 결과.
// - 새 화면 행동을 만들면 여기 REG에 한 줄 더한다.

import type { HexId } from './hexgrid';
import type { GameState } from './game';
import { notify } from './game';
import type { Ctx } from './supply';
import { airCombatWaiting, syncCarrierPlanes, unattachedCarrierPlanes } from './air';
import { otherSide, type DeadAt, type Side } from './units';
import { actingSide, currentStep, phasingSide } from './sequence';
import {
  Actions, advanceSkippingIdle, inSetup, markStarted, describeStep, boxToMap, changeMode, eliminateUnit, endMove, finishSetupSide, mapToBox, moveUnits,
  placeFromBox, releaseReserve, RuleError, setupMoveUnits, setupSide, toggleForage, toggleSupplyPrefer, toggleSupplySkip, setSupplySrc,
} from './state';
import { assignSetupBase, autoAssignSetup, autoStartActive, confirmStartActive, setStartActive } from './setup';

/** ctx를 받지 않는 엔진 함수를 (ctx, s, ...) 모양으로 */
const noCtx = <A extends unknown[]>(f: (s: GameState, ...a: A) => GameState) => (_c: Ctx, s: GameState, ...a: A): GameState => f(s, ...a);

/** 여러 유닛의 모드를 한 번에 (화면의 '고른 유닛 모두'). 안 되는 유닛은 건너뜀 */
export interface ModeItem { id: string; release?: boolean; orientation?: 'combat' | 'move'; mode?: string | null }
function modeBatch(ctx: Ctx, s0: GameState, items: ModeItem[]): GameState {
  let s = s0;
  for (const it of items) {
    try { s = it.release ? releaseReserve(s, it.id) : changeMode(ctx, s, it.id, it.orientation ?? 'combat', (it.mode ?? null) as never); }
    catch (e) { if (!(e instanceof RuleError)) throw e; }
  }
  if (s === s0) throw new RuleError('모드를 바꿀 수 있는 유닛이 없음');
  return s;
}

const REG = {
  // 단계
  next: advanceSkippingIdle,
  // 게임 전 배치
  assignSetupBase, autoAssignSetup, setupMove: setupMoveUnits,
  finishSetupSide: (ctx: Ctx, p: GameState) => finishSetupSide(p, ctx),
  setStartActive: noCtx(setStartActive), autoStartActive: noCtx(autoStartActive), confirmStartActive: noCtx(confirmStartActive),
  // 이동·모드
  moveUnits, endMove: noCtx(endMove), overrun: Actions.overrun,
  changeMode, releaseReserve: noCtx(releaseReserve), modeBatch,
  placeFromBox, boxToMap, mapToBox,
  /** 증원 박스의 남은 증원 자동 배치 (GameRules.autoArrivals) */
  autoArrivals: (c: Ctx, s: GameState, side: Side): GameState => {
    if (!c.rules.autoArrivals) throw new RuleError('이 타이틀에는 증원 자동 배치가 없음');
    const t = JSON.parse(JSON.stringify(s)) as GameState; c.rules.autoArrivals(t, c, side); return t;
  },
  // 옛 기보 호환: Sicily II 시나리오 5 판정은 이제 titleCmd('landPending'·'dropPending'·'allPending')
  resolvePendingLanding: (c: Ctx, s: GameState, hex: HexId) => Actions.titleCmd(c, s, 'landPending', hex),
  resolvePendingDrop: (c: Ctx, s: GameState, hex: HexId) => Actions.titleCmd(c, s, 'dropPending', hex),
  resolveAllPending: (c: Ctx, s: GameState) => Actions.titleCmd(c, s, 'allPending'),
  eliminateUnit: noCtx(eliminateUnit), breakdown: Actions.breakdown,
  // 전투
  attack: Actions.attack, attackEmpty: Actions.attackEmpty, recon: Actions.recon, beach: Actions.beach, defSupply: Actions.defSupply,
  attackerChoice: Actions.attackerChoice, defenderChoice: Actions.defenderChoice, advance: Actions.advance,
  rollSurprise: Actions.rollSurprise, rollCombat: Actions.rollCombat, resultStep: Actions.resultStep, chooseLoss: Actions.chooseLoss, chooseDisplace: Actions.chooseDisplace, placeArrivedSupply: Actions.placeArrivedSupply, placeRepl: Actions.placeRepl,
  // 옛 기보 호환: Sicily II 3.3d 명령은 이제 titleCmd('airborneTrade'·'airborneSkip') — 옛 이름은 넘겨 주기만
  tradeAirborne: (c: Ctx, s: GameState, extraId: string, deadId: string, port: HexId) => Actions.titleCmd(c, s, 'airborneTrade', extraId, deadId, port),
  skipAirborneTrade: (c: Ctx, s: GameState) => Actions.titleCmd(c, s, 'airborneSkip'),
  // 포격·항공
  artillery: Actions.artillery, naval: Actions.naval,
  refit: Actions.refit, mission: Actions.mission, chooseIntercept: Actions.chooseIntercept, chooseBaseDefense: Actions.chooseBaseDefense, chooseMissionAbort: Actions.chooseMissionAbort, airPick: Actions.airPick, airAuto: Actions.airAuto, chooseReturn: Actions.chooseReturn, rebuildAir: Actions.rebuildAir,
  consolidate: noCtx(Actions.consolidate), consolidateAir: noCtx(Actions.consolidateAir), swapFormation: noCtx(Actions.swapFormation),
  planDrop: noCtx(Actions.planDrop), changeDropPlan: noCtx(Actions.changeDropPlan),
  // 보급·수송
  fuelHq: Actions.fuelHq, fuelUnits: Actions.fuelUnits, fuelFormation: Actions.fuelFormation, breakout: Actions.breakout,
  toggleSupplySkip: noCtx(toggleSupplySkip), setSupplySrc: noCtx(setSupplySrc), toggleForage: noCtx(toggleForage), toggleSupplyPrefer: noCtx(toggleSupplyPrefer),
  rail: Actions.rail, sea: Actions.sea, lstPort: Actions.lstPort, ferry: Actions.ferry,
  loadTruck: noCtx(Actions.loadTruck), unloadTruck: Actions.unloadTruck,
  splitTransport: Actions.splitTransport, combineTransports: Actions.combineTransports,
  makeExtender: Actions.makeExtender, collapseExtender: noCtx(Actions.collapseExtender), blowDump: noCtx(Actions.blowDump),
  moveShip: Actions.moveShip, moveShips: Actions.moveShips, loadLC: Actions.loadLC, strikeFlak: Actions.strikeFlak, strikeRoll: Actions.strikeRoll, strikeDrop: Actions.strikeDrop, land: Actions.land, queueLand: Actions.queueLand, startAlt: Actions.startAlt, rollAlt: Actions.rollAlt, portUnload: Actions.portUnload,
  mergeLC: Actions.mergeLC, splitLC: noCtx(Actions.splitLC), dukwToSea: Actions.dukwToSea, dukwToLand: Actions.dukwToLand,
  // 공사
  buildHedgehog: Actions.buildHedgehog, reduceHedgehog: Actions.reduceHedgehog, buildAirbase: Actions.buildAirbase,
  reduceAirbase: Actions.reduceAirbase, repairPort: Actions.repairPort, damagePort: Actions.damagePort,
  // 지도 트랙 직접 조정
  setPortHits: Actions.setPortHits, setShipping: Actions.setShipping, setGroundSupport: noCtx(Actions.setGroundSupport),
  // 증원·선공
  chooseFirst: noCtx(Actions.chooseFirst), rebuild: Actions.rebuild,
  // 타이틀 고유 행동 (GameRules.doHexAction: Case Blue 'soup'·'sausage'·'massive'·'cheap' 등)
  hexAction: (c: Ctx, s: GameState, id: string, hex: HexId): GameState => {
    if (!c.rules.doHexAction) throw new RuleError('이 타이틀에는 그 행동이 없음');
    return c.rules.doHexAction(s, c, id, hex);
  },
  /** 타이틀 전용 명령 (GameRules.titleCommand: Sicily II 'airborneTrade' 등). 인자는 JSON 값만 */
  titleCmd: Actions.titleCmd,
  /** 직접 굴린 행동: 굴린 사람이 낸 값(salt)을 주사위 시드에 섞고 원래 명령을 실행 */
  rolled: (c: Ctx, s: GameState, salt: number, inner: unknown): GameState => runRolled(c, s, salt, inner),
  /** 하나씩 굴린 행동: 주사위마다 굴린 사람이 버튼을 누를 때 낸 값 (i번째 주사위 = salts[i]) */
  rolledEach: (c: Ctx, s: GameState, salts: Array<number | null>, inner: unknown): GameState => runRolledEach(c, s, salts, inner),
};

function runRolled(c: Ctx, s: GameState, salt: number, inner: unknown): GameState {
  if (!isCommand(inner) || inner.t === 'rolled' || typeof salt !== 'number') throw new RuleError('잘못된 굴림 명령');
  const f = REG[inner.t] as (c: Ctx, s: GameState, ...a: unknown[]) => GameState;
  return f(c, { ...s, rng: { seed: mixSeed(s.rng.seed, salt), ...(s.rng.trace ? { trace: s.rng.trace } : {}) } }, ...(inner.a as unknown[]));
}

function runRolledEach(c: Ctx, s: GameState, salts: Array<number | null>, inner: unknown): GameState {
  if (!isCommand(inner) || inner.t === 'rolled' || inner.t === 'rolledEach' || !Array.isArray(salts)) throw new RuleError('잘못된 굴림 명령');
  const f = REG[inner.t] as (c: Ctx, s: GameState, ...a: unknown[]) => GameState;
  const mixed = salts.reduce<number>((a, x, i) => mixSeed(a, (x ?? 0) ^ i), s.rng.seed);
  const r = f(c, { ...s, rng: { seed: mixed, each: { base: s.rng.seed, salts, i: 0 }, ...(s.rng.trace ? { trace: s.rng.trace } : {}) } }, ...(inner.a as unknown[]));
  if (r.rng.each) { const { each: _e, ...rest } = r.rng; r.rng = rest; }
  return r;
}

/** 시드에 값 섞기 (32비트 해시) */
export function mixSeed(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) | 0;
}

type Args<F> = F extends (c: Ctx, s: GameState, ...a: infer A) => GameState ? A : never;
export type CommandName = keyof typeof REG;
export type Command = { [K in CommandName]: { t: K; a: Args<(typeof REG)[K]> } }[CommandName];

/** 명령 만들기: cmd('moveUnits', ids, hex) */
export const cmd = <K extends CommandName>(t: K, ...a: Args<(typeof REG)[K]>): Command => ({ t, a } as unknown as Command);

export const isCommand = (x: unknown): x is Command =>
  !!x && typeof x === 'object' && typeof (x as Command).t === 'string' && Object.hasOwn(REG, (x as Command).t) && Array.isArray((x as Command).a);

/** 명령 실행 → 새 상태 (규칙 위반이면 RuleError). 고를 것이 없는 전투 단계는 바로 처리 (되돌리기 한 번에 묶임) */
const LOSS_OK = new Set<string>(['chooseLoss', 'airPick', 'airAuto', 'chooseReturn', 'chooseIntercept', 'chooseBaseDefense', 'chooseMissionAbort', 'setPortHits', 'setShipping', 'setGroundSupport', 'toggleSupplyPrefer']);
/** 도착 전 증원을 거르는 명령 (13.6) — 유닛·함선을 움직이거나 싣거나 모드를 바꾸는 것 */
const NOT_YET_CMDS = new Set<string>(['moveUnits', 'overrun', 'changeMode', 'releaseReserve', 'modeBatch', 'placeFromBox', 'boxToMap', 'mapToBox', 'rail', 'sea', 'lstPort', 'ferry', 'loadTruck', 'unloadTruck', 'moveShip', 'moveShips', 'loadLC', 'land', 'queueLand', 'portUnload', 'breakout', 'attack', 'attackEmpty', 'recon', 'artillery', 'naval', 'setupMove']);
export function applyCommand(ctx: Ctx, s: GameState, c: Command): GameState {
  if (!isCommand(c)) throw new RuleError('알 수 없는 명령');
  const f = REG[c.t] as (c: Ctx, s: GameState, ...a: unknown[]) => GameState;
  // 18.2: 아직 항모에 안 묶인 탑재기(이전 저장·시작 배치)는 명령 전에 묶어 둠 — 첫 명령(정비 등)부터 항모 기지로
  if (unattachedCarrierPlanes(s)) { const t = JSON.parse(JSON.stringify(s)) as GameState; syncCarrierPlanes(ctx, t, t); s = t; }
  // 13.6: 아직 도착하지 않은 증원(arrivesTurn)은 박스에 있어도 움직이거나 실을 수 없음 — 이동·수송·모드 명령의 유닛·함선 id를 봄
  {
    const inner = (c.t === 'rolled' || c.t === 'rolledEach') && isCommand(c.a[1]) ? c.a[1] : c;
    if (NOT_YET_CMDS.has(inner.t)) {
      const ids = new Set<string>();
      const walk = (v: unknown, d: number): void => { if (d > 3) return; if (typeof v === 'string') ids.add(v); else if (Array.isArray(v)) for (const x of v) walk(x, d + 1); else if (v && typeof v === 'object') walk((v as { id?: unknown }).id, d + 1); };
      walk(inner.a, 0);
      const early = [...s.units, ...s.ships].filter((x) => ids.has(x.id) && x.arrivesTurn !== undefined && !x.dead);
      if (early.length) throw new RuleError(`아직 도착하지 않은 증원: ${early.map((x) => `${x.name}(${x.arrivesTurn}턴)`).join(', ')} — 도착하는 턴의 증원 페이즈부터 씀 (13.6)`);
    }
  }
  // 9.14c: 수송 포인트 이탈 위치 고르기가 남았으면 그것부터
  if (s.pendingDisplace) {
    const t = (c.t === 'rolled' || c.t === 'rolledEach') && isCommand(c.a[1]) ? c.a[1].t : c.t;
    if (t !== 'chooseDisplace' && !['setPortHits', 'setShipping', 'setGroundSupport', 'toggleSupplyPrefer'].includes(t)) throw new RuleError(`먼저 ${s.pendingDisplace.from}의 수송 포인트가 이탈할 곳을 고르세요 (9.14c — ${s.pendingDisplace.side === 'axis' ? '추축' : '연합'})`);
  }
  // 10.0a: 포격 손실 고르기가 남았으면 그것부터 (항공 임무의 공중전·귀환 결정과 지도 표시 조정은 그대로 진행할 수 있음)
  if (s.pendingLoss) {
    const t = (c.t === 'rolled' || c.t === 'rolledEach') && isCommand(c.a[1]) ? c.a[1].t : c.t;
    const k = s.pendingLoss.kind ?? 'barrage';
    if (!LOSS_OK.has(t)) throw new RuleError(`먼저 ${s.pendingLoss.hex} ${k === 'attrition' ? '보급 부족' : k === 'retreat' ? '후퇴 중 적 ZOC' : '포격'} 손실 ${s.pendingLoss.n}스텝을 낼 유닛을 고르세요 (${k === 'attrition' ? '12.8b' : k === 'retreat' ? '9.12e' : '10.0a'} — ${s.pendingLoss.side === 'axis' ? '추축' : '연합'})`);
  }
  // 단계별 항공 임무: 대공·포격·공수 판정을 끝낼 때까지 다른 행동 없이 (지도 표시 조정은 그대로)
  if (s.airStrike) {
    const t = (c.t === 'rolled' || c.t === 'rolledEach') && isCommand(c.a[1]) ? c.a[1].t : c.t;
    if (!['strikeFlak', 'strikeRoll', 'strikeDrop', 'setPortHits', 'setShipping', 'setGroundSupport', 'toggleSupplyPrefer'].includes(t)) throw new RuleError(`먼저 항공 임무(${s.airStrike.target})의 판정을 끝내세요 — 진행 탭`);
  }
  // 18.5f: 헥스의 ALT를 시작했으면 묶음을 다 굴릴 때까지 다른 행동 없이 (지도 표시 조정은 그대로)
  if (s.altRun) {
    const t = (c.t === 'rolled' || c.t === 'rolledEach') && isCommand(c.a[1]) ? c.a[1].t : c.t;
    if (t !== 'rollAlt' && !['setPortHits', 'setShipping', 'setGroundSupport', 'toggleSupplyPrefer'].includes(t)) throw new RuleError(`먼저 ${s.altRun.hex}의 ALT 묶음을 굴리세요 (${s.altRun.rolls.length + 1}/${s.altRun.groups.length}, 18.5f)`);
  }
  const actor = actorOf(s, c);
  const n0 = s.log.length;
  // 고를 것이 없는 전투 단계도 자동으로 넘기지 않음 — 전투 창에서 '결과 확인'·'보급 없음'을 눌러 절차를 끝까지 보게 (autoResolveTrivial은 테스트·도구용으로 남김)
  // 이 명령에서 굴린 주사위 눈을 모아 둠 (화면이 결과를 보여 주게) — 판정에는 안 씀
  const s2: GameState = { ...s, rng: { seed: s.rng.seed, trace: [] } };
  const r0 = f(ctx, s2, ...(c.a as unknown[]));
  if (r0 === s2) return s;
  const r = r0;
  const tr = r.rng.trace;
  delete r.rng.trace;
  r.lastRolls = tr && tr.length ? tr : null;
  if (r !== s) syncCarrierPlanes(ctx, s, r); // 18.2c: 항모 탑재기는 항모를 따라감
  if (r !== s && inSetup(s) && !inSetup(r)) markStarted(r, ctx); // 게임 전 배치가 끝남 → 게임 시작 (GameRules.onGameStart)
  if (r !== s) stampDead(s, r); // 죽은 유닛 더미에 들어간 때를 적어 둠 (화면의 '제거' 탭)
  if (r !== s) finishInterrupted(s, r); // 6.1g: 다른 유닛이 움직이기 시작하면 앞 유닛의 이동은 끝
  // 항공 임무가 요격·공중전·중단 결정·귀환까지 모두 끝났으면 화면 요약용으로 그 기록을 묶어 둠
  const lm = r !== s ? r.lastMission : null;
  if (lm && !lm.done && !r.pendingIntercept && !r.airCombat && !r.pendingReturn && !r.airStrike) r.lastMission = { ...lm, done: true, lines: r.log.slice(lm.logFrom) };
  // 4.9: 비공개 행동이 남긴 기록 줄에 진영 표시 (화면이 상대에게는 요약만 보여 줌). 결과 상태는 새 객체라 여기서 바꿔도 됨
  const inner = (c.t === 'rolled' || c.t === 'rolledEach') && isCommand(c.a[1]) ? c.a[1].t : c.t;
  if (actor !== 'either' && PRIVATE_CMDS.has(inner) && r.log.length > n0 && r !== s) {
    const tags: Record<number, Side> = { ...(r.logPriv ?? {}) };
    for (let i = n0; i < r.log.length; i++) tags[i] = actor;
    r.logPriv = tags;
  }
  return r;
}

/** 이번 명령으로 죽은 유닛 더미에 들어간 유닛·항공기·함선에 그때(턴·페이즈)를 적고, 재건돼 살아난 것은 지움. 원래 상태의 객체는 건드리지 않음 */
function stampDead(prev: GameState, r: GameState): void {
  let at: DeadAt | null = null;
  const when = (): DeadAt => at ??= { turn: r.pos.turn, side: phasingSide(r.pos), phase: currentStep(r.pos).phaseKo };
  const fix = <T extends { id: string; dead: boolean; deadAt?: DeadAt }>(now: T[], before: T[]): T[] => {
    const was = new Map(before.map((x) => [x.id, x.dead]));
    let out: T[] | null = null;
    now.forEach((x, i) => {
      let y: T | null = null;
      if (x.dead && !x.deadAt && was.get(x.id) === false) y = { ...x, deadAt: when() };
      else if (!x.dead && x.deadAt) { y = { ...x }; delete y.deadAt; }
      if (y) (out ??= [...now])[i] = y;
    });
    return out ?? now;
  };
  r.units = fix(r.units, prev.units);
  r.aircraft = fix(r.aircraft, prev.aircraft);
  r.ships = fix(r.ships, prev.ships);
}

/**
 * 6.1g: 유닛·스택은 한 번에 하나씩 이동을 마친다. 이동 중이던 스택(activeIds) 밖의 아군 유닛이
 * 이 명령에서 움직였으면(헥스·MP·이동 완료가 바뀜 — 철도·해상·나루·오버런 등 모든 수단) 앞 스택은 MP가 남아도 이동 끝.
 * 이동 중 스택에서 떨어져 나간 유닛(남은 유닛만 계속 이동)도 거기서 끝.
 */
function finishInterrupted(prev: GameState, r: GameState): void {
  // 함선 (6.1g): 함선이 움직이면 그 함선이 '지금 움직이는 것' — 앞서 움직이던 함선·지상 스택은 끝.
  // 지상 유닛이 움직이면 앞서 움직이던 함선은 끝
  const shipBefore = new Map(prev.ships.map((x) => [x.id, x]));
  const movedShips = r.ships.filter((x) => { const p = shipBefore.get(x.id); return !!p && !x.dead && (p.hex !== x.hex || p.mpSpent !== x.mpSpent); });
  const prevAct = prev.activeShipIds ?? (prev.activeShipId ? [prev.activeShipId] : []);
  if (movedShips.length) {
    // 앞서 움직이던 함선(묶음) 중 이번에 함께 움직이지 않은 것은 이동 끝 — 묶음에서 떨어져 나간 함선도
    const now = new Set(movedShips.map((x) => x.id));
    const ended: string[] = [];
    for (const id of prevAct) if (!now.has(id)) { const old = r.ships.find((x) => x.id === id); if (old && !old.moveDone && !old.dead) { old.moveDone = true; ended.push(old.name); } }
    // 함께 움직이던 함선 중 하나만 따로 움직이면 나머지는 이동 끝 — 놓치지 않게 알림 (QA s8 L5)
    if (ended.length) notify(r, '함께 움직이던 함선 이동 끝 (6.1g)', [`${ended.join(', ')}: 다른 함선이 따로 움직여 이번 페이즈 이동을 마침`, '묶음으로 계속 움직이려면 함선을 함께 골라 옮기세요'], 'warn');
    for (const id of prev.activeIds) { const u = r.units.find((x) => x.id === id); if (u && u.mpSpent > 0) u.moved = true; }
    r.activeIds = [];
    const still = movedShips.filter((x) => !x.moveDone).map((x) => x.id);
    r.activeShipIds = still.length ? still : undefined;
    r.activeShipId = still[0];
    return;
  }
  if (prevAct.length) {
    const unitMoved = r.units.some((u) => { const p = prev.units.find((x) => x.id === u.id); return !!p && u.side === p.side && (p.hex !== u.hex || p.mpSpent !== u.mpSpent || (!p.moved && u.moved)); });
    if (unitMoved) { for (const id of prevAct) { const old = r.ships.find((x) => x.id === id); if (old) old.moveDone = true; } r.activeShipId = undefined; r.activeShipIds = undefined; }
  }
  if (!prev.activeIds.length) return;
  const act = new Set(prev.activeIds);
  const side = prev.units.find((u) => act.has(u.id))?.side;
  const before = new Map(prev.units.map((u) => [u.id, u]));
  const others = r.units.some((u) => {
    if (act.has(u.id) || u.side !== side) return false;
    const p = before.get(u.id);
    return !!p && (p.hex !== u.hex || p.mpSpent !== u.mpSpent || (!p.moved && u.moved));
  });
  const still = new Set(r.activeIds);
  const split = r.activeIds.length > 0 && r.activeIds.every((id) => act.has(id)) && prev.activeIds.some((id) => !still.has(id));
  if (!others && !split) return;
  for (const id of prev.activeIds) {
    if (!others && still.has(id)) continue;
    const u = r.units.find((x) => x.id === id);
    if (u && u.mpSpent > 0) u.moved = true;
  }
  if (others) r.activeIds = r.activeIds.filter((id) => !act.has(id));
}

/** 상대에게 자세히 보이지 않는 행동 (4.9a: 스택 속·이동 경로·모드·보급 처리는 모름). 전투·포격·항공 임무·단계 진행·굴림 결과는 공개 */
const PRIVATE_CMDS = new Set<string>([
  'assignSetupBase', 'autoAssignSetup', 'finishSetupSide', 'setStartActive', 'autoStartActive', 'confirmStartActive',
  'moveUnits', 'endMove', 'changeMode', 'releaseReserve', 'modeBatch', 'placeFromBox', 'boxToMap', 'mapToBox', 'breakdown',
  'refit', 'rebuildAir', 'consolidate', 'consolidateAir', 'swapFormation', 'planDrop', 'changeDropPlan',
  'fuelHq', 'fuelUnits', 'fuelFormation', 'toggleSupplySkip', 'toggleForage', 'toggleSupplyPrefer', 'rail', 'sea', 'ferry',
  'loadTruck', 'unloadTruck', 'makeExtender', 'collapseExtender', 'moveShip', 'moveShips', 'loadLC', 'mergeLC', 'splitLC', 'dukwToSea',
  'rebuild', 'chooseReturn',
]);

/** 그 명령을 낼 수 있는 진영. 'either' = 누구나 (턴 준비 단계, 지도 트랙 직접 조정 등) */
export type Actor = Side | 'either';
export function actorOf(s: GameState, c: Command): Actor {
  if (c.t === 'rolled' || c.t === 'rolledEach') return isCommand(c.a[1]) ? actorOf(s, c.a[1]) : 'either';
  if (c.t === 'airAuto') return c.a[0]; // 자기 진영의 고르기만 자동으로
  if (c.t === 'chooseLoss' && s.pendingLoss) return s.pendingLoss.side; // 10.0a: 포격 손실은 목표 쪽이 고름
  if (c.t === 'chooseDisplace' && s.pendingDisplace) return s.pendingDisplace.side; // 9.14c: 이탈 위치는 소유자
  // 손실 고르기(12.8b·10.0a·9.12e)·이탈 위치(9.14c) 대기 중 '다음 단계'는 고를 진영 차례로 (넘기기는 엔진이 막음) — 차례 표시가 상대로 넘어가 보이지 않게
  if (c.t === 'next' && s.pendingDisplace) return s.pendingDisplace.side;
  if (c.t === 'next' && s.pendingLoss) return s.pendingLoss.side;
  if (c.t === 'placeArrivedSupply') { const it = s.supplyToPlace?.find((x) => x.id === (c.a as unknown[])[0]); if (it) return it.side; } // 13.6: 받은 보급은 소유자
  if (s.airCombat) return airCombatWaiting(s)?.side ?? 'either'; // 14.3e: 고를 차례인 쪽
  if (s.pendingReturn) return s.pendingReturn.side; // 14.1c: 임무측이 귀환 기지를 고름
  if (s.pendingIntercept) return s.pendingIntercept.stage === 'abort' ? s.pendingIntercept.side : otherSide(s.pendingIntercept.side); // 14.5 요격은 방어측, 14.3d 임무기 이탈은 임무측이 고름
  if (s.titleWait) return s.titleWait.side; // 타이틀 규칙의 결정 대기 (예: Sicily II 시나리오 5 요격 선택)
  const p = s.pending;
  if (p && p.stage !== 'done') return p.stage === 'defSupply' || p.stage === 'defender' ? otherSide(p.attackerSide) : p.attackerSide;
  if (s.setupPhase) return setupSide(s) ?? 'either';
  switch (c.t) {
    case 'setPortHits': case 'setShipping': case 'setGroundSupport': case 'toggleSupplyPrefer': return 'either';
    case 'toggleSupplySkip': case 'toggleForage': return s.units.find((u) => u.id === c.a[0])?.side ?? 'either';
    case 'consolidateAir': return s.aircraft.find((a) => a.id === c.a[0])?.side ?? 'either'; // 13.9 (4): 어느 페이즈든 소유자
    case 'chooseFirst': { const r = s.firstPlayerRolls; return r ? (r.axis > r.allied ? 'axis' : 'allied') : 'either'; } // 2.3: 굴림에서 이긴 쪽이 고름
    // 2.3: 첫 플레이어를 굴린 단계는 이긴 쪽이 고르고 넘김 — 진 쪽이 '다음'으로 기본값(먼저)을 정해 버리지 않게
    case 'next': if (currentStep(s.pos).id === 'firstPlayer' && s.firstPlayerRolls) { const r = s.firstPlayerRolls; return r.axis > r.allied ? 'axis' : 'allied'; } break;
  }
  return actingSide(s.pos) ?? 'either';
}

export const mayIssue = (s: GameState, c: Command, side: Side): boolean => { const a = actorOf(s, c); return a === 'either' || a === side; };

/**
 * 직접 굴리기: 명령을 미리 해 보고(결과는 버림) 주사위를 쓰는지, 누가 굴리는지.
 * 상대 진영의 굴림이 섞인 행동(요격·대공·공중전, 첫 플레이어 결정)은 양쪽이 모두 굴린다.
 * 규칙 위반이면 RuleError (굴리기 전에 알 수 있게)
 */
/** 굴리기 전에 보여 줄 굴림 묶음 (결과는 빼고): 알림 제목과 굴림마다 무엇에 대한 것인지·주사위 수 */
export interface RollGroup { title: string; items: Array<{ place: string; n: number }> }

/**
 * 이 명령이 주사위를 굴리는가, 누가 굴리는가, 굴리기 전 창에 무엇을 보일까.
 * 미리 한 번만 돌려 보면 그 결과에 딸린 굴림(ALT 실패 뒤 LST 복귀, 노획 등)까지 드러나 결과가 새어 나간다 —
 * 그래서 굴린 사람이 낼 값(salt)을 여러 가지로 바꿔 돌려 보고, 모든 경우에 나오는 굴림만 보인다 (결과와 상관없이 처음부터 정해진 굴림).
 * 실제 결과는 굴림 버튼을 누를 때 낸 값으로 정해진다 ('rolled' 명령). 굴릴 사람은 어느 경우에든 나오는 쪽을 모두 (합집합)
 */
export function rollCheck(ctx: Ctx, s: GameState, c: Command, issuer?: Side): { rolls: boolean; rollers: Actor[]; lines: string[]; dice: number; after?: string; groups?: RollGroup[]; runs?: string[][] } {
  const first = applyCommand(ctx, s, c); // 규칙 위반이면 여기서 RuleError
  if (first.rng.seed === s.rng.seed) return { rolls: false, rollers: [], lines: [], dice: 0 };
  const SALTS = [0x1a2b, 0x3c4d, 0x5e6f, 0x7a8b, 0x9cad, 0xbecf];
  const runs = [first, ...SALTS.map((salt) => { try { return applyCommand(ctx, s, cmd('rolled', salt, c)); } catch { return null; } }).filter((x): x is GameState => !!x)];
  const linesOf = (n: GameState) => n.log.slice(s.log.length);
  // 결과에 따라 생긴 굴림(followUp — LST 복귀·노획 등)은 아무리 자주 나와도 미리 보이지 않음
  const groupsOf = (n: GameState): RollGroup[] => (n.notices ?? []).slice((s.notices ?? []).length).filter((x) => x.tone === 'roll' && !x.followUp)
    .map((x) => ({ title: x.title, items: (x.steps ?? []).map((st) => ({ place: st.place, n: st.dice.length })) }));
  // 모든 경우에 나오는 묶음·대상만 (대상 이름에 결과가 섞인 것 — 예: '… 산개 3·5 → 41.09' — 은 경우마다 달라 빠짐)
  const all = runs.map(groupsOf);
  const groups: RollGroup[] = all[0]!.filter((g) => all.every((gs) => gs.some((x) => x.title === g.title))).map((g) => ({
    title: g.title,
    items: g.items.filter((it) => all.every((gs) => gs.some((x) => x.title === g.title && x.items.some((y) => y.place === it.place))))
      .map((it) => ({ place: it.place, n: Math.min(...all.map((gs) => gs.find((x) => x.title === g.title)!.items.find((y) => y.place === it.place)!.n)) })),
  }));
  const dice = Math.min(...runs.map((n) => n.lastRolls?.length ?? 0)); // 화면의 빈 주사위 수 — 경우마다 다르면 적은 쪽
  const after = c.t === 'next' ? describeStep(first) : undefined;
  const extra = { ...(after ? { after } : {}), ...(groups.length ? { groups } : {}) };
  const lineRuns = runs.map(linesOf);
  // 상대 진영의 굴림이 섞인 경우 (기록 문구로 찾음 — 문구를 바꾸면 여기도):
  // 요격·대공·공중전(14), 첫 플레이어 결정(2.3), Sicily II 지상 지원 굴림(1.9a 양측), 해안 방어 충성도 검사(2.6b 추축),
  // LST 복귀 굴림(3.2c C 연합), 항공 기지 노획 굴림(9.14f 기지를 잃는 쪽) — 어느 경우에든 나오면 양쪽이 굴림 (어느 경우인지는 드러내지 않음)
  const both = lineRuns.some((ls) => /요격|대공 사격|공중전|첫 플레이어 결정|지상 지원 폭격 굴림|충성도 검사|\(3\.2c C\)|항공 기지 노획/.test(ls.join(' / ')));
  if (both) return { rolls: true, rollers: ['allied', 'axis'], lines: lineRuns[0]!, dice, runs: lineRuns, ...extra };
  const a = actorOf(s, c);
  return { rolls: true, rollers: [a === 'either' ? issuer ?? 'either' : a], lines: lineRuns[0]!, dice, runs: lineRuns, ...extra };
}

/** 하나씩 굴리기의 한 굴림 (굴림 알림의 한 줄): 어느 주사위(순서 번호)를 썼는지와 결과 */
export interface EachItem { title: string; place: string; dice: number[]; idx: number[]; result: string; detail?: string; mod?: string; hex?: string; severity?: number }

/**
 * 하나씩 굴리기: salts(주사위 순서별 값, 아직 안 굴린 것은 null)로 돌려 보고, 굴림 알림의 줄마다 쓴 주사위 순서를 찾는다.
 * 앞 줄의 주사위가 모두 정해졌으면 그 줄의 결과는 뒤 주사위와 상관없이 고정 — 화면은 정해진 줄만 보여 주고, 다음 줄은 버튼을 누를 때 정함.
 * 결과에 딸린 굴림(followUp)은 줄로 내지 않음 (그 주사위는 마지막에 함께 정해짐)
 */
export function eachPreview(ctx: Ctx, s: GameState, c: Command, salts: Array<number | null>): { next: GameState; items: EachItem[]; total: number } {
  const next = applyCommand(ctx, s, cmd('rolledEach', salts, c));
  const rolls = next.lastRolls ?? [];
  const items: EachItem[] = [];
  let ptr = 0;
  for (const n of (next.notices ?? []).slice((s.notices ?? []).length)) {
    if (n.tone !== 'roll' || n.followUp) continue;
    for (const st of n.steps ?? []) {
      const d = st.dice ?? [];
      if (!d.length) continue;
      // 주사위 순서에서 이 줄의 눈이 처음 나오는 자리 (앞 줄 뒤에서부터 — 사이의 딸린 굴림은 건너뜀)
      let at = -1;
      for (let j = ptr; j + d.length <= rolls.length; j++) if (d.every((v, k) => rolls[j + k] === v)) { at = j; break; }
      if (at < 0) continue;
      items.push({ title: n.title, place: st.place, dice: [...d], idx: d.map((_, k) => at + k), result: st.result, ...(st.detail ? { detail: st.detail } : {}), ...(st.mod ? { mod: st.mod } : {}), ...(st.hex ? { hex: st.hex } : {}), ...(st.severity !== undefined ? { severity: st.severity } : {}) });
      ptr = at + d.length;
    }
  }
  return { next, items, total: rolls.length };
}
