// 항공 (OCS 4.3 14.0, 15.0): 정비, 임무, 공중전, 요격, 대공, 항공 수송·공수, 기지 이동, 항공 저지.

import { coreOn } from './options';
import { featureOn } from './options';
import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import { activeAirAt, activeAirLimit, airbaseAt, dumpHex, rebaseLeft, useRebase, combatUnitsAt, dumpsAt, enemyNonCombatAt, logp, RuleError, unitById, unitsAt, type GameRules, type GameState, notify, type NoticeStep } from './game';
import { enemyZoc, negatedHexes } from './movement';
import { d6, roll2d6 } from './rng';
import { actingSide, currentStep } from './sequence';
import { accessibleDumps, payTokens, type Ctx, type SupplyPlan } from './supply';
import { specializedCombat } from './combat';
import { hasSpotter, resolveFacilityBarrage, resolveUnitBarrage, antiShip, spotterFaction, noSpotterReason } from './barrage';
import {
  AIR_DROP_SUCCESS, AIR_LOSS_DIE, airCombatResult, FLAK_KILL, MISSION_LOSS,
} from '../rules/ocs43-charts';
import {
  airFace, effectiveMA, isCombatUnit, isFighter, isTransport, onMap, otherSide, transportEquivalent, type Unit,
  type Aircraft, type Ship, type Side, landedTransportBlock,
} from './units';

export function isOffMap(base: string | null): boolean { return !!base && base.startsWith('off:'); }

/** 기지 → 목표 거리 (헥스). 오프맵 기지는 게임 규칙의 AEP 거리 (Sicily II 1.5a: 박스 ↔ AEP 적힌 헥스 수, 양방향)
 * 목표가 오프맵 박스면 거꾸로 셈, 박스 → 박스는 지도의 AEP를 거쳐 (박스 → AEP … AEP → 박스) */
export function airDistance(ctx: Ctx, base: string, target: HexId): number {
  const f = ctx.rules.offMapBaseRange;
  if (isOffMap(base) && isOffMap(target)) {
    if (base === target) return 0;
    if (!f) return Infinity;
    const to = target.slice(4);
    let best = Infinity;
    for (const [id, h] of ctx.map.hexes) {
      const v = (h.features.aep as Record<string, number> | undefined)?.[to];
      if (v !== undefined) best = Math.min(best, f(ctx.map, base.slice(4), id) + v);
    }
    return best;
  }
  if (isOffMap(target)) return f?.(ctx.map, target.slice(4), base) ?? Infinity;
  if (isOffMap(base)) return f?.(ctx.map, base.slice(4), target) ?? Infinity;
  return hexDistance(base, target);
}

function friendlyBases(s: GameState, ctx: Ctx, side: Side): string[] {
  const on = s.airbases.filter((b) => b.side === side).map((b) => b.hex);
  const off = (ctx.rules.offMapBases?.[side] ?? []).map((n) => `off:${n}`);
  // 18.2: 지도 위 아군 항모도 기지 (그 항모 헥스)
  const cv = s.ships.filter((x) => x.side === side && x.kind === 'carrier' && !x.dead && x.hex && !x.hex.startsWith('box:')).map((x) => x.hex!);
  return [...new Set([...on, ...off, ...cv])];
}

// ---------------- 항모 (18.2) ----------------
// 항모 탑재기는 carrierId로 항모에 묶이고, base는 늘 그 항모의 헥스 (명령마다 syncCarrierPlanes가 맞춤).
// 그래서 임무 거리·경계 영공·지도 그림은 항모가 있는 헥스에서 (18.2c)

/** 그 헥스의 아군 항모 */
export function carriersAt(s: GameState, side: Side, hex: string): Ship[] {
  return s.ships.filter((x) => x.side === side && x.kind === 'carrier' && !x.dead && x.hex === hex);
}
/** 항모에 실린 기체 (활성·비활성 모두 — 18.2a) */
export function carrierPlanes(s: GameState, ship: Ship): Aircraft[] {
  return s.aircraft.filter((a) => !a.dead && a.carrierId === ship.id);
}
/** 18.2a: 이 기체들을 이 항모에 더 실을 수 있는가 (용량·타이틀 제한) */
export function carrierRoom(s: GameState, ctx: Ctx, ship: Ship, planes: Aircraft[]): boolean {
  if (ship.dead || planes.some((a) => a.side !== ship.side || (ctx.rules.carrierAllows && !ctx.rules.carrierAllows(ship, a)))) return false;
  if (ship.capacity === undefined) return true;
  const add = planes.filter((a) => a.carrierId !== ship.id).length;
  return carrierPlanes(s, ship).length + add <= ship.capacity;
}
/** 이 기체가 그 기지(헥스·오프맵·항모 헥스)에 내릴 수 있는가 */
function baseTakes(s: GameState, ctx: Ctx, a: Aircraft, base: string): boolean {
  if (isOffMap(base) || airbaseAt(s, base)?.side === a.side) return true;
  return carriersAt(s, a.side, base).some((cv) => carrierRoom(s, ctx, cv, [a]));
}

/**
 * 18.2c: 명령 하나가 끝날 때마다 항모 탑재기를 맞춘다.
 * - 이 명령이 옮기지 않은 탑재기는 항모를 따라감 (항모 이동, 오프맵 박스로 감, 침몰하면 같이 죽은 유닛 더미로)
 * - 이 명령이 기체를 아군 항모 헥스(항공 기지 없음)에 내려놓았으면 그 항모에 실음 (귀환·기지 이동·시작 배치)
 */
export function syncCarrierPlanes(ctx: Ctx, prev: GameState, s: GameState): void {
  if (!s.ships.some((x) => x.kind === 'carrier') && !s.aircraft.some((a) => a.carrierId)) return;
  const before = new Map(prev.aircraft.map((a) => [a.id, a.base]));
  const sunk: string[] = [];
  for (const a of s.aircraft) {
    if (a.dead) continue;
    if (a.carrierId) {
      const cv = s.ships.find((x) => x.id === a.carrierId);
      const movedByCmd = before.has(a.id) && before.get(a.id) !== a.base;
      if (!movedByCmd) {
        if (!cv || cv.dead) { a.dead = true; a.active = false; a.base = null; a.carrierId = undefined; sunk.push(a.name); continue; }
        if (cv.hex) a.base = cv.hex;
        continue;
      }
      a.carrierId = undefined; // 이 명령이 다른 곳으로 옮김 — 아래에서 다시 판단
    }
    if (a.base && !isOffMap(a.base) && !a.base.startsWith('box:') && !airbaseAt(s, a.base) && a.arrivesTurn === undefined) {
      const cv = carriersAt(s, a.side, a.base).find((x) => carrierRoom(s, ctx, x, [a]));
      if (cv) a.carrierId = cv.id;
    }
  }
  if (sunk.length) logp(s, `  항모와 함께 죽은 유닛 더미로 (18.2c): ${sunk.join(', ')}`);
}

/** 아직 항모에 묶이지 않은 기체가 아군 항모 헥스(항공 기지 없음)에 있는가 — 이전 버전 저장·시나리오 시작 배치 */
export function unattachedCarrierPlanes(s: GameState): boolean {
  if (!s.ships.some((x) => x.kind === 'carrier' && !x.dead)) return false;
  return s.aircraft.some((a) => !a.dead && !a.carrierId && a.base && a.arrivesTurn === undefined && !isOffMap(a.base) && !airbaseAt(s, a.base) && s.ships.some((x) => x.kind === 'carrier' && !x.dead && x.side === a.side && x.hex === a.base));
}

function activeLimit(s: GameState, base: string): number {
  if (isOffMap(base)) return Infinity;
  if (!airbaseAt(s, base)) return s.ships.some((x) => x.kind === 'carrier' && !x.dead && x.hex === base) ? Infinity : 0; // 항모는 용량만 (18.2a)
  return activeAirLimit(s, base); // 14.2a, 15.2D
}

/** 경계 영공 (14.4c): 활성 전투기가 있는 기지에서 10헥스 */
export function inPatrolZone(s: GameState, ctx: Ctx, side: Side, hex: HexId): boolean {
  return s.aircraft.some((a) => !a.dead && a.side === side && a.active && isFighter(a) && a.base && airDistance(ctx, a.base, hex) <= 10);
}

// ---------------- 정비 (15.1) ----------------

export function refit(s: GameState, ctx: Ctx, base: string, aircraftIds: string[], plan?: SupplyPlan): void {
  if (currentStep(s.pos).id !== 'refit') throw new RuleError('항공 유닛 정비 페이즈이 아님');
  const side = actingSide(s.pos)!;
  const planes = aircraftIds.map((id) => air(s, id));
  for (const a of planes) if (a.side !== side || a.base !== base || a.active || a.dead) throw new RuleError(`${a.name}: 이 기지의 비활성 아군기만`);
  // 18.2b: 항모는 실린 기체 전부(손상이면 2기), 보급 비용 없음. 항모별로 센다
  if (planes.some((a) => a.carrierId)) {
    if (planes.some((a) => !a.carrierId)) throw new RuleError('항모 탑재기와 기지 항공기는 따로 정비');
    const byCv = new Map<string, Aircraft[]>();
    for (const a of planes) (byCv.get(a.carrierId!) ?? byCv.set(a.carrierId!, []).get(a.carrierId!)!).push(a);
    for (const [id, list] of byCv) {
      const cv = s.ships.find((x) => x.id === id);
      if (!cv || cv.dead) throw new RuleError('항모 없음');
      const limit = ctx.rules.carrierRefitLimit?.(cv) ?? (cv.damaged ? 2 : Infinity);
      const used = (s.carrierRefitUsed ??= {})[id] ?? 0;
      if (used + list.length > limit) throw new RuleError(`${cv.name}: 이번 정비 페이즈에 ${limit}기까지 (18.2b${cv.damaged ? ' — 손상 항모는 2기' : ''}, 이미 ${used}기)`);
      s.carrierRefitUsed[id] = used + list.length;
      for (const a of list) a.active = true;
      logp(s, `${cv.name} (항모): ${list.map((a) => a.name).join(', ')} 정비 (18.2b, 보급 없음)`);
    }
    return;
  }
  if (isOffMap(base)) {
    // 오프맵 기지: 비용 없음, 기지별 페이즈당 정비 한도 (Sicily II 1.4b)
    const name = base.slice(4), limit = ctx.rules.offMapRefitLimit?.[name] ?? Infinity;
    const used = (s.offMapRefitUsed ??= {})[name] ?? 0;
    if (used + planes.length > limit) throw new RuleError(`${name} 항공 유닛 정비 한도 ${limit}기 (이번 페이즈 ${used}기 사용)`);
    s.offMapRefitUsed[name] = used + planes.length;
    for (const a of planes) a.active = true;
    logp(s, `${name}: ${planes.map((a) => a.name).join(', ')} 정비 (${used + planes.length}/${limit === Infinity ? '∞' : limit})`);
    return;
  }
  const ab = airbaseAt(s, base);
  if (!ab || ab.side !== side) throw new RuleError('아군 항공 기지가 아님');
  if (ab.refitted) throw new RuleError('이 기지는 이번 페이즈에 이미 정비 (15.1A)');
  const perLevel = (featureOn(s, ctx.rules, 'slowRefit') ? ctx.rules.refitPerLevel?.(side) : undefined) ?? 2;
  const max = ab.strip ? 1 : ab.level * perLevel;
  if (planes.length > max) throw new RuleError(`이 기지는 ${max}기까지 (15.1B${perLevel !== 2 ? ', 레벨당 ' + perLevel + '기' : ''})`);
  if (enemyZoc(s, ctx.map, side).has(base) && !negatedHexes(s, side).has(base)) throw new RuleError('적 ZOC 안 기지는 정비 불가 (15.1C)');
  const activeNow = s.aircraft.filter((a) => a.base === base && a.active && !a.dead).length;
  if (activeNow + planes.length > activeLimit(s, base)) throw new RuleError(`활성 항공기 한도 ${activeLimit(s, base)} (14.2a)`);
  const free = ctx.rules.freeRefit?.(s, ctx, side, base, planes) ?? null;
  let from = '';
  if (!free) {
    const acc = accessibleDumps(s, ctx, side, base, null);
    const ids = plan ? Object.entries(plan).filter(([, n]) => n > 0) : [];
    if (plan) {
      // 플레이어가 고른 저장소 (보급원 표): 기지에 닿는 저장소에서 합 1T
      if (ids.reduce((a, [, n]) => a + n, 0) !== 1) throw new RuleError('정비 보급은 1T (15.1B)');
      const [id] = ids[0]!;
      const a = acc.find((x) => x.dump.id === id);
      if (!a) throw new RuleError('그 저장소는 이 기지에 닿지 않음 (12.3)');
      if (!a.dump.unlimited) { if (a.dump.tokens < 1) throw new RuleError('그 저장소에 보급이 없음'); a.dump.tokens -= 1; }
      from = ` — ${(dumpHex(s, a.dump) ?? '?')} 저장소${a.via ? ' (사령부 경유)' : ''}`;
    } else {
      const before = new Map(acc.map((x) => [x.dump.id, x.dump.tokens]));
      if (!payTokens(acc, 1)) throw new RuleError('정비 1T를 받을 보급 저장소 없음 (15.1B)');
      const used = acc.find((x) => x.dump.tokens !== before.get(x.dump.id));
      if (used) from = ` — ${(dumpHex(s, used.dump) ?? '?')} 저장소`;
    }
  }
  ab.refitted = true;
  for (const a of planes) a.active = true;
  logp(s, `${base}: ${planes.map((a) => a.name).join(', ')} 정비 (${free ?? `1T${from}`})`);
}

