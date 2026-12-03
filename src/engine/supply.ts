// 보급 (OCS 4.3 12.0): 직접 보급·사령부 보급, 전투·연료·포격 보급, 일반 보급, 확장기지, 내부 비축, 소모, 탈출.

import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import type { MapData, Mobility } from './mapdata';
import { combatUnitsAt, dumpHex, logp, notify, RuleError, type NoticeStep, unitsAt, type GameRules, type GameState } from './game';
import { enemyZoc, negatedHexes, pathTo, search } from './movement';
import { d6, roll2d6 } from './rng';
import { attritionLoss } from '../rules/ocs43-charts';
import { coreOn } from './options';
import {
  currentRE, engineerCapable, face, fmtTokens, isCombatUnit, onMap, stepsLeft,
  type Dump, type Side, type Unit,
} from './units';

export interface Ctx { map: MapData; rules: GameRules }

const DRAW_MP = 5; // 12.3a
/** 한 헥스에 드는 가장 싼 이동 비용 (도로 1/2 MP) — 거리로 미리 거를 때 */
const MIN_STEP_MP = 0.5;

interface ZocCtx { zoc: Set<HexId>; negated: Set<HexId> }
function zctx(s: GameState, map: MapData, side: Side): ZocCtx {
  return { zoc: enemyZoc(s, map, side), negated: negatedHexes(s, side) };
}

/** 보급 경로 도달 집합 (12.3d): 비전투 유닛처럼, 평상시 지형, 항공 저지 무시, Truck이면 ZOC 차단 */
function pathSet(s: GameState, map: MapData, side: Side, starts: HexId[], mp: number, m: Mobility, z: ZocCtx): Set<HexId> {
  const r = search(s, map, {
    side, mobility: m, maxMP: mp, starts: starts.filter((h) => map.hex(h)),
    zocMode: m === 'truck' ? 'block' : 'ignore', zoc: z.zoc, negated: z.negated,
    enterEnemyNonCombat: true, trainbusting: false, unitRules: false, supplyPath: true,
  });
  return new Set(r.keys());
}

/** 직접 보급 범위: 보급 헥스(또는 그 인접 헥스, 12.3c)에서 5 MP 안 */
function drawArea(s: GameState, map: MapData, side: Side, hex: HexId, m: Mobility, z: ZocCtx): Set<HexId> {
  return pathSet(s, map, side, drawStarts(s, map, side, hex), DRAW_MP, m, z);
}

/** 직접 보급 경로의 끝: 저장소 헥스와 그 인접 헥스 (12.3c — 지형은 상관없음). 적 전투 유닛이 있는 인접 헥스는 경로가 지날 수 없어 뺌 (12.3d) */
function drawStarts(s: GameState, map: MapData, side: Side, hex: HexId): HexId[] {
  const en = side === 'axis' ? 'allied' : 'axis';
  return [hex, ...map.neighbors(hex).filter((n) => !combatUnitsAt(s, n, en).length)].filter((h) => map.hex(h));
}

/** 사령부 보급 범위 + 인접 (12.3b, 12.3c) */
function throwArea(s: GameState, map: MapData, hq: Unit, z: ZocCtx): Set<HexId> {
  const f = face(hq);
  const range = f.throwRange ?? 0;
  if (range <= 0 || hq.mode === 'strat') return new Set(); // 12.3b C
  const r = pathSet(s, map, hq.side, [hq.hex!], range, f.throwMobility ?? f.mobility, z);
  const out = new Set(r);
  for (const h of r) for (const n of map.neighbors(h)) out.add(n);
  return out;
}

/** 21.10a: 아군 사령부 하나가 이 헥스들 모두에 보급을 던질 수 있는지 (사령부 자신의 보급 여부와 상관없이) — 그 사령부 이름, 없으면 null */
export function hqThrowingTo(s: GameState, map: MapData, side: Side, hexes: HexId[]): string | null {
  const z = zctx(s, map, side);
  for (const hq of s.units) {
    if (hq.side !== side || hq.kind !== 'hq' || hq.dead || !hq.hex || !map.hex(hq.hex)) continue;
    const a = throwArea(s, map, hq, z);
    if (hexes.every((h) => a.has(h))) return hq.name;
  }
  return null;
}

/** 화면용: 저장소에서 소비 헥스까지 직접 보급 경로 (12.3a — 저장소나 그 인접 헥스에서 5 MP 차량, 적 ZOC는 무효화된 곳만 4.5a B). 없으면 null */
export function drawPath(s: GameState, ctx: Ctx, side: Side, dumpHexId: HexId, to: HexId): { path: HexId[]; mp: number } | null {
  const z = zctx(s, ctx.map, side);
  const r = search(s, ctx.map, { side, mobility: 'truck', maxMP: DRAW_MP, starts: drawStarts(s, ctx.map, side, dumpHexId), zocMode: 'block', zoc: z.zoc, negated: z.negated, enterEnemyNonCombat: true, trainbusting: false, unitRules: false, supplyPath: true });
  const n = r.get(to);
  if (!n) return null;
  const path = pathTo(r, to);
  return { path: path[0] === dumpHexId ? path : [dumpHexId, ...path], mp: n.spent };
}

/** 화면용: 이 저장소 헥스에서 직접 보급 범위 (5 MP 차량 + 인접, 12.3) */
export function dumpDrawArea(s: GameState, ctx: Ctx, side: Side, hex: HexId): Set<HexId> {
  return drawArea(s, ctx.map, side, hex, 'truck', zctx(s, ctx.map, side));
}

/** 화면용: 사령부 보급 범위와, 사령부가 보급을 받을 수 있는 곳(보급원·저장소에서 닿는지) */
export function hqRange(s: GameState, ctx: Ctx, hq: Unit): { area: Set<HexId>; fed: string | null } {
  const z = zctx(s, ctx.map, hq.side);
  const area = throwArea(s, ctx.map, hq, z);
  const cov = supplyCoverage(s, ctx, hq.side);
  if (cov.sources.has(hq.hex!) || cov.draw.has(hq.hex!)) return { area, fed: '보급원' };
  const m = hqDrawMobility(hq);
  for (const d of s.dumps) {
    if (d.side !== hq.side || (d.tokens <= 0 && !d.unlimited)) continue;
    const dh = dumpHex(s, d);
    if (!dh || dh.startsWith('box:') || dh.startsWith('off:') || d.onUnitId) continue;
    if (drawArea(s, ctx.map, hq.side, dh, m, z).has(hq.hex!)) return { area, fed: `${dh} 저장소` };
  }
  return { area, fed: null };
}

/** HQ의 수령 이동 유형: 보급 범위가 Leg·Track이면 그것, 아니면 Truck (12.3a) */
function hqDrawMobility(hq: Unit): Mobility {
  const tm = face(hq).throwMobility ?? face(hq).mobility;
  return tm === 'leg' || tm === 'track' ? tm : 'truck';
}

/** 사단 HQ 제한 (13.1d) */
function hqMaySupply(hq: Unit, u: Unit | null, ctx?: Ctx, s?: GameState): boolean {
  if (u && ctx?.rules.hqServes && !ctx.rules.hqServes(hq, u, s)) return false; // Sicily II 1.8c
  if (!hq.divisionalHq || !u) return true;
  if (u.formation && u.formation === hq.formation) return true;
  const independent = !u.formation && u.steps <= 1;
  return independent && (!hq.nationality || hq.nationality === u.nationality);
}

export interface Access { dump: Dump; via: string | null; preferred?: boolean; /** 쓰는 헥스에서 저장소까지 헥스 수 (박스·배 위는 0) — 자동 지불 순서 */ dist?: number }

/** 어떤 헥스(유닛)가 쓸 수 있는 보급 저장소 목록 */
/** 18.5e: 상륙정에 실린 채인 SP (lc.cargoTokens) — 같은 헥스·인접 헥스 유닛이 직접 씀 (사령부가 던지지 못함). 저장소처럼 다루는 대리 객체 (id 'lc:<함선 id>', 쓰면 상륙정의 짐이 줄어듦) */
function lcDump(sh: GameState['ships'][number]): Dump {
  const o = { id: `lc:${sh.id}`, side: sh.side, hex: sh.hex } as Dump;
  Object.defineProperty(o, 'tokens', { get: () => sh.cargoTokens ?? 0, set: (v: number) => { sh.cargoTokens = v; }, enumerable: true });
  return o;
}
/** 저장소를 id로 (상륙정 짐의 대리 'lc:…'도) */
export function findDump(s: GameState, id: string): Dump | undefined {
  if (id.startsWith('lc:')) { const sh = s.ships.find((x) => x.id === id.slice(3)); return sh && !sh.dead && sh.hex && (sh.cargoTokens ?? 0) > 0 ? lcDump(sh) : undefined; }
  return s.dumps.find((x) => x.id === id);
}

