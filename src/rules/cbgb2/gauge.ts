// Case Blue + GBII 1.12b Rail Gauge — 독일 궤간 구간의 계산 (아직 게임 효과 없음: 계산과 조회만).
//   시작 때의 독일 철도 종점은 시나리오 배치에 있다. 두 진영 모두 자기 궤간의 철도 헥스에서만 철도 수송량을 쓸 수 있고,
//   종점 헥스 자체는 독일 궤간이다. 독일은 철도 공병으로 종점을 밀고, 소련은 되돌릴 수 있다.
// 자료: VASSAL 모듈의 종점 마커 — 헥스마다 여섯 방향의 값 (1 = 선 없음, 3 = 독일 궤간 쪽, 2 = 소련 궤간 쪽).
//   짝수 시(12·2·4·6·8·10)는 이웃 헥스의 방향 그대로, 홀수 시(1·3·…)는 그 방향에 가장 가까운 철도 이웃으로 읽는다
//   (GBII 7.1의 종점 11개를 철도 헥스변과 맞춰 확인).
// 계산: 추축 가장자리 보급원에서 철도 헥스변을 따라 퍼지되, 종점 헥스에서 '소련 궤간 쪽' 이웃으로는 넘지 않는다. 닿은 헥스 = 독일 궤간.
//   플레이 구역 밖의 철도로는 따라가지 않는다 (판 밖 지도로 돌아 들어가지 않게).
//   종점과 소련 쪽 이웃 사이는 양쪽 방향 모두 막는다. 그런 다음 '막다른 가지'를 쳐 낸다: 보급원도 종점도 아닌데 이어진 곳이 하나뿐인 헥스를
//   되풀이해 지운다 — 마커는 선의 한쪽 끝에만 놓이므로(예: GBII 7.1의 스몰렌스크–로슬라블 선은 로슬라블 쪽에만 '소련 쪽' 표시가 있다)
//   다른 끝에서 그 선으로 들어간 것은 종점에 닿지 못하는 막다른 가지가 된다. 독일 궤간 = 보급원과 종점을 잇는 길 위의 헥스.
// 아직 안 넣은 것: 궤간에 따른 철도 수송 제한(엔진의 철도망에 조건을 거는 훅 필요), 철도 공병의 궤간 전환, 1.12f 드네프르 다리,
//   2.6f 노획 열차의 독일 궤간 진입 금지. 그래서 지금은 어디에도 연결하지 않았다 — 계산이 맞는지 먼저 본다.

