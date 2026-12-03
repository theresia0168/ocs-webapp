// 수송과 공사: 철도 (13.3), 해상 수송 (19.0f), 수송 유닛 (13.2), 확장기지 (12.7), 보급 저장소 파괴 (12.11a),
// 함선 이동 (18.1), 상륙정·ALT (18.4, 18.5), 진지 (16.0), 항공 기지 (15.3, 15.4), 항구 (19.0c, d).

import { coreOn, railCapOf, seaCapOf } from './options';
import type { HexId } from './hexgrid';
import { hexDistance } from './hexgrid';
import type { MapData } from './mapdata';
import {
  airbaseAt, combatUnitsAt, dumpHex, dumpsAt, hedgehogAt, logp, notify, RuleError, stackRE, trimActiveAir, unitById, unitsAt, type GameState,
} from './game';
import { enemyZoc, stepCost } from './movement';
import { d6, dieIndex, roll2d6 } from './rng';
import { actingSide, currentStep, phasingSide } from './sequence';
import { accessibleDumps, ensureFuel, payTokens, railCargoNet, railNetwork, railRoute, railRoutePath, traceSources, inTraceSupply, type Ctx } from './supply';
import { DUMP_BLOW } from '../rules/ocs43-charts';
import {
  currentRE, effectiveMA, engineerCapable, face, fmtTokens, isCombatUnit, isDukw, onMap, otherSide, transportEquivalent,
  type Ship, type Side, type Unit, landedTransportBlock, cargoRE, isMultiShip,
} from './units';

function needStep(s: GameState, ids: string[], msg: string): void {
  if (!ids.includes(currentStep(s.pos).id)) throw new RuleError(msg);
}

function inEnemyZoc(s: GameState, map: MapData, side: Side, hex: HexId): boolean {
  return enemyZoc(s, map, side).has(hex);
}

// ---------------- 철도 (13.3) ----------------

export function railMove(s: GameState, ctx: Ctx, unitIds: string[], tokens: number, from: HexId, to: HexId): void {
  needStep(s, ['mv.move'], '철도 수송은 이동 페이즈에만 (13.3b)');
  for (const id of unitIds) { const why = landedTransportBlock(unitById(s, id)); if (why) throw new RuleError(why); }
  const side = phasingSide(s.pos)!;
  const net = railNetwork(s, ctx, side, [from], false);
  // 13.3g C: 철도 보수 유닛만 실으면 아무 철도 헥스에서나 타고 내림. 그 밖에는 13.3c 하차 가능 헥스 — 보급원까지 철도로 이어져야 함
  const repair = unitIds.length > 0 && unitIds.every((id) => unitById(s, id).railRepair);
  const onRail = (h: HexId) => ctx.map.neighbors(h).some((n) => ctx.map.side(h, n)?.railroad);
  // 철도 용량이 0인 진영 (예: Sicily II 1.2a 추축) — 모드·경로 검사보다 먼저 알려 줌 (QA s8 X3)
  if (!repair && railCapOf(ctx, s, side) <= 0) throw new RuleError(`${side === 'axis' ? '추축' : '연합'}은 이 시나리오에서 철도 수송을 쓸 수 없음 (철도 용량 0${ctx.rules.supplyPanelRefs?.noRail ? ` — ${ctx.rules.supplyPanelRefs.noRail}` : ''})`);
  if (inEnemyZoc(s, ctx.map, side, from) || inEnemyZoc(s, ctx.map, side, to)) throw new RuleError('적 ZOC 안에서는 승차·하차 불가 (13.3e)');
  // 출발·도착 헥스에 철도가 아예 없으면 그렇다고 (경로 없음으로 뭉뚱그리면 적이 없는 후방에서 헷갈림)
  if (!onRail(from)) throw new RuleError(`출발 헥스 ${from}에 철도가 없음 — 철도가 지나는 헥스에서 타야 함 (13.3c)`);
  if (!onRail(to)) throw new RuleError(`도착 헥스 ${to}에 철도가 없음 — 철도가 지나는 헥스에서 내려야 함 (13.3c)`);
  if (!net.reached.has(to)) throw new RuleError('적 유닛·ZOC 없이 이어진 철도 경로 없음 (13.3e)');
  if (repair) {
    if (!onRail(from) || !onRail(to)) throw new RuleError('철도 헥스에서만 승차·하차 (13.3g C)');
  } else {
    const src = railCargoNet(s, ctx, side);
    if (!src.detrainable.has(from)) throw new RuleError(net.detrainable.has(from) ? '출발 헥스가 보급원까지 철도로 이어지지 않음 — 하차 가능 헥스가 아님 (13.3c)' : '출발 헥스가 하차 가능 헥스가 아님 (13.3c)');
    if (!src.detrainable.has(to)) throw new RuleError(net.detrainable.has(to) ? '도착 헥스가 보급원까지 철도로 이어지지 않음 — 하차 가능 헥스가 아님 (13.3c)' : '도착 헥스가 하차 가능 헥스가 아님 (13.3c)');
  }
  let cost = tokens / 4;
  const units = unitIds.map((id) => unitById(s, id));
  for (const u of units) {
    if (u.hex !== from || !onMap(u)) throw new RuleError(`${u.name}: 출발 헥스에 없음`);
    if (!u.railRepair && (u.orientation !== 'move' || u.mode !== null)) throw new RuleError(`${u.name}: 이동 모드만 철도 이용 (5.6a)`);
    if (u.mpSpent > u.faces.move.ma / 2) throw new RuleError(`${u.name}: 승차 전 MA 절반 초과 사용 (13.3e)`);
    cost += transportEquivalent(u);
  }
  const blocked = ctx.rules.railBlocked?.(s, { map: ctx.map, side, units, from, to });
  if (blocked) throw new RuleError(blocked);
  // 13.3a: 실제 경로 — 전부 복선이면 1/2, 항공 저지 구역(14.8b)을 지나면 2배. 갈 수 있는 가장 싼 경로로
  const route = railRoutePath(s, ctx, side, from, to);
  if (!route) throw new RuleError('적 유닛·ZOC 없이 이어진 철도 경로 없음 (13.3e)');
  cost *= route.factor;
  const tz = route.tz;
  const cap = railCapOf(ctx, s, side) - s.railCapUsed[side];
  if (cost > cap + 1e-9) throw new RuleError(`철도 용량 부족: 필요 ${cost}, 남음 ${cap}`);
  if (tokens > 0) {
    const acc = dumpsAt(s, from, side).filter((d) => !d.onUnitId && d.movedBy !== 'transport').map((d) => ({ dump: d, via: null }));
    if (!payTokens(acc, tokens)) throw new RuleError('출발 헥스 보급 부족');
    s.dumps.push({ id: `D${s.nextId++}`, side, hex: to, tokens, movedBy: 'rail' });
  }
  s.railCapUsed[side] += cost;
  for (const u of units) { u.hex = to; if (!u.railRepair) { u.moved = true; u.transportUsed = 'rail'; } }
  logp(s, `철도: ${[...units.map((u) => u.name), tokens ? `${tokens}T` : ''].filter(Boolean).join(', ')} ${from} → ${to} (용량 ${cost}${route.multi && !tz ? ', 복선 경로 1/2' : ''}${tz && !route.multi ? ', 항공 저지 2배' : ''}${tz && route.multi ? ', 복선 1/2 × 항공 저지 2배' : ''} — 13.3a)`);
  // 게임 규칙: 철도로 지나간 헥스 (예: 13.3f B 궤간 전환)
  if (units.length) for (const l of ctx.rules.afterMove?.(s, ctx, { side, unitIds: units.map((u) => u.id), path: route.path, kind: 'rail', phase: currentStep(s.pos).groundMove ?? null }) ?? []) logp(s, l);
}

// ---------------- 해상 수송 (19.0f) ----------------

/** cloak = 21.12b Cloak of Night (해상 수송만): 적 ZOC 안 항구도 지금 용량까지 — 대신 해상 수송량 4배 */
export function portCapacityT(s: GameState, ctx: Ctx, hex: HexId, side: Side, forTrace = false, cloak = false): number {
  if (lstPortAt(s, hex, side) && !ctx.map.hex(hex)?.features.port) return 4; // 18.4f D: 1 SP 항구
  const h = ctx.map.hex(hex);
  if (!h?.features.port && !h?.features.ports) return 0;
  const ps = s.ports[hex];
  if (ps && ps.owner && ps.owner !== side) return 0;
  // 19.0a 적 ZOC면 폐쇄 (일반 보급만 무효화 가능)
  if (!cloak && inEnemyZoc(s, ctx.map, side, hex)) {
    if (!forTrace || !combatUnitsAt(s, hex, side).length) return 0;
  }
  return ctx.rules.portCapacityT(ctx.map, hex, ps?.hits ?? 0);
}