// ---------------- 감소한 항공기 통합 (13.9 4) ----------------

/** 13.9 (4)에 걸리는 이유 (없으면 null): 같은 종류·수치·상태(활성/비활성)의 감소한 항공기 둘이 같은 기지. 어느 페이즈든 */
export function consolidateAirIssue(a: Aircraft, b: Aircraft): string | null {
  if (a.id === b.id || a.dead || b.dead || a.side !== b.side) return '같은 진영의 항공기 둘만';
  if (a.stepsLost !== 1 || b.stepsLost !== 1) return '둘 다 감소한 항공기만 (13.9 4)';
  if (!a.base || a.base !== b.base || a.arrivesTurn !== undefined || b.arrivesTurn !== undefined) return '같은 기지(헥스·오프맵 박스)에 있어야 함 (13.9 4)';
  const k = (x: Aircraft) => JSON.stringify([x.airType, x.nationality ?? '', x.range, x.full, x.reduced]);
  if (k(a) !== k(b)) return '같은 종류·수치의 항공기끼리만 (13.9 4)';
  if (a.active !== b.active) return '활성/비활성 상태가 같아야 함 (13.9 4)';
  return null;
}

/** 13.9 (4): 감소한 항공기 둘 → keep을 완편으로, other는 죽은 유닛 더미로 */
export function consolidateAircraft(s: GameState, keepId: string, otherId: string): void {
  const keep = air(s, keepId), other = air(s, otherId);
  const why = consolidateAirIssue(keep, other);
  if (why) throw new RuleError(why);
  keep.stepsLost = 0;
  keep.flown = keep.flown || other.flown;
  other.dead = true; other.base = null; other.stepsLost = 0; other.active = false;
  logp(s, `항공기 통합 (13.9): ${keep.name} + ${other.name} → ${keep.name} 완편, ${other.name}은 죽은 유닛 더미로`);
}

function air(s: GameState, id: string): Aircraft {
  const a = s.aircraft.find((x) => x.id === id);
  if (!a) throw new RuleError(`항공기 없음: ${id}`);
  return a;
}

/** 지도 트랙에서 남은 GS 횟수를 직접 정함 */
export function setGroundSupport(s: GameState, side: Side, n: number): void {
  const v = Math.max(0, Math.min(6, Math.round(n)));
  const was = s.gsAvail?.[side];
  if (was === v) return;
  (s.gsAvail ??= {})[side] = v;
  logp(s, `[수동 조정] ${side === 'allied' ? '연합' : '추축'} 지상 지원 폭격 남은 횟수 ${was ?? '제한 없음'} → ${v}`);
}

// ---------------- 공중전 (14.3) ----------------

function stepLoss(s: GameState, a: Aircraft): void {
  a.stepsLost = (a.stepsLost + 1) as 0 | 1 | 2;
  if (a.stepsLost >= 2) { a.dead = true; a.active = false; a.base = null; logp(s, `  ✖ ${a.name} 격추`); }
  else logp(s, `  − ${a.name} 손상`);
}

/** 공중전: 반환 = 남은 공격측(임무측) 기체 */
function airCombat(s: GameState, attackers: Aircraft[], defenders: Aircraft[], onAbort: (a: Aircraft, wasAttacker: boolean) => void): Aircraft[] {
  let A = attackers.filter((a) => !a.dead), D = defenders.filter((a) => !a.dead);
  for (let round = 0; round < 30; round++) {
    if (!A.length || !D.length) break;
    let atkSide = A, defSide = D, swapped = false;
    if (!A.some((a) => !airFace(a).airCombatParen)) {
      if (!D.some((a) => !airFace(a).airCombatParen)) break; // 14.3a
      atkSide = D; defSide = A; swapped = true;             // 14.3c
    }
    const pa = [...atkSide].filter((a) => !airFace(a).airCombatParen).sort((x, y) => acRating(y) - acRating(x))[0]!;
    const pd = [...defSide].sort((x, y) => acRating(y) - acRating(x))[0]!;
    const r = roll2d6(s.rng);
    const mod = r.total + acRating(pa) - acRating(pd);
    const res = airCombatResult(mod);
    logp(s, `  공중전: ${pa.name} vs ${pd.name} — ${r.total}+${acRating(pa)}−${acRating(pd)}=${mod} → ${res === 'attacker' ? '공격기 이탈' : res === 'both' ? '둘 다 이탈' : '방어기 이탈'}`);
    const aborted: Aircraft[] = [];
    if (res !== 'defender') aborted.push(pa);
    if (res !== 'attacker') aborted.push(pd);
    for (const x of aborted) {
      const die = d6(s.rng);
      if (die >= AIR_LOSS_DIE) stepLoss(s, x);
      const wasMission = swapped ? x === pd : x === pa;
      onAbort(x, attackers.includes(x));
      void wasMission;
    }
    A = A.filter((a) => !aborted.includes(a) && !a.dead);
    D = D.filter((a) => !aborted.includes(a) && !a.dead);
  }
  return A;
}

// ---------------- 라운드마다 고르는 공중전 (14.3e) ----------------

/** 공중전 한 라운드의 기록 (화면의 라운드 카드용) */
export interface AirRound {
  /** 이 라운드의 공격측 진영 (14.3c: 괄호 없는 기체가 없으면 바뀜) */
  aSide: Side;
  a: string; d: string;
  aName: string; dName: string;
  aImg?: string | null; dImg?: string | null;
  dice: number[];
  aRating: number; dRating: number; total: number;
  result: 'attacker' | 'defender' | 'both';
  losses: Array<{ id: string; name: string; die: number; hit: boolean; killed: boolean }>;
}
/** 진행 중인 공중전. 공격측(14.3c)이 괄호 없는 기체 하나를 고르고, 방어측이 아무 기체 하나를 고른다 (14.3e B) */
export interface AirCombatState {
  /** base = 목표 기지의 적 활성기와 (14.2f C), intercept = 요격 (14.5) */
  kind: 'base' | 'intercept';
  /** 공중전을 건 쪽 (base: 임무측, intercept: 요격측) */
  initSide: Side;
  initIds: string[];
  otherIds: string[];
  pickAtk?: string;
  pickDef?: string;
  rounds: AirRound[];
  /** 남은 고르기를 자동(가장 강한 기체)으로 하는 진영 */
  auto: Side[];
  /** 이탈한 기체 */
  aborted: string[];
  mission: { side: Side; opts: MissionOpts; target: HexId; missionIds: string[]; extras: string[]; hadEnemy: boolean;
    /** 타이틀 규칙이 시작한 공중전 (예: Sicily II 시나리오 5 공수 강하 요격): 끝나면 GameRules.afterTitleAirCombat로 넘긴다 */
    title?: string; titleData?: unknown };
}

/** 공중전 등급: 인쇄 값, 선택 규칙 21.4 A로 항속의 1/2보다 멀리 날아온 기체는 −1 */
export const acRating = (a: Aircraft) => airFace(a).airCombat - (a.longRange ? 1 : 0);
const byRating = (x: Aircraft, y: Aircraft) => acRating(y) - acRating(x);

function acAlive(s: GameState, ac: AirCombatState, ids: string[]): Aircraft[] {
  return ids.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is Aircraft => !!a && !a.dead && a.active && !ac.aborted.includes(a.id));
}

/** 이번 라운드의 공격측·방어측 (null = 공중전 끝) */
function acRoles(s: GameState, ac: AirCombatState): { atk: Aircraft[]; def: Aircraft[]; atkSide: Side } | null {
  const A = acAlive(s, ac, ac.initIds), D = acAlive(s, ac, ac.otherIds);
  if (!A.length || !D.length) return null;
  const open = (l: Aircraft[]) => l.some((a) => !airFace(a).airCombatParen);
  if (open(A)) return { atk: A, def: D, atkSide: ac.initSide };
  if (open(D)) return { atk: D, def: A, atkSide: otherSide(ac.initSide) }; // 14.3c
  return null; // 14.3a: 양쪽 다 괄호 수치뿐 — 서로 무시
}

/** 지금 누가 무엇을 골라야 하는가 (null = 고를 것 없음) */
export function airCombatWaiting(s: GameState): { side: Side; role: 'atk' | 'def'; candidates: Aircraft[]; against?: Aircraft } | null {
  const ac = s.airCombat; if (!ac) return null;
  const r = acRoles(s, ac); if (!r) return null;
  if (!ac.pickAtk) return { side: r.atkSide, role: 'atk', candidates: r.atk.filter((a) => !airFace(a).airCombatParen).sort(byRating) };
  return { side: otherSide(r.atkSide), role: 'def', candidates: [...r.def].sort(byRating), against: s.aircraft.find((a) => a.id === ac.pickAtk) };
}

function startAirCombat(s: GameState, ctx: Ctx, kind: AirCombatState['kind'], initSide: Side, init: Aircraft[], other: Aircraft[], mission: AirCombatState['mission']): void {
  s.lastAirCombat = null;
  s.airCombat = { kind, initSide, initIds: init.map((a) => a.id), otherIds: other.map((a) => a.id), rounds: [], auto: [], aborted: [], mission };
  stepAirCombat(s, ctx);
}

/** '나머지 자동'을 고른 쪽만 대신 고르고, 둘 다 고르면 라운드를 굴린다. 누가 골라야 하면 멈춤 — 고를 기체가 하나뿐이어도
 *  공중전 창에서 그 기체를 직접 내보내게 (1대 1도 절차를 건너뛰지 않음) */
function stepAirCombat(s: GameState, ctx: Ctx): void {
  for (let i = 0; i < 60; i++) {
    const ac = s.airCombat; if (!ac) return;
    const r = acRoles(s, ac);
    if (!r) { finishAirCombat(s, ctx); return; }
    const atkC = r.atk.filter((a) => !airFace(a).airCombatParen).sort(byRating);
    if (ac.pickAtk && !atkC.some((a) => a.id === ac.pickAtk)) ac.pickAtk = undefined;
    if (!ac.pickAtk) {
      if (ac.auto.includes(r.atkSide)) ac.pickAtk = atkC[0]!.id;
      else return;
    }
    const defC = [...r.def].sort(byRating);
    if (ac.pickDef && !defC.some((a) => a.id === ac.pickDef)) ac.pickDef = undefined;
    if (!ac.pickDef) {
      if (ac.auto.includes(otherSide(r.atkSide))) ac.pickDef = defC[0]!.id;
      else return;
    }
    resolveAirRound(s, ctx, ac, air(s, ac.pickAtk), air(s, ac.pickDef), r.atkSide);
    ac.pickAtk = undefined; ac.pickDef = undefined;
  }
}

function resolveAirRound(s: GameState, ctx: Ctx, ac: AirCombatState, pa: Aircraft, pd: Aircraft, aSide: Side): void {
  const fa = airFace(pa), fd = airFace(pd);
  const rr = roll2d6(s.rng);
  const total = rr.total + acRating(pa) - acRating(pd);
  const res = airCombatResult(total);
  logp(s, `  공중전: ${pa.name} vs ${pd.name} — ${rr.total}+${acRating(pa)}−${acRating(pd)}=${total} → ${res === 'attacker' ? '공격기 이탈' : res === 'both' ? '둘 다 이탈' : '방어기 이탈'}`);
  const round: AirRound = { aSide, a: pa.id, d: pd.id, aName: pa.name, dName: pd.name, aImg: pa.images?.[pa.stepsLost && pa.images[1] ? 1 : 0] ?? null, dImg: pd.images?.[pd.stepsLost && pd.images[1] ? 1 : 0] ?? null, dice: rr.dice ?? [rr.total], aRating: acRating(pa), dRating: acRating(pd), total, result: res, losses: [] };
  const out: Aircraft[] = [];
  if (res !== 'defender') out.push(pa);
  if (res !== 'attacker') out.push(pd);
  const m = ac.mission;
  for (const x of out) {
    const die = d6(s.rng);
    const hit = die >= AIR_LOSS_DIE;
    if (hit) stepLoss(s, x);
    round.losses.push({ id: x.id, name: x.name, die, hit, killed: x.dead });
    ac.aborted.push(x.id);
    if (x.dead) continue;
    const isInit = ac.initIds.includes(x.id);
    if (ac.kind === 'base') {
      if (isInit) returnToBase(s, ctx, x, m.target, false); // 임무기: 임무 이탈, 기지로 (14.1c)
      else x.active = false;                                  // 기지의 방어기: 비활성
    } else {
      if (isInit) { x.active = false; logp(s, `  ${x.name} 비활성`); }                       // 진 요격기 (14.5)
      else if (m.extras.includes(x.id)) { x.active = false; logp(s, `  ${x.name} 비활성 (14.4d)`); }
      else returnToBase(s, ctx, x, m.target, false);                                         // 임무기 이탈
    }
  }
  ac.rounds.push(round);
}