export function accessibleDumps(s: GameState, ctx: Ctx, side: Side, hex: HexId, consumer: Unit | null, opts: { noOrganic?: boolean; cache?: Map<string, unknown> } = {}): Access[] {
  const { map } = ctx;
  const cache = opts.cache;
  const z = (cache?.get(`z|${side}`) as ZocCtx | undefined) ?? zctx(s, map, side);
  cache?.set(`z|${side}`, z);
  const area = (dh: HexId, m: Mobility): Set<HexId> => {
    const k = `d|${side}|${dh}|${m}`;
    let a = cache?.get(k) as Set<HexId> | undefined;
    if (!a) { a = drawArea(s, map, side, dh, m, z); cache?.set(k, a); }
    return a;
  };
  const out: Access[] = [];
  // 한 헥스에 드는 이동 비용은 최소 1/2 MP(도로) — MP 안에 닿을 수 없는 먼 저장소·사령부는 경로 탐색 전에 거른다
  // (큰 지도에서 저장소 수백 개마다 경로를 찾으면 몇 분이 걸림). 결과는 같다
  const reach = (mp: number) => Math.ceil(mp / MIN_STEP_MP) + 1;
  const near = (a: HexId, b: HexId, mp: number) => hexDistance(a, b) <= reach(mp);
  const hqs = s.units.filter((u) => u.side === side && u.kind === 'hq' && onMap(u) && hqMaySupply(u, consumer, ctx, s) && near(u.hex!, hex, (face(u).throwRange ?? 0) + 0.5));
  const throwCache = (cache as Map<string, Set<HexId>> | undefined) ?? new Map<string, Set<HexId>>();
  for (const d of s.dumps) {
    if (d.side !== side || (d.tokens <= 0 && !d.unlimited)) continue;
    const dh = dumpHex(s, d);
    if (!dh) continue;
    // 오프맵 박스의 보급은 같은 박스 안에서만 (지도와 이어지지 않음, Sicily II 1.4a)
    if (dh.startsWith('box:') || dh.startsWith('off:') || hex.startsWith('box:') || hex.startsWith('off:')) {
      if (dh === hex) out.push({ dump: d, via: null });
      continue;
    }
    const carrier = d.onUnitId ? s.units.find((u) => u.id === d.onUnitId) : undefined;
    const ship = d.onUnitId ? s.ships.find((x) => x.id === d.onUnitId) : undefined;
    if (carrier?.organic) {
      if (opts.noOrganic) continue;
      if (!consumer || consumer.formation !== carrier.formation) continue; // 13.2g B
    }
    if (ship) { // 18.5e: 상륙정의 보급은 같은 헥스·인접만, 사령부 보급 불가
      if (hexDistance(dh, hex) <= 1) out.push({ dump: d, via: null });
      continue;
    }
    if (near(dh, hex, DRAW_MP) && area(dh, consumer?.kind === 'hq' ? hqDrawMobility(consumer) : 'truck').has(hex)) out.push({ dump: d, via: null });
    for (const hq of hqs) {
      if (!near(dh, hq.hex!, DRAW_MP) || !area(dh, hqDrawMobility(hq)).has(hq.hex!)) continue;
      let ta = throwCache.get(`t|${hq.id}`);
      if (!ta) { ta = throwArea(s, map, hq, z); throwCache.set(`t|${hq.id}`, ta); }
      if (ta.has(hex)) out.push({ dump: d, via: hq.id });
    }
  }
  // 18.5e: 상륙정에 실린 SP — 같은 헥스·인접 헥스만, 직접 (사령부 경유 없음)
  if (!hex.startsWith('box:') && !hex.startsWith('off:')) for (const sh of s.ships) {
    if (sh.side !== side || sh.dead || sh.kind !== 'landingCraft' || !(sh.cargoTokens ?? 0) || !sh.hex || sh.hex.includes(':')) continue;
    if (hexDistance(sh.hex, hex) <= 1) out.push({ dump: lcDump(sh), via: null });
  }
  for (const a of out) { const h = dumpHex(s, a.dump); a.dist = h && !h.includes(':') && !hex.includes(':') ? hexDistance(h, hex) : 0; }
  // 플레이어가 고른 저장소를 앞으로 (지불 순서, 포격 A·B 탐색 순서)
  const pref = new Set(s.supplyPrefer ?? []);
  if (pref.size) {
    for (const a of out) { const h = dumpHex(s, a.dump); a.preferred = !!h && pref.has(h); }
    out.sort((a, b) => Number(!!b.preferred) - Number(!!a.preferred));
  }
  return out;
}

/** 닿는 보급의 합 — 같은 저장소가 직접·사령부 경유로 여러 번 나와도 한 번만 (무제한이면 Infinity) */
export function totalTokens(acc: Access[]): number {
  const uniq = [...new Map(acc.map((a) => [a.dump.id, a.dump])).values()];
  return uniq.some((d) => d.unlimited) ? Infinity : uniq.reduce((a, d) => a + d.tokens, 0);
}

/** 자동으로 낼 저장소 순서 (화면의 '추천'도 이 순서): ★ 표시한 저장소 → 가까운 것(2헥스 안은 같은 거리) → 직접 닿는 것 → 작은 것 (큰 SP를 덜 쪼갬 — 1T·1T·1SP에서 2T면 1T 두 개).
 *  QA s8 X7·L8: 전에는 거리를 보지 않고 작은 것부터라, 옆 헥스 8T를 두고 9헥스 밖 저장소에서 빼 갔음 */
export function payOrder(acc: Access[]): Dump[] {
  const pref = new Set(acc.filter((a) => a.preferred).map((a) => a.dump.id));
  const direct = new Set(acc.filter((a) => !a.via).map((a) => a.dump.id));
  const dist = new Map<string, number>();
  for (const a of acc) { const d = (a.dist ?? 0) <= 2 ? 0 : a.dist!; dist.set(a.dump.id, Math.min(dist.get(a.dump.id) ?? Infinity, d)); }
  const size = (d: Dump) => (d.unlimited ? Infinity : d.tokens);
  return [...new Map(acc.map((a) => [a.dump.id, a.dump])).values()].sort((a, b) => Number(pref.has(b.id)) - Number(pref.has(a.id))
    || (dist.get(a.id) ?? 0) - (dist.get(b.id) ?? 0) || Number(direct.has(b.id)) - Number(direct.has(a.id)) || (size(a) - size(b) || 0));
}

/** 접근 가능한 보급 저장소에서 토큰을 낸다 (payOrder 순서). 모자라면 false, 아무것도 안 바뀜 */
export function payTokens(acc: Access[], tokens: number): boolean {
  if (tokens <= 0) return true;
  const uniq = payOrder(acc);
  if (uniq.some((d) => d.unlimited)) return true; // 오프맵 박스의 무제한 보급 (Sicily II 1.4)
  if (uniq.reduce((a, d) => a + d.tokens, 0) < tokens) return false;
  let left = tokens;
  for (const d of uniq) {
    const take = Math.min(d.tokens, left);
    d.tokens -= take; left -= take;
    if (!left) break;
  }
  return true;
}

export function pruneDumps(s: GameState): void {
  s.dumps = s.dumps.filter((d) => d.tokens > 0 || d.unlimited);
}

// ---------------- 전투 보급 (12.4, 9.5, 12.10) ----------------

/** 플레이어가 고른 보급 지불: 저장소 id → T (12.4 — 어느 저장소에서 낼지는 플레이어가 정함) */
export type SupplyPlan = Record<string, number>;

function checkPlan(s: GameState, side: Side, plan: SupplyPlan): void {
  for (const [id, n] of Object.entries(plan)) {
    const d = findDump(s, id);
    if (!d || d.side !== side) throw new RuleError('보급 지정: 없는 저장소');
    if (!Number.isInteger(n) || n < 0) throw new RuleError('보급 지정: T 단위 정수만');
    if (!d.unlimited && n > d.tokens) throw new RuleError(`보급 지정: ${dumpHex(s, d) ?? '저장소'}에 ${fmtTokens(d.tokens)}뿐`);
  }
}

/** 지정분(rem)에서 이 유닛이 닿는 저장소(acc)로 cost를 낸다. 모자라면 아무것도 바꾸지 않고 false */
function payFromPlan(s: GameState, acc: Access[], rem: SupplyPlan, cost: number): boolean {
  const ids = new Set(acc.map((a) => a.dump.id));
  const avail = Object.entries(rem).filter(([id, n]) => ids.has(id) && n > 0);
  if (avail.reduce((a, [, n]) => a + n, 0) < cost) return false;
  let left = cost;
  for (const [id, n] of avail) {
    const take = Math.min(n, left);
    rem[id] = n - take; left -= take;
    const d = findDump(s, id)!;
    if (!d.unlimited) d.tokens -= take;
    if (!left) break;
  }
  return true;
}

/** 지정하지 않았을 때의 기본 지불 (실제 지불과 같은 순서: ★ → 작은 저장소부터, 유닛 순서대로). 내부 비축을 쓸 유닛도 */
/** 21.3: 사단 유닛 = 다중 유닛 편제 소속(3.1c)이거나 다단계 유닛(사단) — 그 밖은 독립 유닛. 다단계 = 사단은 가정 */
export const isDivisional = (u: Unit): boolean => !!u.formation || u.steps > 1;
/** 21.3 Independents (선택 규칙): 사단 유닛 없이 독립 유닛만의 공격 */
export function independentsOnly(s: GameState, attackers: Unit[]): boolean {
  return coreOn(s, '21.3') && attackers.length > 0 && !attackers.some(isDivisional);
}
/** 공격 보급 (12.4 스텝당 1T, 21.3 독립 유닛만이면 스텝당 2T) — 유닛 하나의 몫 */
export function attackCostFn(s: GameState, attackers: Unit[]): (u: Unit) => number {
  const k = independentsOnly(s, attackers) ? 2 : 1;
  return (u) => Math.max(1, stepsLeft(u)) * k;
}

export function defaultAttackPlan(s: GameState, ctx: Ctx, attackers: Unit[]): { plan: SupplyPlan; internal: string[]; need: number } {
  const left = new Map(s.dumps.map((d) => [d.id, d.tokens]));
  const plan: SupplyPlan = {};
  const internal: string[] = [];
  let need = 0;
  const costOf = attackCostFn(s, attackers);
  for (const u of attackers) {
    const cost = costOf(u);
    const acc = accessibleDumps(s, ctx, u.side, u.hex!, u);
    const pref = new Set(acc.filter((a) => a.preferred).map((a) => a.dump.id));
    const ds = [...new Map(acc.map((a) => [a.dump.id, a.dump])).values()].sort((a, b) => Number(pref.has(b.id)) - Number(pref.has(a.id)) || (left.get(a.id) ?? 0) - (left.get(b.id) ?? 0));
    if (ds.some((d) => d.unlimited)) { const d = ds.find((x) => x.unlimited)!; plan[d.id] = (plan[d.id] ?? 0) + cost; need += cost; continue; }
    if (ds.reduce((a, d) => a + (left.get(d.id) ?? 0), 0) < cost) { internal.push(u.name); continue; }
    need += cost;
    let k = cost;
    for (const d of ds) {
      const take = Math.min(left.get(d.id) ?? 0, k);
      if (!take) continue;
      left.set(d.id, (left.get(d.id) ?? 0) - take); plan[d.id] = (plan[d.id] ?? 0) + take; k -= take;
      if (!k) break;
    }
  }
  return { plan, internal, need };
}