export function seaShip(s: GameState, ctx: Ctx, unitIds: string[], tokens: number, from: HexId, to: HexId): void {
  needStep(s, ['mv.move'], '해상 수송은 이동 페이즈에만 (19.0f B)');
  const side = phasingSide(s.pos)!;
  const units = unitIds.map((id) => unitById(s, id));
  let load = tokens;
  for (const u of units) {
    if (u.hex !== from) throw new RuleError(`${u.name}: 출발 항구에 없음`);
    { const why = landedTransportBlock(u); if (why) throw new RuleError(why); }
    if (u.orientation !== 'move' || u.mode !== null) throw new RuleError(`${u.name}: 이동 모드만 (19.0f A)`);
    if (u.mpSpent > 0 || u.moved) throw new RuleError(`${u.name}: 해상 수송 전후로 이동 불가 (19.0f C)`);
    load += transportEquivalent(u) * 4;
  }
  // 오프맵 박스는 개념상 항구가 있어 용량 제한 없음 (예: Sicily II 1.4). 타이틀이 막은 박스는 해상 수송 불가 (예: Sicily II 3.2d Floating Forces)
  const isBox = (h: string) => h.startsWith('box:');
  for (const h of [from, to]) {
    if (ctx.rules.noSeaTransportBoxes?.includes(h)) throw new RuleError(`${h.slice(4)} 박스는 해상 수송으로 오가지 못함 — 상륙정만 (Sicily II 3.2b, 3.2d)`);
    if (isBox(h) && !ctx.rules.unlimitedSupplyBox?.(s, h, side)) throw new RuleError(`${h.slice(4)}: 아군 오프맵 박스가 아님 (1.4c)`);
    if (!isBox(h) && ctx.rules.portUsable && !ctx.rules.portUsable(h, side) && !lstPortAt(s, h, side)) throw new RuleError(`${h}: 이 진영이 쓸 수 없는 항구 (1.2c)`);
  }
  if (isBox(from) && isBox(to)) throw new RuleError('박스 사이 이동은 해상 수송 대상이 아님');
  { const why = ctx.rules.seaRouteBlocked?.(s, side, from, to, load); if (why) throw new RuleError(why); }
  // 21.12b Cloak of Night: 적 ZOC로 닫힌 항구도 지금 용량까지 오가지만, 해상 수송량을 평소의 4배 씀 (밤 수송)
  const cloak = coreOn(s, '21.12b');
  const pcap = (h: HexId) => portCapacityT(s, ctx, h, side, false, cloak);
  const night = cloak && [from, to].filter((h) => !isBox(h) && inEnemyZoc(s, ctx.map, side, h));
  const mult = night && night.length ? 4 : 1;
  const capFrom = isBox(from) ? Infinity : pcap(from) - (s.ports[from]?.usedT ?? 0);
  const capTo = isBox(to) ? Infinity : pcap(to) - (s.ports[to]?.usedT ?? 0);
  const single = units.length === 1 && !tokens; // 19.0a 큰 유닛 하나는 전체 용량으로
  if (!single && (load > capFrom || load > capTo)) throw new RuleError(`항구 용량 부족 (출발 ${capFrom}T, 도착 ${capTo}T, 필요 ${load}T)`);
  // 19.0a: 용량보다 큰 유닛 하나는, 그 페이즈에 아무도 안 쓴 용량 > 0 항구에서 전체 용량을 써서 (그 항구의 유일한 싣기·내리기)
  for (const [p, c] of [[from, capFrom], [to, capTo]] as const) {
    if (!single || isBox(p) || load <= c) continue;
    if (pcap(p) <= 0) throw new RuleError(`${p}: 항구 용량 0`);
    if (s.ports[p]?.usedT) throw new RuleError(`${p}: 용량보다 큰 유닛은 그 페이즈에 아무도 쓰지 않은 항구에서만 (19.0a)`);
  }
  const cap = seaCapOf(ctx, s, side) * 4 - s.seaCapUsed[side] * 4;
  if (load * mult > cap) throw new RuleError(`해상 수송량 부족 (남음 ${cap}T${mult > 1 ? `, 적 ZOC 항구 ${(night || []).join('·')}라 ${load}T × 4 = ${load * mult}T 필요 — 21.12b` : ''})`);
  if (tokens) {
    const acc = dumpsAt(s, from, side).filter((d) => !d.onUnitId).map((d) => ({ dump: d, via: null }));
    if (!payTokens(acc, tokens)) throw new RuleError('출발 항구 보급 부족');
    s.dumps.push({ id: `D${s.nextId++}`, side, hex: to, tokens, movedBy: 'sea' });
  }
  for (const p of [from, to]) { if (isBox(p)) continue; const ps = s.ports[p] ?? (s.ports[p] = { owner: side, hits: 0, usedT: 0 }); const c = pcap(p); ps.usedT += single && load > c - ps.usedT ? c : load; } // 19.0a 큰 유닛 하나는 전체 용량 (예전 Infinity는 저장하면 null이 됨)
  s.seaCapUsed[side] += (load * mult) / 4;
  ctx.rules.afterSeaShip?.(s, side, from, to, load);
  for (const u of units) { u.hex = to; u.moved = true; u.phaseStartHex = to; u.transportUsed = 'sea'; }
  const nm = (h: string) => (isBox(h) ? `${h.slice(4)} 박스` : h);
  logp(s, `해상 수송: ${nm(from)} → ${nm(to)} (${load}T 환산${tokens ? `, 보급 ${tokens}T` : ''}${mult > 1 ? `, 적 ZOC 항구 ${(night || []).join('·')} 밤 수송 — 해상 수송량 ×4 = ${load * mult}T, 21.12b` : ''}) — 남은 수송량 ${seaCapOf(ctx, s, side) * 4 - s.seaCapUsed[side] * 4}T`);
}

// ---------------- 수송 유닛 (13.2) ----------------

/** 13.2c: 같은 종류의 수송 포인트끼리만 합치고 나눔 — 편제(Organic) 트럭과 정규 트럭은 섞을 수 없음 */
function sameTransportKind(a: Unit, b: Unit): boolean {
  return a.side === b.side && a.kind === 'transport' && b.kind === 'transport' && a.faces.move.ma === b.faces.move.ma && a.faces.move.mobility === b.faces.move.mobility
    && !!a.organic === !!b.organic && (a.formation ?? '') === (b.formation ?? '') && (a.nationality ?? '') === (b.nationality ?? '') && !isDukw(a) && !isDukw(b);
}
const carriedT = (s: GameState, id: string) => s.dumps.filter((d) => d.onUnitId === id).reduce((a, d) => a + d.tokens, 0);

/** 13.2c 수송 포인트 나누기: 자기 이동 페이즈에, MP 없이. 나눈 몫은 같은 상태(쓴 MP·이동 끝)로 이어서 움직일 수 있음. 실린 짐은 원래 카운터에 남음 */
export function splitTransport(s: GameState, id: string, pts: number): void {
  needStep(s, ['mv.move'], '수송 포인트 나누기는 자기 이동 페이즈에만 (13.2c)');
  const t = unitById(s, id);
  if (t.kind !== 'transport' || !onMap(t) || t.side !== phasingSide(s.pos)) throw new RuleError('이 진영의 지도 위 수송 포인트만 (13.2c)');
  const p = t.points ?? 1;
  if (!(pts > 0 && pts < p) || (pts * 2) % 1) throw new RuleError(`0.5포인트 단위로, ${p}포인트보다 작게`);
  if ((p - pts) * 4 + 1e-9 < carriedT(s, t.id)) throw new RuleError(`남는 ${p - pts}포인트에 실린 짐 ${carriedT(s, t.id)}T가 다 들어가지 않음 — 먼저 하역 (13.2c)`);
  const copy = structuredClone(t);
  copy.id = `${t.id}_s${s.nextId++}`; copy.points = pts;
  t.points = p - pts;
  s.units.push(copy);
  logp(s, `${t.name}: ${p}포인트 → ${t.points} + ${pts}포인트로 나눔 (13.2c)`);
}

/** 13.2c 수송 포인트 합치기: 같은 헥스·같은 종류만. 짐은 합친 카운터로, 쓴 MP는 가장 많이 쓴 것 */
export function combineTransports(s: GameState, ids: string[]): void {
  needStep(s, ['mv.move'], '수송 포인트 합치기는 자기 이동 페이즈에만 (13.2c)');
  const us = [...new Set(ids)].map((id) => unitById(s, id));
  if (us.length < 2) throw new RuleError('합칠 수송 포인트를 둘 이상 고르세요');
  const keep = us[0]!;
  if (keep.kind !== 'transport' || !onMap(keep) || keep.side !== phasingSide(s.pos)) throw new RuleError('이 진영의 지도 위 수송 포인트만 (13.2c)');
  for (const u of us.slice(1)) {
    if (u.hex !== keep.hex) throw new RuleError('같은 헥스의 수송 포인트만 (13.2c)');
    if (!sameTransportKind(keep, u)) throw new RuleError(`${u.name}: 다른 종류 — 편제 트럭과 정규 트럭, 트럭과 마차는 합칠 수 없음 (13.2c)`);
  }
  keep.points = us.reduce((a, u) => a + (u.points ?? 1), 0);
  keep.mpSpent = Math.max(...us.map((u) => u.mpSpent));
  keep.moved = us.some((u) => u.moved);
  const gone = new Set(us.slice(1).map((u) => u.id));
  for (const d of s.dumps) if (d.onUnitId && gone.has(d.onUnitId)) d.onUnitId = keep.id;
  s.units = s.units.filter((u) => !gone.has(u.id));
  s.activeIds = s.activeIds.filter((id) => !gone.has(id));
  logp(s, `${us.map((u) => u.name).join(' + ')} → ${keep.name} ${keep.points}포인트로 합침 (13.2c)`);
}

/** 13.2f: 적재·하역은 트럭이 움직일 수 있을 때 인쇄 MA의 10%(반올림)를 내고 — 자기 이동 단계, 이동을 마치지 않았고 MP가 남아야 함 */
function truckHandlingCost(s: GameState, t: Unit, what: string): number {
  const st = currentStep(s.pos);
  if (!st.groundMove) throw new RuleError(`${what}은 자기 이동 단계에만 (13.2c·f)`);
  if (t.side !== actingSide(s.pos)) throw new RuleError(`${what}: 이 단계에 움직일 수 없는 진영`);
  if (t.moved) throw new RuleError(`${t.name}: 이미 이동을 마침 (6.1g)`);
  const cost = Math.floor(t.faces.move.ma * 0.1 + 0.5);
  const left = effectiveMA(t, st.groundMove) - t.mpSpent;
  if (left + 1e-9 < cost) throw new RuleError(`${t.name}: ${what}에 ${cost} MP 필요 — 남은 MP ${+Math.max(0, left).toFixed(2)} (13.2f)`);
  return cost;
}

export function loadTruck(s: GameState, truckId: string, tokens: number): void {
  const t = unitById(s, truckId);
  if (t.kind !== 'transport') throw new RuleError('수송 유닛이 아님');
  const cost = truckHandlingCost(s, t, '적재');
  const carried = s.dumps.filter((d) => d.onUnitId === t.id).reduce((a, d) => a + d.tokens, 0);
  if (carried + tokens > (t.points ?? 1) * 4) throw new RuleError(`용량 ${(t.points ?? 1)} SP 초과`);
  const acc = dumpsAt(s, t.hex!, t.side).filter((d) => !d.onUnitId && !d.unloadedThisPhase).map((d) => ({ dump: d, via: null }));
  if (!payTokens(acc, tokens)) throw new RuleError('같은 헥스에 실을 보급 부족 (13.2f, 12.2a)');
  s.dumps.push({ id: `D${s.nextId++}`, side: t.side, hex: null, tokens, onUnitId: t.id, movedBy: 'transport' });
  t.mpSpent += cost;
  logp(s, `${t.name}: ${tokens}T 적재`);
}

export function unloadTruck(s: GameState, map: MapData, truckId: string, tokens: number): void {
  const t = unitById(s, truckId);
  if (t.organic) throw new RuleError('전용 트럭은 지도에 내릴 수 없음 (13.2g A)');
  const cost = truckHandlingCost(s, t, '하역');
  const hex = t.hex!;
  // 13.2f: 항구는 항구가 여럿인 헥스(ports)와 펼친 LST 항구(18.4f D)도
  const port = !!map.hex(hex)?.features.port || !!map.hex(hex)?.features.ports || !!lstPortAt(s, hex, t.side);
  const ok = combatUnitsAt(s, hex, t.side).length > 0 || port || !!airbaseAt(s, hex) || dumpsAt(s, hex, t.side).some((d) => !d.onUnitId);
  if (!ok) throw new RuleError('아군 전투 유닛·항구·기지·지상 보급 저장소가 있는 헥스에만 하역 (13.2f)');
  const acc = s.dumps.filter((d) => d.onUnitId === t.id).map((d) => ({ dump: d, via: null }));
  if (!payTokens(acc, tokens)) throw new RuleError('실린 보급 부족');
  s.dumps.push({ id: `D${s.nextId++}`, side: t.side, hex, tokens, unloadedThisPhase: true });
  t.mpSpent += cost;
  logp(s, `${t.name}: ${tokens}T 하역`);
}