function finishAirCombat(s: GameState, ctx: Ctx): void {
  const ac = s.airCombat; if (!ac) return;
  s.airCombat = null;
  s.lastAirCombat = ac;
  const m = ac.mission;
  const survivors = m.missionIds.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is Aircraft => !!a && !a.dead && a.active && !ac.aborted.includes(a.id));
  if (m.title) { ctx.rules.afterTitleAirCombat?.(s, ctx, m.title, m.titleData, survivors, ac.aborted); return; }
  // 14.3d C: 공중전이 끝난 뒤 임무측은 살아남은 임무기를 자발적으로 빼(임무 중단, 기지로) 대공·임무를 피할 수 있다
  // 전투기 소탕(14.6)은 공중전이 끝나면 이기든 지든 기지로 돌아가므로 물을 것이 없음
  if (survivors.length && !m.opts.autoIntercept && m.opts.type !== 'sweep') {
    s.pendingIntercept = { stage: 'abort', side: m.side, opts: m.opts, target: m.target, missionIds: survivors.map((a) => a.id), candidates: survivors.map((a) => a.id), hadEnemy: m.hadEnemy, abort: { when: 'after', kind: ac.kind === 'base' ? 'base' : 'intercept' } };
    logp(s, `  임무측(${m.side === 'axis' ? '추축' : '연합'}) 결정 대기: 공중전 뒤 임무를 계속할 기체 (14.3d C)`);
    return;
  }
  if (ac.kind === 'base') continueAfterBase(s, ctx, m.side, m.opts, survivors, m.target, m.hadEnemy);
  else finishMission(s, ctx, m.side, m.opts, survivors, m.target, m.hadEnemy, null);
}

/**
 * 임무측의 자발적 이탈 (14.3d A·C): keepIds = 계속할 임무기. 나머지는 임무를 그만두고 기지로 돌아가 비활성 (14.1c).
 * 공중전 전(A)에는 적어도 하나는 남아 싸워야 하고, 끝난 뒤(C)에는 모두 빼서 임무를 통째로 그만둘 수 있다
 */
export function chooseMissionAbort(s: GameState, ctx: Ctx, keepIds: string[]): void {
  const p = s.pendingIntercept;
  if (!p || p.stage !== 'abort' || !p.abort) throw new RuleError('임무기 이탈 결정을 기다리는 항공 임무가 없음');
  const keep = new Set(keepIds);
  for (const id of keep) if (!p.candidates.includes(id)) throw new RuleError('이 임무의 기체만 고를 수 있음');
  if (p.abort.when === 'before' && !keep.size) throw new RuleError('공중전 전에는 적어도 하나는 남아 싸워야 함 (14.3d A)');
  const ab = p.abort;
  s.pendingIntercept = null;
  const all = p.candidates.map((id) => air(s, id)).filter((a) => !a.dead && a.active);
  const out = all.filter((a) => !keep.has(a.id));
  for (const a of out) returnToBase(s, ctx, a, p.target, false);
  if (out.length) logp(s, `  임무측 자발적 이탈 (14.3d ${ab.when === 'before' ? 'A' : 'C'}): ${out.map((a) => a.name).join(', ')} — 임무 중단, 기지로`);
  const mission = all.filter((a) => keep.has(a.id) && !a.dead && a.active);
  if (ab.when === 'before') {
    if (ab.kind === 'base') {
      const enemy = (ab.enemyIds ?? []).map((id) => air(s, id)).filter((a) => !a.dead && a.active);
      if (!enemy.length) { continueAfterBase(s, ctx, p.side, p.opts, mission, p.target, p.hadEnemy); return; }
      startAirCombat(s, ctx, 'base', p.side, mission, enemy, { side: p.side, opts: p.opts, target: p.target, missionIds: mission.map((a) => a.id), extras: [], hadEnemy: true });
    } else {
      const icpt = air(s, ab.icptId!);
      const extras = (ab.extrasIds ?? []).map((id) => air(s, id)).filter((a) => !a.dead && a.active);
      startAirCombat(s, ctx, 'intercept', icpt.side, [icpt], [...mission, ...extras], { side: p.side, opts: p.opts, target: p.target, missionIds: mission.map((a) => a.id), extras: extras.map((a) => a.id), hadEnemy: p.hadEnemy });
    }
    return;
  }
  if (!mission.length) logp(s, '  임무측이 모든 임무기를 뺌 — 임무 취소 (14.3d C)');
  if (ab.kind === 'base') continueAfterBase(s, ctx, p.side, p.opts, mission, p.target, p.hadEnemy);
  else finishMission(s, ctx, p.side, p.opts, mission, p.target, p.hadEnemy, null);
}

/**
 * 타이틀 규칙의 요격 공중전 (14.5, 라운드마다 고름): 요격기가 공격측, 임무기와 목표 헥스의 임무 쪽 활성기(14.4d)가 방어측.
 * 끝나면 GameRules.afterTitleAirCombat(title, titleData, 살아남은 임무기, 이탈한 기체)로 넘긴다 — 대공 등 나머지는 타이틀이 처리
 */
export function startTitleIntercept(s: GameState, ctx: Ctx, missionSide: Side, icpt: Aircraft, planes: Aircraft[], target: HexId, type: MissionType, title: string, titleData?: unknown): void {
  logp(s, `  요격: ${icpt.name}`);
  const extras = s.aircraft.filter((a) => !a.dead && a.side === missionSide && a.active && a.base === target && !planes.includes(a));
  if (extras.length) logp(s, `  목표 헥스의 활성기도 공중전 참여: ${extras.map((a) => a.name).join(', ')} (14.4d)`);
  startAirCombat(s, ctx, 'intercept', icpt.side, [icpt], [...planes, ...extras], {
    side: missionSide, opts: { type, aircraftIds: planes.map((a) => a.id), target }, target, missionIds: planes.map((a) => a.id), extras: extras.map((a) => a.id), hadEnemy: false, title, titleData,
  });
}

/** 공중전에서 고르기 (공격측: 괄호 없는 기체, 방어측: 아무 기체) */
export function airCombatPick(s: GameState, ctx: Ctx, id: string): void {
  const w = airCombatWaiting(s);
  if (!w) throw new RuleError('지금 공중전에서 고를 것이 없음');
  if (!w.candidates.some((a) => a.id === id)) throw new RuleError(w.role === 'atk' ? '공격에 나설 수 있는 것은 공중전 수치에 괄호가 없는 기체뿐 (14.3a)' : '이 공중전에 남아 있는 기체만 고를 수 있음');
  if (w.role === 'atk') s.airCombat!.pickAtk = id; else s.airCombat!.pickDef = id;
  stepAirCombat(s, ctx);
}

/** 이 진영의 남은 고르기를 자동(가장 강한 기체)으로 */
export function airCombatAuto(s: GameState, ctx: Ctx, side: Side): void {
  const ac = s.airCombat;
  if (!ac) throw new RuleError('진행 중인 공중전이 없음');
  if (!ac.auto.includes(side)) ac.auto.push(side);
  stepAirCombat(s, ctx);
}

// ---------------- 임무 ----------------

export type MissionType = 'barrage' | 'facility' | 'trainbusting' | 'antiship' | 'hipshoot' | 'sweep' | 'transport' | 'drop' | 'transfer';

export interface MissionOpts {
  type: MissionType;
  aircraftIds: string[];
  target: HexId | string;
  facility?: 'port' | 'airbase';
  shipId?: string;
  /** 수송·공수 화물 */
  cargoUnitIds?: string[];
  cargoTokens?: number;
  /** 수송 거리 방식 (14.9e) */
  rangeMode?: 'double' | 'normal' | 'half';
  /** 요격(14.5)을 방어측에게 묻지 않고 자동으로 (가장 강한 전투기) — 시험·일괄 처리용. 기본은 방어측이 고름 */
  autoIntercept?: boolean;
  glider?: boolean;
  /** 21.12a XYZ 수송 (선택 규칙): Y(target)에서 내리고 다시 실어 Z 기지로 — Z에서 내리고 비활성 */
  xyz?: { z: string; cargoUnitIds?: string[]; cargoTokens?: number };
  /** 21.12a XYZ의 둘째 구간 (엔진 안에서만): Z에 내린 뒤 귀환 없이 Z에 비활성 */
  xyzLeg2?: boolean;
  /** 판정을 한 단계씩 (화면): 요격·공중전 뒤 대공 → 포격(또는 공수 짐 하나씩)을 따로 굴림 — 옛 기보(없음)는 한 번에 */
  stepwise?: boolean;
}

/** 글라이더를 끄는 수송기 (카운터 이름의 '+Gldr', 예: Sicily II C-47+Gldr·Halifax+Gldr·Ju.52+Gldr) — 14.10e */
export function towsGlider(a: Aircraft): boolean {
  return isTransport(a) && /\+\s*Gldr/i.test(a.name);
}

const MOVE_SEG = ['mv.move', 're.move', 'ex.move'];
const BARRAGE_SEG = ['mv.barrage', 're.barrage', 'ex.barrage'];

/**
 * 화면이 임무 버튼을 미리 끌 때 쓰는 판정: 날씨(14.1f)와 타이틀 훅 missionBlocked (예: Case Blue 3.4b).
 * flyMission과 같은 페이즈·거리 계산. 목표를 아직 안 골랐으면 거리 제한은 보지 않음
 */
export function missionPrecheck(s: GameState, ctx: Ctx, type: MissionType, aircraftIds: string[], target: string | null): string | null {
  const step = currentStep(s.pos);
  const side = actingSide(s.pos);
  if (!side) return null;
  const phase = step.groundMove ?? (step.id.startsWith('mv') ? 'movement' : step.id.startsWith('re') ? 'reaction' : 'exploitation');
  if (ctx.rules.flightAllowed && !ctx.rules.flightAllowed(s.weather, phase)) return `날씨(${s.weather})로 비행 불가 (14.1f)`;
  if (!ctx.rules.missionBlocked) return null;
  const planes = aircraftIds.map((id) => s.aircraft.find((a) => a.id === id)).filter((a): a is Aircraft => !!a);
  const onMapTarget = !!target && !isOffMap(target);
  return ctx.rules.missionBlocked(s, { side, phase, type, dist: planes.map((a) => (onMapTarget && a.base && !isOffMap(a.base) ? airDistance(ctx, a.base, target as HexId) : 0)), aircraft: planes, target });
}