import type { GameRules, GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { cbMap, cbOutsideArea } from './area';
import { enemyZoc } from '../../engine/movement';
import { canAttack, face, type Unit } from '../../engine/units';
import { cbDate } from './calendar';
import { cbMarkers, cbPeek, setCbMapMarkers } from './state';

/** 시나리오 파일의 종점 마커 한 개 */
export interface RailheadMark { hex: string; side?: string; lines: Record<string, number> }
/** 상태에 넣어 두는 종점: 헥스와, 그 헥스에서 넘어가지 못하는(소련 궤간 쪽) 이웃 */
export interface Railhead { hex: HexId; soviet: HexId[] }

const GERMAN_SIDE = 3, SOVIET_SIDE = 2;
/** 전선 여유: 추축 유닛보다 소련 유닛이 이만큼(헥스) 더 가까운 곳부터 '소련 쪽 땅'.
 *  3이면 전선에 붙은 종점(B38.09 등)이 끊기고, 6부터 전 시나리오에서 누수 0·끊기는 종점 없음 (2026-12-03 점검) */
const FRONT_MARGIN = 6;
/** a에서 b로 가는 방향을 시계 눈금(0–12, 12시 = 위)으로 */
function clockOf(map: MapData, a: HexId, b: HexId): number | null {
  const A = map.hex(a), B = map.hex(b);
  if (!A || !B) return null;
  let ang = (Math.atan2(B.px.x - A.px.x, -(B.px.y - A.px.y)) * 180) / Math.PI;
  if (ang < 0) ang += 360;
  return ang / 30;
}
const clockGap = (x: number, y: number): number => { const d = Math.abs(x - y) % 12; return Math.min(d, 12 - d); };

/** 종점 마커 → 상태의 종점 (소련 궤간 쪽 이웃을 철도 헥스변으로 찾는다). 지도에 없는 헥스·철도가 없는 방향은 버린다 */
export function railheadsFromMarks(map: MapData, marks: readonly RailheadMark[]): Railhead[] {
  const out: Railhead[] = [];
  for (const m of marks) {
    if (!map.hex(m.hex) || !Object.values(m.lines).includes(GERMAN_SIDE)) continue;
    const railNb = map.neighbors(m.hex).filter((n) => map.side(m.hex, n)?.railroad);
    const soviet: HexId[] = [];
    for (const [k, v] of Object.entries(m.lines)) {
      if (v !== SOVIET_SIDE) continue;
      const want = Number(k.split(':')[0]) % 12;
      let best: HexId | null = null, gap = 99;
      for (const n of railNb) { const c = clockOf(map, m.hex, n); if (c === null) continue; const g = clockGap(c, want); if (g < gap) { gap = g; best = n; } }
      if (best && gap <= 1.6 && !soviet.includes(best)) soviet.push(best);
    }
    out.push({ hex: m.hex, soviet });
  }
  return out;
}

const memo = new WeakMap<GameState, Set<HexId>>();
/**
 * 지금의 독일 궤간 철도 헥스 (종점이 기록된 판만 — 없으면 null: 궤간을 따지지 않는다).
 * 추축 보급원에서 철도를 따라, 종점 헥스의 소련 궤간 쪽으로는 넘지 않고, 플레이 구역 안으로만.
 */
export function cbGermanGauge(s: GameState, ctx: { map: MapData; rules: GameRules }): Set<HexId> | null {
  const heads = cbPeek(s)?.railheads;
  if (!heads?.length) return null;
  const hit = memo.get(s);
  if (hit) return hit;
  const fixed = cbPeek(s)?.gaugeGe;
  if (fixed) { const set = new Set<HexId>(fixed); memo.set(s, set); return set; }
  const { map } = ctx;
  const cut = new Set<string>();
  for (const h of heads) for (const n of h.soviet) { cut.add(`${h.hex}>${n}`); cut.add(`${n}>${h.hex}`); }
  // 전선: 소련 유닛이 추축 유닛보다 FRONT_MARGIN헥스 이상 더 가까운 곳은 소련 쪽 땅 — 그곳의 철도는 독일 궤간이 아니다 (종점 헥스만 예외).
  //   마커가 없는 선이 고리 모양으로 이어진 1942년 이후 판에서, 가지치기로 걸러지지 않는 누수를 막는다.
  const headHex = new Set<HexId>(heads.map((h) => h.hex).filter((h) => !cbOutsideArea(h, s))); // 플레이 구역 밖의 종점은 버린다
  const spread = (seeds: Iterable<HexId>): Map<HexId, number> => {
    const d = new Map<HexId, number>();
    let layer: HexId[] = [];
    for (const h of seeds) if (map.hex(h) && !d.has(h)) { d.set(h, 0); layer.push(h); }
    for (let k = 1; layer.length; k++) {
      const next: HexId[] = [];
      for (const h of layer) for (const n of map.neighbors(h)) if (!d.has(n)) { d.set(n, k); next.push(n); }
      layer = next;
    }
    return d;
  };
  const unitHexes = (side: 'axis' | 'allied'): HexId[] => s.units.filter((u) => u.side === side && !u.dead && !!u.hex).map((u) => u.hex!);
  // 기준점은 유닛과 보급원 — 유닛이 없는 먼 후방은 자기 쪽 가장자리 보급원이 가깝다.
  //   소련 보급원은 작은 판에서 독일 후방의 지도 가장자리에도 잡혀 있으므로, 유닛만으로 봐도 소련 쪽인 것만 쓴다.
  const uAx = spread(unitHexes('axis')), uSov = spread(unitHexes('allied'));
  const dAx = spread([...unitHexes('axis'), ...ctx.rules.supplySources(s, map, 'axis')]);
  const dSov = spread([...unitHexes('allied'), ...ctx.rules.supplySources(s, map, 'allied').filter((h) => (uAx.get(h) ?? 999) - (uSov.get(h) ?? 999) >= FRONT_MARGIN)]);
  const sovietLand = (h: HexId) => !headHex.has(h) && (dAx.get(h) ?? 999) - (dSov.get(h) ?? 999) >= FRONT_MARGIN;
  const onRail = (h: HexId) => map.neighbors(h).some((n) => map.side(h, n)?.railroad);
  const start = ctx.rules.supplySources(s, map, 'axis').filter((h) => !!map.hex(h) && onRail(h) && !cbOutsideArea(h, s) && !sovietLand(h));
  // 종점 헥스 자체는 언제나 독일 궤간이다 — 종점에서도 거꾸로(독일 쪽으로) 퍼진다. 작은 판에서는 종점으로 오는 선이 플레이 구역 밖을 지나
  //   보급원과 이어지지 않기도 하므로, 추축 쪽 땅에서 구역 밖으로 나가는 철도 헥스(edgeExit)도 '보급원과 같은 끝'으로 본다.
  // 철도로 이어진 구역 안 이웃. 지도 묶음이 겹치는 곳에서는 선이 쓰지 않는 지도의 헥스를 한두 칸 지나기도 하므로
  //   (예: EatG C8.34 > GB F16.01 > EatG C9.35), 구역 밖 헥스는 HOP칸까지 건너서 그 너머의 구역 안 헥스를 이웃으로 본다.
  const HOP = 2;
  const nbMemo = new Map<HexId, HexId[]>();
  const railNb = (h: HexId): HexId[] => {
    let r = nbMemo.get(h);
    if (r) return r;
    r = [];
    const walk = (from: HexId, depth: number, via: Set<HexId>) => {
      for (const n of map.neighbors(from)) {
        if (n === h || via.has(n) || !map.side(from, n)?.railroad) continue;
        if (!cbOutsideArea(n, s)) { if (!(depth === 0 && cut.has(`${h}>${n}`)) && !r!.includes(n)) r!.push(n); }
        else if (depth < HOP) { via.add(n); walk(n, depth + 1, via); }
      }
    };
    walk(h, 0, new Set());
    nbMemo.set(h, r);
    return r;
  };
  const seen = new Set<HexId>([...start, ...headHex]), q = [...seen];
  while (q.length) {
    const h = q.pop()!;
    for (const n of railNb(h)) {
      if (seen.has(n) || sovietLand(n)) continue;
      seen.add(n); q.push(n);
    }
  }
  // 막다른 가지 치기: 보급원·종점이 아니면서 이어진 곳이 하나 이하인 헥스를 되풀이해 지운다
  const edgeExit = (h: HexId) => (dAx.get(h) ?? 999) <= (dSov.get(h) ?? 999) && map.neighbors(h).some((n) => !!map.side(h, n)?.railroad && cbOutsideArea(n, s));
  const keep = new Set<HexId>([...start, ...headHex, ...[...seen].filter(edgeExit)]);
  const links = (h: HexId) => railNb(h).filter((n) => seen.has(n));
  // 가지치기는 '막혀서 끊긴 끝'에서만 시작한다 (종점의 소련 쪽·소련 쪽 땅·구역 가장자리에 막힌 끝).
  //   지도에서 원래 끝나는 지선(후방의 항구·마을로 가는 선)은 독일 궤간으로 남는다.
  const sovietSide = new Set<HexId>(heads.flatMap((h) => h.soviet));
  const leaves = [...seen].filter((h) => !keep.has(h) && links(h).length <= 1 && sovietSide.has(h));
  while (leaves.length) {
    const h = leaves.pop()!;
    if (!seen.has(h)) continue;
    const nb = links(h);
    seen.delete(h);
    for (const n of nb) if (!keep.has(n) && links(n).length <= 1) leaves.push(n);
  }
  // 어디에도 이어지지 않은 보급원은 뺀다 (가장자리의 소련 궤간 선 위 보급원)
  for (const h of start) if (!links(h).length && !heads.some((x) => x.hex === h)) seen.delete(h);
  memo.set(s, seen);
  return seen;
}

/**
 * 궤간을 상태에 고정한다 (이미 고정했으면 그대로). 시작 배치의 전선으로 한 번만 정해야 하므로 — 게임에 연결할 때는
 * 배치가 끝난 첫 순간에 불러야 한다 (그 뒤로 유닛이 움직여도 궤간은 따라 바뀌지 않는다).
 */
export function fixGauge(s: GameState, ctx: { map: MapData; rules: GameRules }): boolean {
  const cb = cbPeek(s);
  if (!cb?.railheads?.length) return false;
  if (cb.gaugeGe) return true;
  const ge = cbGermanGauge(s, ctx)!;
  cbMarkers(s).gaugeGe = [...ge];
  return true;
}

/** 1.12f 드네프르 다리: 1941년 11월 1일 전에는 독일 종점이 이 헥스로 넘어가지 못한다 */
const DNEPR_BRIDGES: readonly HexId[] = ['EatG A14.02', 'EatG B12.27'];
/** 13.3g D: 한 이동 페이즈에 전환할 수 있는 헥스 수 */
const CONVERT_MAX = 4;
const doneKey = (s: GameState): string => `${s.pos.turn}:${s.pos.playerTurn}:${s.pos.stepIndex}`;

/**
 * 13.3f·g 철도 공병이 이 헥스의 궤간을 바꿀 수 없는 이유 (바꿀 수 있으면 null, 이미 자기 궤간이면 'same').
 * 이동 페이즈인지는 부르는 쪽이 본다 (전환은 이동 페이즈에만 — 13.3g D).
 */
export function gaugeConvertProblem(s: GameState, ctx: { map: MapData; rules: GameRules }, u: Unit, hex: HexId): string | null {
  const { map } = ctx;
  const ge = cbGermanGauge(s, ctx);
  if (!ge) return '이 시나리오는 궤간을 따지지 않습니다';
  if (!u.railRepair) return '철도 공병만 궤간을 바꿉니다 (13.3g)';
  if (!map.hex(hex) || !map.neighbors(hex).some((n) => map.side(hex, n)?.railroad)) return '철도 헥스가 아닙니다';
  if (cbOutsideArea(hex, s)) return '플레이 구역 밖입니다';
  if (ge.has(hex) === (u.side === 'axis')) return 'same';
  if (u.orientation !== 'combat' || (u.mode !== null && u.mode !== 'dg')) return '전투 모드(또는 전투 쪽 DG)여야 합니다 (13.3g D)';
  if (enemyZoc(s, map, u.side).has(hex)) return '적 ZOC 안의 철도는 바꿀 수 없습니다 (13.3f A)';
  const d = cbPeek(s)?.gaugeDone;
  const done = d && d.key === doneKey(s) ? d.n[u.id] ?? 0 : 0;
  const max = Math.min(CONVERT_MAX, face(u).ma);
  if (done >= max) return `이번 이동 페이즈에 이미 ${max}헥스를 바꿨습니다 (13.3g D)`;
  if (u.side === 'axis' && DNEPR_BRIDGES.includes(hex)) {
    const dt = cbDate(s.pos.turn);
    if (dt && (dt[0] < 1941 || (dt[0] === 1941 && dt[1] < 11))) return '드네프르 다리는 1941년 11월 1일부터 넘을 수 있습니다 (1.12f)';
  }
  return null;
}

/** 13.3f B 철도 공병이 들어간 헥스의 궤간을 바꾼다 (독일 = 독일 궤간으로, 소련 = 소련 궤간으로). 바꿨으면 true */
export function convertGauge(s: GameState, ctx: { map: MapData; rules: GameRules }, u: Unit, hex: HexId): boolean {
  if (gaugeConvertProblem(s, ctx, u, hex) !== null) return false;
  fixGauge(s, ctx);
  const cb = cbMarkers(s);
  const set = new Set<HexId>(cb.gaugeGe);
  if (u.side === 'axis') set.add(hex); else set.delete(hex);
  cb.gaugeGe = [...set];
  if (cb.gaugeDone?.key !== doneKey(s)) cb.gaugeDone = { key: doneKey(s), n: {} };
  cb.gaugeDone.n[u.id] = (cb.gaugeDone.n[u.id] ?? 0) + 1;
  (cb.gaugeDone.hexes ??= []).push(hex);
  memo.delete(s);
  return true;
}

// ── 게임에 연결 (엔진 훅: onGameStart·railHexUsable·afterMove) ──

/** 새 게임 화면의 선택 규칙 id (기본 켜짐 — 끄면 궤간을 따지지 않는다) */
export const GAUGE_OPTION = '1.12b';
const railHexCache = new WeakMap<MapData, Set<HexId>>();
function railHexes(map: MapData): Set<HexId> {
  let r = railHexCache.get(map);
  if (!r) {
    r = new Set<HexId>();
    for (const h of map.hexes.values()) if (map.neighbors(h.id).some((n) => map.side(h.id, n)?.railroad)) r.add(h.id);
    railHexCache.set(map, r);
  }
  return r;
}

/** 게임이 시작되는 순간: 시작 배치의 전선으로 독일 궤간을 고정한다 */
export function gaugeOnStart(s: GameState, ctx: { map: MapData; rules: GameRules }): string[] {
  if (s.optionals && !s.optionals.includes(GAUGE_OPTION)) return []; // 새 게임 화면에서 끈 판
  if (!fixGauge(s, ctx)) return [];
  syncRailheadMarkers(s, ctx);
  const cb = cbPeek(s)!;
  return [
    `1.12b 궤간: 독일 궤간 철도 ${cb.gaugeGe!.length}헥스 (시작 종점 ${cb.railheads!.length}곳)`,
    '철도 수송과 철도 보급선은 자기 궤간의 철도에서만 (13.3f)',
    '철도 공병이 이동 페이즈에 걸어 들어간 철도 헥스는 자기 궤간으로 바뀜 — 전투 모드, 적 ZOC 밖, 페이즈당 4헥스',
  ];
}

const fixedMemo = new WeakMap<HexId[], Set<HexId>>();
/**
 * 13.3f 그 진영이 이 철도 헥스를 쓸 수 있는가 (자기 궤간만). 궤간이 고정되지 않은 판(종점 기록 없음·옛 저장)은 모두 쓸 수 있다.
 * 철도가 아닌 헥스·플레이 구역 밖은 궤간과 상관없다. 이번 페이즈에 바꾼 헥스는 이번 페이즈의 철도 이동에 못 쓴다 (13.3g A).
 */
export function gaugeUsable(s: GameState, side: 'axis' | 'allied', hex: HexId, use?: 'trace' | 'cargo'): boolean {
  const cb = cbPeek(s);
  const list = cb?.gaugeGe;
  const map = cbMap();
  if (!list || !map || !railHexes(map).has(hex) || cbOutsideArea(hex, s)) return true;
  let ge = fixedMemo.get(list);
  if (!ge) { ge = new Set(list); fixedMemo.set(list, ge); }
  if (ge.has(hex) !== (side === 'axis')) return side === 'axis' && use === 'trace' && axisSovietGaugeTrace(s, map, hex); // 1.12c
  const d = cb.gaugeDone;
  return !(d && d.key === doneKey(s) && d.hexes?.includes(hex));
}

/** 1.12c의 특례 구역: Case Blue 지도에서 돈 강 남쪽·케르치 해협 동쪽.
 *  근사: G·H·J·K 지도 전부(G의 맨 위 — 타간로크 만 북쪽 기슭과 로스토프 — 는 빼고)와 F 지도의 타만 쪽(55열부터) */
export function cbSpecialTraceArea(hex: HexId): boolean {
  const m = /^CB ([FGHJK])(\d+)\.(\d+)$/.exec(hex);
  if (!m) return false;
  const col = Number(m[2]), row = Number(m[3]);
  if (m[1] === 'F') return col >= 55;
  if (m[1] === 'G') return row <= 32 || (row === 33 && col > 31);
  return true;
}
const AUG_1942 = 19420801, TRACE_REACH = 10;
const nearAxisMemo = new WeakMap<GameState, Set<HexId>>();
/**
 * 1.12c: 1942년 8월 1일 뒤에 시작하는 시나리오의 추축은 특례 구역에서 소련 궤간 철도를 보급선 추적에(철도 수송량은 아님) 쓸 수 있다 —
 * 그 헥스가 공격 가능한 추축 유닛에서 10헥스 안일 때. (가정: 8월 1일에 시작하는 판도 '뒤'로 본다)
 */
function axisSovietGaugeTrace(s: GameState, map: MapData, hex: HexId): boolean {
  if (!cbSpecialTraceArea(hex)) return false;
  const d = cbDate(s.scenario?.startTurn ?? s.pos.turn);
  if (!d || d[0] * 10000 + d[1] * 100 + d[2] < AUG_1942) return false;
  let near = nearAxisMemo.get(s);
  if (!near) {
    near = new Set<HexId>();
    let layer: HexId[] = [];
    for (const u of s.units) if (u.side === 'axis' && !u.dead && u.hex && map.hex(u.hex) && canAttack(u) && !near.has(u.hex)) { near.add(u.hex); layer.push(u.hex); }
    for (let k = 1; k <= TRACE_REACH && layer.length; k++) {
      const next: HexId[] = [];
      for (const h of layer) for (const n of map.neighbors(h)) if (!near.has(n)) { near.add(n); next.push(n); }
      layer = next;
    }
    nearAxisMemo.set(s, near);
  }
  return near.has(hex);
}

/** 13.3f B 이동 페이즈의 지상 이동 뒤: 철도 공병이 지나간(들어간) 철도 헥스를 자기 궤간으로 바꾼다 */
export function gaugeAfterMove(s: GameState, ctx: { map: MapData; rules: GameRules }, m: { unitIds: string[]; path: HexId[]; kind: 'ground' | 'rail'; phase: string | null }): string[] {
  if (m.phase !== 'movement' || m.kind !== 'ground' || !cbPeek(s)?.gaugeGe) return [];
  const out: string[] = [];
  for (const id of m.unitIds) {
    const u = s.units.find((x) => x.id === id);
    if (!u?.railRepair || u.dead) continue;
    const done: HexId[] = [];
    for (const h of m.path.slice(1)) if (convertGauge(s, ctx, u, h)) done.push(h);
    if (done.length) out.push(`${u.name}: 철도 ${done.length}헥스를 ${u.side === 'axis' ? '독일' : '소련'} 궤간으로 바꿈 (${done.join(', ')}) — 13.3f`);
  }
  if (out.length) syncRailheadMarkers(s, ctx);
  return out;
}

const marksMemo = new WeakMap<HexId[], { edges: Array<[HexId, HexId]>; hexes: HexId[]; label: string }>();
/**
 * 지도 표시용 (엔진의 railMarks 훅 모양): 궤간 경계 헥스변(독일 궤간 헥스 ↔ 소련 궤간 헥스 사이의 철도 헥스변)과
 * 종점 헥스(경계에 닿은 독일 궤간 헥스). 궤간이 고정되지 않은 판은 null. 상태에 저장된 값으로만 만든다 (그릴 때마다 불려도 가볍게).
 */
export function gaugeMarks(s: GameState, ctx: { map: MapData }): { edges: Array<[HexId, HexId]>; hexes: HexId[]; label: string } | null {
  const list = cbPeek(s)?.gaugeGe;
  if (!list) return null;
  const hit = marksMemo.get(list);
  if (hit) return hit;
  const { map } = ctx;
  const ge = new Set(list);
  const edges: Array<[HexId, HexId]> = [], hexes: HexId[] = [];
  for (const h of list) {
    let head = false;
    for (const n of map.neighbors(h)) {
      if (ge.has(n) || !map.side(h, n)?.railroad || cbOutsideArea(n, s)) continue;
      edges.push([h, n]); head = true;
    }
    if (head) hexes.push(h);
  }
  const out = { edges, hexes, label: '궤간 경계 (1.12b) — 표지가 있는 쪽이 독일 궤간' };
  marksMemo.set(list, out);
  return out;
}

/** 지도 위 종점 카운터의 이름표·그림 */
const RAILHEAD_LABEL = '철도 종점', RAILHEAD_IMAGE = 'Railhead_khaki.png';
/** 종점 카운터(GameState.mapMarkers)를 지금의 궤간 경계에 맞춘다 — 고정할 때와 철도 공병이 궤간을 바꾼 뒤 */
export function syncRailheadMarkers(s: GameState, ctx: { map: MapData }): void {
  const marks = gaugeMarks(s, ctx);
  const { map } = ctx;
  const ge = new Set(cbPeek(s)?.gaugeGe ?? []);
  // 방향 그림: 독일 궤간으로 이어진 쪽은 선(Line), 소련 궤간 쪽은 머리(Head) — 모듈의 종점 카운터와 같은 겹침. 이웃은 짝수 시 방향(12·2·4·6·8·10)
  const overlaysOf = (hex: HexId): string[] => {
    const out: string[] = [];
    for (const n of map.neighbors(hex)) {
      if (!map.side(hex, n)?.railroad || cbOutsideArea(n, s)) continue;
      const c = clockOf(map, hex, n);
      if (c === null) continue;
      const hour = ((Math.round(c / 2) * 2 + 11) % 12) + 1; // 0 → 12
      out.push(`Railhead_Vertical_${hour}_00_${ge.has(n) ? 'Line' : 'Head'}.png`);
    }
    return out.sort((a, b) => Number(a.endsWith('Head.png')) - Number(b.endsWith('Head.png'))); // 선 먼저, 머리를 위에
  };
  setCbMapMarkers(s, RAILHEAD_LABEL, (marks?.hexes ?? []).map((hex) => ({ hex, image: RAILHEAD_IMAGE, overlays: overlaysOf(hex), side: 'axis' as const, label: RAILHEAD_LABEL })));
}