/** 공격측: 공격 스텝당 1T. 각 유닛이 자기 접근 보급 저장소에서 내고, 없으면 내부 비축. 불가능하면 RuleError.
 * plan이 있으면 그 저장소·양으로만 (유닛마다 닿는 저장소에서) — 모자라거나 남으면 RuleError */
/** 낸 곳과 남은 양: '← 33.07 7T 중 4T (남은 3T)' — 앞뒤 토큰을 비교 (12.4, 플레이어가 다음 전투를 가늠하게) */
function paidFrom(s: GameState, before: Map<string, number>): string {
  const parts: string[] = [];
  for (const [id, b] of before) {
    const d = findDump(s, id);
    if (!d || d.unlimited || d.tokens === b) continue;
    const where = d.onUnitId ? (s.units.find((x) => x.id === d.onUnitId)?.name ?? '수송') : (dumpHex(s, d) ?? '?');
    parts.push(`${where} ${fmtTokens(b - d.tokens)} (남은 ${fmtTokens(Math.max(0, d.tokens))})`);
  }
  return parts.length ? ` ← ${parts.join(', ')}` : '';
}
const tokensOf = (acc: Access[]) => new Map(acc.map((a) => [a.dump.id, a.dump.tokens]));

export function payAttackSupply(s: GameState, ctx: Ctx, attackers: Unit[], plan?: SupplyPlan): string[] {
  const notes: string[] = [];
  const rem: SupplyPlan | null = plan ? { ...plan } : null;
  if (rem && attackers.length) checkPlan(s, attackers[0]!.side, rem);
  const costOf = attackCostFn(s, attackers);
  const indep = independentsOnly(s, attackers);
  if (indep) notes.push('독립 유닛만의 공격 — 공격 보급 스텝당 2T, 내부 비축 불가 (21.3)');
  for (const u of attackers) {
    const cost = costOf(u);
    const acc = accessibleDumps(s, ctx, u.side, u.hex!, u);
    const organicOnly = acc.length > 0 && acc.every((a) => s.units.find((x) => x.id === a.dump.onUnitId)?.organic);
    const before = tokensOf(acc);
    if (rem) {
      if (payFromPlan(s, acc, rem, cost)) { notes.push(`${u.name} 전투 보급 ${fmtTokens(cost)}${paidFrom(s, before)}`); continue; }
      // 12.10a: 내부 비축은 보급이 물리적으로 모자랄 때만 — 닿는 곳에 있는데 지정을 안 했으면 다시 고르게
      if (!organicOnly && totalTokens(acc) >= cost) throw new RuleError(`${u.name}: 지정한 보급으로 ${fmtTokens(cost)}를 낼 수 없음 — 이 유닛이 닿는 저장소에서 더 지정하세요`);
    } else if (acc.length && payTokens(acc, cost)) { notes.push(`${u.name} 전투 보급 ${fmtTokens(cost)}${paidFrom(s, before)}`); continue; }
    const had = totalTokens(acc);
    // 12.10a: 보급이 물리적으로 모자랄 때만 내부 비축 (Organic만 있으면 예외)
    if (acc.length && totalTokens(acc) > 0 && !organicOnly && u.steps > 1) {
      // 12.10h: 다단계 유닛이 부족해서 내부 비축을 쓰면 있던 보급은 버려진다
      payTokens(acc, totalTokens(acc));
    }
    if (indep) throw new RuleError(`${u.name}: 공격 보급 ${fmtTokens(cost)} 부족 — 독립 유닛만의 공격은 내부 비축을 쓸 수 없음 (21.3)`);
    if (u.internal === 'exhausted') throw new RuleError(`${u.name}: 전투 보급 없음, 내부 비축 소진 (12.10c) — 공격 불가`);
    u.internal = u.internal === 'ok' ? 'low' : 'exhausted';
    notes.push(`${u.name} 내부 비축 사용 → ${u.internal === 'low' ? '탄약 부족' : '탄약 고갈'} (12.10b) — ${acc.length ? `닿는 보급 ${fmtTokens(had)}, 필요 ${fmtTokens(cost)}${had > 0 && u.steps > 1 && !organicOnly ? ' (있던 것은 버림, 12.10h)' : ''}` : '닿는 보급 없음'}`);
  }
  if (rem) {
    const extra = Object.values(rem).reduce((a, n) => a + n, 0);
    if (extra > 0) throw new RuleError(`지정한 보급이 필요보다 ${fmtTokens(extra)} 많음 — 공격 보급은 스텝당 ${indep ? '2T (21.3)' : '1T (12.4)'}`);
  }
  return notes;
}

/** 방어측: 전투당 2T (1 RE 이하면 1T). 반환: 보급 여부 */
export function payDefenseSupply(s: GameState, ctx: Ctx, defenders: Unit[], withhold: boolean, plan?: SupplyPlan): { supplied: boolean; note: string; /** 보급 받은 스택 안에서도 보급 없이 싸우는 유닛 (12.10c: 내부 비축이 고갈된 유닛) */ unsupplied?: string[] } {
  if (!defenders.length) return { supplied: true, note: '' };
  if (withhold) return { supplied: false, note: '방어측 전투 보급 보류 → 1/2 (9.5 B)' };
  { const free = ctx.rules.freeDefenseSupply?.(s, ctx, defenders); if (free) return { supplied: true, note: free }; }
  const re = defenders.reduce((a, u) => a + currentRE(u), 0);
  const cost = re <= 1 ? 1 : 2;
  const side = defenders[0]!.side;
  // 플레이어가 고른 저장소에서 (비어 있으면 자동): 방어 유닛이 닿는 저장소만, 합 = 비용
  if (plan && Object.values(plan).some((n) => n > 0)) {
    checkPlan(s, side, plan);
    const sum = Object.values(plan).reduce((a, n) => a + n, 0);
    if (sum !== cost) throw new RuleError(`방어 보급은 ${fmtTokens(cost)} — 지정한 양 ${fmtTokens(sum)} (12.4)`);
    const reach = new Set(defenders.flatMap((u) => accessibleDumps(s, ctx, side, u.hex!, u).map((a) => a.dump.id)));
    for (const [id, n] of Object.entries(plan)) {
      if (!n) continue;
      if (!reach.has(id)) throw new RuleError('방어 유닛이 닿지 않는 저장소');
      const d = findDump(s, id)!;
      if (!d.unlimited) d.tokens -= n;
    }
    return { supplied: true, note: `방어 전투 보급 ${fmtTokens(cost)}` };
  }
  for (const u of defenders) {
    const acc = accessibleDumps(s, ctx, side, u.hex!, u);
    const before = tokensOf(acc);
    if (payTokens(acc, cost)) return { supplied: true, note: `방어 전투 보급 ${fmtTokens(cost)}${paidFrom(s, before)}` };
  }
  // 내부 비축: 각 유닛이 따로 (12.10b, d)
  const usable = defenders.filter((u) => u.internal !== 'exhausted');
  if (!usable.length) return { supplied: false, note: '방어측 보급·내부 비축 없음 → 1/2 (12.10c)' };
  for (const u of usable) u.internal = u.internal === 'ok' ? 'low' : 'exhausted';
  // 12.10c·d: 내부 비축이 이미 고갈된 유닛은 남의 비축을 쓸 수 없어 보급 없이(1/2) 방어
  const dry = defenders.filter((u) => !usable.includes(u));
  return { supplied: true, unsupplied: dry.map((u) => u.id), note: `방어측 내부 비축 사용 (${usable.map((u) => u.name).join(', ')})${dry.length ? ` — 내부 비축 고갈로 보급 없이 1/2: ${dry.map((u) => u.name).join(', ')} (12.10c)` : ''}` };
}

/** 포병 포격 보급: 같은 HQ 또는 같은 보급 저장소 하나에서 (10.1b A). 내부 비축 불가 (C) */
/**
 * 10.1b 포격 보급원 후보: (A) 모든 포병이 직접 닿는 저장소 하나, (B) 모든 포병에게 던질 수 있는 HQ 하나(그 HQ가 받을 수 있는 저장소들).
 * 화면의 보급원 표와 지정 검사에 씀
 */
export function barrageSupplySources(s: GameState, ctx: Ctx, firers: Unit[]): { direct: Dump[]; hqs: { hq: string; dumps: Dump[] }[] } {
  if (!firers.length) return { direct: [], hqs: [] };
  const side = firers[0]!.side;
  const per = firers.map((u) => accessibleDumps(s, ctx, side, u.hex!, u));
  const direct = [...new Set((per[0] ?? []).filter((a) => !a.via && per.every((l) => l.some((x) => !x.via && x.dump.id === a.dump.id))).map((a) => a.dump))];
  const hqs: { hq: string; dumps: Dump[] }[] = [];
  for (const hq of new Set((per[0] ?? []).filter((a) => a.via).map((a) => a.via!))) {
    if (!per.every((l) => l.some((x) => x.via === hq))) continue;
    hqs.push({ hq, dumps: [...new Set((per[0] ?? []).filter((x) => x.via === hq).map((x) => x.dump))] });
  }
  return { direct, hqs };
}