export function flyMission(s: GameState, ctx: Ctx, o: MissionOpts): void {
  const step = currentStep(s.pos);
  const side = actingSide(s.pos);
  if (!side) throw new RuleError('지금은 항공 임무 단계가 아님');
  const inMove = MOVE_SEG.includes(step.id), inBarrage = BARRAGE_SEG.includes(step.id);
  const needMove = ['sweep', 'transport', 'drop', 'transfer', 'hipshoot'].includes(o.type);
  if (needMove && !inMove) throw new RuleError('이 임무는 이동 단계에만 (14.2e)');
  if (!needMove && !inBarrage) throw new RuleError('이 임무는 포격 단계에만 (14.2e)');
  const phase = step.groundMove ?? (step.id.startsWith('mv') ? 'movement' : step.id.startsWith('re') ? 'reaction' : 'exploitation');
  if (ctx.rules.flightAllowed && !ctx.rules.flightAllowed(s.weather, phase)) throw new RuleError(`날씨(${s.weather})로 비행 불가 (14.1f)`);
  // 화면용: 이 임무를 요격부터 귀환까지 한 창에서 따라가게 (규칙 판정에는 안 씀). 명령이 거부되면 상태째 버려짐
  s.lastMission = { side, type: o.type, target: String(o.target ?? ''), aircraftIds: [...o.aircraftIds], logFrom: s.log.length, done: false };
  const planes = o.aircraftIds.map((id) => air(s, id));
  if (!planes.length || planes.length > 4) throw new RuleError('임무 기체는 1–4기 (14.2a)');
  // 14.9: 짐은 출발 전 용량으로 검사 (대공으로 줄어든 몫은 14.4g대로 임무 때 버림)
  if (o.type === 'transport' && cargoLoadT(s, o) > transportCapT(planes, o) + 1e-9) throw new RuleError(`수송 용량 ${transportCapT(planes, o)}T 초과 (${cargoLoadT(s, o)}T)`);
  if (ctx.rules.missionBlocked) {
    const why = ctx.rules.missionBlocked(s, { side, phase, type: o.type, dist: planes.map((a) => (a.base ? airDistance(ctx, a.base, o.target as HexId) : Infinity)), aircraft: planes, target: o.target });
    if (why) throw new RuleError(why);
  }
  const target = o.target;
  // 오프맵 박스로는 기지 이동만, 자기 진영 박스로만 (Sicily II 1.4c·1.5a, 14.11)
  if (isOffMap(target)) {
    if (o.type !== 'transfer' && o.type !== 'transport') throw new RuleError('오프맵 박스로는 기지 이동(14.11)과 항공 수송(Sicily II 1.4a)만 할 수 있음');
    if (!(ctx.rules.offMapBases?.[side] ?? []).includes(target.slice(4))) throw new RuleError('자기 진영의 오프맵 기지로만 (Sicily II 1.4c)');
  }
  const fo = featureOn(s, ctx.rules, 'facilityOnlyAircraft') ? ctx.rules.facilityOnlyAircraft : undefined;
  if (fo && !['facility', 'transfer'].includes(o.type)) for (const a of planes) if (fo.test(a.name)) throw new RuleError(`${a.name}: 전략 폭격기는 시설 포격/폭격만 (Sicily II 1.9c)`);
  if (ctx.rules.factionOf && !['transport', 'drop'].includes(o.type)) {
    const fs = new Set(planes.filter((a) => !isTransport(a)).map((a) => ctx.rules.factionOf!(a.nationality)));
    if (fs.size > 1) throw new RuleError(`한 임무의 항공기는 같은 진영만 (Sicily II 1.8b): ${[...fs].join(', ')}`);
  }
  for (const a of planes) {
    if (a.side !== side || a.dead || !a.active || !a.base) throw new RuleError(`${a.name}: 활성 아군기만 (14.1a)`);
    if (a.flown) throw new RuleError(`${a.name}: 이번 페이즈 이미 임무 (14.2e)`);
    const d = airDistance(ctx, a.base, target);
    const mult = o.type === 'transfer' || (o.type === 'transport' && o.rangeMode === 'double') ? 2 : o.type === 'transport' && o.rangeMode === 'half' ? 0.5 : 1;
    if (d > a.range * mult) throw new RuleError(`${a.name}: 항속 ${a.range * mult} 밖 (${d}헥스)`);
    if (a.airType === 'S' && (o.type === 'hipshoot' || o.type === 'antiship')) throw new RuleError('전략폭격기는 힙 샷·대함 불가 (14.1e)');
    if (airFace(a).torpedo && ['barrage', 'facility', 'trainbusting', 'hipshoot'].includes(o.type)) throw new RuleError(`${a.name}: 어뢰 폭격기(괄호 속 포격력)는 함선만 공격 — 육상 목표는 어떤 것도 불가 (18.3e)`);
  }
  // 21.12a XYZ: 수송 임무만, 거리는 X→Y와 Y→Z 중 긴 쪽, Z는 아군 기지, 두 번째 짐도 용량 안
  if (o.xyz) {
    if (!coreOn(s, '21.12a')) throw new RuleError('XYZ 수송은 선택 규칙 21.12a를 켠 판에서만');
    if (o.type !== 'transport') throw new RuleError('XYZ는 항공 수송 임무만 (21.12a)');
    if (o.rangeMode && o.rangeMode !== 'normal') throw new RuleError('XYZ 수송은 보통 거리로만 (21.12a — 두 배·절반 거리 14.9e와 함께 쓰지 않음, 가정)');
    if (isOffMap(target)) throw new RuleError('XYZ의 Y는 지도 위 아군 기지 (21.12a)');
    const z = o.xyz.z;
    if (z === target) throw new RuleError('Z는 Y와 다른 기지 (21.12a)');
    if (isOffMap(z) ? !(ctx.rules.offMapBases?.[side] ?? []).includes(z.slice(4)) : airbaseAt(s, z)?.side !== side) throw new RuleError(`${z}: Z는 아군 기지만 (21.12a)`);
    for (const a of planes) { const d = airDistance(ctx, target, z); if (d > a.range) throw new RuleError(`${a.name}: Y→Z ${d}헥스가 항속 ${a.range} 밖 (21.12a — 거리는 긴 쪽 구간)`); }
    const back = cargoLoadT(s, { ...o, cargoUnitIds: o.xyz.cargoUnitIds, cargoTokens: o.xyz.cargoTokens });
    if (back > transportCapT(planes, o) + 1e-9) throw new RuleError(`Y에서 실을 짐 ${back}T가 수송 용량 ${transportCapT(planes, o)}T 초과 (21.12a)`);
  }
  // 21.4 Long Range Air (선택 규칙): 이번 임무에서 항속의 1/2보다 멀리 나는 기체 — 지난 임무의 표시는 지움
  for (const x of s.aircraft) if (x.longRange) delete x.longRange;
  if (coreOn(s, '21.4') && !isOffMap(target)) for (const a of planes) if (a.base && airDistance(ctx, a.base, target) > a.range / 2) a.longRange = true;
  if (o.type === 'hipshoot') {
    if (planes.length !== 1) throw new RuleError('힙 샷는 1기만 (14.7d B)');
    if (!ctx.rules.hipShootNationalities.includes(planes[0]!.nationality ?? '')) throw new RuleError('이 국적은 힙 샷 불가 (14.7d B)');
    if (!hasSpotter(s, ctx.map, target, side, spotterFaction(ctx, planes[0]!.nationality))) throw new RuleError(`힙 샷은 관측자 필요 (10.0b${ctx.rules.factionOf ? ', 같은 진영 — Sicily II 1.8a' : ''})`);
  }
  if ((o.type === 'barrage' || o.type === 'facility') && s.barragedHexes.includes(target)) throw new RuleError('이 헥스는 이번 페이즈에 이미 포격받음 (10.0e A)');
  // 14.10e: 글라이더 착륙은 글라이더를 끄는 수송기(카운터의 '+Gldr')가 임무에 있을 때만 — 글라이더를 주지 않는 게임에서는 없음
  if (o.type === 'drop' && o.glider && !planes.some(towsGlider)) throw new RuleError('글라이더 착륙은 글라이더를 끄는 수송기(+Gldr)가 임무에 있어야 함 (14.10e)');
  if (o.type === 'antiship' && !s.ships.some((x) => x.id === o.shipId && x.hex === target && x.side !== side && !x.dead)) throw new RuleError('목표 함선 없음');
  if (o.type === 'transfer') {
    const ab = airbaseAt(s, target);
    const cvs = isOffMap(target) ? [] : carriersAt(s, side, target);
    if (!isOffMap(target) && (!ab || ab.side !== side)) {
      if (!cvs.length) throw new RuleError('아군 기지·항모로만 이전 (14.11, 18.2)');
      if (!cvs.some((cv) => carrierRoom(s, ctx, cv, planes))) throw new RuleError(`항모에 실을 수 없음 — 용량 또는 그 항모 전용 기체만 (18.2a)`);
    }
    // 정상 거리의 전투기는 활성으로 도착 (14.11) — 도착 기지의 활성 한도(14.2a)를 넘으면 이전 불가
    const stay = planes.filter((a) => isFighter(a) && airDistance(ctx, a.base!, target) <= (coreOn(s, '21.4') ? a.range / 2 : a.range) && ctx.rules.transferStaysActive?.(s, a, target) !== false).slice(0, rebaseLeft(s, target)); // 21.5: 기지 레벨마다 턴에 1기만 활성 유지
    const lim = activeAirLimit(s, target), here = activeAirAt(s, target, new Set(planes.map((a) => a.id)));
    if (here + stay.length > lim) throw new RuleError(`${target}: 활성 항공기 한도 ${lim}기(4 + 기지 레벨, 14.2a) — 이미 활성 ${here}기라 활성 전투기 ${stay.length}기를 옮길 수 없음`);
  }
  if (o.type === 'trainbusting' && s.trainbusting.some((t) => t.hex === target)) throw new RuleError('이미 항공 저지 마커가 있음 (14.8)');
  if (o.type === 'trainbusting' && s.barragedHexes.includes(`tb:${target}`)) throw new RuleError('이 헥스는 이번 페이즈에 이미 항공 저지 임무를 받음 — 헥스당 페이즈 한 번 (14.8)');
  // 1.9a: 적 전투 유닛을 노리는 항공 폭격(힙 샷 포함)은 이번 턴 GS 횟수만큼
  const gs = (o.type === 'barrage' || o.type === 'hipshoot') ? s.gsAvail?.[side] : undefined;
  if (gs !== undefined) {
    if (gs <= 0) throw new RuleError('이번 턴 지상 지원 폭격 횟수를 다 씀 (Sicily II 1.9a)');
    s.gsAvail![side] = gs - 1;
  }

  const en = otherSide(side);
  logp(s, `항공 임무 (${o.type}) → ${target}: ${planes.map((a) => a.name).join(', ')}`);
  for (const a of planes) a.flown = true;
  s.returnLog = [];
  const mission = [...planes];

  // C) 공중전: 목표 헥스에 적 활성기가 있으면 (적 기지)
  // 자기 오프맵 박스로 가는 기지 이동은 지도 헥스가 아니라 요격·대공·공중전 없음 (판단: 박스는 추상 기지, 경계 영공 밖)
  const toOwnBox = isOffMap(target);
  const enemyHere = toOwnBox ? [] : s.aircraft.filter((a) => !a.dead && a.side === en && a.active && a.base === target);
  // 14.3d A: 공중전 전에 방어측은 일부를 빼(비활성) 지킬 수 있다 (적어도 하나는 남아 싸움) — 둘 이상일 때 방어측이 고를 때까지 멈춘다
  if (enemyHere.length >= 2 && !o.autoIntercept) {
    // 방어측 결정 뒤에 규칙 위반이 드러나지 않게, 자동으로 끝까지 미리 해 본다 (결과는 버림)
    const test = structuredClone(s);
    afterBaseCombat(test, ctx, side, { ...o, autoIntercept: true }, mission.map((a) => test.aircraft.find((x) => x.id === a.id)!), target, enemyHere.map((a) => test.aircraft.find((x) => x.id === a.id)!));
    s.pendingIntercept = { stage: 'base', side, opts: o, target, missionIds: mission.map((a) => a.id), candidates: enemyHere.map((a) => a.id), hadEnemy: true };
    logp(s, `  방어측(${en === 'axis' ? '추축' : '연합'}) 결정 대기: 기지의 활성기 ${enemyHere.length}기 중 공중전에서 뺄 항공기 (14.3d)`);
    return;
  }
  afterBaseCombat(s, ctx, side, o, mission, target, enemyHere);
}

/** 방어측의 자발적 이탈 결정 (14.3d A): keepIds = 남아 싸울 항공기 (하나 이상), 나머지는 비활성으로 빠짐 */
export function chooseBaseDefense(s: GameState, ctx: Ctx, keepIds: string[]): void {
  const p = s.pendingIntercept;
  if (!p || p.stage !== 'base') throw new RuleError('공중전 전 이탈 결정을 기다리는 항공 임무가 없음');
  const keep = new Set(keepIds);
  if (![...keep].some((id) => p.candidates.includes(id))) throw new RuleError('적어도 하나는 남아 싸워야 함 (14.3d A)');
  for (const id of keep) if (!p.candidates.includes(id)) throw new RuleError('그 기지의 활성 항공기만 고를 수 있음');
  s.pendingIntercept = null;
  const all = p.candidates.map((id) => air(s, id)).filter((a) => !a.dead && a.active);
  const out = all.filter((a) => !keep.has(a.id));
  for (const a of out) a.active = false;
  if (out.length) logp(s, `  방어측 자발적 이탈 (14.3d A): ${out.map((a) => a.name).join(', ')} 비활성`);
  const mission = p.missionIds.map((id) => air(s, id)).filter((a) => !a.dead);
  afterBaseCombat(s, ctx, p.side, p.opts, mission, p.target, all.filter((a) => keep.has(a.id)));
}

/** 임무 C) 목표 헥스 공중전 (라운드마다 양쪽이 고름 — 멈출 수 있음) → D) 이후 */
function afterBaseCombat(s: GameState, ctx: Ctx, side: Side, o: MissionOpts, planes: Aircraft[], target: HexId, enemyHere: Aircraft[]): void {
  let mission = [...planes];
  if (enemyHere.length && !o.autoIntercept) {
    // 14.3d A: 임무측도 공중전 전에 일부를 빼 기지로 돌려보낼 수 있다 (적어도 하나는 남아 싸움)
    if (mission.length >= 2) {
      s.pendingIntercept = { stage: 'abort', side, opts: o, target, missionIds: mission.map((a) => a.id), candidates: mission.map((a) => a.id), hadEnemy: true, abort: { when: 'before', kind: 'base', enemyIds: enemyHere.map((a) => a.id) } };
      logp(s, `  임무측(${side === 'axis' ? '추축' : '연합'}) 결정 대기: 공중전 전에 뺄 임무기 (14.3d A)`);
      return;
    }
    startAirCombat(s, ctx, 'base', side, mission, enemyHere, { side, opts: o, target, missionIds: mission.map((a) => a.id), extras: [], hadEnemy: true });
    return;
  }
  const abort = (a: Aircraft) => { returnToBase(s, ctx, a, target, false); mission = mission.filter((x) => x !== a); };
  if (enemyHere.length) {
    mission = airCombat(s, mission, enemyHere, (a, wasAtt) => { if (wasAtt) abort(a); else { a.active = false; } });
  }
  continueAfterBase(s, ctx, side, o, mission, target, enemyHere.length > 0);
}

/** D) 요격 결정 (멈출 수 있음) → 대공·실행·귀환 */
function continueAfterBase(s: GameState, ctx: Ctx, side: Side, o: MissionOpts, mission: Aircraft[], target: HexId, hadEnemy: boolean): void {
  const en = otherSide(side);
  const toOwnBox = isOffMap(target);
  const enemyHere = hadEnemy ? [true] : [];
  // D) 요격은 방어측 선택 (14.5) — 요격할 수 있는 전투기가 있으면 방어측이 고를 때까지 멈춘다
  if (!toOwnBox && mission.length && !o.autoIntercept) {
    const cand = interceptCandidates(s, ctx, side, target, o.type);
    if (cand.length) {
      // 방어측 결정 뒤에 규칙 위반이 드러나지 않게, 요격 없이 끝까지 미리 해 본다 (결과는 버림)
      const test = structuredClone(s);
      finishMission(test, ctx, side, { ...o, autoIntercept: true }, mission.map((a) => test.aircraft.find((x) => x.id === a.id)!), target, enemyHere.length > 0, null);
      s.pendingIntercept = { side, opts: o, target, missionIds: mission.map((a) => a.id), candidates: cand.map((a) => a.id), hadEnemy: enemyHere.length > 0 };
      logp(s, `  방어측(${en === 'axis' ? '추축' : '연합'}) 결정 대기: 경계 영공 안 — 전투기 ${cand.length}기로 가로챌 수 있음 (14.5)`);
      return;
    }
  }
  finishMission(s, ctx, side, o, mission, target, enemyHere.length > 0, toOwnBox ? null : 'auto');
}