/** 확장기지 생성 (12.7d): 5포인트, MA 절반, 비적재, 전용 트럭 불가, 지금 보급원에 연결돼야 함 */
export function makeExtender(s: GameState, ctx: Ctx, truckId: string): void {
  if (ctx.rules.noExtenders) throw new RuleError('이 게임에는 확장기지 카운터가 없음 (12.7 안 씀)');
  const t = unitById(s, truckId);
  if (t.kind !== 'transport' || (t.points ?? 0) < 5) throw new RuleError('5포인트 수송 유닛 필요 (12.7)');
  if (t.organic) throw new RuleError('전용 트럭은 확장기지 불가');
  if (s.dumps.some((d) => d.onUnitId === t.id && d.tokens > 0)) throw new RuleError('먼저 하역 (12.7d)');
  extenderHalfMA(s, t, '확장기지 전환');
  // 12.7d: 지금 일반 보급원에 연결될 수 있는 헥스에서만 — 확장기지로 놓아 보고 보급원 목록에 들어가는지 (12.7a·b: 범위는 MP 경로)
  t.kind = 'extender';
  if (!traceSources(s, ctx, t.side).has(t.hex!)) { t.kind = 'transport'; throw new RuleError('지금 보급원·하차 가능 헥스에 연결할 수 없음 (12.7d)'); }
  t.mpSpent += t.faces.move.ma / 2;
  // 확장기지는 5포인트 (12.7) — 더 많으면 남는 포인트는 수송 유닛으로 그 자리에 남음 (13.2c 나누기처럼, MP는 쓰지 않음)
  const p = t.points ?? 5;
  if (p > 5) {
    const rest = structuredClone(t);
    rest.id = `${t.id}_s${s.nextId++}`; rest.kind = 'transport'; rest.points = p - 5; rest.mpSpent = t.mpSpent - t.faces.move.ma / 2;
    t.points = 5;
    s.units.push(rest);
    logp(s, `${t.name}: 확장기지 전환 (12.7) — 5포인트만, 남은 ${p - 5}포인트는 수송 유닛으로`);
  } else logp(s, `${t.name}: 확장기지 전환 (12.7)`);
}

export function collapseExtender(s: GameState, exId: string): void {
  const t = unitById(s, exId);
  if (t.kind !== 'extender') throw new RuleError('확장기지가 아님');
  extenderHalfMA(s, t, '수송 포인트로 복귀');
  t.kind = 'transport';
  t.mpSpent += t.faces.move.ma / 2;
  logp(s, `${t.name}: 수송 포인트로 복귀 (12.7d)`);
}

/** 12.7d: 확장기지 전환·복귀는 MA의 절반 — 자기 이동 단계에, 이동을 마치지 않았고 MP가 절반 이상 남아야 함 */
function extenderHalfMA(s: GameState, t: Unit, what: string): void {
  const st = currentStep(s.pos);
  if (st.groundMove !== 'movement') throw new RuleError(`${what}은 자기 이동 페이즈에만 (12.7d)`);
  if (t.side !== actingSide(s.pos)) throw new RuleError(`${what}: 이 단계에 움직일 수 없는 진영`);
  if (t.moved) throw new RuleError(`${t.name}: 이미 이동을 마침 (6.1g)`);
  const left = effectiveMA({ ...t, kind: 'transport' } as Unit, 'movement') - t.mpSpent;
  if (left + 1e-9 < t.faces.move.ma / 2) throw new RuleError(`${t.name}: ${what}에 MA의 절반(${t.faces.move.ma / 2} MP) 필요 — 남은 MP ${+Math.max(0, left).toFixed(2)} (12.7d)`);
}

/** 보급 저장소 파괴 (12.11a): 자기 이동 단계에서, 헥스당 페이즈 1번 */
export function blowDump(s: GameState, hex: HexId, tokens?: number): void {
  needStep(s, ['mv.move', 're.move', 'ex.move'], '자기 이동 단계에만 (12.11a)');
  const side = actingSide(s.pos)!;
  const key = `blow:${hex}`;
  if (s.barragedHexes.includes(key)) throw new RuleError('이 헥스는 이번 페이즈에 이미 파괴 시도');
  const dumps = s.dumps.filter((d) => d.side === side && d.tokens > 0 && (d.hex === hex || (d.onUnitId && unitsAt(s, hex).some((u) => u.id === d.onUnitId))));
  const total = dumps.reduce((a, d) => a + d.tokens, 0);
  if (!total) throw new RuleError('폭파할 보급 없음');
  const amount = Math.min(total, tokens ?? total);
  const pct = DUMP_BLOW[d6(s.rng) - 1]!;
  let destroy = Math.round((amount * pct) / 100);
  for (const d of dumps) { const x = Math.min(d.tokens, destroy); d.tokens -= x; destroy -= x; }
  s.barragedHexes.push(key);
  logp(s, `${hex} 보급 저장소 파괴: ${amount}T 중 ${pct}% 파괴`);
}

// ---------------- 함선 (18.1) ----------------

/** 함선 속도 (18.1f): DUKW 8, 느린 함선·상륙정 10, 나머지 20. 손상된 한 척짜리는 느려지지만 여러 척 카운터(구축함·순양함)는 정상 속도 */
export function shipSpeed(sh: Ship): number {
  if (sh.name.includes('DUKW')) return 8;
  if (sh.kind === 'landingCraft') return 10;
  if (isMultiShip(sh)) return 20; // 예전 저장에서 손상으로 slow가 켜졌어도 정상 속도
  return sh.slow ? 10 : 20;
}

/** 함선이 이번 페이즈에 더 갈 수 있는 헥스와 그곳까지 쓴 이동력 (지금 헥스 포함). 이동을 마쳤으면 지금 헥스만 */
export function shipReach(s: GameState, ctx: Ctx, sh: Ship): Map<HexId, number> {
  if (!sh.hex || sh.dead) return new Map();
  const side = sh.side;
  const speed = shipSpeed(sh);
  const ok = (h: HexId) => {
    const hr = ctx.map.hex(h); if (!hr) return false;
    const sea = !ctx.map.isLand(h);
    if (!sea && !(sh.kind === 'landingCraft' && hr.coastal)) return false; // 18.1c
    if (ctx.rules.shipForbiddenHex?.(h, ctx.map)) return false; // 타이틀 규칙 (예: Sicily II 3.4a 기뢰 구역)
    if (combatUnitsAt(s, h, otherSide(side)).length) return false;
    if (s.ships.some((x) => x.hex === h && x.side !== side && !x.dead)) return false; // 18.1b
    return true;
  };
  const dist = new Map<HexId, number>([[sh.hex, sh.mpSpent]]);
  if (sh.moveDone) return dist;
  const q = [sh.hex];
  while (q.length) {
    const h = q.shift()!;
    const d = dist.get(h)!;
    if (d >= speed) continue;
    for (const n of ctx.map.neighbors(h)) if (!dist.has(n) && ok(n)) { dist.set(n, d + 1); q.push(n); }
  }
  return dist;
}

export function moveShip(s: GameState, ctx: Ctx, shipId: string, to: HexId): void {
  needStep(s, ['mv.move', 're.move', 'ex.move'], '함선은 자기 이동 단계에만 (18.1e)');
  const side = actingSide(s.pos)!;
  const sh = s.ships.find((x) => x.id === shipId);
  if (!sh || sh.side !== side || sh.dead || !sh.hex) throw new RuleError('움직일 수 없는 함선');
  if (sh.moveDone) throw new RuleError(`${sh.name}: 이미 이동을 마침 — 다른 유닛·함선이 움직인 뒤에는 다시 움직일 수 없음 (6.1g)`);
  if (sh.kind === 'landingCraft' && altLocked(s) && currentStep(s.pos).id === 'mv.move') throw new RuleError('ALT 굴림을 시작해 이번 페이즈 상륙정 이동은 끝 (18.5f)');
  if ((s.altQueue ?? []).some((q) => q.lcId === sh.id)) throw new RuleError(`${sh.name}: 상륙 대기 중 — 되돌리기로 취소`);
  const speed = shipSpeed(sh);
  const dist = shipReach(s, ctx, sh);
  if (!dist.has(to) || to === sh.hex) throw new RuleError(`도달 불가 (속도 ${speed})`);
  { const why = ctx.rules.shipMoveLimit?.(s, sh, to, ctx.map); if (why) throw new RuleError(why); }
  sh.mpSpent = dist.get(to)!;
  logp(s, `${sh.name}: ${sh.hex} → ${to}`);
  sh.hex = to;
  if (sh.mpSpent >= speed) sh.moveDone = true;
}

/** 같은 헥스의 함선 여러 척을 함께 옮김 (6.1f 스택 이동처럼) — 모두 그 헥스에 닿아야 함 (가장 느린 함선 기준). 한 명령이라 하나라도 안 되면 아무것도 안 움직임 */
export function moveShips(s: GameState, ctx: Ctx, ids: string[], to: HexId): void {
  const uniq = [...new Set(ids)];
  if (!uniq.length) throw new RuleError('함선을 고르세요');
  const ships = uniq.map((id) => s.ships.find((x) => x.id === id));
  const from = ships[0]?.hex;
  if (ships.some((x) => !x || x.hex !== from)) throw new RuleError('같은 헥스의 함선만 함께 움직임 — 한 스택씩 (6.1f)');
  if (uniq.length === 1) { moveShip(s, ctx, uniq[0]!, to); return; }
  // 먼저 모두 닿는지 보고 (속도가 다르면 느린 함선이 막음), 그다음 옮김
  for (const sh of ships) {
    if (!sh!.moveDone && shipReach(s, ctx, sh!).has(to)) continue;
    throw new RuleError(`${sh!.name}: ${sh!.moveDone ? '이미 이동을 마침 (6.1g)' : `${to}까지 닿지 않음 (속도 ${shipSpeed(sh!)})`} — 함께 움직일 수 없음`);
  }
  const at = s.log.length;
  for (const sh of ships) moveShip(s, ctx, sh!.id, to);
  s.log.splice(at, s.log.length - at);
  logp(s, `함선 ${ships.length}척: ${from} → ${to} (${ships.map((x) => x!.name).join(', ')})`);
}

// ---------------- DUKW (18.4e): 수송 포인트 ↔ 상륙정 ----------------

/** 상륙정 이동력 (18.4b: DUKW 8헥스) */
const DUKW_SEA_MP = 8;

/** ALT 표의 지형 줄 (18.5f A: 헥스의 가장 어려운 지형) */
function altTerrainKey(ctx: Ctx, hex: HexId): string {
  const h = ctx.map.hex(hex)!;
  const order = ['open', 'lowhills', 'hills', 'rough', 'city'];
  let key = 'open';
  for (const t of h.terrains) { const k = t === 'mountain' || t === 'lava' ? 'rough' : t; if (order.indexOf(k) > order.indexOf(key)) key = k; }
  if (h.features.settlement === 'city' && order.indexOf('city') > order.indexOf(key)) key = 'city';
  return key;
}

/** 수송 포인트로 움직이던 DUKW를 상륙정으로 (이동 페이즈 아무 때나, 해안 헥스에서). 남은 MA는 3으로 나눔. 실은 SP는 그대로 */
export function dukwToSea(s: GameState, ctx: Ctx, unitId: string): string {
  needStep(s, ['mv.move'], 'DUKW 전환은 이동 페이즈에만 (18.4e)');
  const side = phasingSide(s.pos)!;
  const u = unitById(s, unitId);
  // 타이틀이 상륙정 적재를 허용한 오프맵 박스(예: Sicily II 3.2b Floating Forces)는 바다로 본다 — 거기서 상륙정이 되어 함선처럼 지도로
  const inBox = !!u.hex && !!ctx.rules.lcLoadBoxes?.includes(u.hex);
  if (!isDukw(u) || u.side !== side || (!onMap(u) && !inBox) || u.dead) throw new RuleError('움직일 수 있는 아군 DUKW가 아님');
  if (!inBox && !ctx.map.hex(u.hex!)?.coastal) throw new RuleError('해안 헥스에서만 바다로 나갈 수 있음 (18.1c)');
  const ma = effectiveMA(u, 'movement');
  const left = Math.max(0, ma - u.mpSpent);
  if (left <= 0) throw new RuleError('남은 이동력이 없음');
  const carried = s.dumps.filter((d) => d.onUnitId === u.id);
  const tokens = carried.reduce((a, d) => a + d.tokens, 0);
  s.dumps = s.dumps.filter((d) => d.onUnitId !== u.id);
  const sh: Ship = {
    id: `DK${s.nextId++}`, side, name: 'DUKW', nationality: u.nationality, kind: 'landingCraft',
    barrage: 0, barrageDamaged: 0, range: 0, flak: 0, protection: 1, slow: true, damaged: false, dg: false,
    hex: u.hex, mpSpent: Math.min(DUKW_SEA_MP, DUKW_SEA_MP - left / 3), firedGroundTurn: null, firedPhase: false,
    capacity: u.points ?? 1, cargoTokens: tokens, dukwUnitId: u.id, dead: false,
    images: u.images ? [u.images[0]!, u.images[1] ?? null] : undefined,
  };
  s.ships.push(sh);
  (u as Unit & { onShip?: string }).onShip = sh.id;
  u.hex = null;
  logp(s, `${u.name} ${sh.hex}: 바다로 — 상륙정으로 (남은 이동 ${+(left / 3).toFixed(2)}헥스${tokens ? `, 보급 ${tokens}T 실음` : ''}, 18.4e)`);
  return sh.id;
}