/** 지정하지 않았을 때 실제로 낼 저장소·양 (payBarrageSupply와 같은 순서). 낼 수 없으면 null */
export function defaultBarragePlan(s: GameState, ctx: Ctx, firers: Unit[], cost: number): SupplyPlan | null {
  const { direct, hqs } = barrageSupplySources(s, ctx, firers);
  const d = direct.find((x) => x.unlimited || x.tokens >= cost);
  if (d) return { [d.id]: cost };
  for (const h of hqs) {
    const acc = h.dumps.map((dump) => ({ dump, via: h.hq }));
    const t = JSON.parse(JSON.stringify(acc)) as typeof acc;
    if (!payTokens(t, cost)) continue;
    const plan: SupplyPlan = {};
    t.forEach((a, i) => { const used = acc[i]!.dump.unlimited ? 0 : acc[i]!.dump.tokens - a.dump.tokens; if (used) plan[a.dump.id] = used; });
    if (!Object.keys(plan).length && acc.some((a) => a.dump.unlimited)) plan[acc.find((a) => a.dump.unlimited)!.dump.id] = cost;
    return plan;
  }
  return null;
}

export function payBarrageSupply(s: GameState, ctx: Ctx, firers: Unit[], cost: number, plan?: SupplyPlan): string {
  const side = firers[0]!.side;
  if (plan) {
    // 지정한 저장소로: 합이 비용과 같고, 저장소 하나(모두 직접) 또는 HQ 하나를 거쳐 닿는 저장소들이어야 함 (10.1b)
    checkPlan(s, side, plan);
    const ids = Object.entries(plan).filter(([, n]) => n > 0).map(([id]) => id);
    const sum = ids.reduce((a, id) => a + plan[id]!, 0);
    if (sum !== cost) throw new RuleError(`포격 보급은 ${fmtTokens(cost)} — 지정한 합 ${fmtTokens(sum)} (10.1b)`);
    const { direct, hqs } = barrageSupplySources(s, ctx, firers);
    const how = ids.length === 1 && direct.some((d) => d.id === ids[0]) ? '직접 보급' : hqs.some((h) => ids.every((id) => h.dumps.some((d) => d.id === id))) ? '사령부 보급' : null;
    if (!how) throw new RuleError('포격 보급은 모든 포병이 직접 닿는 저장소 하나, 또는 모두에게 던지는 사령부 하나를 거친 저장소에서만 (10.1b)');
    const where = ids.map((id) => { const d = findDump(s, id)!; return `${dumpHex(s, d) ?? '?'} ${fmtTokens(plan[id]!)}`; }).join(', ');
    for (const id of ids) { const d = findDump(s, id)!; if (!d.unlimited) d.tokens -= plan[id]!; }
    return `포격 보급 ${fmtTokens(cost)} (${how} — ${where})`;
  }
  const per = firers.map((u) => accessibleDumps(s, ctx, side, u.hex!, u));
  // A) 모두가 직접 보급할 수 있는 보급 저장소 하나
  for (const a of per[0] ?? []) {
    if (a.via || a.dump.tokens < cost) continue;
    if (per.every((list) => list.some((x) => !x.via && x.dump.id === a.dump.id))) {
      a.dump.tokens -= cost;
      return `포격 보급 ${fmtTokens(cost)} (직접 보급 — ${dumpHex(s, a.dump) ?? '?'} 저장소)`;
    }
  }
  // B) 모두에게 던질 수 있는 HQ 하나 (그 HQ는 여러 보급 저장소에서 받을 수 있음)
  const hqIds = new Set((per[0] ?? []).filter((a) => a.via).map((a) => a.via!));
  for (const hq of hqIds) {
    if (!per.every((list) => list.some((x) => x.via === hq))) continue;
    const dumps: Dump[] = [...new Set((per[0] ?? []).filter((x) => x.via === hq).map((x) => x.dump))];
    const before = new Map(dumps.map((d) => [d.id, d.tokens]));
    if (payTokens(dumps.map((d) => ({ dump: d, via: hq })), cost)) { const used = dumps.filter((d) => d.tokens !== before.get(d.id)).map((d) => `${dumpHex(s, d) ?? '?'} ${fmtTokens(before.get(d.id)! - d.tokens)}`).join(', '); return `포격 보급 ${fmtTokens(cost)} (사령부 ${s.units.find((u) => u.id === hq)?.hex ?? '?'} 보급 — ${used})`; }
  }
  throw new RuleError(`포격 보급 ${fmtTokens(cost)}을 한 HQ·보급 저장소에서 낼 수 없음 (10.1b)`);
}

// ---------------- 연료 (12.5) ----------------

export function needsFuel(u: Unit): boolean {
  if (!isCombatUnit(u)) return false;
  const m = face(u).mobility;
  return m === 'truck' || m === 'track';
}

function independent(u: Unit): boolean {
  return !u.formation && u.steps <= 1; // 3.2f
}

/** 12.5e: 이 유닛에 연료를 던져 줄 수 있는, 연료를 낸 HQ (이번 페이즈에 이미 던진 자리가 있으면 그 자리에서) */
function hqFuelFor(s: GameState, ctx: Ctx, u: Unit): Unit | null {
  if (!(independent(u) || u.kind === 'hq')) return null;
  const z = zctx(s, ctx.map, u.side);
  for (const hq of s.units) {
    if (hq.side !== u.side || hq.kind !== 'hq' || !hq.hqFuelMarker || !onMap(hq)) continue;
    if (hq.id === u.id) return hq;
    const at = s.hqFuelFrom?.[hq.id];
    if (throwArea(s, ctx.map, at && at !== hq.hex ? { ...hq, hex: at } : hq, z).has(u.hex!)) return hq;
  }
  return null;
}

/** 12.5c A: 편제 연료의 공통 보급원에 닿는가 (그 HQ의 보급 범위, 또는 그 저장소의 직접 보급 범위). 보급원을 적지 않은 옛 저장은 모두 */
function reachesFormationFuel(s: GameState, ctx: Ctx, u: Unit): boolean {
  const src = s.formationFuelSrc?.[`${u.side}|${u.formation}`];
  if (!src) return true;
  const z = zctx(s, ctx.map, u.side);
  if (src.hq) {
    const hq = s.units.find((x) => x.id === src.hq);
    return !!hq && onMap(hq) && (hq.id === u.id || (hqMaySupply(hq, u, ctx, s) && throwArea(s, ctx.map, hq, z).has(u.hex!)));
  }
  const d = src.dump ? findDump(s, src.dump) : undefined;
  const dh = (d && dumpHex(s, d)) ?? src.hex;
  return !!dh && (dh === u.hex || hexDistance(dh, u.hex!) <= 1 || drawArea(s, ctx.map, u.side, dh, 'truck', z).has(u.hex!));
}

/** 이미 연료가 있는가 (단일 유닛·편제·HQ 방식) */
export function hasFuel(s: GameState, ctx: Ctx, u: Unit): boolean {
  if (!needsFuel(u)) return true;
  if (u.fuel !== 'none') return true;
  if (u.formation && s.fueledFormations[u.side].includes(u.formation) && reachesFormationFuel(s, ctx, u)) return true;
  return !!hqFuelFor(s, ctx, u);
}

/** 단일 유닛 방식 1T (12.5c C). 실패하면 RuleError */
export function fuelSingle(s: GameState, ctx: Ctx, u: Unit): string {
  const acc = accessibleDumps(s, ctx, u.side, u.hex!, u);
  const before = new Map(acc.map((a) => [a.dump.id, a.dump.tokens]));
  if (!payTokens(acc, 1)) throw new RuleError(`${u.name}: 연료 1T를 받을 보급 저장소 없음 (12.5a) — 이동 불가`);
  u.fuel = 'phase';
  // 어느 저장소에서 냈는지 (★ → 작은 저장소 순, 사령부 경유면 그 사령부)
  const used = acc.find((a) => a.dump.tokens !== before.get(a.dump.id)) ?? acc.find((a) => a.dump.unlimited);
  const from = used ? ` — ${dumpHex(s, used.dump) ?? '저장소'}${used.via ? ` (${s.units.find((x) => x.id === used.via)?.name ?? '사령부'} 경유)` : ''}` : '';
  return `${u.name} 연료 1T${from} (단일 유닛, 12.5c C)`;
}

/** 단일 유닛 방식 연료를 고른 저장소 하나에서 (12.5c C): 연료가 필요한 유닛마다 1T, 그 저장소에 직접 또는 HQ를 거쳐 닿아야 함 */
export function fuelUnitsFrom(s: GameState, ctx: Ctx, units: Unit[], dumpId: string): string[] {
  const d = findDump(s, dumpId);
  if (!d) throw new RuleError('없는 보급 저장소');
  const need = units.filter((u) => needsFuel(u) && !hasFuel(s, ctx, u));
  if (!need.length) return [];
  if (d.side !== need[0]!.side) throw new RuleError('아군 저장소만');
  if (!d.unlimited && d.tokens < need.length) throw new RuleError(`${dumpHex(s, d) ?? '저장소'}에 ${fmtTokens(d.tokens)}뿐 — 연료 ${fmtTokens(need.length)} 필요 (12.5a)`);
  for (const u of need) if (!accessibleDumps(s, ctx, u.side, u.hex!, u).some((a) => a.dump.id === dumpId)) throw new RuleError(`${u.name}: ${dumpHex(s, d) ?? '그 저장소'}에 닿지 않음 (12.5a)`);
  if (!d.unlimited) d.tokens -= need.length;
  for (const u of need) u.fuel = 'phase';
  return need.map((u) => `${u.name} 연료 1T — ${dumpHex(s, d) ?? '저장소'} (단일 유닛, 12.5c C)`);
}