/** 방어측 요격 결정 (14.5): 고른 전투기로 요격하거나(null = 요격 안 함) — 그 뒤 대공·임무 실행·귀환 */
export function chooseIntercept(s: GameState, ctx: Ctx, fighterId: string | null): void {
  const p = s.pendingIntercept;
  if (!p || p.stage === 'base') throw new RuleError('요격 결정을 기다리는 항공 임무가 없음');
  let icpt: Aircraft | null = null;
  if (fighterId) {
    if (!p.candidates.includes(fighterId)) throw new RuleError('경계 영공이 목표에 닿는 활성 전투기만 요격할 수 있음 (14.5)');
    icpt = air(s, fighterId);
    if (icpt.dead || !icpt.active) throw new RuleError(`${icpt.name}: 활성 전투기가 아님`);
  }
  s.pendingIntercept = null;
  const mission = p.missionIds.map((id) => air(s, id)).filter((a) => !a.dead);
  if (!icpt) { logp(s, `  방어측: 요격하지 않음 (14.5)`); finishMission(s, ctx, p.side, p.opts, mission, p.target, p.hadEnemy, null); return; }
  if (p.opts.autoIntercept) { finishMission(s, ctx, p.side, p.opts, mission, p.target, p.hadEnemy, icpt); return; }
  // 요격 공중전 (14.5): 요격기가 공격측, 임무기와 목표 헥스의 임무 쪽 활성기(14.4d)가 방어측 — 라운드마다 고름
  logp(s, `  요격: ${icpt.name}`);
  const extras = s.aircraft.filter((a) => !a.dead && a.side === p.side && a.active && a.base === p.target && !mission.includes(a));
  if (extras.length) logp(s, `  목표 헥스의 활성기도 공중전 참여: ${extras.map((a) => a.name).join(', ')} (14.4d)`);
  // 14.3d A: 임무측도 공중전 전에 일부 임무기를 빼 기지로 돌려보낼 수 있다 (적어도 하나는 남아 싸움)
  if (mission.length >= 2) {
    s.pendingIntercept = { stage: 'abort', side: p.side, opts: p.opts, target: p.target, missionIds: mission.map((a) => a.id), candidates: mission.map((a) => a.id), hadEnemy: p.hadEnemy, abort: { when: 'before', kind: 'intercept', icptId: icpt.id, extrasIds: extras.map((a) => a.id) } };
    logp(s, `  임무측(${p.side === 'axis' ? '추축' : '연합'}) 결정 대기: 공중전 전에 뺄 임무기 (14.3d A)`);
    return;
  }
  startAirCombat(s, ctx, 'intercept', icpt.side, [icpt], [...mission, ...extras], { side: p.side, opts: p.opts, target: p.target, missionIds: mission.map((a) => a.id), extras: extras.map((a) => a.id), hadEnemy: p.hadEnemy });
}

/** 요격할 수 있는 방어측 전투기 (14.5): 대공 대상 임무이고 목표가 경계 영공 안일 때, 경계 영공이 목표에 닿는 활성 전투기. 강한 것부터 */
export function interceptCandidates(s: GameState, ctx: Ctx, side: Side, target: HexId, type: MissionType): Aircraft[] {
  const en = otherSide(side);
  const inPZ = inPatrolZone(s, ctx, en, target);
  const subjectToFlak = ['barrage', 'facility', 'trainbusting', 'antiship', 'hipshoot'].includes(type) || (['transport', 'drop', 'transfer'].includes(type) && inPZ);
  if (!subjectToFlak || !inPZ) return [];
  return s.aircraft.filter((a) => !a.dead && a.side === en && a.active && isFighter(a) && a.base && airDistance(ctx, a.base, target) <= 10)
    .sort((x, y) => acRating(y) - acRating(x));
}

/** 항공 임무의 나머지 + 귀환 기지 고르기 (14.1c) */
function finishMission(s: GameState, ctx: Ctx, side: Side, o: MissionOpts, planes: Aircraft[], target: HexId, hadEnemy: boolean, interceptor: Aircraft | null | 'auto'): void {
  finishMissionCore(s, ctx, side, o, planes, target, hadEnemy, interceptor);
  if (s.airStrike) return; // 단계별 판정이 남음 — 귀환 고르기는 끝난 뒤 (finishStrike)
  queueReturn(s, ctx, side, o, target);
}

/** 14.1c 귀환 기지 고르기 대기 (돌아간 기체 중 고를 곳이 둘 이상인 기체) */
function queueReturn(s: GameState, ctx: Ctx, side: Side, o: MissionOpts, target: HexId): void {
  // 14.1c: 돌아간 기체는 항속 안의 아군 기지 아무 곳으로 — 고를 곳이 둘 이상인 기체가 있으면 임무측이 고를 때까지 멈춤 (기본값 = 원래 기지·가장 가까운 기지)
  const ids = [...new Set(s.returnLog ?? [])].filter((id) => { const a = s.aircraft.find((x) => x.id === id); return !!a && !a.dead && a.side === side && !!a.base; });
  const range = s.returnRange ?? {};
  s.returnLog = undefined; s.returnRange = undefined;
  if (o.autoIntercept || isOffMap(target)) return;
  const choose = ids.filter((id) => returnOptions(s, ctx, air(s, id), target, range[id]).length >= 2);
  if (!choose.length) return;
  const maxRange = Object.fromEntries(choose.filter((id) => range[id] !== undefined).map((id) => [id, range[id]!]));
  s.pendingReturn = { side, from: target, ids: choose, ...(Object.keys(maxRange).length ? { maxRange } : {}) };
  logp(s, `  귀환 기지 고르기 대기: ${choose.length}기 (14.1c — 항속 안의 아군 기지 아무 곳)`);
}

/** 귀환 기지 고르기 (14.1c): choices = 항공기 id → 기지 (없으면 지금 기지 그대로) */
export function chooseReturn(s: GameState, ctx: Ctx, choices: Record<string, string>): void {
  const p = s.pendingReturn;
  if (!p) throw new RuleError('귀환 기지를 고를 항공기가 없음');
  const moved: string[] = [];
  for (const id of p.ids) {
    const a = air(s, id);
    const want = choices[id] ?? a.base!;
    if (want === a.base) continue;
    const lim = p.maxRange?.[id] ?? a.range;
    if (!returnOptions(s, ctx, a, p.from, lim).includes(want)) throw new RuleError(`${a.name}: ${lim !== a.range ? `항속의 1/2(${lim}) — 절반 거리 수송 (14.9e C)` : `항속(${a.range})`} 안의 아군 기지만 (14.1c)`);
    a.base = want; a.active = false;
    moved.push(`${a.name} → ${want}`);
  }
  s.pendingReturn = null;
  logp(s, moved.length ? `  귀환 기지 (14.1c): ${moved.join(', ')}` : '  귀환 기지 (14.1c): 그대로');
}

/** 항공 임무의 나머지: 요격·대공(14.2f D·E), 임무 실행, 귀환(G) */
function finishMissionCore(s: GameState, ctx: Ctx, side: Side, o: MissionOpts, planes: Aircraft[], target: HexId, hadEnemy: boolean, interceptor: Aircraft | null | 'auto'): void {
  const en = otherSide(side);
  if (o.type === 'trainbusting' && !s.barragedHexes.includes(`tb:${target}`)) s.barragedHexes.push(`tb:${target}`); // 14.8: 성공·실패·취소와 상관없이 그 헥스의 이번 페이즈 한 번
  // 10.0e A: 선언한 포격 임무는 대공·요격으로 모두 격파·이탈해도 그 헥스의 페이즈당 포격 한 번을 씀 (힙 샷은 예외)
  if ((o.type === 'barrage' || o.type === 'facility') && !s.barragedHexes.includes(target)) s.barragedHexes.push(target);
  let mission = [...planes];
  const abort = (a: Aircraft) => { returnToBase(s, ctx, a, target, false); mission = mission.filter((x) => x !== a); };
  // 단계별 (화면): 요격·공중전까지만 하고 멈춤 — 대공(14.4) → 포격 굴림 / 공수 짐 하나씩은 따로 명령으로 (판정은 단계마다 그 단계 주사위만)
  const stepwise = !!o.stepwise && STRIKE_TYPES.has(o.type) && !isOffMap(target);
  if (stepwise && o.type === 'drop') airDropCheck(s, ctx, planes, target, o);
  if (!isOffMap(target)) mission = defendMission(s, ctx, side, mission, target, o.type, interceptor, abort, stepwise);
  if (!mission.length) { logp(s, '  임무 기체 모두 이탈·격파 — 임무 취소'); return; }
  if (stepwise) {
    const flak = flakApplies(s, ctx, side, target, o.type);
    let dropItems: string[] | undefined;
    if (o.type === 'drop') {
      // 짐 목록: 유닛 하나씩, 보급 1T씩 (14.10d) — 보급은 출발 기지에서 지금 냄
      if (o.cargoTokens) { const acc = dumpsAt(s, mission[0]!.base!, side).map((d) => ({ dump: d, via: null })); if (!payTokens(acc, o.cargoTokens)) throw new RuleError('출발 기지에 보급 부족'); }
      dropItems = [...(o.cargoUnitIds ?? []), ...Array.from({ length: o.cargoTokens ?? 0 }, () => 'T')];
    }
    s.airStrike = { side, opts: o, ids: mission.map((a) => a.id), target, hadEnemy, stage: flak ? 'flak' : o.type === 'drop' ? 'drop' : 'strike', ...(dropItems ? { dropItems, dropIdx: 0, dropOkT: 0, dropResults: [] } : {}) };
    logp(s, `  임무기 ${mission.map((a) => a.name).join(', ')} — ${flak ? '대공 사격(14.4) 굴림 대기' : o.type === 'drop' ? '공수 판정 대기' : '포격 굴림 대기'}`);
    return;
  }
  runStrike(s, ctx, side, o, mission, target, hadEnemy);
}

/** 단계별로 진행하는 임무 종류 (점검 목록 A2·A3·A4) */
const STRIKE_TYPES = new Set(['barrage', 'facility', 'trainbusting', 'antiship', 'hipshoot', 'drop']);

/** 대공 사격 대상인가 (14.4): 항공 포격류는 늘, 수송·공수·기지 이동은 적 경계 영공 안일 때 */
function flakApplies(s: GameState, ctx: Ctx, side: Side, target: HexId, type: MissionType): boolean {
  return ['barrage', 'facility', 'trainbusting', 'antiship', 'hipshoot'].includes(type) || (['transport', 'drop', 'transfer'].includes(type) && inPatrolZone(s, ctx, otherSide(side), target));
}

/** 단계별 임무의 다음 단계 — 대공 사격 굴림 (14.4) */
export function strikeFlak(s: GameState, ctx: Ctx): void {
  const st = s.airStrike;
  if (!st || st.stage !== 'flak') throw new RuleError('굴릴 대공 사격이 없음');
  let mission = st.ids.map((id) => air(s, id)).filter((a) => !a.dead && a.active);
  mission = missionFlak(s, ctx, st.side, mission, st.target, st.opts.type);
  st.ids = mission.map((a) => a.id);
  if (!mission.length) { logp(s, '  임무 기체 모두 격추 — 임무 취소'); finishStrike(s, ctx, []); return; }
  st.stage = st.opts.type === 'drop' ? 'drop' : 'strike';
}

/** 단계별 임무 — 포격 굴림 (항공 포격·시설·항공 저지·대공 함선): 남은 기체로 */
export function strikeRoll(s: GameState, ctx: Ctx): void {
  const st = s.airStrike;
  if (!st || st.stage !== 'strike') throw new RuleError('굴릴 포격이 없음');
  const mission = st.ids.map((id) => air(s, id)).filter((a) => !a.dead && a.active);
  s.airStrike = null;
  runStrike(s, ctx, st.side, st.opts, mission, st.target, st.hadEnemy);
  if (s.lastBarrage && s.lastBarrage.fire === 'air') s.lastBarrage.stepwise = true;
  queueReturn(s, ctx, st.side, st.opts, st.target);
}

/** 단계별 공수 (14.10d) — 짐 하나(유닛 하나 또는 보급 1T)의 판정. 마지막 짐이면 기체 귀환 */
export function strikeDrop(s: GameState, ctx: Ctx): void {
  const st = s.airStrike;
  if (!st || st.stage !== 'drop' || !st.dropItems) throw new RuleError('판정할 공수 짐이 없음');
  const item = st.dropItems[st.dropIdx ?? 0]!;
  const target = st.target, side = st.side;
  if (item === 'T') {
    const need = dropNeed(s, ctx, side, target), tdrm = dropTerrainDrm(s, ctx, target);
    const enemyCombat = combatUnitsAt(s, target, otherSide(side)).length > 0;
    const r = roll2d6(s.rng); const tot = r.total + tdrm;
    const ok = !enemyCombat && tot >= need;
    if (ok) st.dropOkT = (st.dropOkT ?? 0) + 1;
    logp(s, `  보급 공수 1T: 굴림 ${r.total}${tdrm ? (tdrm > 0 ? '+' : '') + tdrm : ''}=${tot} (필요 ${need}) → ${ok ? '성공' : '실패'}${enemyCombat ? ' (적 전투 유닛 헥스)' : ''} (14.10d)`);
    st.dropResults!.push({ name: '보급 1T', ok, dice: [...r.dice], need });
  } else {
    const u = unitById(s, item);
    const n0 = s.log.length;
    dropUnitsAt(s, ctx, side, target, [u], () => !!st.opts.glider);
    const where = u.dead ? null : u.hex;
    st.dropResults!.push({ name: u.name, ok: !u.dead, hex: where ?? undefined, line: s.log.slice(n0).join(' / ') });
  }
  st.dropIdx = (st.dropIdx ?? 0) + 1;
  if (st.dropIdx < st.dropItems.length) return;
  // 마지막 짐: 보급 놓기 → 9.14 → 귀환
  const okT = st.dropOkT ?? 0;
  if (okT && enemyNonCombatAt(s, ctx.map, target, side)) specializedCombat(s, ctx, target, side, false);
  if (okT) s.dumps.push({ id: `D${s.nextId++}`, side, hex: target, tokens: okT, movedBy: 'air' });
  const totT = st.dropItems.filter((x) => x === 'T').length;
  if (totT) logp(s, `  보급 공수 ${totT}T 중 ${okT}T 성공`);
  const mission = st.ids.map((id) => air(s, id)).filter((a) => !a.dead);
  finishStrike(s, ctx, mission);
}