/** 상륙정으로 움직이던 DUKW를 해안 육지 헥스에서 다시 수송 포인트로 (18.4e A: ALT 굴림 18.5f).
 * 실패·혼합이면 상륙정이 파괴되는 ALT 표 결과 그대로 DUKW와 실린 보급을 잃는다. 성공이면 남은 MA x3로 계속 움직일 수 있다 */
export function dukwToLand(s: GameState, ctx: Ctx, shipId: string, hex: HexId): { res: 'ok' | 'mixed' | 'fail'; total: number } {
  needStep(s, ['mv.move'], 'DUKW 전환은 이동 페이즈에만 (18.4e)');
  const sh = s.ships.find((x) => x.id === shipId);
  if (!sh || !sh.dukwUnitId || sh.dead || !sh.hex) throw new RuleError('상륙정으로 움직이는 DUKW가 아님');
  if (sh.side !== phasingSide(s.pos)) throw new RuleError('자기 이동 페이즈에만');
  if (sh.hex !== hex && !ctx.map.neighbors(sh.hex).includes(hex)) throw new RuleError('DUKW가 있는 해안 헥스나 인접한 해안 헥스만');
  const h = ctx.map.hex(hex);
  if (!h || !ctx.map.isLand(hex) || !h.coastal) throw new RuleError('해안 육지 헥스만');
  if (combatUnitsAt(s, hex, otherSide(sh.side)).length) throw new RuleError('적이 있는 헥스는 해안 강습 (18.6)');
  if (sh.cargoUnits?.length) throw new RuleError("실린 유닛을 먼저 '상륙 (ALT)'으로 내리세요 — 수송 포인트로는 SP만 싣습니다 (18.4e C)");
  const u = unitById(s, sh.dukwUnitId);
  const key = altTerrainKey(ctx, hex);
  const [failMax, mixedMax] = ctx.rules.alt[key] ?? ctx.rules.alt['open']!;
  const mods = ctx.rules.altModifiers(s, ctx.map, hex, sh.side, []);
  const drm = mods.reduce((a, [, v]) => a + v, 0);
  const rr = roll2d6(s.rng), total = rr.total + drm;
  const res = total <= failMax ? 'fail' : total <= mixedMax ? 'mixed' : 'ok';
  const resKo = res === 'fail' ? '실패' : res === 'mixed' ? '혼합' : '성공';
  logp(s, `DUKW 상륙 ALT ${hex} (${key}): ${rr.total}${drm ? (drm > 0 ? '+' : '') + drm : ''}=${total} → ${resKo}${mods.length ? ' [' + mods.map(([n, v]) => `${n} ${v > 0 ? '+' : ''}${v}`).join(', ') + ']' : ''} (18.4e A)`);
  const seaLeft = Math.max(0, DUKW_SEA_MP - sh.mpSpent);
  // 실린 보급: 상륙정 짐(cargoTokens) + 상륙 뒤 상륙정에 남겨 둔 저장소(onUnitId = 이 배)
  const tokens = (sh.cargoTokens ?? 0) + s.dumps.filter((d) => d.onUnitId === sh.id).reduce((a, d) => a + d.tokens, 0);
  s.dumps = s.dumps.filter((d) => d.onUnitId !== sh.id);
  s.ships = s.ships.filter((x) => x !== sh);
  (u as Unit & { onShip?: string }).onShip = undefined;
  if (res !== 'ok') {
    u.dead = true; u.hex = null;
    logp(s, `  ✖ ${u.name} 상실${tokens ? ` · 실린 보급 ${tokens}T 상실` : ''} (ALT 표: 상륙정 파괴)`);
  } else {
    u.hex = hex;
    u.mpSpent = Math.max(0, effectiveMA(u, 'movement') - seaLeft * 3);
    u.moved = true;
    if (tokens) s.dumps.push({ id: `D${s.nextId++}`, side: sh.side, hex: null, tokens, onUnitId: u.id });
    logp(s, `  ${u.name} ${hex}: 뭍으로 — 수송 포인트로 (남은 이동력 ${+(seaLeft * 3).toFixed(2)}${tokens ? `, 보급 ${tokens}T 그대로` : ''})`);
  }
  return { res, total };
}

/** 상륙정 DUKW와 그 수송 유닛을 맞춤: 배가 파괴되면 유닛도, 유닛이 없어지면 배도 (포격·오버런·턴 끝 축소 등) */
export function syncDukws(s: GameState): void {
  for (const sh of s.ships) {
    if (!sh.dukwUnitId) continue;
    const u = s.units.find((x) => x.id === sh.dukwUnitId);
    if (!u) continue;
    if (sh.dead && !u.dead) { u.dead = true; u.hex = null; (u as Unit & { onShip?: string }).onShip = undefined; }
    if (u.dead && !sh.dead) { sh.dead = true; sh.hex = null; }
  }
}

// ---------------- 상륙정 나누기·합치기 (18.4d) ----------------

/** 나누고 합칠 수 있는 상륙정: Landing Craft 카운터 (LST는 3포인트 카운터·항구 전환이라, 상륙정 DUKW는 수송 유닛과 묶여 있어서 제외) */
export function splittableLC(x: Ship): boolean {
  return x.kind === 'landingCraft' && !x.dead && !!x.hex && !x.portDeployed && !x.dukwUnitId && !/LST/.test(x.name);
}

/** 상륙정이 지금 싣고 있는 양 (RE·SP 단위) */
export function lcLoad(s: GameState, lc: Ship): number {
  return (lc.cargoUnits ?? []).reduce((a, id) => a + transportEquivalent(unitById(s, id)), 0) + (lc.cargoTokens ?? 0) / 4
    + s.dumps.filter((d) => d.onUnitId === lc.id).reduce((a, d) => a + d.tokens, 0) / 4;
}

/** 같은 헥스의 상륙정을 하나로 (18.4d): 포인트·짐을 합친다. 이동한 거리는 가장 많이 간 것 기준 */
export function mergeLandingCraft(s: GameState, ids: string[], ctx?: Ctx): string {
  const side = actingSide(s.pos);
  const list = ids.map((id) => s.ships.find((x) => x.id === id)).filter((x): x is Ship => !!x);
  if (list.length < 2) throw new RuleError('합칠 상륙정을 둘 이상 고르세요');
  const [keep, ...rest] = list;
  for (const x of list) {
    if (!splittableLC(x)) throw new RuleError(`${x.name}: 합칠 수 없는 상륙정 (LST·상륙정 DUKW·항구 전환 제외)`);
    if (x.side !== side) throw new RuleError('자기 상륙정만');
    if (x.hex !== keep!.hex) throw new RuleError('같은 헥스의 상륙정만 합침');
  }
  { const why = ctx?.rules.lcCheck?.(s, 'merge', list, []); if (why) throw new RuleError(why); }
  for (const x of rest) {
    keep!.capacity = (keep!.capacity ?? 0) + (x.capacity ?? 0);
    keep!.cargoTokens = (keep!.cargoTokens ?? 0) + (x.cargoTokens ?? 0);
    keep!.cargoUnits = [...(keep!.cargoUnits ?? []), ...(x.cargoUnits ?? [])];
    keep!.mpSpent = Math.max(keep!.mpSpent, x.mpSpent);
    for (const id of x.cargoUnits ?? []) (unitById(s, id) as Unit & { onShip?: string }).onShip = keep!.id;
    for (const d of s.dumps) if (d.onUnitId === x.id) d.onUnitId = keep!.id;
  }
  s.ships = s.ships.filter((x) => !rest.includes(x));
  logp(s, `${keep!.hex}: 상륙정 ${list.length}개를 합침 → ${keep!.capacity}포인트 (18.4d)`);
  return keep!.id;
}

/** 상륙정에서 빈 상륙정 points포인트를 떼어 냄 (18.4d). 남은 쪽이 지금 짐을 그대로 실을 수 있어야 함 */
export function splitLandingCraft(s: GameState, id: string, points: number): string {
  const lc = s.ships.find((x) => x.id === id);
  if (!lc || !splittableLC(lc)) throw new RuleError('나눌 수 없는 상륙정 (LST·상륙정 DUKW·항구 전환 제외)');
  if (lc.side !== actingSide(s.pos)) throw new RuleError('자기 상륙정만');
  const cap = lc.capacity ?? 0;
  if (!Number.isInteger(points) || points < 1 || points >= cap) throw new RuleError(`1~${Math.max(1, cap - 1)}포인트만 떼어 낼 수 있음`);
  if (lcLoad(s, lc) > cap - points + 1e-9) throw new RuleError(`남은 상륙정(${cap - points}포인트)에 지금 짐이 다 들어가지 않음`);
  const nu: Ship = { ...structuredClone(lc), id: `LC${s.nextId++}`, capacity: points, cargoUnits: [], cargoTokens: 0 };
  lc.capacity = cap - points;
  s.ships.push(nu);
  logp(s, `${lc.hex}: 상륙정 ${cap}포인트 → ${cap - points} + ${points} (18.4d)`);
  return nu.id;
}

export function loadLandingCraft(s: GameState, ctx: Ctx, lcId: string, unitIds: string[], tokens: number): void {
  const lc = s.ships.find((x) => x.id === lcId);
  if (!lc || lc.kind !== 'landingCraft' || !lc.hex) throw new RuleError('상륙정 없음');
  const inBox = lc.hex.startsWith('box:');
  if (inBox ? !ctx.rules.lcLoadBoxes?.includes(lc.hex) : !ctx.map.hex(lc.hex)?.features.port) throw new RuleError('항구 헥스에서만 적재 (18.4c)');
  const units = unitIds.map((id) => unitById(s, id));
  { const why = ctx.rules.lcCheck?.(s, 'load', [lc], units); if (why) throw new RuleError(why); }
  let load = tokens / 4;
  for (const u of units) {
    if (u.hex !== lc.hex || u.mpSpent > 0 || u.moved) throw new RuleError(`${u.name}: 같은 항구에서 움직이지 않은 유닛만 (18.4c)`);
    // 18.4e B: 상륙정 DUKW는 항공 수송과 같은 짐만 (14.9c: 이동 모드, Leg MA 10 이하 전투 유닛)
    if (lc.dukwUnitId && (!isCombatUnit(u) || u.orientation !== 'move' || u.faces.move.mobility !== 'leg' || u.faces.move.ma > 10)) throw new RuleError(`${u.name}: DUKW에는 이동 모드, Leg MA 10 이하 전투 유닛만 (18.4e B, 14.9c)`);
    load += transportEquivalent(u);
  }
  const used = (lc.cargoUnits ?? []).reduce((a, id) => a + transportEquivalent(unitById(s, id)), 0) + (lc.cargoTokens ?? 0) / 4;
  if (used + load > (lc.capacity ?? 0)) throw new RuleError('상륙정 용량 초과');
  if (tokens) {
    const acc = dumpsAt(s, lc.hex, lc.side).filter((d) => !d.onUnitId).map((d) => ({ dump: d, via: null }));
    if (!payTokens(acc, tokens)) throw new RuleError('항구 보급 부족');
    lc.cargoTokens = (lc.cargoTokens ?? 0) + tokens;
  }
  lc.cargoUnits = [...(lc.cargoUnits ?? []), ...unitIds];
  for (const u of units) u.hex = null; // 배 위
  for (const u of units) (u as Unit & { onShip?: string }).onShip = lc.id;
  logp(s, `${lc.name}: ${units.map((u) => u.name).join(', ')}${tokens ? ` ${tokens}T` : ''} 적재`);
}

