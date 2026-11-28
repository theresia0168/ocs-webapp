// 지상 이동 (OCS 4.3 6.0) — 지형 비용, 도달 범위, 경로.
//
//  - 헥스 비용: 헥스 안 지형 중 가장 비싼 것 (6.2d). 도시·마을은 'ot'라 무시.
//  - 헥스변 가산: 소하천 (6.2b). 공병 능력 아군이 출발·도착 헥스에 있으면 소하천 무시 (13.8b)
//  - 도로류(도로·소로·철도)를 따라가면 그 비용만 내고 다른 지형·헥스변 무시 (6.2a)
//  - 금지 지형·헥스변 (6.2c), 바다막힘, 역방향 조건 (6.1d)
//  - 'All': 그 페이즈에 MP를 안 쓴 유닛만 진입, MA 전부 소모 (TEC 표기 해석)
//  - 최소 1헥스 이동 (6.1c)
//  - 적 ZOC: Truck MP는 진입 시 정지 (4.5a A), 무효화 (4.5b). Strat은 진입 불가 (5.8a)
//  - 항공 저지 지대: 진입 헥스마다 +1 MP, Leg는 마커 헥스만 (14.8c)
//  - 적 전투 유닛 헥스 진입 불가, 적 비전투만 있으면 공격 가능 유닛만 진입 (4.8c)

import type { HexId } from './hexgrid';
import type { MapData, Mobility, MoveCtx, MoveEntry } from './mapdata';
import {
  combatUnitsAt, enemyNonCombatAt, type GameState,
} from './game';
import {
  canAttack, effectiveMA, engineerCapable, face, hasZoc, isCombatUnit, onMap, otherSide,
  type MovePhase, type Side, type Unit,
} from './units';

export const ALL = 'ALL' as const;
export type StepCost =
  | { kind: 'road'; cost: number; via: 'road' | 'track' | 'railroad' }
  | { kind: 'off'; cost: number | typeof ALL };