/** 단계별 임무 끝: 남은 기체 귀환 → 귀환 기지 고르기 */
function finishStrike(s: GameState, ctx: Ctx, mission: Aircraft[]): void {
  const st = s.airStrike!;
  s.lastStrikeDrop = st.opts.type === 'drop' ? { target: st.target, results: st.dropResults ?? [], logFrom: s.log.length } : null;
  s.airStrike = null;
  for (const a of mission) returnToBase(s, ctx, a, st.target, false);
  queueReturn(s, ctx, st.side, st.opts, st.target);
}

/** 대공 미리 보기 (화면): 수정치 — 굴림 없이 */
export function flakPreview(s: GameState, ctx: Ctx): { mod: number; notes: string[]; need: number } | null {
  const st = s.airStrike; if (!st || st.stage !== 'flak') return null;
  const mission = st.ids.map((id) => air(s, id)).filter((a) => !a.dead && a.active);
  return { ...flakMods(s, ctx, st.side, mission, st.target, st.opts.type), need: FLAK_KILL };
}

/** 임무 실행 (포격·시설·항공 저지·대함·수송·공수·기지 이동·소탕) → 귀환 */
function runStrike(s: GameState, ctx: Ctx, side: Side, o: MissionOpts, mission: Aircraft[], target: HexId, hadEnemy: boolean): void {
  const en = otherSide(side);
  // 임무 실행
  const allShort = mission.every((a) => airDistance(ctx, a.base!, target) <= 10);
  const strat = mission.some((a) => a.airType === 'S');
  const bp = mission.reduce((a, x) => a + (airFace(x).torpedo ? 0 : airFace(x).barrage), 0);
  // 공중전·대공으로 포격기를 잃어 남은 기체(호위 전투기 등)의 포격력이 1이 안 되면 포격 없이 귀환 (10.0) —
  // 전에는 여기서 오류가 나 임무측 이탈 결정(14.3d C)에서 '계속'을 고를 수 없고, 모두 빼야만 넘어갈 수 있었음
  const BARRAGE_TYPES = new Set(['barrage', 'hipshoot', 'facility', 'trainbusting']);
  if (BARRAGE_TYPES.has(o.type) && Math.floor(bp + 0.5) < 1) {
    logp(s, `  남은 임무기(${mission.map((a) => a.name).join(', ')})의 포격력이 1이 안 됨 — 포격 없이 기지로 (10.0)`);
  } else switch (o.type) {
    case 'barrage':
    case 'hipshoot':
      resolveUnitBarrage(s, ctx.map, target, en, bp, { fireType: 'air', spotted: hasSpotter(s, ctx.map, target, side, spotterFaction(ctx, mission.find((a) => !isTransport(a))?.nationality ?? mission[0]?.nationality)), spotNote: noSpotterReason(s, ctx.map, target, side, spotterFaction(ctx, mission.find((a) => !isTransport(a))?.nationality ?? mission[0]?.nationality)), shortRange: allShort, longRange: mission.some((a) => a.longRange), strat, firers: mission.map((a) => a.name) });
      break;
    case 'facility':
      resolveFacilityBarrage(s, ctx, target, bp, o.facility ?? 'airbase', side, 'air', mission.map((a) => a.name), mission.some((a) => a.longRange));
      break;
    case 'trainbusting':
      resolveFacilityBarrage(s, ctx, target, bp, 'trainbusting', side, 'air', mission.map((a) => a.name), mission.some((a) => a.longRange));
      break;
    case 'antiship': {
      const t = s.ships.find((x) => x.id === o.shipId && x.hex === target && x.side === en && !x.dead);
      if (!t) throw new RuleError('목표 함선 없음');
      const str = mission.reduce((a, x) => a + airFace(x).barrage, 0) * 2 / Math.max(1, t.protection); // 18.3c B, C
      antiShip(s, t, str, allShort ? 1 : 0);
      break;
    }
    case 'sweep':
      if (!hadEnemy) logp(s, '  적 활성기 없음');
      break;
    case 'transport': {
      airTransport(s, ctx, mission, target, o);
      if (o.xyz) { xyzSecondLeg(s, ctx, side, mission, target, o.xyz, o.autoIntercept); return; }
      if (o.xyzLeg2) { const left = mission.filter((a) => !a.dead); for (const a of left) { a.base = target; a.active = false; } logp(s, `  XYZ: ${left.map((a) => a.name).join(', ')} → ${target}에 비활성 (21.12a)`); return; }
      // 14.9e·f 수송기의 귀환: 하역 한도를 넘긴 몫의 수송기(15.0b C·14.9f)와 두 배 거리 수송(A)은 목적지 기지에 비활성으로 남고,
      // 절반 거리 수송(C)은 항속의 1/2 안 기지로만, 보통 거리(B)는 항속 안 아무 기지로
      for (const a of mission) {
        if (a.dead) continue;
        if (a.base === target) { a.active = false; continue; }
        if (o.rangeMode === 'double') { a.base = target; a.active = false; logp(s, `  ${a.name}: 두 배 거리 수송 → ${target}에 남아 비활성 (14.9e A)`); continue; }
        returnToBase(s, ctx, a, target, false, o.rangeMode === 'half' ? a.range / 2 : a.range);
      }
      return;
    }
    case 'drop': airDrop(s, ctx, mission, target, o); break;
    case 'transfer': {
      for (const a of mission) {
        const normal = airDistance(ctx, a.base!, target) <= a.range && !a.longRange; // 21.4 C: 항속 1/2보다 멀리 옮긴 전투기는 비활성
        const barred = isFighter(a) && normal && ctx.rules.transferStaysActive?.(s, a, target) === false; // 타이틀이 막음 (예: CB 6.3b B)
        const quota = isFighter(a) && normal && !barred && rebaseLeft(s, target) <= 0; // 21.5: 이번 턴 이 기지의 활성 유지 몫을 다 씀
        a.base = target; a.active = isFighter(a) && normal && !barred && !quota;
        if (a.active) useRebase(s, target);
        logp(s, `  ${a.name} → ${target} ${a.active ? '(활성 유지)' : barred ? '(비활성 — 이 타이틀 규칙상 기지 이동 뒤 활성으로 남지 못함)' : quota ? '(비활성 — 이번 턴 이 기지의 활성 유지 몫(기지 레벨마다 1)을 다 씀, 21.5)' : a.longRange && isFighter(a) ? '(비활성 — 장거리, 21.4 C)' : '(비활성)'}`);
      }
      return;
    }
  }
  // G) 귀환·비활성 (14.1c)
  for (const a of mission) returnToBase(s, ctx, a, target, false);
}


/** 요격(14.5)·대공(14.4): 살아서 임무를 마치는 기체를 돌려준다. 이탈한 기체는 abort로 */
/** interceptor: 방어측이 고른 요격기, null = 요격 안 함, 'auto' = 가장 강한 전투기가 자동으로 (일괄 처리) */
export function defendMission(s: GameState, ctx: Ctx, side: Side, planes: Aircraft[], target: HexId, type: MissionType, interceptor: Aircraft | null | 'auto', abort: (a: Aircraft) => void, noFlak = false): Aircraft[] {
  const en = otherSide(side);
  let mission = [...planes];
  const abortX = (a: Aircraft) => { abort(a); mission = mission.filter((x) => x !== a); };
  // D) 요격 (14.5): 대공 대상 임무 + 적 경계 영공 안
  const subjectToFlak = ['barrage', 'facility', 'trainbusting', 'antiship', 'hipshoot'].includes(type)
    || (['transport', 'drop', 'transfer'].includes(type) && inPatrolZone(s, ctx, en, target));
  const inPZ = inPatrolZone(s, ctx, en, target);
  if (mission.length && subjectToFlak && inPZ && interceptor) {
    const icpt = interceptor === 'auto' ? interceptCandidates(s, ctx, side, target, type)[0] : interceptor;
    if (icpt) {
      if (coreOn(s, '21.4')) icpt.longRange = airDistance(ctx, icpt.base!, target) > icpt.range / 2; // 21.4 A
      logp(s, `  요격: ${icpt.name}${icpt.longRange ? ' (장거리 — 공중전 등급 −1, 21.4)' : ''}`);
      // 14.4d: 목표 헥스에 있던 임무 쪽 활성기(예: 수송을 받는 아군 기지의 활성기)도 임무기와 함께 공중전에 참여
      const extras = s.aircraft.filter((a) => !a.dead && a.side === side && a.active && a.base === target && !mission.includes(a));
      if (extras.length) logp(s, `  목표 헥스의 활성기도 공중전 참여: ${extras.map((a) => a.name).join(', ')} (14.4d)`);
      // 공격측 = 요격기. 진 요격기는 비활성, 이긴 요격기는 활성 유지 (14.5). 진 임무기는 임무 이탈, 진 참여기는 비활성
      airCombat(s, [icpt], [...mission, ...extras], (a, wasAtt) => {
        if (wasAtt) { a.active = false; logp(s, `  ${a.name} 비활성`); }
        else if (extras.includes(a)) { a.active = false; logp(s, `  ${a.name} 비활성 (14.4d)`); }
        else abortX(a);
      });
    }
  }
  mission = mission.filter((a) => !a.dead && a.active);
  if (!mission.length) return mission;

  // E) 대공 (14.4) — 단계별(noFlak)이면 따로 (strikeFlak)
  if (subjectToFlak && !noFlak) mission = missionFlak(s, ctx, side, mission, target, type);
  return mission.filter((a) => !a.dead);
}

/** 대공 사격 수정치 (14.4) */
function flakMods(s: GameState, ctx: Ctx, side: Side, mission: Aircraft[], target: HexId, type: MissionType): { mod: number; notes: string[] } {
  const en = otherSide(side);
  const inPZ = inPatrolZone(s, ctx, en, target);
  let mod = 0; const notes: string[] = [];
  if (mission.length >= 3) { mod += 1; notes.push('3기 이상 +1'); }
  if (unitsAt(s, target).some((u) => u.side === en && u.kind === 'hq')) { mod += 1; notes.push('사령부 +1'); }
  const ab = airbaseAt(s, target);
  if (ab && ab.side === en && !ab.strip) { mod += ab.level; notes.push(`기지 +${ab.level}`); }
  const mapFlak = ctx.rules.mapFlak ? ctx.rules.mapFlak(s, ctx.map, target, side) : (ctx.map.hex(target)?.features.flak as number | undefined) ?? 0;
  // 18.3f: 함선 대공은 그 헥스의 '항공 포격' 임무에만 더해짐 (수송·공수·기지 이동에는 아님). 지도 대공과는 합산
  const airBarrage = ['barrage', 'facility', 'trainbusting', 'antiship', 'hipshoot'].includes(type);
  const shipFlak = airBarrage ? s.ships.filter((x) => x.hex === target && x.side === en && !x.dead).reduce((a, x) => a + x.flak, 0) : 0;
  const pf = Math.max(mapFlak, shipFlak) + (mapFlak && shipFlak ? Math.min(mapFlak, shipFlak) : 0);
  if (pf) { mod += pf; notes.push(`지도·함선 대공 +${pf}`); }
  if (inPZ) { const f = mission.some(isFighter); mod += f ? 1 : 2; notes.push(`적 경계 영공 ${f ? '+1' : '+2'}`); if (type === 'trainbusting') { mod += 1; notes.push('항공 저지 +1'); } }
  return { mod, notes };
}

/** 대공 사격 굴림 (14.4): 11 이상이면 임무 손실표로 맞는 기체 — 살아남은 기체를 돌려줌 */
function missionFlak(s: GameState, ctx: Ctx, side: Side, mission: Aircraft[], target: HexId, type: MissionType): Aircraft[] {
  const { mod, notes } = flakMods(s, ctx, side, mission, target, type);
  const r = roll2d6(s.rng);
  logp(s, `  대공 사격 굴림 ${r.total}+${mod}=${r.total + mod}${notes.length ? ' (' + notes.join(', ') + ')' : ''}`);
  const fk: NonNullable<GameState['lastMission']>['flak'] | null = s.lastMission ? (s.lastMission.flak = { dice: [...r.dice], mod, notes, need: FLAK_KILL }) : null;
  if (r.total + mod >= FLAK_KILL) {
    const tbl = MISSION_LOSS[mission.length]!;
    const die = d6(s.rng);
    const pick = tbl[die - 1]!;
    const byB = [...mission].sort((x, y) => airFace(x).barrage - airFace(y).barrage);
    const victim = pick === 'W' ? byB[0]! : pick === 'S' ? byB[byB.length - 1]! : mission[pick - 1]!;
    stepLoss(s, victim);
    if (fk) fk.loss = { die, victim: victim.name, result: victim.dead ? '격추' : '손상 (1스텝)' };
    mission = mission.filter((a) => !a.dead);
  }
    return mission.filter((a) => !a.dead);
}