/**
 * 18.5g: 상륙정의 짐을 아군 항구의 용량으로 내림 — ALT 굴림 없음 (19.0a). 이동·반응·돌파 페이즈의 자기 이동 단계에 (18.5d).
 * 유닛·SP·수송 포인트 모두 (18.5e: 수송 포인트·SP는 ALT로는 못 내리지만 항구로는 됨). 내린 유닛은 해상 수송처럼 그 페이즈에 더 움직이지 않음 (가정 — 19.0f C 준용)
 */
export function portUnload(s: GameState, ctx: Ctx, lcId: string, hex: HexId): void {
  const lc = s.ships.find((x) => x.id === lcId);
  if (!lc || lc.kind !== 'landingCraft' || lc.dead || !lc.hex) throw new RuleError('상륙정 없음');
  needStep(s, ['mv.move', 're.move', 'ex.move'], '항구 하역은 자기 이동 단계에만 (18.5d)');
  if (lc.side !== actingSide(s.pos)) throw new RuleError('자기 상륙정만');
  if (lc.hex !== hex && !ctx.map.neighbors(lc.hex).includes(hex)) throw new RuleError('상륙정이 그 항구 헥스(또는 인접 바다)에 있어야 함');
  const side = lc.side;
  if (ctx.rules.portUsable && !ctx.rules.portUsable(hex, side) && !lstPortAt(s, hex, side)) throw new RuleError(`${hex}: 이 진영이 쓸 수 없는 항구 (1.2c)`);
  const capAll = portCapacityT(s, ctx, hex, side);
  if (capAll <= 0) throw new RuleError(`${hex}: 아군 항구가 아니거나 용량 0 (적 항구·적 ZOC·피해) — 항구가 아니면 ALT 상륙으로 (18.5)`);
  const cargo = (lc.cargoUnits ?? []).map((id) => unitById(s, id));
  // ALT 뒤 상륙정에 남겨 둔 보급(저장소 onUnitId = 상륙정)도 실린 SP로 함께 셈
  for (const d of s.dumps) if (d.onUnitId === lc.id && d.tokens > 0) { lc.cargoTokens = (lc.cargoTokens ?? 0) + d.tokens; d.tokens = 0; }
  const tokens = lc.cargoTokens ?? 0;
  if (!cargo.length && !tokens) throw new RuleError('내릴 짐이 없음');
  const ps = s.ports[hex] ?? (s.ports[hex] = { owner: side, hits: 0, usedT: 0 });
  const left = capAll - (ps.usedT ?? 0);
  // 19.0a: 남은 용량만큼만 내림 — 유닛은 실린 순서대로 들어가는 것만, 그다음 SP를 남은 용량만큼 (나머지는 상륙정에 남음).
  // 용량보다 큰 유닛 하나는 그 페이즈에 아무도 안 쓴 항구에서 전체 용량으로
  let room = left;
  const off: Unit[] = [];
  for (const u of cargo) {
    const need = transportEquivalent(u) * 4;
    if (need <= room) { off.push(u); room -= need; }
    else if (!off.length && !ps.usedT && room === capAll) { off.push(u); room = 0; break; }
  }
  const offT = Math.max(0, Math.min(tokens, Math.floor(room)));
  if (!off.length && !offT) throw new RuleError(`${hex} 항구 용량이 남지 않음 (남음 ${left}T — 19.0a). 다음 페이즈에, 또는 다른 항구로`);
  const load = offT + off.reduce((a, u) => a + transportEquivalent(u) * 4, 0);
  ps.usedT = (ps.usedT ?? 0) + Math.min(load, left);
  const cargoOff = off;
  for (const u of cargoOff) {
    u.hex = hex; u.moved = true; u.phaseStartHex = hex; u.transportUsed = 'sea';
    (u as Unit & { onShip?: string }).onShip = undefined;
  }
  if (offT) s.dumps.push({ id: `D${s.nextId++}`, side, hex, tokens: offT, movedBy: 'sea' });
  lc.cargoUnits = (lc.cargoUnits ?? []).filter((id) => !cargoOff.some((u) => u.id === id));
  lc.cargoTokens = tokens - offT;
  const rest = (lc.cargoUnits.length || lc.cargoTokens) ? ` — 용량이 모자라 남은 짐: ${[...lc.cargoUnits.map((id) => unitById(s, id).name), lc.cargoTokens ? fmtT(lc.cargoTokens) : ''].filter(Boolean).join(', ')} (상륙정에 그대로)` : '';
  logp(s, `${lc.name}: ${hex} 항구에서 하역 — ${[...cargoOff.map((u) => u.name), offT ? fmtT(offT) : ''].filter(Boolean).join(', ')} (항구 용량 ${load}T, ALT 없음 — 18.5g)${rest}`);
}
/** 상륙 (18.5): ALT 굴림 — 이동 페이즈, 해안 헥스, 적 전투 유닛 없는 곳 */
export interface AltRoll { dice: number[]; total: number; drm: number; mods: string; terrain: string; res: 'ok' | 'mixed' | 'fail'; units: string[]; killed: string[]; unitIds: string[] }

/** 18.5f B: 실은 순서대로 3 RE 묶음 (한 유닛이 3 RE를 넘으면 혼자 한 묶음) */
function altGreedyGroups(cargo: Unit[]): Unit[][] {
  const groups: Unit[][] = [];
  let cur: Unit[] = [], re = 0;
  for (const u of cargo) { if (re + cargoRE(u) > 3 && cur.length) { groups.push(cur); cur = []; re = 0; } cur.push(u); re += cargoRE(u); }
  if (cur.length) groups.push(cur);
  return groups;
}
/** 18.5f B '굴림 수는 가장 적게': 큰 것부터 넣는 묶음 짜기(first-fit decreasing)로 본 최소 묶음 수 */
function altFfdGroups(cargo: Unit[]): Unit[][] {
  const bins: { re: number; us: Unit[] }[] = [];
  for (const u of [...cargo].sort((a, b) => cargoRE(b) - cargoRE(a))) {
    const r = cargoRE(u);
    const b = r <= 3 ? bins.find((x) => x.re + r <= 3) : undefined;
    if (b) { b.us.push(u); b.re += r; } else bins.push({ re: r, us: [u] });
  }
  return bins.map((b) => b.us);
}
/** 기본 묶음: 실은 순서대로 — 그게 최소 수보다 많으면 최소 수로 짠 것 */
export function altDefaultGroups(cargo: Unit[]): Unit[][] {
  const g = altGreedyGroups(cargo), f = altFfdGroups(cargo);
  return g.length <= f.length ? g : f;
}
export function altMaxGroups(cargo: Unit[]): number { return Math.max(1, altFfdGroups(cargo).length); }

/** ALT 표 줄과 묶음 하나의 수정치 (화면 미리 보기에도) */
export function altLine(s: GameState, ctx: Ctx, hex: HexId, side: Side, g: Unit[]): { key: string; failMax: number; mixedMax: number; mods: Array<[string, number]>; drm: number } {
  const key = altTerrainKey(ctx, hex);
  const [failMax, mixedMax] = ctx.rules.alt[key] ?? ctx.rules.alt['open']!;
  const mods = ctx.rules.altModifiers(s, ctx.map, hex, side, g);
  return { key, failMax, mixedMax, mods, drm: mods.reduce((a, [, v]) => a + v, 0) };
}

/** 묶음 하나의 ALT 굴림과 결과 (18.5f B·C): 실패면 절반(올림)을 무작위로 잃고, 실패·혼합이면 남은 유닛 DG. 살아남은 유닛은 상륙 */
function rollAltGroup(s: GameState, ctx: Ctx, hex: HexId, side: Side, g: Unit[]): AltRoll {
  // 수정치는 묶음(ALT 굴림 한 번)마다 — 예: '짐이 모두 코만도·해병이면 +1'은 그 묶음의 짐만 봄 (같은 헥스의 다른 묶음 때문에 빠지지 않게)
  const { key, failMax, mixedMax, mods, drm } = altLine(s, ctx, hex, side, g);
  const rr = roll2d6(s.rng);
  const r = rr.total + drm;
  const res = r <= failMax ? 'fail' : r <= mixedMax ? 'mixed' : 'ok';
  logp(s, `ALT ${hex} (${key}): ${r - drm}${drm ? (drm > 0 ? '+' : '') + drm : ''}=${r} → ${res === 'fail' ? '실패' : res === 'mixed' ? '혼합' : '성공'}${mods.length ? ' [' + mods.map(([n, v]) => `${n} ${v > 0 ? '+' : ''}${v}`).join(', ') + ']' : ''}`);
  let landed = g;
  if (res === 'fail') {
    const kill = Math.ceil(g.length / 2);
    // 18.5f C: 잃는 짐은 무작위 — 주사위로 하나씩 고름 (정렬 비교에 주사위를 쓰면 고르게 섞이지 않음)
    const pool = [...g];
    for (let i = 0; i < kill && pool.length; i++) { const u = pool.splice(dieIndex(s.rng, pool.length), 1)[0]!; u.dead = true; logp(s, `  ✖ ${u.name} (무작위, 18.5f C)`); }
    landed = g.filter((u) => !u.dead);
  }
  for (const u of landed) {
    u.hex = hex;
    if (res !== 'ok') u.mode = 'dg';
    u.fuel = 'phase'; // 18.5h 무료 연료
    u.mpSpent = effectiveMA(u, 'movement') / 2; // 18.5h 상륙 후 이동은 MA의 1/2 (혼란이면 이미 1/2된 MA의 1/2)
    u.landedMp = u.mpSpent; // 18.5c: 움직이기 전엔 전투·이동 모드를 고를 수 있음 (changeMode)
    (u as Unit & { onShip?: string }).onShip = undefined;
  }
  return { dice: [...rr.dice], total: r, drm, mods: mods.map(([n, v]) => `${n} ${v > 0 ? '+' : ''}${v}`).join(', '), terrain: key, res, units: g.map((u) => u.name), unitIds: g.map((u) => u.id), killed: g.filter((u) => u.dead).map((u) => u.name) };
}

/** 상륙정 하나의 ALT 뒤처리 (18.5f B·C): 그 상륙정의 짐이 든 묶음 n개 중 실패·혼합 bad개 몫만큼 상륙정 포인트와 실린 SP를 잃음 (전부면 상륙정 파괴).
 *  (어느 상륙정에 SP가 실렸는지는 기록이 없어 묶음 수에 비례해 잃는 것으로 가정). n이 0이면(유닛 없이 SP만) 잃는 것 없이 해안에 붙음 */