function entryCost(v: MoveEntry | undefined): number | typeof ALL | null {
  if (v === undefined || v === 'ot') return 0;
  if (typeof v === 'number') return v;
  if (v === 'P') return null;
  if (v === 'All') return ALL;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 헥스 진입 비용 (도로 미사용). null = 금지 */
export function hexEntryCost(map: MapData, id: HexId, m: Mobility, mc: MoveCtx = {}): number | typeof ALL | null {
  const h = map.hex(id);
  if (!h) return null;
  let worst: number | typeof ALL = 0;
  for (const t of h.terrains) {
    const c = entryCost(map.moveEntry('hex', t, m, id, mc));
    if (c === null) return null;
    if (c === ALL) worst = ALL;
    else if (worst !== ALL && c > worst) worst = c;
  }
  return worst;
}

const RIVER_ROW = { minor: 'minorRiver', major: 'majorRiver', volga: 'volgaRiver' } as const;

/** 하천 헥스변을 건너는 추가 비용. null = 건널 수 없음, ALL = 그 페이즈 MP를 안 쓴 유닛만 (TEC 'All') */
function riverAdd(map: MapData, kind: 'minor' | 'major' | 'volga', m: Mobility, at: HexId, mc: MoveCtx = {}): number | typeof ALL | null {
  const v = map.moveEntry('line', RIVER_ROW[kind], m, at, mc);
  if (v === undefined || v === 'ne') return 0;
  if (v === 'P') return null;
  if (v === 'All') return ALL;
  return typeof v === 'number' ? v : Number(String(v).replace('+', '')) || 0;
}

/** 도로류를 따라 한 칸 가는 비용. null = 이 날씨·이동 유형으로는 못 씀 */
function roadCost(map: MapData, key: 'road' | 'track' | 'railroad', m: Mobility, at: HexId, mc: MoveCtx = {}): number | null {
  const v = map.moveEntry('line', key, m, at, mc);
  if (v === 'P' || v === 'All') return null;
  return typeof v === 'number' ? v : 1;
}

export interface StepOpts {
  /** 교량 (13.8b): 소하천 무시, 대하천은 소하천 비용. 'full' = 부교(UnitDef.pontoon): 어떤 하천이든 추가 비용 없음 */
  bridged?: boolean | 'full';
  /** 도로 사용 금지 (오버런 8.1c) */
  noRoad?: boolean;
  /** 날씨·진영 (날씨에 따라 지형 칸이 달라지는 게임) */
  weather?: string;
  side?: Side;
}

/** from → to 한 칸 이동 비용 (인접 가정). null = 이동 불가 */
export function stepCost(map: MapData, from: HexId, to: HexId, m: Mobility, o: StepOpts = {}): StepCost | null {
  const mc: MoveCtx = { weather: o.weather, side: o.side };
  if (!map.isLand(to) && !map.frozenWaterHex?.(to, mc)) return null;
  const side = map.side(from, to);
  // 물 헥스변: 규칙 훅(결빙·지정 헥스변)이 있으면 그것, 없으면 데이터 표시대로
  const ws = map.waterSideLookup?.(from, to, mc);
  const waterBlocked = ws ? ws === 'blocked' : !!(side?.seaBlocked || side?.lakeSide);

  let road: StepCost | null = null;
  if (!o.noRoad) {
    for (const via of ['road', 'track', 'railroad'] as const) {
      if (!side?.[via]) continue;
      const c = roadCost(map, via, m, to, mc);
      if (c === null) continue;
      if (!road || c < road.cost) road = { kind: 'road', cost: c, via };
    }
  }

  let off: StepCost | null = null;
  if (!waterBlocked) {
    const enter = hexEntryCost(map, to, m, mc);
    const back = hexEntryCost(map, from, m, mc);
    if (enter !== null && back !== null) {
      const rk = map.riverKind(from, to);
      // 교량(13.8b): 소하천은 추가 비용 없음, 대하천은 소하천 비용으로 (볼가급 같은 타이틀 고유 하천은 그대로)
      const bridgedKind = o.bridged && rk === 'major' ? 'minor' : rk;
      const add = rk && o.bridged !== 'full' && !(o.bridged && rk === 'minor') ? riverAdd(map, bridgedKind!, m, to, mc) : 0;
      if (add !== null) off = { kind: 'off', cost: enter === ALL || add === ALL ? ALL : enter + add };
    }
  }

  if (road && off) {
    if (off.cost === ALL) return road;
    return off.cost < road.cost ? off : road;
  }
  return road ?? off;
}

// ---------------- ZOC·차단 ----------------

/** side 입장에서 적 ZOC가 미치는 헥스 (4.5) */
export function enemyZoc(s: GameState, map: MapData, side: Side): Set<HexId> {
  const out = new Set<HexId>();
  for (const u of s.units) {
    if (u.side === side || !hasZoc(u)) continue;
    for (const n of map.neighbors(u.hex!)) out.add(n);
  }
  return out;
}

/** 아군 전투 유닛이 있는 헥스 = ZOC 무효화 (4.5b). except는 제외할 유닛(움직이는 유닛) */
export function negatedHexes(s: GameState, side: Side, except: Set<string> = new Set()): Set<HexId> {
  const out = new Set<HexId>();
  for (const u of s.units) {
    if (u.side !== side || except.has(u.id) || !onMap(u) || !isCombatUnit(u)) continue;
    out.add(u.hex!);
  }
  return out;
}

/** 항공 저지 지대 추가 비용 (14.8c) */
export function trainbustCost(s: GameState, map: MapData, side: Side, hex: HexId, m: Mobility): number {
  for (const t of s.trainbusting) {
    if (t.bySide === side) continue;
    if (t.hex === hex) return 1;
    if (m !== 'leg' && map.neighbors(t.hex).includes(hex)) return 1;
  }
  return 0;
}


// ---------------- 일반 경로 탐색 ----------------

export interface ReachNode {
  hex: HexId;
  spent: number;
  prev: HexId | null;
  stop: boolean;
  /** capture = 적 비전투 유닛·시설 헥스 (9.14): 경로 계산은 여기서 끊지만 들어간 뒤 이어서 이동할 수 있음 */
  why?: 'zoc' | 'all' | 'minimum' | 'capture';
}

export interface SearchOpts {
  side: Side;
  mobility: Mobility;
  maxMP: number;
  starts: HexId[];
  /** 이미 쓴 MP (이동 계속) */
  startSpent?: number;
  /** 6.1c 최소 1헥스를 쓸 수 있는 '아직 움직이지 않은' 출발 MP (기본 0). 상륙 뒤 이동(18.5h)은 상륙 때 정해진 MP에서 시작 */
  freshSpent?: number;
  /** ZOC 처리: stop = 들어가면 멈춤(Truck 이동), block = 못 들어가고 못 나감(보급 경로), enterBlock = 못 들어감(Strat), ignore */
  zocMode: 'stop' | 'block' | 'enterBlock' | 'ignore';
  /** 이 진영 지상 유닛이 들어갈 수 없는 헥스 (예: Sicily II 1.2d 연합 → 토) */
  forbidden?: (hex: HexId) => boolean;
  zoc?: Set<HexId>;
  negated?: Set<HexId>;
  /** 적 비전투만 있는 헥스 진입 허용 (공격 가능 유닛) */
  enterEnemyNonCombat: boolean;
  /** 항공 저지 비용 적용 (보급 경로는 무시, 12.3d) */
  trainbusting: boolean;
  /** 6.1c, 'All' 적용 (실제 이동) */
  unitRules: boolean;
  /** 보급 경로 (12.3d, 17.0c): 날씨로 늘어난 비용(진흙·눈 등)은 무시하고 평상시 비용 — 날씨로 줄거나 열린 길(결빙 등)은 써도 됨 */
  supplyPath?: boolean;
  /** 적 유닛 헥스에서 멈춤 (비전투 진입 시 특수 전투로 정지) */
}

export function search(s: GameState, map: MapData, o: SearchOpts): Map<HexId, ReachNode> {
  const result = new Map<HexId, ReachNode>();
  const en = otherSide(o.side);
  const enemyCombat = new Set(s.units.filter((u) => u.side === en && onMap(u) && isCombatUnit(u)).map((u) => u.hex!));
  // 이웃마다 전체 유닛을 훑지 않게 한 번만 (큰 지도에서 탐색이 몇 초씩 걸리던 원인)
  const engHexes = new Set(s.units.filter((u) => u.side === o.side && onMap(u) && engineerCapable(u)).map((u) => u.hex!));
  // 부교 유닛: 전투 모드(또는 DG)로 있는 헥스의 하천 헥스변은 모두 추가 비용 없음
  const pontHexes = new Set(s.units.filter((u) => u.side === o.side && onMap(u) && u.pontoon && u.orientation === 'combat' && (u.mode === null || u.mode === 'dg')).map((u) => u.hex!));
  const startSpent = o.startSpent ?? 0;
  const open: ReachNode[] = [];
  for (const st of o.starts) {
    const n: ReachNode = { hex: st, spent: startSpent, prev: null, stop: false };
    // 보급 경로: 출발 헥스가 무효화 안 된 적 ZOC면 나갈 수 없다
    if (o.zocMode === 'block' && o.zoc?.has(st) && !o.negated?.has(st)) n.stop = true;
    result.set(st, n);
    open.push(n);
  }
  const startSet = new Set(o.starts);

  while (open.length) {
    open.sort((a, b) => a.spent - b.spent);
    const cur = open.shift()!;
    if (cur.stop) continue;
    if (result.get(cur.hex) !== cur) continue;

    for (const next of map.neighbors(cur.hex)) {
      if (enemyCombat.has(next)) continue;
      if (o.forbidden?.(next)) continue;
      const nonCombatEnemy = o.unitRules ? enemyNonCombatAt(s, map, next, o.side) : false; // 보급 경로 등(unitRules 없음)에서는 쓰지 않음
      if (nonCombatEnemy && !o.enterEnemyNonCombat && o.unitRules) continue;
      const inZoc = !!o.zoc?.has(next) && !o.negated?.has(next);
      if (inZoc && (o.zocMode === 'enterBlock' || o.zocMode === 'block')) continue;
      const bridged = pontHexes.has(cur.hex) || pontHexes.has(next) ? 'full' as const : engHexes.has(cur.hex) || engHexes.has(next);
      let sc = stepCost(map, cur.hex, next, o.mobility, { bridged, weather: s.weather, side: o.side });
      if (o.supplyPath) { const clear = stepCost(map, cur.hex, next, o.mobility, { bridged, side: o.side }); sc = cheaperStep(sc, clear); }
      if (!sc) continue;
      const extra = o.trainbusting ? trainbustCost(s, map, o.side, next, o.mobility) : 0;

      let spent: number;
      let stop = false;
      let why: ReachNode['why'];
      const fresh = o.unitRules && startSet.has(cur.hex) && cur.spent === (o.freshSpent ?? 0);
      if (sc.cost === ALL) {
        if (!o.unitRules || !fresh) continue;
        spent = o.maxMP; stop = true; why = 'all';
      } else if (cur.spent + sc.cost + extra <= o.maxMP) {
        spent = cur.spent + sc.cost + extra;
      } else if (fresh) {
        spent = o.maxMP; stop = true; why = 'minimum';
      } else {
        continue;
      }
      if (inZoc && o.zocMode === 'stop') { stop = true; why = why ?? 'zoc'; }
      if (nonCombatEnemy && o.unitRules && !stop) { stop = true; why = 'capture'; } // 9.14 특수 전투 후 계속 이동은 허용하지만 경로 계산은 여기서 끊는다

      const old = result.get(next);
      if (old && (old.spent < spent || (old.spent === spent && !old.stop))) continue;
      const node: ReachNode = { hex: next, spent, prev: cur.hex, stop, why };
      result.set(next, node);
      open.push(node);
    }
  }
  return result;
}

/** 둘 중 싼 이동 비용 (갈 수 없음 = null, 'All'은 가장 비쌈) */
function cheaperStep(a: StepCost | null, b: StepCost | null): StepCost | null {
  if (!a) return b;
  if (!b) return a;
  if (a.cost === ALL) return b;
  if (b.cost === ALL) return a;
  return b.cost < a.cost ? b : a;
}

export function pathTo(reach: Map<HexId, ReachNode>, target: HexId): HexId[] {
  const path: HexId[] = [];
  let cur = reach.get(target);
  while (cur) {
    path.unshift(cur.hex);
    cur = cur.prev ? reach.get(cur.prev) : undefined;
  }
  return path;
}

/**
 * 유닛(또는 스택)이 이 페이즈에 갈 수 있는 헥스.
 * 스택이면 가장 느린 유닛 기준으로 각자 계산한 교집합 (6.1e, 6.1f).
 */
export function reachable(s: GameState, map: MapData, movers: Unit[], phase: MovePhase, forbidden?: (side: Side, hex: HexId, s?: GameState) => boolean): Map<HexId, ReachNode> {
  if (!movers.length) return new Map();
  const lead = movers[0]!;
  if (!lead.hex || movers.some((u) => u.moved || u.hex !== lead.hex)) return new Map();
  const except = new Set(movers.map((u) => u.id));
  const zoc = enemyZoc(s, map, lead.side);
  const negated = negatedHexes(s, lead.side, except);
  let acc: Map<HexId, ReachNode> | null = null;
  for (const u of movers) {
    const ma = effectiveMA(u, phase);
    if (ma <= 0) return new Map();
    const m = face(u).mobility;
    const r = search(s, map, {
      side: u.side, mobility: m, maxMP: ma, starts: [u.hex!], startSpent: u.mpSpent,
      // 18.5h: ALT 상륙 뒤 아직 움직이지 않았으면 상륙 뒤 이동의 첫 칸도 6.1c 최소 1헥스
      freshSpent: u.landedMp !== undefined && !u.moved ? u.landedMp : 0,
      zocMode: u.mode === 'strat' ? 'enterBlock' : m === 'truck' ? 'stop' : 'ignore',
      zoc, negated,
      enterEnemyNonCombat: canAttack(u),
      trainbusting: true, unitRules: true,
      forbidden: forbidden ? (h) => forbidden(u.side, h, s) : undefined,
    });
    if (!acc) { acc = r; continue; }
    const merged = new Map<HexId, ReachNode>();
    for (const [h, n] of acc) {
      const o2 = r.get(h);
      if (!o2) continue;
      const real = (w: ReachNode['why']) => (w && w !== 'capture' ? w : undefined); // 이동을 정말 끝내는 이유가 우선
      merged.set(h, { ...n, stop: n.stop || o2.stop, why: real(n.why) ?? real(o2.why) ?? n.why ?? o2.why });
    }
    acc = merged;
  }
  // 교집합 경로가 끊어진 노드 제거
  const out = new Map<HexId, ReachNode>();
  for (const [h, n] of acc!) {
    let ok = true; let c: ReachNode | undefined = n;
    while (c && c.prev) { c = acc!.get(c.prev); if (!c) { ok = false; break; } }
    if (ok) out.set(h, n);
  }
  return out;
}

/** 공격·이동 가능 판정 9.1f: 이 유닛이 from에서 to로 들어갈 수 있는가 (유닛·ZOC 무시) */
export function canEnterForCombat(map: MapData, from: HexId, to: HexId, m: Mobility, overrun: boolean, mc: MoveCtx = {}): boolean {
  const sc = stepCost(map, from, to, m, { noRoad: overrun, weather: mc.weather, side: mc.side });
  if (!sc) return false;
  if (overrun) return sc.cost !== ALL && sc.cost <= 3; // 8.1b
  return true;
}

/** 이 헥스에 적 전투 유닛이 있는지 (편의) */
export function hasEnemyCombat(s: GameState, hex: HexId, side: Side): boolean {
  return combatUnitsAt(s, hex, otherSide(side)).length > 0;
}