/** 범위 안 아군 기지로 귀환해 비활성화. 없으면 격파 */
/** 돌아갈 수 있는 기지 (14.1c): 임무 헥스에서 항속 안의 아군 기지 (오프맵 기지 포함), 가까운 순 */
/** 9.14f: 노획된 기지에서 쫓겨난 항공기가 옮겨 갈 수 있는 아군 기지 — 지도·오프맵 기지·항모 중 항속 2배 안, 가까운 순 */
export function captureDisplaceOptions(s: GameState, ctx: Ctx, a: Aircraft, from: HexId): string[] {
  return friendlyBases(s, ctx, a.side).filter((b) => b !== from && airDistance(ctx, b, from) <= a.range * 2 && baseTakes(s, ctx, a, b))
    .sort((x, y) => airDistance(ctx, x, from) - airDistance(ctx, y, from) || x.localeCompare(y));
}

export function returnOptions(s: GameState, ctx: Ctx, a: Aircraft, from: HexId, maxRange = a.range): string[] {
  return friendlyBases(s, ctx, a.side).filter((b) => airDistance(ctx, b, from) <= maxRange && baseTakes(s, ctx, a, b)).sort((x, y) => airDistance(ctx, x, from) - airDistance(ctx, y, from));
}

function returnToBase(s: GameState, ctx: Ctx, a: Aircraft, from: HexId, keepActive: boolean, maxRange = a.range): void {
  if (a.dead) return;
  s.returnLog?.push(a.id);
  if (maxRange !== a.range) (s.returnRange ??= {})[a.id] = maxRange;
  const bases = friendlyBases(s, ctx, a.side);
  const ok = bases.filter((b) => airDistance(ctx, b, from) <= maxRange && baseTakes(s, ctx, a, b));
  const pick = (a.base && ok.includes(a.base)) ? a.base : ok.sort((x, y) => airDistance(ctx, x, from) - airDistance(ctx, y, from))[0];
  if (!pick) { a.dead = true; a.base = null; logp(s, `  ${a.name}: 돌아갈 기지 없음 → 상실`); return; }
  a.base = pick; a.active = keepActive;
}

/** 항공 수송 짐의 크기(T)와 수송기 용량(T) — 14.9c·e, 13.2e(노새) */
export function cargoLoadT(s: GameState, o: MissionOpts): number {
  let load = o.cargoTokens ?? 0;
  for (const id of o.cargoUnitIds ?? []) {
    const u = s.units.find((x) => x.id === id); if (!u) continue;
    const mule = u.kind === 'transport' && (u.type === 'mule' || /mule/i.test(u.name));
    load += mule ? (u.points ?? 1) * 4 : transportEquivalent(u) * 4;
  }
  return load;
}
export function transportCapT(planes: Aircraft[], o: MissionOpts): number {
  const cap = planes.filter(isTransport).reduce((a, x) => a + (airFace(x).capacityT ?? 0), 0);
  return o.rangeMode === 'half' ? cap * 2 : cap; // 14.9e C
}

function airTransport(s: GameState, ctx: Ctx, mission: Aircraft[], target: HexId, o: MissionOpts): void {
  const side = mission[0]!.side;
  // Sicily II 1.4a: 지상 유닛은 항공·해상 수송으로만 박스와 지도 사이를 오감 — 지상 유닛 박스가 딸린 자기 오프맵 기지로 수송 가능
  const box = isOffMap(target) ? ctx.rules.airBaseBox?.[target] : undefined;
  if (isOffMap(target) && !box) throw new RuleError('이 오프맵 기지에는 지상 유닛을 받을 박스가 없음 (Sicily II 1.4a)');
  if (box && o.cargoTokens) throw new RuleError('박스에는 보급이 무제한이라 SP는 실어 갈 필요 없음 (Sicily II 1.4)');
  const ab = box ? undefined : airbaseAt(s, target);
  if (!box && (!ab || ab.side !== side)) throw new RuleError('항공 수송은 아군 기지로만 (14.9e)');
  const origin = mission[0]!.base!;
  if (mission.some((a) => a.base !== origin)) throw new RuleError('같은 기지의 수송기만 함께 (14.9a)');
  let cap = mission.filter(isTransport).reduce((a, x) => a + (airFace(x).capacityT ?? 0), 0);
  if (o.rangeMode === 'half') cap *= 2; // 14.9e C
  let load = o.cargoTokens ?? 0;
  const units = (o.cargoUnitIds ?? []).map((id) => unitById(s, id));
  for (const u of units) {
    if (u.hex !== origin && u.hex !== ctx.rules.airBaseBox?.[origin]) throw new RuleError(`${u.name}: 출발 기지(또는 같은 오프맵 박스)에 있어야 함`);
    // 13.2e 예외: 노새(Mule) 수송 포인트는 항공 수송 가능 — 수송량은 그 크기(실은 SP 포함 같은 값)
    const mule = u.kind === 'transport' && (u.type === 'mule' || /mule/i.test(u.name));
    if (!isCombatUnit(u) && !mule) throw new RuleError(`${u.name}: 항공 수송은 SP와 전투 유닛만 (14.9c, 노새는 13.2e 예외)`);
    { const why = landedTransportBlock(u); if (why) throw new RuleError(why); }
    if (u.mode === 'dg') throw new RuleError(`${u.name}: 혼란(DG) 유닛은 항공 수송 불가 (5.10d)`);
    if (u.mode === 'strat') throw new RuleError(`${u.name}: 전략 이동 모드 유닛은 항공 수송 불가 (5.8d)`);
    if (u.mode === 'reserve') throw new RuleError(`${u.name}: 예비 모드 유닛은 항공 수송 불가 (5.7e)`);
    if (u.orientation !== 'move' || u.faces.move.mobility !== 'leg' || u.faces.move.ma > 10) throw new RuleError(`${u.name}: 이동 모드, Leg MA 10 이하만 (14.9c)`);
    // 14.9d: 그 페이즈에 수송 전후 합쳐 MA의 1/2까지만 움직임 — 이미 1/2 넘게 움직였으면 실을 수 없음
    if (u.mpSpent > halfMA(s, u) + 1e-9) throw new RuleError(`${u.name}: 이번 페이즈에 이미 이동력의 1/2(${+halfMA(s, u).toFixed(2)})보다 많이 움직임 (14.9d)`);
    load += mule ? (u.points ?? 1) * 4 : transportEquivalent(u) * 4;
  }
  if (load > cap + 1e-9) {
    // 14.4g: 대공으로 용량이 줄었으면 넘치는 짐을 파괴 — 반올림은 짐에 유리하게 (예: 1T를 싣던 수송기가 1/2T가 돼도 1T는 도착). 보급부터 버리고, 그래도 넘치면 유닛
    const room = Math.ceil(cap - 1e-9);
    const lost: string[] = [];
    let over = load - room;
    if (over > 0 && o.cargoTokens) { const d = Math.min(o.cargoTokens, over); o = { ...o, cargoTokens: o.cargoTokens - d }; over -= d; load -= d; if (d) lost.push(`보급 ${d}T`); }
    while (over > 0 && units.length) {
      const u = units.pop()!;
      const sz = (u.kind === 'transport' ? (u.points ?? 1) : transportEquivalent(u)) * 4;
      u.dead = true; u.hex = null; over -= sz; load -= sz; lost.push(u.name);
    }
    logp(s, `  대공으로 수송 용량 ${cap}T로 줄어 넘치는 짐 파괴: ${lost.join(', ')} (14.4g)`);
  }
  if (box) {
    if (!units.length) throw new RuleError('박스로 실어 갈 유닛을 고르세요');
    for (const u of units) { u.hex = box; afterAirTransport(s, u); }
    logp(s, `  항공 수송: ${units.map((u) => u.name).join(', ')} → ${box} (Sicily II 1.4a, 박스는 하역 한도 없음 1.4b)`);
    return;
  }
  // 15.0b C·15.2 C: 이동 단계마다 2T × 레벨(비행장 2T)까지 하역. 넘는 몫을 나른 수송기는 목적지 기지에 남아 비활성
  const unloaded = ab!.unloadedT ?? 0, limitT = ab!.strip ? 2 : 2 * ab!.level;
  const excess = unloaded + load - limitT;
  if (excess > 1e-9) {
    let covered = 0;
    for (const a of [...mission].sort((x, y) => (airFace(y).capacityT ?? 0) - (airFace(x).capacityT ?? 0))) {
      if (covered >= excess - 1e-9) break;
      if (!isTransport(a)) continue;
      a.base = target; a.active = false; covered += (airFace(a).capacityT ?? 0) * (o.rangeMode === 'half' ? 2 : 1);
      logp(s, `  ${a.name}: 하역 한도 ${limitT}T 초과분을 나른 수송기 → ${target}에 남아 비활성 (15.0b C)`);
    }
  }
  ab!.unloadedT = unloaded + load;
  if (o.cargoTokens) {
    // 14.9d: SP는 수송 전후로 따로 옮길 수 없음 — 이번 페이즈에 철도·해상·항공·트럭으로 옮겨 온 SP는 못 실음
    const acc = dumpsAt(s, origin, side).filter((d) => !d.onUnitId && !d.movedBy && !d.unloadedThisPhase).map((d) => ({ dump: d, via: null }));
    if (!payTokens(acc, o.cargoTokens)) throw new RuleError('출발 기지에 실을 수 있는 보급 부족 (이번 페이즈에 옮겨 온 SP는 다시 못 옮김, 14.9d)');
    s.dumps.push({ id: `D${s.nextId++}`, side, hex: target, tokens: o.cargoTokens, movedBy: 'air' });
  }
  for (const u of units) { u.hex = target; afterAirTransport(s, u); }
  logp(s, `  항공 수송: ${[units.map((u) => u.name).join(', '), o.cargoTokens ? `${o.cargoTokens}T` : ''].filter(Boolean).join(' ') || '짐 없음'} → ${target}`);
}

/** 21.12a XYZ 둘째 구간: Y에서 다시 실어 Z로 — 짐이 있으면 Z도 임무 헥스라, 보통 항공 수송처럼 방어측 요격 결정(14.5)·대공을 거침. Z에서 내리고 비활성 */
function xyzSecondLeg(s: GameState, ctx: Ctx, side: Side, mission: Aircraft[], y: HexId, xyz: NonNullable<MissionOpts['xyz']>, auto?: boolean): void {
  // 하역 한도로 Y에 남은(비활성) 수송기는 둘째 구간을 날지 못함
  const leg = mission.filter((a) => !a.dead && !(a.base === y && !a.active));
  if (!leg.length) { logp(s, '  XYZ: Z로 갈 수송기 없음 (21.12a)'); return; }
  for (const a of leg) a.base = y; // Y에서 출발
  const z = xyz.z;
  logp(s, `  XYZ 둘째 구간: ${y} → ${z} (21.12a)`);
  if (!(xyz.cargoUnitIds?.length ?? 0) && !xyz.cargoTokens) {
    for (const a of leg) { a.base = z; a.active = false; }
    logp(s, `  XYZ: 빈 채로 ${z}에 비활성 — 싣고 내리는 일이 없어 요격·대공 없음 (21.12a)`);
    return;
  }
  const o2: MissionOpts = { type: 'transport', aircraftIds: leg.map((a) => a.id), target: z, cargoUnitIds: xyz.cargoUnitIds, cargoTokens: xyz.cargoTokens, xyzLeg2: true, ...(auto ? { autoIntercept: true } : {}) };
  continueAfterBase(s, ctx, side, o2, leg, z, false);
}

/** 14.9d: 항공 수송되는 페이즈의 MA 1/2 (반응·돌파 페이즈는 그 페이즈의 MA 기준 — 해제 예비가 아니면 0) */
function halfMA(s: GameState, u: Unit): number {
  const id = currentStep(s.pos).id;
  const phase = id.startsWith('re') ? 'reaction' : id.startsWith('ex') ? 'exploitation' : 'movement';
  return effectiveMA(u, phase) / 2;
}

/** 수송 뒤: 앞서 쓴 MP에 MA 1/2를 더해 남은 이동이 '1/2 − 이미 쓴 것'이 되게 (14.9d: 전후 합쳐 1/2) */
function afterAirTransport(s: GameState, u: Unit): void {
  const id = currentStep(s.pos).id;
  const phase = id.startsWith('re') ? 'reaction' : id.startsWith('ex') ? 'exploitation' : 'movement';
  u.mpSpent = Math.min(effectiveMA(u, phase), u.mpSpent + effectiveMA(u, phase) / 2);
  u.transportUsed = 'air'; // 4.7d
}