function finishAltLc(s: GameState, hex: HexId, lc: Ship, n: number, bad: number, fail = 0): { lostT: number; keptT: number; beachT: number } {
  let lostTAll = 0, keptTAll = 0, beachT = 0;
  lc.cargoUnits = [];
  // ALT 표: 실패·혼합 묶음을 실은 상륙정은 파괴 — 전부가 아니면 그 몫(묶음 수 비례)만큼 상륙정 포인트를 줄임 (18.5f B·C)
  if (bad && bad < n && lc.capacity && !lc.dukwUnitId) {
    const cut = Math.max(1, Math.round((lc.capacity * bad) / n));
    lc.capacity -= cut;
    logp(s, `  ${lc.name}: 상륙정 ${cut}포인트 파괴 — 실패·혼합 묶음 ${bad}/${n} 몫 (ALT 표, 18.5f)${lc.capacity <= 0 ? ' — 상륙정 모두 잃음' : ` → 남은 ${lc.capacity}포인트`}`);
  }
  const lcDead = (n > 0 && bad === n) || (lc.capacity !== undefined && lc.capacity <= 0 && bad > 0);
  // ALT 표: 실패만 화물(유닛·SP 모두)의 절반 이상을 잃음 — 혼합은 상륙정만 파괴, 화물은 무사 (사용자 판정 2026-12-02).
  // SP는 묶음마다 1/n씩 실렸다고 보고, 실패 묶음 몫의 절반을 잃음 (잃는 쪽을 올림 — '절반 이상': 7T → 4T 상실, 3T 남음)
  const halfLost = (t: number) => (n ? Math.ceil((t * fail) / n / 2) : 0);
  // 상륙정에 실린 보급: 이번에 실은 것 + 앞선 ALT 뒤 상륙정에 남겨 둔 것(onUnitId = 상륙정)
  const aboard = s.dumps.filter((d) => d.onUnitId === lc.id && d.tokens > 0);
  const total = (lc.cargoTokens ?? 0) + aboard.reduce((a, d) => a + d.tokens, 0);
  lc.cargoTokens = 0;
  if (total > 0) {
    const lost = halfLost(total);
    const keep = total - lost;
    lostTAll = lost;
    if (lost) logp(s, `  ${lc.name}: 실린 보급 ${lost}T 상실 — 실패 묶음 ${fail}/${n} 몫의 절반 (ALT 표, 18.5f C)`);
    if (!lcDead) {
      if (aboard.length) { aboard[0]!.tokens = keep; for (const d of aboard.slice(1)) d.tokens = 0; }
      else if (keep > 0) s.dumps.push({ id: `D${s.nextId++}`, side: lc.side, hex: null, tokens: keep, onUnitId: lc.id });
      keptTAll = keep;
      if (keep > 0) logp(s, `  보급 ${keep}T는 남은 상륙정에 — 같은·인접 헥스 유닛이 직접 보급으로 씀 (18.5e)`);
    } else {
      // 상륙정이 모두 파괴되면 살아남은 보급은 해안 헥스에 저장소로 남김 (사용자 판정 — ALT 표는 화물 절반만 잃음)
      for (const d of aboard) d.tokens = 0;
      if (keep > 0) { s.dumps.push({ id: `D${s.nextId++}`, side: lc.side, hex, tokens: keep }); beachT = keep; logp(s, `  상륙정은 모두 파괴 — 살아남은 보급 ${keep}T는 ${hex}에 저장소로 남음 (ALT 표: 화물은 실패에서만 절반을 잃음)`); }
    }
  }
  if (lcDead) { lc.dead = true; lc.hex = null; }
  else lc.hex = hex;
  return { lostT: lostTAll, keptT: keptTAll, beachT };
}

/** 상륙 자리 확인 (18.5d·18.6): 이동 페이즈, 상륙정이 그 해안 헥스(또는 인접 바다)에, 적 전투 유닛 없는 해안 육지 */
function altSiteCheck(s: GameState, ctx: Ctx, lcId: string, hex: HexId, anyStep?: boolean): Ship {
  if (!anyStep) needStep(s, ['mv.move'], 'ALT 상륙은 이동 페이즈에만 (18.5d)'); // 18.6b 해안 강습을 ALT로 해결할 때는 전투 페이즈
  const lc = s.ships.find((x) => x.id === lcId);
  if (!lc || lc.kind !== 'landingCraft' || lc.dead) throw new RuleError('상륙정 없음');
  if (lc.hex !== hex && !(lc.hex && ctx.map.neighbors(lc.hex).includes(hex))) throw new RuleError('상륙정이 그 해안 헥스(또는 인접 바다)에 있어야 함');
  const h = ctx.map.hex(hex)!;
  if (!ctx.map.isLand(hex) || !h.coastal) throw new RuleError('해안 육지 헥스만');
  if (combatUnitsAt(s, hex, otherSide(lc.side)).length) throw new RuleError('적 전투 유닛이 있는 해안은 ALT 상륙이 아니라 전투 페이즈의 해안 강습으로 (18.6)');
  return lc;
}

/** 상륙정 하나를 그 자리에서 바로 ALT (해안 강습을 ALT로 18.6b, LST 항구 전환 18.4f, 타이틀의 상륙 계획, 옛 기보의 '상륙' 명령) */
export function amphibiousLanding(s: GameState, ctx: Ctx, lcId: string, hex: HexId, o: { anyStep?: boolean } = {}): { loads: number; lost: number; rolls: AltRoll[]; lostT: number; keptT: number; beachT: number } {
  const lc = altSiteCheck(s, ctx, lcId, hex, o.anyStep);
  const cargo = (lc.cargoUnits ?? []).map((id) => unitById(s, id));
  for (const u of cargo) if (u.mode !== null) u.mode = null; // 18.5c Combat 또는 Move
  const groups = altGreedyGroups(cargo);
  if (!groups.length) groups.push([]);
  const rolls = groups.map((g) => rollAltGroup(s, ctx, hex, lc.side, g));
  const bad = rolls.filter((r) => r.res !== 'ok').length;
  const t = finishAltLc(s, hex, lc, groups.length, bad, rolls.filter((r) => r.res === 'fail').length);
  return { loads: groups.length, lost: bad, rolls, ...t };
}

// ---- 이동 페이즈의 ALT: 상륙 대기 → (상륙정 이동이 다 끝난 뒤) 헥스마다 묶음 짜기 → 묶음별 굴림 (18.5f) ----

/** 이 플레이어 턴에 ALT 굴림을 시작했는가 — 그 뒤로는 상륙정 이동·상륙 대기 끝 (18.5f) */
export function altLockKey(s: GameState): string { return `${s.pos.turn}.${s.pos.playerTurn}`; }
export function altLocked(s: GameState): boolean { return s.altLock === altLockKey(s); }

/** 상륙 대기: 굴리지 않고 짐을 그 해안에 내릴 자리로 정함. 상륙정은 이번 페이즈에 더 움직이지 않음 */
export function queueLanding(s: GameState, ctx: Ctx, lcId: string, hex: HexId): void {
  const lc = altSiteCheck(s, ctx, lcId, hex);
  if (lc.side !== phasingSide(s.pos)) throw new RuleError('자기 이동 페이즈에만');
  if (altLocked(s)) throw new RuleError('이번 페이즈의 ALT 굴림을 시작해 상륙정 이동·상륙은 끝 (18.5f — 모든 상륙정 이동이 끝난 뒤 굴림)');
  if ((s.altQueue ?? []).some((q) => q.lcId === lc.id)) throw new RuleError(`${lc.name}: 이미 상륙 대기`);
  const units = (lc.cargoUnits ?? []).map((id) => unitById(s, id));
  const trucks = units.filter((u) => u.kind === 'transport' || u.kind === 'extender');
  if (trucks.length) throw new RuleError(`수송 포인트는 ALT 상륙으로 내리지 못함: ${trucks.map((u) => u.name).join(', ')} — 아군 항구에서 '항구 하역'으로 (18.5e·18.5g)`);
  if (!units.length && !lc.cargoTokens) throw new RuleError(`${lc.name}: 내릴 짐이 없음`);
  (s.altQueue ??= []).push({ hex, lcId: lc.id, side: lc.side });
  lc.moveDone = true;
  const re = units.reduce((a, u) => a + cargoRE(u), 0);
  logp(s, `${lc.name}: ${hex}에 상륙 대기 — ${units.length ? `${units.map((u) => u.name).join(', ')} (${+re.toFixed(2)} RE)` : ''}${lc.cargoTokens ? `${units.length ? ' · ' : ''}보급 ${lc.cargoTokens}T` : ''} (ALT는 상륙정 이동이 모두 끝난 뒤 헥스마다, 18.5f)`);
}

/** 상륙 대기 헥스의 짐 (상륙정 순서대로) */
export function altQueuedCargo(s: GameState, hex: HexId): { lcs: Ship[]; units: Unit[]; lcOf: Record<string, string> } {
  const lcs = (s.altQueue ?? []).filter((q) => q.hex === hex).map((q) => s.ships.find((x) => x.id === q.lcId)).filter((x): x is Ship => !!x && !x.dead);
  const lcOf: Record<string, string> = {};
  const units: Unit[] = [];
  for (const lc of lcs) for (const id of lc.cargoUnits ?? []) { const u = s.units.find((x) => x.id === id); if (u && !u.dead) { units.push(u); lcOf[u.id] = lc.id; } }
  return { lcs, units, lcOf };
}

/** 헥스 하나의 ALT 시작: 묶음 확정 (18.5f B — 3 RE까지, 묶음 수는 가장 적게, 짜는 방법은 플레이어 마음대로). 이때부터 이번 페이즈 상륙정 이동은 끝 */
export function startAlt(s: GameState, ctx: Ctx, hex: HexId, groupIds?: string[][]): void {
  needStep(s, ['mv.move'], 'ALT 굴림은 이동 페이즈에 (18.5d)');
  if (s.altRun) throw new RuleError(`${s.altRun.hex}의 ALT 굴림을 먼저 끝내세요`);
  const { lcs, units } = altQueuedCargo(s, hex);
  if (!lcs.length) throw new RuleError(`${hex}: 상륙 대기 중인 상륙정이 없음`);
  if (combatUnitsAt(s, hex, otherSide(lcs[0]!.side)).length) throw new RuleError('적 전투 유닛이 들어온 해안 — 해안 강습으로 (18.6)');
  let groups: Unit[][];
  if (groupIds) {
    const seen = new Set<string>();
    groups = groupIds.filter((g) => g.length).map((g) => g.map((id) => { const u = units.find((x) => x.id === id); if (!u) throw new RuleError('그 헥스에 상륙 대기 중인 유닛이 아님'); if (seen.has(id)) throw new RuleError(`${u.name}: 두 묶음에 들어 있음`); seen.add(id); return u; }));
    if (seen.size !== units.length) throw new RuleError('상륙 대기 유닛을 모두 묶음에 넣으세요');
    for (const g of groups) { const re = g.reduce((a, u) => a + cargoRE(u), 0); if (g.length > 1 && re > 3) throw new RuleError(`묶음 하나는 3 RE까지 (지금 ${+re.toFixed(2)} RE — 18.5f B)`); }
    const max = altMaxGroups(units);
    if (groups.length > max) throw new RuleError(`굴림 수는 가장 적게 — ${max}묶음으로 짤 수 있음 (18.5f B)`);
  } else groups = altDefaultGroups(units);
  if (!groups.length) groups = [[]];
  for (const u of units) if (u.mode !== null) u.mode = null; // 18.5c Combat 또는 Move
  s.altLock = altLockKey(s);
  s.altRun = { hex, side: lcs[0]!.side, groups: groups.map((g) => g.map((u) => u.id)), rolls: [] };
  logp(s, `ALT ${hex}: ${groups.length}묶음 — ${groups.map((g, i) => `${String.fromCharCode(65 + i)}: ${g.length ? g.map((u) => u.name).join('·') : '짐 없음'} (${+g.reduce((a, u) => a + cargoRE(u), 0).toFixed(2)} RE)`).join(' / ')} (18.5f B)`);
}

