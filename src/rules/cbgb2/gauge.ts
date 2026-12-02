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
import { cbOutsideArea } from './area';
import { cbPeek } from './state';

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
  const { map } = ctx;
  const cut = new Set<string>();
  for (const h of heads) for (const n of h.soviet) { cut.add(`${h.hex}>${n}`); cut.add(`${n}>${h.hex}`); }
  // 전선: 소련 유닛이 추축 유닛보다 FRONT_MARGIN헥스 이상 더 가까운 곳은 소련 쪽 땅 — 그곳의 철도는 독일 궤간이 아니다 (종점 헥스만 예외).
  //   마커가 없는 선이 고리 모양으로 이어진 1942년 이후 판에서, 가지치기로 걸러지지 않는 누수를 막는다.
  const headHex = new Set<HexId>(heads.map((h) => h.hex).filter((h) => !cbOutsideArea(h, s))); // 플레이 구역 밖의 종점은 버린다
  const distTo = (side: 'axis' | 'allied'): Map<HexId, number> => {
    const d = new Map<HexId, number>();
    let layer: HexId[] = [];
    for (const u of s.units) if (u.side === side && !u.dead && u.hex && map.hex(u.hex) && !d.has(u.hex)) { d.set(u.hex, 0); layer.push(u.hex); }
    for (let k = 1; layer.length; k++) {
      const next: HexId[] = [];
      for (const h of layer) for (const n of map.neighbors(h)) if (!d.has(n)) { d.set(n, k); next.push(n); }
      layer = next;
    }
    return d;
  };
  const dSov = distTo('allied'), dAx = distTo('axis');
  const sovietLand = (h: HexId) => !headHex.has(h) && (dAx.get(h) ?? 999) - (dSov.get(h) ?? 999) >= FRONT_MARGIN;
  const onRail = (h: HexId) => map.neighbors(h).some((n) => map.side(h, n)?.railroad);
  const start = ctx.rules.supplySources(s, map, 'axis').filter((h) => !!map.hex(h) && onRail(h) && !cbOutsideArea(h, s) && !sovietLand(h));
  // 종점 헥스 자체는 언제나 독일 궤간이다 — 종점에서도 거꾸로(독일 쪽으로) 퍼진다. 작은 판에서는 종점으로 오는 선이 플레이 구역 밖을 지나
  //   보급원과 이어지지 않기도 하므로, 추축 쪽 땅에서 구역 밖으로 나가는 철도 헥스(edgeExit)도 '보급원과 같은 끝'으로 본다.
  const seen = new Set<HexId>([...start, ...headHex]), q = [...seen];
  while (q.length) {
    const h = q.pop()!;
    for (const n of map.neighbors(h)) {
      if (seen.has(n) || !map.side(h, n)?.railroad || cut.has(`${h}>${n}`) || cbOutsideArea(n, s) || sovietLand(n)) continue;
      seen.add(n); q.push(n);
    }
  }
  // 막다른 가지 치기: 보급원·종점이 아니면서 이어진 곳이 하나 이하인 헥스를 되풀이해 지운다
  const edgeExit = (h: HexId) => (dAx.get(h) ?? 999) <= (dSov.get(h) ?? 999) && map.neighbors(h).some((n) => !!map.side(h, n)?.railroad && cbOutsideArea(n, s));
  const keep = new Set<HexId>([...start, ...headHex, ...[...seen].filter(edgeExit)]);
  const links = (h: HexId) => map.neighbors(h).filter((n) => seen.has(n) && !!map.side(h, n)?.railroad && !cut.has(`${h}>${n}`));
  const leaves = [...seen].filter((h) => !keep.has(h) && links(h).length <= 1);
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