/** HQ 방식 1 SP (12.5c B) */
export function fuelHq(s: GameState, ctx: Ctx, hq: Unit): string {
  if (hq.kind !== 'hq') throw new RuleError('HQ가 아님');
  const acc = accessibleDumps(s, ctx, hq.side, hq.hex!, hq);
  if (!payTokens(acc, 4)) throw new RuleError(`${hq.name}: 1 SP를 받을 보급 저장소 없음`);
  hq.hqFuelMarker = true; hq.fuel = 'cleanup';
  return `${hq.name} 사령부 연료 1SP — 보급 범위 안 독립 유닛 무료 (12.5c B, 12.5e)`;
}

/** 편제 방식 1 SP (12.5c A) */
export function fuelFormation(s: GameState, ctx: Ctx, side: Side, formation: string): string {
  const members = s.units.filter((u) => u.side === side && u.formation === formation && onMap(u));
  if (!members.length) throw new RuleError('편제 유닛 없음');
  // 공통 보급원(같은 HQ의 던지기, 또는 같은 저장소의 직접 보급) 중 연료가 필요한 유닛에 가장 많이 닿는 곳에서 1 SP
  const need = members.filter((m) => needsFuel(m));
  const cands = new Map<string, { src: { hq?: string; dump?: string; hex?: HexId }; dumps: Map<string, Dump>; who: Set<string> }>();
  for (const m of need.length ? need : members) {
    for (const a of accessibleDumps(s, ctx, side, m.hex!, m)) {
      const k = a.via ? `h:${a.via}` : `d:${a.dump.id}`;
      let c = cands.get(k);
      if (!c) { c = { src: a.via ? { hq: a.via } : { dump: a.dump.id, hex: dumpHex(s, a.dump) ?? undefined }, dumps: new Map(), who: new Set() }; cands.set(k, c); }
      c.dumps.set(a.dump.id, a.dump); c.who.add(m.id);
    }
  }
  const ok = [...cands.values()].filter((c) => totalTokens([...c.dumps.values()].map((d) => ({ dump: d, via: null }))) >= 4).sort((a, b) => b.who.size - a.who.size);
  const best = ok[0];
  if (!best) throw new RuleError(`${formation}: 1 SP를 받을 보급 저장소 없음`);
  payTokens([...best.dumps.values()].map((d) => ({ dump: d, via: best.src.hq ?? null })), 4);
  s.fueledFormations[side].push(formation);
  (s.formationFuelSrc ??= {})[`${side}|${formation}`] = best.src;
  const out = need.filter((m) => !best.who.has(m.id));
  const via = best.src.hq ? `${s.units.find((x) => x.id === best.src.hq)?.name ?? 'HQ'} 경유` : `${best.src.hex ?? ''} 저장소 직접`;
  return `${formation} 포메이션 연료 1SP — ${via} (12.5c A)${out.length ? ` · 이 보급원에 닿지 않는 ${out.map((m) => m.name).join(', ')}은 움직일 때 1T씩 (단일 유닛)` : ''}`;
}

/** 움직이기 직전 자동 연료: 있으면 그대로, 없으면 1T */
export function ensureFuel(s: GameState, ctx: Ctx, u: Unit): string | null {
  if (!needsFuel(u) || u.fuel !== 'none') return null;
  if (u.formation && s.fueledFormations[u.side].includes(u.formation) && reachesFormationFuel(s, ctx, u)) return null;
  // 12.5e: 보급 범위는 움직이기 시작할 때 셈 — 받은 유닛은 이번 페이즈 동안 연료가 있고, HQ는 이 자리에서만 던짐
  const hq = hqFuelFor(s, ctx, u);
  if (hq) { if (hq.id !== u.id) { (s.hqFuelFrom ??= {})[hq.id] ??= hq.hex!; u.fuel = 'phase'; } return null; }
  return fuelSingle(s, ctx, u);
}

// ---------------- 일반 보급 (12.6, 12.7, 13.3c) ----------------

/** 적의 항공 저지 구역 (14.8b): 마커 헥스 + 인접 6헥스 — 철도 수송에 쓰는 구역 (도보 이동만 마커 헥스) */
export function trainbustingZone(s: GameState, ctx: Ctx, side: Side): Set<HexId> {
  const z = new Set<HexId>();
  for (const t of s.trainbusting) if (t.bySide !== side) { z.add(t.hex); for (const n of ctx.map.neighbors(t.hex)) z.add(n); }
  for (const h of ctx.rules.railInterdicted?.(s, side) ?? []) z.add(h); // 타이틀 전용 차단 (그 헥스만)
  return z;
}

/**
 * 13.3a 철도 수송 경로의 수송량 배율: 갈 수 있는 경로 가운데 가장 싼 것.
 * - 경로 전체가 복선(헥스변 multiTrack)이면 ×1/2
 * - 경로가 항공 저지 구역(14.8b)을 하나라도 지나면 ×2 (출발·도착 헥스 포함)
 * 경로는 적 유닛·ZOC가 없는 이어진 철도 (13.3e). 갈 수 없으면 null
 */
export function railRoute(s: GameState, ctx: Ctx, side: Side, from: HexId, to: HexId): { factor: number; multi: boolean; tz: boolean } | null {
  const r = railRoutePath(s, ctx, side, from, to);
  return r && { factor: r.factor, multi: r.multi, tz: r.tz };
}

/** railRoute + 실제로 지나가는 철도 헥스 (출발·도착 포함) — 철도 수송 뒤 GameRules.afterMove에 넘김 */
export function railRoutePath(s: GameState, ctx: Ctx, side: Side, from: HexId, to: HexId): { factor: number; multi: boolean; tz: boolean; path: HexId[] } | null {
  const { map } = ctx;
  const zoc = enemyZoc(s, map, side);
  const usable = ctx.rules.railHexUsable; // 게임 규칙: 그 진영이 쓸 수 있는 철도 헥스 (예: 궤간 13.3f)
  const blocked = (h: HexId) => zoc.has(h) || combatUnitsAt(s, h).some((u) => u.side !== side) || s.control[h] === (side === 'axis' ? 'allied' : 'axis') || (!!usable && !usable(s, side, h, 'cargo'));
  const tzs = trainbustingZone(s, ctx, side);
  const reach = (multiOnly: boolean, avoidTz: boolean): HexId[] | null => {
    if (blocked(from) || blocked(to)) return null;
    if (avoidTz && (tzs.has(from) || tzs.has(to))) return null;
    const prev = new Map<HexId, HexId | null>([[from, null]]); const q: HexId[] = [from];
    while (q.length) {
      const h = q.shift()!;
      if (h === to) { const p: HexId[] = []; for (let c: HexId | null = h; c; c = prev.get(c) ?? null) p.unshift(c); return p; }
      for (const n of map.neighbors(h)) {
        const e = map.side(h, n);
        if (prev.has(n) || !e?.railroad || (multiOnly && !e.multiTrack) || blocked(n) || (avoidTz && tzs.has(n))) continue;
        prev.set(n, h); q.push(n);
      }
    }
    return null;
  };
  if (from === to) return { factor: tzs.has(from) ? 2 : 1, multi: false, tz: tzs.has(from), path: [from] };
  let p: HexId[] | null;
  if ((p = reach(true, true))) return { factor: 0.5, multi: true, tz: false, path: p };
  if ((p = reach(false, true))) return { factor: 1, multi: false, tz: false, path: p };
  if ((p = reach(true, false))) return { factor: 1, multi: true, tz: true, path: p };
  if ((p = reach(false, false))) return { factor: 2, multi: false, tz: true, path: p };
  return null;
}

/**
 * 13.3c 철도 수송(짐)에 쓰는 하차 가능 헥스: 마을·도시·항구·공병 HQ가 있고, 통제 중이며,
 * 적 ZOC(무효화 없이)·적 유닛 없는 철도로 보급원까지 이어진 헥스 (확장기지 연결은 짐에는 안 됨)
 */
export function railCargoNet(s: GameState, ctx: Ctx, side: Side): { reached: Set<HexId>; detrainable: Set<HexId> } {
  return railNetwork(s, ctx, side, ctx.rules.supplySources(s, ctx.map, side), false);
}

/** 철도로 이어진 하차 가능 헥스 (13.3c). negate=true면 일반 보급용(ZOC 무효화 허용) */
export function railNetwork(s: GameState, ctx: Ctx, side: Side, starts: HexId[], negate: boolean): { reached: Set<HexId>; detrainable: Set<HexId> } {
  const { map } = ctx;
  const zoc = enemyZoc(s, map, side);
  const neg = negate ? negatedHexes(s, side) : new Set<HexId>();
  const usable = ctx.rules.railHexUsable; // 게임 규칙: 그 진영이 쓸 수 있는 철도 헥스 (예: 궤간 13.3f)
  const blocked = (h: HexId) => (zoc.has(h) && !neg.has(h)) || combatUnitsAt(s, h).some((u) => u.side !== side) || s.control[h] === (side === 'axis' ? 'allied' : 'axis') || (!!usable && !usable(s, side, h, negate ? 'trace' : 'cargo'));
  const reached = new Set<HexId>();
  const queue: HexId[] = [];
  for (const st of starts) if (!blocked(st)) { reached.add(st); queue.push(st); }
  while (queue.length) {
    const h = queue.shift()!;
    for (const n of map.neighbors(h)) {
      if (reached.has(n) || !map.side(h, n)?.railroad || blocked(n)) continue;
      reached.add(n); queue.push(n);
    }
  }
  const detrainable = new Set<HexId>();
  for (const h of reached) {
    const hr = map.hex(h)!;
    const ok = !!hr.features.settlement || !!hr.features.port || !!hr.features.ports
      || unitsAt(s, h).some((u) => u.side === side && u.kind === 'hq' && engineerCapable(u)); // 13.8c
    if (ok) detrainable.add(h);
  }
  return { reached, detrainable };
}