/** 지금 묶음 하나만 굴림. 마지막 묶음이면 상륙정 뒤처리를 하고 그 헥스의 대기를 끝냄 (적 비전투 유닛이 있으면 그 뒤 노획 9.14 — 18.5f E) */
export function rollAlt(s: GameState, ctx: Ctx): AltRoll {
  const run = s.altRun;
  if (!run) throw new RuleError('굴릴 ALT 묶음이 없음');
  const idx = run.rolls.length;
  const g = run.groups[idx]!.map((id) => unitById(s, id));
  const { lcs, lcOf } = altQueuedCargo(s, run.hex);
  const r = rollAltGroup(s, ctx, run.hex, run.side, g);
  run.rolls.push(r);
  if (run.rolls.length < run.groups.length) return r;
  // 헥스 끝: 상륙정마다 그 짐이 든 묶음 몫으로
  const noUnits = run.groups.length === 1 && !run.groups[0]!.length;
  for (const lc of lcs) {
    const mine = run.groups.map((gr, i) => ({ gr, r: run.rolls[i]! })).filter((x) => noUnits || x.gr.some((id) => lcOf[id] === lc.id));
    finishAltLc(s, run.hex, lc, mine.length, mine.filter((x) => x.r.res !== 'ok').length, mine.filter((x) => x.r.res === 'fail').length);
  }
  s.altQueue = (s.altQueue ?? []).filter((q) => q.hex !== run.hex);
  s.lastAlt = { id: s.log.length, hex: run.hex, side: run.side, groups: run.groups, rolls: run.rolls, lcs: lcs.map((x) => ({ name: x.name, dead: !!x.dead, capacity: x.capacity })) };
  s.altRun = null;
  return r;
}

// ---------------- 공사 (13.8d, 15.3, 15.4, 16.0, 19.0) ----------------

/** 13.8d: 공사 반경 2헥스 — 적 ZOC는 무시, 지형은 도보(Leg) MP 경로처럼 (바다·금지 지형·헥스변은 못 건넘) */
export function engineerReaches(s: GameState, ctx: Ctx, from: HexId, to: HexId, radius = 2): boolean {
  if (from === to) return true;
  if (hexDistance(from, to) > radius) return false;
  let frontier = [from];
  const seen = new Set([from]);
  for (let d = 0; d < radius; d++) {
    const next: HexId[] = [];
    for (const h of frontier) for (const n of ctx.map.neighbors(h)) {
      if (seen.has(n) || !stepCost(ctx.map, h, n, 'leg', { weather: s.weather })) continue;
      if (n === to) return true;
      seen.add(n); next.push(n);
    }
    frontier = next;
  }
  return false;
}

function builders(s: GameState, ctx: Ctx, hex: HexId, ids: string[], allowRE: boolean): { engineer?: Unit; units: Unit[] } {
  needStep(s, ['mv.move'], '공사는 이동 페이즈에만 (13.8d)');
  const side = phasingSide(s.pos)!;
  const units = ids.map((id) => unitById(s, id));
  if (!units.length) throw new RuleError('작업 유닛을 고르세요');
  for (const u of units) {
    if (u.side !== side || !onMap(u)) throw new RuleError(`${u.name}: 사용 불가`);
    if (u.mpSpent > 0 || u.moved || u.constructed) throw new RuleError(`${u.name}: 움직였거나 이미 작업함 (13.8d)`);
  }
  const eng = units.find((u) => engineerCapable(u) && engineerReaches(s, ctx, u.hex!, hex));
  if (eng) return { engineer: eng, units: [eng] };
  if (!allowRE) throw new RuleError(units.some((u) => engineerCapable(u) && hexDistance(u.hex!, hex) <= 2) ? '공병 능력 유닛에서 도보로 2헥스 안에 닿지 않음 — 바다·금지 지형은 못 건넘 (13.8d)' : '2헥스 안 공병 능력 유닛(HQ·공병, 전투 모드) 필요 (13.8)');
  const here = units.filter((u) => u.hex === hex && isCombatUnit(u) && u.orientation === 'combat' && u.mode === null);
  const re = here.reduce((a, u) => a + currentRE(u), 0);
  if (re < 1) throw new RuleError('그 헥스의 전투 모드 유닛 1 RE 이상 또는 Engineer 필요 (16.0b)');
  return { units: here };
}

function commitBuilders(b: { units: Unit[] }): void {
  for (const u of b.units) { u.constructed = true; u.moved = true; }
}

/** 공사 보급: src(저장소 id)를 고르면 거기서 먼저, 모자라면 나머지를 ★ → 작은 저장소 순으로. 낸 곳을 기록 */
function paySP(s: GameState, ctx: Ctx, side: Side, hex: HexId, t: number, what: string, src?: string): void {
  if (t <= 0) return;
  { const free = ctx.rules.freeConstruction?.(s, side, hex, what); if (free) { logp(s, `${what}: 보급 ${t}T 대신 ${free}`); return; } }
  const acc = accessibleDumps(s, ctx, side, hex, null);
  if (src && !acc.some((a) => a.dump.id === src)) throw new RuleError(`${what}: 고른 저장소가 이 헥스에 닿지 않음 (12.3)`);
  if (src) for (const a of acc) a.preferred = a.dump.id === src;
  const before = new Map(acc.map((a) => [a.dump.id, a.dump.tokens]));
  if (!payTokens(acc, t)) throw new RuleError(`${what}: ${t}T를 받을 보급 저장소 없음`);
  const used = [...new Map(acc.map((a) => [a.dump.id, a.dump])).values()].filter((d) => d.tokens !== before.get(d.id)).map((d) => `${dumpHex(s, d) ?? '?'} ${fmtTokens(before.get(d.id)! - d.tokens)}`);
  if (used.length) logp(s, `  ${what} 보급 ${fmtTokens(t)}: ${used.join(', ')}`);
}

export function buildHedgehog(s: GameState, ctx: Ctx, hex: HexId, ids: string[], src?: string): void {
  const side = phasingSide(s.pos)!;
  const b = builders(s, ctx, hex, ids, true);
  const hog = hedgehogAt(s, hex);
  { const why = ctx.rules.buildLimit?.(s, side, 'hedgehog', hex, b.units); if (why) throw new RuleError(why); }
  if (hog && hog.side !== side) throw new RuleError('적 진지');
  if (hog && hog.level >= 4) throw new RuleError('최대 레벨 4 (16.0a)');
  if (hog && hog.changedTurn === s.pos.turn) throw new RuleError('턴당 한 레벨만 (16.0b)');
  // 21.11a Big Hogs (선택 규칙): 레벨 1을 넘게 올리는 것은 공병 능력 유닛만 — 일반 부대는 레벨 1까지
  if (hog && coreOn(s, '21.11') && !b.engineer) throw new RuleError('레벨 2 이상으로 올리는 것은 공병 능력 유닛만 — 일반 부대는 레벨 1까지 (21.11a)');
  paySP(s, ctx, side, hex, 8, '진지', src);
  if (hog) { hog.level += 1; hog.changedTurn = s.pos.turn; } else s.hedgehogs.push({ hex, side, level: 1, changedTurn: s.pos.turn });
  commitBuilders(b);
  logp(s, `${hex} 진지 → 레벨 ${hedgehogAt(s, hex)!.level} (2 SP)`);
}

/** 진지를 n레벨 낮춤 (포격 등 — 작업 유닛 없이). 타이틀의 바닥(hedgehogFloor, 예: Case Blue 4.3 방어선)까지만, 0이 되면 없앰. 실제로 낮춘 레벨 수 */
export function lowerHedgehog(s: GameState, ctx: Ctx, hex: HexId, n: number): number {
  const hog = hedgehogAt(s, hex); if (!hog || n <= 0) return 0;
  const floor = ctx.rules.hedgehogFloor?.(s, hex) ?? 0;
  const to = Math.max(floor, hog.level - n), cut = hog.level - to;
  if (cut <= 0) return 0;
  hog.level = to;
  if (hog.level <= 0) s.hedgehogs = s.hedgehogs.filter((h) => h !== hog);
  return cut;
}

export function reduceHedgehog(s: GameState, ctx: Ctx, hex: HexId, ids: string[]): void {
  const side = phasingSide(s.pos)!;
  const b = builders(s, ctx, hex, ids, true);
  const hog = hedgehogAt(s, hex);
  if (!hog || hog.side !== side) throw new RuleError('아군 진지 없음 (16.0c)');
  if (hog.changedTurn === s.pos.turn) throw new RuleError('턴당 한 레벨만');
  if (hog.level - 1 < (ctx.rules.hedgehogFloor?.(s, hex) ?? 0)) throw new RuleError('이 진지는 더 낮출 수 없음 — 파괴할 수 없는 진지');
  hog.level -= 1; hog.changedTurn = s.pos.turn;
  if (hog.level <= 0) s.hedgehogs = s.hedgehogs.filter((h) => h !== hog);
  commitBuilders(b);
  logp(s, `${hex} 진지 감소`);
}

export function buildAirbase(s: GameState, ctx: Ctx, hex: HexId, ids: string[], strip = false, src?: string): void {
  const side = phasingSide(s.pos)!;
  const b = builders(s, ctx, hex, ids, false);
  const ab = airbaseAt(s, hex);
  if (ab && ab.side !== side) throw new RuleError('적 기지');
  { const why = ctx.rules.buildLimit?.(s, side, strip ? 'strip' : ab && !ab.strip ? 'improveAirbase' : 'newAirbase', hex, b.units); if (why) throw new RuleError(why); }
  if (strip) {
    if (!ctx.rules.airStripsAllowed) throw new RuleError('이 게임은 비행장(Air Strip) 불허 (15.2)');
    if (ab) throw new RuleError('이미 기지가 있음');
    paySP(s, ctx, side, hex, 1, '비행장', src);
    s.airbases.push({ hex, side, level: 0, strip: true, builtTurn: s.pos.turn });
  } else if (ab?.strip) {
    paySP(s, ctx, side, hex, 3, '비행장 → 레벨1', src);
    ab.strip = false; ab.level = 1; ab.builtTurn = s.pos.turn;
  } else {
    if (ab && ab.level >= 3) throw new RuleError('최대 레벨 3 (15.3)');
    if (ab && ab.builtTurn === s.pos.turn) throw new RuleError('턴당 한 레벨만 (15.3)');
    paySP(s, ctx, side, hex, 4, '항공 기지', src);
    if (ab) { ab.level += 1; ab.builtTurn = s.pos.turn; } else s.airbases.push({ hex, side, level: 1, builtTurn: s.pos.turn });
  }
  commitBuilders(b);
  logp(s, `${hex} 항공 기지 공사 → ${airbaseAt(s, hex)!.strip ? '비행장' : '레벨 ' + airbaseAt(s, hex)!.level}`);
}