function airDrop(s: GameState, ctx: Ctx, mission: Aircraft[], target: HexId, o: MissionOpts): void {
  const side = mission[0]!.side;
  const origin = mission[0]!.base!;
  const units = airDropCheck(s, ctx, mission, target, o);
  const need = dropNeed(s, ctx, side, target);
  const enemyCombat = combatUnitsAt(s, target, otherSide(side)).length > 0;
  dropUnitsAt(s, ctx, side, target, units, () => !!o.glider);
  if (o.cargoTokens) {
    const acc = dumpsAt(s, origin, side).map((d) => ({ dump: d, via: null }));
    if (!payTokens(acc, o.cargoTokens)) throw new RuleError('출발 기지에 보급 부족');
    let ok = 0;
    const tdrm = dropTerrainDrm(s, ctx, target);
    for (let i = 0; i < o.cargoTokens; i++) { const r = roll2d6(s.rng).total + tdrm; if (!enemyCombat && r >= need) ok++; }
    // 14.10d: 적 비전투 유닛만 있는 헥스에 내리면 9.14 특수 전투 (노획·제거)
    if (ok && enemyNonCombatAt(s, ctx.map, target, side)) specializedCombat(s, ctx, target, side, false);
    if (ok) s.dumps.push({ id: `D${s.nextId++}`, side, hex: target, tokens: ok, movedBy: 'air' });
    logp(s, `  보급 공수 ${o.cargoTokens}T 중 ${ok}T 성공`);
  }
}

/** 공수 강하 조건 검사 (14.10a·b, 타이틀 제한) — 내릴 유닛 목록 */
function airDropCheck(s: GameState, ctx: Ctx, mission: Aircraft[], target: HexId, o: MissionOpts): Unit[] {
  const side = mission[0]!.side;
  const origin = mission[0]!.base!;
  const step = currentStep(s.pos);
  const units = (o.cargoUnitIds ?? []).map((id) => unitById(s, id));
  const dr = ctx.rules.airDrop;
  if (units.length && dr?.spOnly?.(s, side)) throw new RuleError(side === 'axis' ? '추축 공수는 SP만 — 전투 유닛은 항공 수송으로 (2.3b)' : '7월 14일 턴 뒤로 연합 공수는 SP만 (3.3c)');
  if (units.length) { const why = dr?.targetBlocked?.(s, side, target); if (why) throw new RuleError(why); }
  for (const u of units) {
    if (!u.para && !o.glider) throw new RuleError(`${u.name}: 공수 표시 유닛만 — 그 밖의 항공 수송 가능 전투 유닛은 글라이더로 (14.10a·e)`);
    // 14.10a 예외: 글라이더로는 항공 수송할 수 있는 전투 유닛 — 이동 모드, Leg MA 10 이하 (14.9c)
    if (!u.para && (!isCombatUnit(u) || u.faces.move.mobility !== 'leg' || u.faces.move.ma > 10)) throw new RuleError(`${u.name}: 글라이더로 내릴 수 있는 것은 항공 수송 가능한 전투 유닛 — Leg MA 10 이하 (14.10a, 14.9c)`);
    { const why = landedTransportBlock(u); if (why) throw new RuleError(why); }
    if (u.mode === 'dg') throw new RuleError(`${u.name}: 혼란(DG) 유닛은 항공 수송 불가 (5.10d)`);
    if (u.mode === 'strat') throw new RuleError(`${u.name}: 전략 이동 모드 유닛은 항공 수송 불가 (5.8d)`);
    if (u.mode === 'reserve') throw new RuleError(`${u.name}: 예비 모드 유닛은 항공 수송 불가 (5.7e)`);
    if (u.mpSpent > 0 || u.moved) throw new RuleError(`${u.name}: 공수 강하하는 페이즈에는 MP를 쓸 수 없음 — 이미 움직임 (4.7d)`);
    if (u.hex !== origin && u.hex !== ctx.rules.airBaseBox?.[origin]) throw new RuleError(`${u.name}: 수송기 기지(또는 같은 오프맵 박스)에 있어야 함`);
    if (step.id !== 'mv.move') throw new RuleError('유닛 공수는 이동 페이즈에만 (14.10b)');
    if (!dr?.noPlanning?.includes(side) && !s.dropPlans.some((p) => p.unitId === u.id && p.hex === target && p.turn === s.pos.turn)) throw new RuleError(`${u.name}: 공수 강하 계획 없음 (14.10b)`);
  }
  return units;
}

/** 21.12e Air Transport DRMs (선택 규칙): 공수 헥스에 아주 막힌 지형이 있으면 −1, 극히 막힌 지형이면 −2 */
function dropTerrainDrm(s: GameState, ctx: Ctx, hex: HexId): number {
  if (!coreOn(s, '21.12e')) return 0;
  const h = ctx.map.hex(hex); if (!h) return 0;
  const lines = h.terrains.map((t) => ctx.map.terrain.hexTerrain[t as keyof typeof ctx.map.terrain.hexTerrain]?.combatLine ?? 'Open');
  if (h.features.settlement) lines.push(ctx.map.terrain.hexFeatures[h.features.settlement]?.combatLine ?? 'Close');
  if (lines.some((c) => /^Ext/i.test(c))) return -2;
  if (lines.some((c) => /^V/i.test(c))) return -1;
  return 0;
}

function dropNeed(s: GameState, ctx: Ctx, side: Side, hex: HexId): number {
  const hh = ctx.map.hex(hex)!;
  const friendly = combatUnitsAt(s, hex, side).length > 0;
  const clear = !!airbaseAt(s, hex) || hh.terrains.every((t) => t === 'open') || hh.features.settlement === 'village';
  return AIR_DROP_SUCCESS[friendly ? 'friendly' : 'enemy'][clear ? 'clear' : 'closed'];
}

/** 유닛 공수 강하 판정 (산개 3.3e, 성공 굴림). 항공기 비행·요격·대공은 부르는 쪽에서 */
export function dropUnitsAt(s: GameState, ctx: Ctx, side: Side, target: HexId, units: Unit[], glider: (u: Unit) => boolean): void {
  const dr = ctx.rules.airDrop;
  const needAt = (hex: HexId) => dropNeed(s, ctx, side, hex);
  const need = needAt(target);
  const sideDrm = dr?.drm?.[side] ?? 0;
  const dr2 = dr;
  const steps: NoticeStep[] = [];
  for (const u of units) {
    s.dropPlans = s.dropPlans.filter((p) => p.unitId !== u.id);
    let land: HexId | null = target;
    const scatterDice: number[] = [];
    if (dr?.scatter?.includes(side)) {
      // 3.3e 산개: 두 번 굴려 그 방향으로 1헥스씩 (방향 1–6 = 북쪽부터 시계 방향, 지도의 Scatter Diagram과 같음)
      for (let k = 0; k < 2 && land; k++) { const d = d6(s.rng); scatterDice.push(d); land = scatterHex(ctx, land, d); }
      if (!land || !ctx.map.isLand(land) || combatUnitsAt(s, land, otherSide(side)).length) {
        u.dead = true; u.hex = null;
        const why = !land ? '지도 밖' : !ctx.map.isLand(land) ? '바다' : '적 전투 유닛';
        logp(s, `  ${u.name} 산개 ${scatterDice.join(', ')} → ${land ?? '지도 밖'} (${why}) → 제거 (3.3e)`);
        steps.push({ hex: land ?? target, unitIds: [u.id], place: `${u.name} 산개`, dice: scatterDice, mod: '방향 1–6 = 북·북동·남동·남·남서·북서', result: '제거', detail: `${land ?? '지도 밖'}: ${why}`, severity: 3 });
        ctx.rules.onAirDrop?.(s, u);
        continue;
      }
    }
    const lucky = scatterDice.length > 0 && land === target ? 1 : 0;
    const roll = roll2d6(s.rng);
    const tdrm = dropTerrainDrm(s, ctx, land!);
    const r = roll.total + (glider(u) ? AIR_DROP_SUCCESS.gliderDRM : 0) + sideDrm + lucky + tdrm;
    const needHere = land === target ? need : needAt(land!);
    const enemyHere = combatUnitsAt(s, land!, otherSide(side)).length > 0;
    const mods = [glider(u) && `글라이더 +${AIR_DROP_SUCCESS.gliderDRM}`, sideDrm && `진영 ${sideDrm}`, lucky && '제자리 +1 (3.3e)', tdrm && `지형 ${tdrm} (21.12e)`].filter(Boolean).join(', ');
    if (enemyHere || r < needHere) { u.dead = true; u.hex = null; logp(s, `  ${u.name} 공수 실패 (${r} < ${needHere})`); }
    else {
      u.hex = land!; u.moved = true; u.transportUsed = 'air'; u.droppedTurn = s.pos.turn;
      logp(s, `  ${u.name} 공수 성공 → ${land} (${r})`);
      // 14.10d: 적 비전투 유닛(보급·수송·항공 기지 …)만 있는 헥스면 9.14 특수 전투
      if (enemyNonCombatAt(s, ctx.map, land!, side)) specializedCombat(s, ctx, land!, side, false);
    }
    steps.push({ hex: land!, unitIds: [u.id], place: `${u.name}${scatterDice.length ? ` 산개 ${scatterDice.join('·')} → ${land}` : ` → ${land}`}`, dice: roll.dice, mod: `성공 ${needHere} 이상${mods ? ' · ' + mods : ''}`, result: u.dead ? '실패 → 제거' : '착지 성공', severity: u.dead ? 3 : 0 });
    ctx.rules.onAirDrop?.(s, u);
  }
  if (steps.length) notify(s, `공수 강하 → ${target}`, steps.map((x) => `${x.place}: ${x.result}`), 'roll', steps);
}

/** 산개 방향: 주사위 1–6 → 북쪽부터 시계 방향 이웃 헥스 */
function scatterHex(ctx: Ctx, hex: HexId, die: number): HexId | null {
  const h = ctx.map.hex(hex);
  if (!h) return null;
  const ns = h.neighbors.map((n) => ({ n, p: ctx.map.hex(n)!.px })).map(({ n, p }) => ({ n, a: (Math.atan2(p.x - h.px.x, -(p.y - h.px.y)) + 2 * Math.PI) % (2 * Math.PI) }));
  const dirs = [0, 60, 120, 180, 240, 300].map((d) => (d * Math.PI) / 180);
  const want = dirs[die - 1]!;
  const best = ns.map((x) => ({ ...x, d: Math.abs(Math.atan2(Math.sin(x.a - want), Math.cos(x.a - want))) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d < 0.6 ? best.n : null; // 그 방향 이웃이 없으면 지도 밖
}


/** 공수 강하 계획 (14.10b): 항공 유닛 정비 페이즈에 2턴 이상 앞서 */
export function planDrop(s: GameState, unitId: string, hex: HexId, turn: number, rules?: GameRules): void {
  if (currentStep(s.pos).id !== 'refit') throw new RuleError('공수 강하 계획은 항공 유닛 정비 페이즈에 (14.10b)');
  s.dropPlans = s.dropPlans.filter((p) => p.turn >= s.pos.turn); // 날짜가 지난 계획은 없어짐
  const u = unitById(s, unitId);
  if (u.side !== actingSide(s.pos) || u.dead) throw new RuleError('지금 정비 페이즈인 진영의 유닛만');
  // 14.10a: 공수 표시 유닛, 또는 글라이더로 내릴 항공 수송 가능 전투 유닛 — 전투 유닛의 공수 강하는 모두 계획이 필요 (14.10b)
  if (!u.para && !isCombatUnit(u)) throw new RuleError(`${u.name}: 전투 유닛만 계획 (14.10a·b — 보급 공수는 계획 없이)`);
  if (!Number.isInteger(turn) || turn < s.pos.turn + 2) throw new RuleError('적어도 2턴 앞서 계획 (14.10b)');
  if (turn > s.lastTurn) throw new RuleError(`마지막 턴(${s.lastTurn}) 뒤로는 계획할 수 없음`);
  if (s.dropPlans.some((p) => p.unitId === unitId)) throw new RuleError('이미 다른 공수 강하 계획에 있음 (14.10b)');
  { const why = rules?.airDrop?.targetBlocked?.(s, u.side, hex); if (why) throw new RuleError(why); }
  s.dropPlans.push({ unitId, hex, turn });
  // 계획 내용은 비밀 (14.10b) — 기록은 양쪽이 보므로 세웠다는 것만. 자기 계획은 정비 페이즈 패널에서 봄
  logp(s, `${u.side === 'axis' ? '추축' : '연합'}: 공수 강하 계획을 세움 (14.10b — 내용은 비공개)`);
}

/** 공수 강하 계획의 지연·취소 (14.10c): 항공 유닛 정비 페이즈에. 지연 = 같은 강하를 다음 턴으로, 취소 = 계획이 없어짐 */
export function changeDropPlan(s: GameState, unitId: string, how: 'delay' | 'cancel'): void {
  if (currentStep(s.pos).id !== 'refit') throw new RuleError('공수 강하 계획의 지연·취소는 항공 유닛 정비 페이즈에 (14.10c)');
  const p = s.dropPlans.find((x) => x.unitId === unitId);
  if (!p) throw new RuleError('그 유닛의 공수 강하 계획이 없음');
  const u = unitById(s, unitId);
  if (u.side !== actingSide(s.pos)) throw new RuleError('자기 진영의 계획만');
  if (how === 'cancel') {
    s.dropPlans = s.dropPlans.filter((x) => x !== p);
    logp(s, `${u.side === 'axis' ? '추축' : '연합'}: 공수 강하 계획 하나를 취소 (14.10c — 내용은 비공개)`);
  } else {
    if (p.turn + 1 > s.lastTurn) throw new RuleError(`마지막 턴(${s.lastTurn}) 뒤로는 미룰 수 없음`);
    p.turn += 1;
    logp(s, `${u.side === 'axis' ? '추축' : '연합'}: 공수 강하 계획 하나를 한 턴 미룸 (14.10c — 내용은 비공개)`);
  }
}

export function onMapAircraft(s: GameState): Aircraft[] {
  return s.aircraft.filter((a) => !a.dead && a.base && a.arrivesTurn === undefined);
}

export { onMap };