/** 일반 보급원 헥스 전체: 게임 보급원 + 철도 하차 가능 헥스 + 연결된 확장기지 (12.6a) */
export function traceSources(s: GameState, ctx: Ctx, side: Side): Set<HexId> {
  const { map } = ctx;
  const z = zctx(s, map, side);
  const base = ctx.rules.supplySources(s, map, side).filter((h) => !(z.zoc.has(h) && !z.negated.has(h))); // 12.6b
  const src = new Set<HexId>(base);
  const extenders = s.units.filter((u) => u.side === side && u.kind === 'extender' && onMap(u));
  const linked = new Set<string>();
  for (let iter = 0; iter < 10; iter++) {
    const rail = railNetwork(s, ctx, side, [...src], true);
    let grew = false;
    // 그 진영 지상 유닛이 들어갈 수 없는 헥스(시나리오 구역 밖 등, GameRules.forbiddenHex)는 하차 보급원이 아님
    for (const h of rail.detrainable) if (!src.has(h) && !ctx.rules.forbiddenHex?.(side, h, s)) { src.add(h); grew = true; }
    for (const ex of extenders) {
      if (linked.has(ex.id)) continue;
      const f = ex.faces.move;
      const area = pathSet(s, map, side, [ex.hex!], f.throwRange ?? f.ma, f.mobility, z);
      const ok = [...src].some((h) => area.has(h) || map.neighbors(h).some((n) => area.has(n)));
      if (ok) { linked.add(ex.id); src.add(ex.hex!); grew = true; }
    }
    if (!grew) break;
  }
  return src;
}

/**
 * 9.14d 확장기지 붕괴로 옮겨 갈 수 있는 헥스: 그 확장기지의 특별 보급 범위 안에서 지금 일반 보급이 닿는 헥스
 * (그 확장기지 자신은 보급원에서 뺀 상태로 판정). 가까운 순. 적 전투 유닛이 있는 헥스는 뺌
 */
export function extenderCollapseHexes(s: GameState, ctx: Ctx, ex: Unit): HexId[] {
  if (!ex.hex) return [];
  const { map } = ctx;
  const from = ex.hex, f = ex.faces.move;
  // 9.14d: 적 유닛·ZOC는 옮기는 데 영향 없음 — 범위는 ZOC 없이 잼
  const area = pathSet(s, map, ex.side, [from], f.throwRange ?? f.ma, f.mobility, { zoc: new Set(), negated: new Set() });
  ex.hex = null; // 판정하는 동안 이 확장기지는 보급원이 아님
  let cov: SupplyCoverage;
  try { cov = supplyCoverage(s, ctx, ex.side); } finally { ex.hex = from; }
  const ok = (h: HexId) => cov.sources.has(h) || cov.draw.has(h) || cov.hqs.some((x) => x.area.has(h));
  return [...area].filter((h) => h !== from && map.isLand(h) && ok(h) && !combatUnitsAt(s, h).some((u) => u.side !== ex.side))
    .sort((a, b) => hexDistance(a, from) - hexDistance(b, from) || a.localeCompare(b));
}

/** 일반 보급 범위: 보급원에서 직접 보급(5 MP 차량) 범위 + 그 범위 안 사령부의 보급 범위 (12.6) */
export interface SupplyCoverage {
  sources: Set<HexId>;
  /** 보급원에서 직접 닿는 헥스 */
  draw: Set<HexId>;
  /** 보급원에 닿는 사령부와 그 보급 범위 */
  hqs: Array<{ hq: Unit; area: Set<HexId> }>;
}

export function supplyCoverage(s: GameState, ctx: Ctx, side: Side, sources?: Set<HexId>): SupplyCoverage {
  const { map } = ctx;
  const src = sources ?? traceSources(s, ctx, side);
  const z = zctx(s, map, side);
  const starts = [...new Set([...src].flatMap((h) => drawStarts(s, map, side, h)))];
  const draw = pathSet(s, map, side, starts, DRAW_MP, 'truck', z);
  const byMob = new Map<Mobility, Set<HexId>>([['truck', draw]]);
  const hqs: SupplyCoverage['hqs'] = [];
  for (const hq of s.units) {
    if (hq.side !== side || hq.kind !== 'hq' || !onMap(hq)) continue;
    const m = hqDrawMobility(hq);
    let a = byMob.get(m);
    if (!a) { a = pathSet(s, map, side, starts, DRAW_MP, m, z); byMob.set(m, a); }
    if (!a.has(hq.hex!)) continue;
    hqs.push({ hq, area: throwArea(s, map, hq, z) });
  }
  return { sources: src, draw, hqs };
}

/** 이 유닛이 일반 보급을 받는가: 보급원에서 직접 보급 범위 안이거나 사령부 보급 (12.6) */
export function inTraceSupply(s: GameState, ctx: Ctx, u: Unit, cov?: SupplyCoverage | Set<HexId>): boolean {
  if (!u.hex) return false;
  const c = cov && !(cov instanceof Set) ? cov : supplyCoverage(s, ctx, u.side, cov instanceof Set ? cov : undefined);
  if (c.sources.has(u.hex) || c.draw.has(u.hex)) return true;
  return c.hqs.some((x) => hqMaySupply(x.hq, u, ctx, s) && x.area.has(u.hex!));
}

/**
 * 12.6f: 다단위 편제의 유닛은 같은 HQ 또는 같은 직접 보급(보급원)으로 일반 보급을 받아야 함 — 가장 많은 유닛이 닿는 한 곳을 고르고,
 * 거기 닿지 않는 편제 유닛은 '공짜' 일반 보급이 없음 (SP로 먹거나 보급 부족, 12.6d). 반환: 그런 유닛 id → 고른 곳 이름
 */
export function formationTraceMisses(s: GameState, ctx: Ctx, side: Side, cov: SupplyCoverage): Map<string, string> {
  const out = new Map<string, string>();
  const byF = new Map<string, Unit[]>();
  for (const u of s.units) {
    if (u.side !== side || !onMap(u) || !isCombatUnit(u)) continue;
    const f = ctx.rules.traceFormationOf ? ctx.rules.traceFormationOf(s, u) : u.formation;
    if (!f) continue;
    if (ctx.rules.alwaysSupplied?.(s, ctx.map, u)) continue;
    (byF.get(f) ?? byF.set(f, []).get(f)!).push(u);
  }
  for (const list of byF.values()) {
    if (list.length < 2) continue;
    const opts = new Map<string, string[]>();
    for (const u of list) {
      const o: string[] = [];
      if (cov.sources.has(u.hex!) || cov.draw.has(u.hex!)) o.push('direct');
      for (const x of cov.hqs) if (hqMaySupply(x.hq, u, ctx, s) && x.area.has(u.hex!)) o.push(x.hq.id);
      opts.set(u.id, o);
    }
    const count = new Map<string, number>();
    for (const o of opts.values()) for (const k of o) count.set(k, (count.get(k) ?? 0) + 1);
    // 가장 많이 닿는 곳 (같으면 보급원 직접 → HQ id 순, 결정적)
    const best = [...count].sort((a, b) => b[1] - a[1] || (a[0] === 'direct' ? -1 : b[0] === 'direct' ? 1 : a[0].localeCompare(b[0])))[0]?.[0];
    if (!best) continue;
    const name = best === 'direct' ? '보급원 직접' : s.units.find((x) => x.id === best)?.name ?? best;
    for (const u of list) { const o = opts.get(u.id)!; if (o.length && !o.includes(best)) out.set(u.id, name); }
  }
  return out;
}

// ---------------- 보급 페이즈 (2.3, 12.6, 12.8, 12.10e) ----------------

/** 보급 페이즈 계획: 탄약 재비축(12.10e)과 SP 일반 보급(12.6c)에 SP를 쓸 수 있는 유닛 목록. 지출은 하지 않음 */
export function planSupplyPhase(s: GameState, ctx: Ctx, side: Side): NonNullable<GameState['supplyPlan']> {
  const units = s.units.filter((u) => u.side === side && onMap(u) && isCombatUnit(u));
  const cache = new Map<string, unknown>();
  const refill: Array<{ id: string; cost: string }> = [];
  for (const u of units) {
    if (u.internal === 'ok') continue;
    const per = 2 * (u.steps > 1 ? Math.max(1, currentRE(u)) : 1);
    const acc = accessibleDumps(s, ctx, side, u.hex!, u, { noOrganic: true, cache });
    if (!acc.length || totalTokens(acc) < per) continue;
    refill.push({ id: u.id, cost: `${fmtTokens(u.internal === 'low' ? per : per * 2)}${u.internal === 'exhausted' ? ` (모자라면 ${fmtTokens(per)}로 탄약 부족까지)` : ''}` });
  }
  const sources = supplyCoverage(s, ctx, side);
  const fmiss = formationTraceMisses(s, ctx, side, sources); // 12.6f
  const feed: Array<{ id: string; cost: string }> = [];
  for (const u of units) {
    if (u.mode === 'strat' || ctx.rules.alwaysSupplied?.(s, ctx.map, u) || (inTraceSupply(s, ctx, u, sources) && !fmiss.has(u.id))) continue;
    const acc = accessibleDumps(s, ctx, side, u.hex!, u, { cache });
    if (!acc.length || totalTokens(acc) <= 0) continue;
    feed.push({ id: u.id, cost: `RE ${Math.max(currentRE(u), 0.25)} (1T = 2 RE)` });
  }
  // 21.10b Forage 후보: 보급 캐시가 있고, 일반 보급이 끊긴 지 첫 턴(아직 Forage를 안 쓴) 사령부
  const forageCand = coreOn(s, '21.10') && (s.caches?.[side] ?? 0) > 0
    ? s.units.filter((h) => h.side === side && h.kind === 'hq' && onMap(h) && !h.foraged && !ctx.rules.alwaysSupplied?.(s, ctx.map, h) && !inTraceSupply(s, ctx, h, sources)).map((h) => h.id)
    : [];
  return { side, refill, feed, skip: [], ...(forageCand.length ? { forageCand, forage: [] } : {}) };
}