export function reduceAirbase(s: GameState, ctx: Ctx, hex: HexId, ids: string[]): void {
  const side = phasingSide(s.pos)!;
  const b = builders(s, ctx, hex, ids, true);
  const ab = airbaseAt(s, hex);
  if (!ab || ab.side !== side) throw new RuleError('아군 기지 없음 (15.4)');
  if (ab.strip) throw new RuleError('비행장은 감소 불가 (15.2E)');
  if (ab.level <= 1) throw new RuleError('레벨 1 아래로는 불가 (15.4)');
  const phaseKey = `${s.pos.turn}:${s.pos.playerTurn}:${s.pos.stepIndex}`;
  if (ab.reducedPhase === phaseKey) throw new RuleError('한 기지는 페이즈당 한 번만 감소 (15.4)');
  ab.level -= 1; ab.reducedPhase = phaseKey;
  commitBuilders(b);
  logp(s, `${hex} 항공 기지 → 레벨 ${ab.level}`);
  trimActiveAir(s, hex);
}

export function repairPort(s: GameState, ctx: Ctx, hex: HexId, ids: string[], src?: string): void {
  const side = phasingSide(s.pos)!;
  const b = builders(s, ctx, hex, ids, false);
  const ps = s.ports[hex];
  if (!ps || ps.hits <= 0) throw new RuleError('피해 없음');
  if (ps.repairedTurn === s.pos.turn) throw new RuleError('턴당 1 피해만 수리 (19.0d)');
  // 21.11b Small Ports (선택 규칙): 피해로 지금 용량이 1 SP(4T) 아래면 수리 비용 = 지금 용량
  const nowCap = ctx.rules.portCapacityT(ctx.map, hex, ps.hits);
  const cost = coreOn(s, '21.11') && nowCap < 4 ? Math.max(0, nowCap) : 4;
  paySP(s, ctx, side, hex, cost, '항구 수리', src);
  ps.hits -= 1; ps.repairedTurn = s.pos.turn;
  commitBuilders(b);
  logp(s, `${hex} 항구 수리 → 피해 ${ps.hits}${cost !== 4 ? ` (비용 ${cost}T — 작은 항구, 21.11b)` : ''}`);
}

export function damagePort(s: GameState, ctx: Ctx, hex: HexId, ids: string[]): void {
  const b = builders(s, ctx, hex, ids, true);
  const ps = s.ports[hex] ?? (s.ports[hex] = { owner: phasingSide(s.pos), hits: 0, usedT: 0 });
  if (ps.reducedTurn === s.pos.turn) throw new RuleError('턴당 1 피해만 (19.0c)');
  ps.hits = Math.min(4, ps.hits + 1); ps.reducedTurn = s.pos.turn;
  commitBuilders(b);
  logp(s, `${hex} 항구 자발적 파괴 → 피해 ${ps.hits}`);
}

/** 항구 피해 표에서 직접 조정 (지도 카운터 끌기). 규칙 검사 없이 기록만 남김 */
/** 지도의 Available Shipping Allowance 트랙에서 남은 수송량을 직접 정함 (규칙 검사 없이 기록) */
export function setShipping(s: GameState, ctx: Ctx, side: Side, remainingT: number): void {
  const capT = seaCapOf(ctx, s, side) * 4;
  const r = Math.max(0, Math.min(capT, Math.round(remainingT)));
  const was = capT - s.seaCapUsed[side] * 4;
  if (was === r) return;
  s.seaCapUsed[side] = (capT - r) / 4;
  logp(s, `[수동 조정] ${side === 'allied' ? '연합' : '추축'} 남은 해상 수송량 ${fmtT(was)} → ${fmtT(r)}`);
}
const fmtT = (t: number) => `${Math.floor(t / 4)} SP${t % 4 ? ` ${t % 4}T` : ''}`;

export function setPortHits(s: GameState, ctx: Ctx, hex: HexId, hits: number): void {
  if (!ctx.map.hex(hex)?.features.port && !ctx.map.hex(hex)?.features.ports) throw new RuleError('항구가 아님');
  const h = Math.max(0, Math.min(4, Math.round(hits)));
  const ps = s.ports[hex] ?? (s.ports[hex] = { owner: phasingSide(s.pos) ?? null, hits: 0, usedT: 0 });
  if (ps.hits === h) return;
  const was = ps.hits; ps.hits = h;
  const name = ctx.map.hex(hex)!.features.names?.[0] ?? hex;
  logp(s, `[수동 조정] ${name} 항구 피해 ${was} → ${h} (용량 ${ctx.rules.portCapacityT(ctx.map, hex, h)}T)`);
}

/** 스택 초과 헥스 (4.8a) */
export function overstacked(s: GameState): Array<{ hex: HexId; side: Side; re: number }> {
  const out: Array<{ hex: HexId; side: Side; re: number }> = [];
  const seen = new Set<string>();
  for (const u of s.units) {
    if (!onMap(u) || !isCombatUnit(u)) continue;
    const k = `${u.hex}|${u.side}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const re = stackRE(s, u.hex!, u.side);
    if (re > 10) out.push({ hex: u.hex!, side: u.side, re });
  }
  return out;
}

// ---------------- 메시나 페리 (Sicily II 2.2b) ----------------

/** 노선 상태: 남은 용량, 막혔는지(적 ZOC: 양 끝과 사이 바다 헥스, 무효화 불가) */
export function ferryStatus(s: GameState, ctx: Ctx, i: number): { route: { from: HexId; to: HexId; names?: string[] }; leftT: number; blocked: string | null } {
  const route = ctx.map.ferryRoutes[i]!;
  const f = ctx.rules.ferry!;
  const zoc = enemyZoc(s, ctx.map, f.side);
  const between = ctx.map.neighbors(route.from).filter((h) => ctx.map.neighbors(route.to).includes(h) && !ctx.map.isLand(h));
  const hit = [route.from, route.to, ...between].find((h) => zoc.has(h));
  return { route, leftT: f.capT - (s.ferryUsed?.[i] ?? 0), blocked: hit ? `${hit}에 적 ZOC` : null };
}

/** 이 유닛이 지금 탈 수 있는 노선 번호 */
export function ferryRoutesFor(s: GameState, ctx: Ctx, u: Unit): number[] {
  if (!ctx.rules.ferry || u.side !== ctx.rules.ferry.side || !u.hex) return [];
  return ctx.map.ferryRoutes.map((r, i) => (r.from === u.hex || r.to === u.hex ? i : -1)).filter((i) => i >= 0);
}

/**
 * 2.2b: 이동 페이즈에만, 전투 유닛만(SP·수송 포인트 불가), 전투·이동 모드만, 승선 항구까지 MA 절반까지 이동 가능,
 * 건너기 전에 MP를 썼으면 연료 필요, 건넌 뒤 이동 불가. 노선당 1 SP. 적 ZOC면 불가(무효화 불가).
 */
export function ferryCross(s: GameState, ctx: Ctx, unitId: string, i: number): void {
  needStep(s, ['mv.move'], '페리는 자기 이동 페이즈의 이동 단계에만 (2.2b)');
  const f = ctx.rules.ferry;
  if (!f) throw new RuleError('이 게임에는 페리가 없음');
  const u = s.units.find((x) => x.id === unitId);
  if (!u || u.side !== phasingSide(s.pos) || u.side !== f.side) throw new RuleError('페리는 추축 유닛만 (2.2b)');
  if (!isCombatUnit(u) || u.kind === 'transport' || u.kind === 'extender') throw new RuleError('페리는 전투 유닛만 (SP·수송 포인트 불가, 2.2b)');
  if (u.mode !== null) throw new RuleError('전투 모드나 이동 모드인 유닛만 (2.2b)');
  if (u.moved) throw new RuleError('이미 이동을 마친 유닛');
  { const why = landedTransportBlock(u); if (why) throw new RuleError(why); }
  const st = ferryStatus(s, ctx, i);
  if (st.blocked) throw new RuleError(`이 노선은 막힘: ${st.blocked} (2.2b)`);
  const { route } = st;
  if (u.hex !== route.from && u.hex !== route.to) throw new RuleError('페리 승선 항구에 있어야 함');
  const dest = u.hex === route.from ? route.to : route.from;
  const ma = face(u).ma;
  if (u.mpSpent > ma / 2) throw new RuleError(`승선 항구까지는 MA의 절반(${ma / 2})까지만 이동 가능 (2.2b)`);
  const load = transportEquivalent(u) * 4;
  if (load > st.leftT) throw new RuleError(`노선 용량 부족 (남음 ${st.leftT}T, 필요 ${load}T, 노선당 1 SP)`);
  if (combatUnitsAt(s, dest).some((x) => x.side !== u.side)) throw new RuleError('도착 헥스에 적 전투 유닛');
  if (u.mpSpent > 0) { const fuel = ensureFuel(s, ctx, u); if (fuel) logp(s, fuel); }
  (s.ferryUsed ??= {})[i] = (s.ferryUsed[i] ?? 0) + load;
  const from = u.hex;
  u.hex = dest; u.moved = true; u.phaseStartHex = dest; u.transportUsed = 'ferry';
  s.activeIds = s.activeIds.filter((x) => x !== u.id);
  logp(s, `메시나 페리: ${u.name} ${from} → ${dest} (${load}T, 노선 남은 용량 ${st.leftT - load}T, 건넌 뒤 이동 불가) (2.2b)`);
}

// ---------------- LST 항구 (18.4f) ----------------

const phaseKey = (s: GameState) => `${s.pos.turn}:${s.pos.playerTurn}:${currentStep(s.pos).phase}`;

/** 이 헥스의 작동하는 아군 LST 항구 (전환한 페이즈에는 작동 안 함, 18.4f E) */
export function lstPortAt(s: GameState, hex: HexId, side: Side): Ship | null {
  return s.ships.find((x) => x.portDeployed && !x.dead && x.hex === hex && x.side === side && x.deployedAt !== phaseKey(s)) ?? null;
}

/** 18.4f: 해안 헥스의 LST를 ALT 굴림으로 1 SP 항구로 전환. 실린 짐은 같은 굴림으로 내림 (18.5e 제한) */
export function convertLstToPort(s: GameState, ctx: Ctx, lstId: string): void {
  needStep(s, ['mv.move'], 'LST 항구 전환은 이동 페이즈에 (18.4f, 18.5d)');
  const lc = s.ships.find((x) => x.id === lstId);
  if (!lc || lc.dead || !/LST/.test(lc.name) || lc.kind !== 'landingCraft') throw new RuleError('LST가 아님');
  if (lc.portDeployed) throw new RuleError('이미 항구로 전환됨');
  const hex = lc.hex;
  if (!hex || !ctx.map.isLand(hex) || !ctx.map.hex(hex)?.coastal) throw new RuleError('LST가 해안 헥스에 있어야 함 (18.4f)');
  const h = ctx.map.hex(hex)!;
  if (h.features.port || h.features.ports || s.ships.some((x) => x !== lc && x.portDeployed && !x.dead && x.hex === hex)) throw new RuleError('다른 항구가 있는 헥스에서는 전환 불가 (18.4f F)');
  amphibiousLanding(s, ctx, lc.id, hex);
  if (lc.dead) { logp(s, `${lc.name}: 항구 전환 실패 (ALT)`); return; }
  lc.portDeployed = true; lc.deployedAt = phaseKey(s);
  logp(s, `${lc.name}: ${hex}에 LST 항구 (1 SP 항구, 보급원 — 이 페이즈에는 작동 안 함, 18.4f)`);
  notify(s, `LST 항구 전환 — ${hex}`, [`1 SP 항구가 되어 보급원이 됩니다 (18.4f D).`, '이 페이즈에는 해상 수송·다른 ALT에 쓸 수 없음 (E)', '적 공격 가능 유닛이 들어오면 파괴 (B)']);
}