/** 21.10b Forage로 보급되는 헥스 (고른 사령부들의 보급 던지기 범위) — 캐시를 쓰고 사령부에 표시. 쓸 수 없으면 RuleError */
function applyForage(s: GameState, ctx: Ctx, side: Side, hqIds: string[], sources: ReturnType<typeof supplyCoverage>): Set<HexId> {
  const out = new Set<HexId>();
  if (!hqIds.length) return out;
  if ((s.caches?.[side] ?? 0) < hqIds.length) throw new RuleError(`보급 캐시가 ${s.caches?.[side] ?? 0}개뿐 — Forage ${hqIds.length}곳 (21.10b)`);
  const z = zctx(s, ctx.map, side);
  for (const id of hqIds) {
    const hq = s.units.find((u) => u.id === id);
    if (!hq || hq.side !== side || hq.kind !== 'hq' || !onMap(hq)) throw new RuleError('Forage는 지도 위 아군 사령부만 (21.10b)');
    if (hq.foraged) throw new RuleError(`${hq.name}: 보급이 끊긴 첫 턴에만 Forage (21.10b)`);
    if (inTraceSupply(s, ctx, hq, sources)) throw new RuleError(`${hq.name}: 일반 보급이 닿는 사령부는 Forage를 쓰지 않음 (21.10b)`);
    for (const h of throwArea(s, ctx.map, hq, z)) out.add(h);
    hq.foraged = true;
    s.caches![side] -= 1;
    logp(s, `${hq.name}: 보급 캐시로 Forage — 던지기 범위 안 전투 유닛 일반 보급 (21.10b), 남은 캐시 ${s.caches![side]}`);
  }
  return out;
}

export function runSupplyPhase(s: GameState, ctx: Ctx, side: Side, skip: Set<string> = new Set()): void {
  const logStart = s.log.length;
  const units = s.units.filter((u) => u.side === side && onMap(u) && isCombatUnit(u));
  const cache = new Map<string, unknown>(); // 이 페이즈 동안 지도·ZOC는 그대로 — 범위 계산 재사용
  // 1) 탄약 재비축 (12.10e) — 일반 보급용 소비보다 우선. 할 수 있으면 반드시 (A) — 체크를 푼 유닛은 뒤로 미룰 뿐
  const low = units.filter((u) => u.internal !== 'ok');
  const order = [...low.filter((u) => !skip.has(u.id)), ...low.filter((u) => skip.has(u.id))];
  const srcOf = s.supplyPlan?.side === side ? s.supplyPlan.src ?? {} : {};
  /** 고른 저장소를 먼저 (12.0) — 없으면 ★ → 작은 것 순서 그대로 */
  const firstSrc = (u: Unit, acc: Access[]): Access[] => { const id = srcOf[u.id]; if (id && acc.some((a) => a.dump.id === id)) for (const a of acc) a.preferred = a.dump.id === id; return [...acc].sort((a, b) => Number(!!b.preferred) - Number(!!a.preferred) || (a.dump.unlimited ? Infinity : a.dump.tokens) - (b.dump.unlimited ? Infinity : b.dump.tokens)); };
  for (const u of order) {
    const per = 2 * (u.steps > 1 ? Math.max(1, currentRE(u)) : 1);
    const acc = firstSrc(u, accessibleDumps(s, ctx, side, u.hex!, u, { noOrganic: true, cache }));
    if (!acc.length) continue;
    const need = u.internal === 'low' ? per : per * 2;
    const have = totalTokens(acc);
    if (have >= need) { payTokens(acc, need); u.internal = 'ok'; logp(s, `${u.name}: 탄약 재비축 ${fmtTokens(need)} (12.10e)`); }
    else if (u.internal === 'exhausted' && have >= per) { payTokens(acc, per); u.internal = 'low'; logp(s, `${u.name}: 탄약 고갈 → 탄약 부족 ${fmtTokens(per)}`); }
  }
  // 12.10e C: 다 채우지 못해도 닿는 SP는 다 써야 함 — 남은 것은 버려짐 (편제 트럭의 SP는 예외 B)
  for (const u of order) {
    if (u.internal === 'ok') continue;
    const acc = accessibleDumps(s, ctx, side, u.hex!, u, { noOrganic: true, cache });
    const have = totalTokens(acc);
    if (have > 0 && have < Infinity) { payTokens(acc, have); logp(s, `${u.name}: 탄약 재비축에 모자란 ${fmtTokens(have)} — 버려짐 (12.10e C)`); }
  }
  // 2) 일반 보급
  const sources = supplyCoverage(s, ctx, side);
  const fmiss = formationTraceMisses(s, ctx, side, sources); // 12.6f
  // 21.10b: 다시 일반 보급이 닿은 사령부는 Forage 표시를 풂, 고른 사령부의 Forage 범위
  for (const h of s.units) if (h.side === side && h.kind === 'hq' && h.foraged && onMap(h) && inTraceSupply(s, ctx, h, sources)) h.foraged = false;
  const forageArea = applyForage(s, ctx, side, s.supplyPlan?.side === side ? s.supplyPlan.forage ?? [] : [], sources);
  const credit = new Map<string, number>(); // 보급 저장소별 남은 RE 배급 (1T = 2 RE)
  const oos: Unit[] = [];
  for (const u of units) {
    if (u.droppedTurn === s.pos.turn && !ctx.rules.alwaysSupplied?.(s, ctx.map, u) && !inTraceSupply(s, ctx, u, sources)) {
      logp(s, `${u.name}: 이번 턴 공수 강하 — 일반 보급 추적 필요 없음 (12.6h)`);
      u.outOfSupply = false; continue;
    }
    if (forageArea.has(u.hex!) && !(inTraceSupply(s, ctx, u, sources) && !fmiss.has(u.id))) { logp(s, `${u.name}: Forage로 일반 보급 (21.10b)`); u.outOfSupply = false; continue; }
    if (ctx.rules.alwaysSupplied?.(s, ctx.map, u) || (inTraceSupply(s, ctx, u, sources) && !fmiss.has(u.id))) {
      if (u.outOfSupply) logp(s, `${u.name}: 보급 회복`);
      u.outOfSupply = false; u.ateOffMap = false; continue;
    }
    if (fmiss.has(u.id)) logp(s, `${u.name}: 편제는 같은 HQ·보급원으로 — 이번에는 '${fmiss.get(u.id)}' 쪽으로 정해졌는데 거기 닿지 않음 (12.6f) → SP로 먹거나 보급 부족`);
    // 12.6c 보급 포인트로 일반 보급 (전략 이동 모드 불가 12.6e)
    let fed = false;
    if (u.mode !== 'strat' && !skip.has(u.id)) {
      const acc = firstSrc(u, accessibleDumps(s, ctx, side, u.hex!, u, { cache }));
      const re = Math.max(currentRE(u), 0.25);
      for (const a of acc) {
        const c = credit.get(a.dump.id) ?? 0;
        if (c >= re) { credit.set(a.dump.id, c - re); fed = true; break; }
      }
      if (!fed) {
        for (const a of acc) {
          const tNeed = Math.ceil((re - (credit.get(a.dump.id) ?? 0)) / 2);
          if (a.dump.tokens >= tNeed) {
            a.dump.tokens -= tNeed;
            credit.set(a.dump.id, (credit.get(a.dump.id) ?? 0) + tNeed * 2 - re);
            fed = true; logp(s, `${u.name}: 보급 포인트로 일반 보급 — ${dumpHex(s, a.dump) ?? '?'} 저장소 (12.6c)`); break;
          }
        }
      }
    }
    if (fed) { u.outOfSupply = false; u.ateOffMap = true; continue; }
    u.outOfSupply = true;
    oos.push(u);
  }
  logp(s, `보급 페이즈: 전투 유닛 ${units.length}개 중 ${units.length - oos.length}개 보급, ${oos.length}개 보급 부족`);
  // 3) 손실 판정 (12.8)
  const byHex = new Map<HexId, Unit[]>();
  const rollSteps: NoticeStep[] = [];
  for (const u of oos) (byHex.get(u.hex!) ?? byHex.set(u.hex!, []).get(u.hex!)!).push(u);
  for (const [hex, list] of byHex) {
    const ar = Math.max(...list.map((u) => (u.mode === 'strat' ? 0 : ctx.rules.attritionAr?.(u) ?? u.ar))); // 12.8c
    const steps = list.reduce((a, u) => a + stepsLeft(u), 0);
    const r = roll2d6(s.rng);
    const loss = attritionLoss(ar, r.total, steps);
    logp(s, `${hex} 보급 부족 ${list.length}유닛 — 손실 판정 굴림 ${r.total} (AR ${ar}, ${steps}스텝) → ${loss === 'all' ? '전멸' : loss + '스텝'} (12.8b)`);
    const n = loss === 'all' ? steps : loss;
    const before = list.map((u) => ({ u, left: stepsLeft(u) }));
    // 12.8b: 손실은 소유자가 보급 부족 유닛 중에서 고름 — 고를 것이 있으면(유닛 둘 이상, 다 없어지지 않음) 손실 고르기 대기
    let waits = false;
    if (n > 0 && list.length > 1 && steps > n) {
      const pl = { hex, side, n, why: '보급 부족 손실 (12.8b)', unitIds: list.map((u) => u.id), kind: 'attrition' as const };
      if (s.pendingLoss) (s.pendingLossNext ??= []).push(pl); else s.pendingLoss = pl;
      waits = true;
    } else applyStepLosses(s, list, n, false);
    const hurt = waits ? [`${n}스텝 — 잃을 유닛은 소유자가 고름 (12.8b)`] : before.filter((b) => b.u.dead || stepsLeft(b.u) < b.left).map((b) => `${b.u.name}${b.u.dead ? ' 제거' : ' −1 스텝'}`);
    rollSteps.push({ hex, place: `${hex} 보급 부족: ${list.map((u) => u.name).join(', ')}`, dice: r.dice, mod: `AR ${ar} · ${steps}스텝 (12.8b)`, result: loss === 'all' ? '전멸' : loss ? `${loss}스텝 손실` : '손실 없음', detail: hurt.length ? hurt.join(', ') : undefined, severity: loss === 'all' ? 3 : Math.min(3, loss) });
  }
  pruneDumps(s);
  const lines = s.log.slice(logStart);
  const head = lines.filter((l) => l.startsWith('보급 페이즈:'));
  const rest = lines.filter((l) => !l.startsWith('보급 페이즈:'));
  notify(s, `${side === 'allied' ? '연합' : '추축'} 보급 페이즈 결과 (12.0)`, [...head, ...(rest.length ? rest : ['보급 부족 유닛 없음'])], oos.length ? 'warn' : 'info', rollSteps);
  // 4.9a: 내부 비축(탄약)·SP 지출은 소유자만 — 보급 부족 표시와 손실 판정은 공개. 기록 줄도 소유자 비공개로 표시
  const priv = (l: string) => /탄약|재비축|보급 포인트로 일반 보급|SP로 먹|편제는 같은 HQ/.test(l);
  const nt = s.notices?.[s.notices.length - 1];
  if (nt) { nt.owner = side; nt.publicLines = [...head, ...rest.filter((l) => !priv(l))]; if (nt.publicLines.length === head.length) nt.publicLines.push('보급 부족 유닛 없음'); }
  const tags: Record<number, Side> = { ...(s.logPriv ?? {}) };
  for (let i = logStart; i < s.log.length; i++) if (priv(s.log[i]!)) tags[i] = side;
  s.logPriv = tags;
}

/**
 * 스텝 손실 적용. combat=true면 9.11c 분배(첫 손실은 리스트 첫 유닛 = AR 유닛, 모두 1번씩 먼저).
 * 아니면 소유자 선택 → 약한 유닛부터 자동 선택.
 */
/** now: 이번 전투에서 이미 잃은 스텝 (L 손실과 옵션 손실을 한 분배로 — 9.11c) */
export function applyStepLosses(s: GameState, list: Unit[], n: number, combat: boolean, now: Map<string, number> = new Map()): number {
  let taken = 0;
  const alive = () => list.filter((u) => !u.dead && onMap(u));
  if (combat) {
    // 9.11c: 목록 순서대로(AR 유닛이 맨 앞) — 이번 결과에서 모두 한 스텝씩 잃은 뒤에야 둘째.
    // 전에 잃은 스텝은 세지 않는다 (이미 줄어든 AR 유닛도 첫 손실을 입음)
    let round = 0;
    while (taken < n && alive().length) {
      for (const u of alive().filter((x) => (now.get(x.id) ?? 0) <= round)) {
        if (taken >= n) break;
        loseStep(s, u); taken++; now.set(u.id, (now.get(u.id) ?? 0) + 1);
      }
      round++;
    }
  } else {
    while (taken < n && alive().length) {
      const u = alive().sort((a, b) => face(a).strength - face(b).strength || stepsLeft(b) - stepsLeft(a))[0]!;
      loseStep(s, u); taken++;
    }
  }
  return taken;
}

/** byEnemy=false: 적의 행동이 아닌 손실 (소모 등) — 그렇게 없어진 트럭은 재건 불가 (13.5e) */
export function loseStep(s: GameState, u: Unit, byEnemy = true): void {
  u.stepsLost += 1;
  if (u.stepsLost >= u.steps) {
    u.dead = true;
    if (!byEnemy) u.selfLost = true;
    logp(s, `  ✖ ${u.name} 제거`);
    // 실린 보급은 같이 사라진다 (수송 유닛)
    for (const d of s.dumps) if (d.onUnitId === u.id) d.tokens = 0;
    u.hex = null;
  } else {
    logp(s, `  − ${u.name} 1스텝 손실 (${stepsLeft(u)}/${u.steps})`);
  }
}

/** 탈출 (12.8e). 성공 시 증원으로 돌아옴 */
/** 12.8e: 탈출해 돌아오는 유닛은 스텝 손실만 남기고 다른 표시(탄약·DG·모드·보급 부족·연료 등)는 모두 뗌 */
function clearBreakoutMarkers(u: Unit): void {
  u.mode = null; u.internal = 'ok'; u.outOfSupply = false; u.ateOffMap = false;
  u.fuel = 'none'; u.hqFuelMarker = false; u.released = false; u.exploitAr = undefined; u.zocHalt = undefined;
  u.mpSpent = 0; u.moved = false;
}

export function breakout(s: GameState, ctx: Ctx, u: Unit): string {
  if (!isCombatUnit(u) && u.kind !== 'transport') throw new RuleError('전투 유닛·수송만 가능');
  if (u.faces.move.ma < 1 && (u.faces.combat?.ma ?? 0) < 1) throw new RuleError('인쇄 MA 1 이상이어야 함');
  if (inTraceSupply(s, ctx, u)) throw new RuleError('일반 보급을 받고 있음');
  // 12.8e: 처음 일반 보급이 끊긴 턴만 면제·+1 — 보급 부족 표시가 있거나, 지난 보급 페이즈에 지도에서 먹고 버텼으면 아님
  const firstTurn = !u.outOfSupply && !u.ateOffMap;
  if (!firstTurn) {
    if (u.kind === 'transport') throw new RuleError('수송 유닛은 첫 턴에만 탈출 가능');
    const friends = s.units.filter((x) => x.side === u.side && onMap(x) && isCombatUnit(x) && x.id !== u.id && inTraceSupply(s, ctx, x));
    if (!friends.some((f) => hexDistance(f.hex!, u.hex!) <= 15)) throw new RuleError('15헥스 안에 보급 받는 아군 없음 (12.8e B)');
    const z = zctx(s, ctx.map, u.side);
    const m = u.faces.move.mobility;
    const r = search(s, ctx.map, { side: u.side, mobility: m, maxMP: 999, starts: [u.hex!], zocMode: m === 'truck' ? 'enterBlock' : 'ignore', zoc: z.zoc, negated: z.negated, enterEnemyNonCombat: true, trainbusting: false, unitRules: false });
    if (!friends.some((f) => r.has(f.hex!))) throw new RuleError('보급 받는 아군까지 경로 없음 (12.8e A)');
  }
  // 12.8e: 수송 포인트는 포인트마다 따로 굴림 (첫 턴에만 돌파 가능). 성공한 포인트는 복귀 턴별로 묶어 증원, 실패한 포인트는 죽은 유닛 더미
  const pts = u.kind === 'transport' ? (u.points ?? 1) : 1;
  if (pts > 1) {
    // ① 성공 굴림을 포인트마다 모두 굴린 뒤 → ② 성공한 포인트만 복귀 턴 굴림 (한 포인트씩 번갈아 굴리지 않음)
    const rolls: number[] = [];
    for (let i = 0; i < pts; i++) rolls.push(d6(s.rng) + 1);
    const ok = rolls.filter((r) => r >= 5).length;
    const fail = pts - ok;
    const backRolls: number[] = [];
    for (let i = 0; i < ok; i++) backRolls.push(d6(s.rng));
    const back = new Map<number, number>();
    for (const b of backRolls) back.set(b, (back.get(b) ?? 0) + 1);
    const groups = [...back].sort((a, b) => a[0] - b[0]);
    const base = JSON.parse(JSON.stringify(u)) as Unit;
    const parts: string[] = [];
    groups.forEach(([b, n], i) => {
      const t = i === 0 ? u : (JSON.parse(JSON.stringify(base)) as Unit);
      if (i > 0) { t.id = `${base.id}_bo${s.nextId++}`; s.units.push(t); }
      t.points = n; t.hex = null; t.arrivesTurn = s.pos.turn + b; clearBreakoutMarkers(t);
      parts.push(`${n}포인트 ${b}턴 뒤 복귀`);
    });
    if (fail) {
      const t = groups.length ? (JSON.parse(JSON.stringify(base)) as Unit) : u;
      if (groups.length) { t.id = `${base.id}_bo${s.nextId++}`; s.units.push(t); }
      t.points = fail; t.dead = true; t.hex = null; t.arrivesTurn = undefined;
      parts.push(`${fail}포인트 실패 → 제거`);
    }
    return `${u.name} 탈출 — ① 성공 굴림(포인트마다, 첫 턴 +1, 5 이상 성공) ${rolls.join(', ')} → 성공 ${ok} · 실패 ${fail}`
      + (ok ? ` / ② 복귀 턴 굴림(성공한 ${ok}포인트) ${backRolls.join(', ')}` : '')
      + `: ${parts.join(', ')} (12.8e)`;
  }
  const roll = d6(s.rng) + (firstTurn ? 1 : 0);
  if (roll >= 5) {
    const back = d6(s.rng);
    u.hex = null; u.arrivesTurn = s.pos.turn + back;
    clearBreakoutMarkers(u);
    return `${u.name} 탈출 — ① 성공 굴림 ${roll}${firstTurn ? ' (첫 턴 +1)' : ''}: 성공 / ② 복귀 턴 굴림 ${back}: ${back}턴 뒤 증원으로 복귀 (12.8e)`;
  }
  u.dead = true; u.hex = null;
  return `${u.name} 탈출 — ① 성공 굴림 ${roll}${firstTurn ? ' (첫 턴 +1)' : ''}: 실패 → 제거 (복귀 턴 굴림 없음, 12.8e)`;
}
