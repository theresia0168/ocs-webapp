// Case Blue + GBII 1.10 Tree Bark Soup, 1.11 Sausages (1.11a 2T 반입 굴림). 놓은 마커는 그 보급 페이즈 동안만 효과.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { logp, notify, RuleError } from '../../engine/game';
import { enemyZoc } from '../../engine/movement';
import { d6 } from '../../engine/rng';
import { currentStep, phasingSide } from '../../engine/sequence';
import { planSupplyPhase } from '../../engine/supply';
import { cbMarkers, cbPeek, setCbMapMarkers } from './state';
import type { CbFeature, HexAction } from './feature';

/** 지금 보급 페이즈에 살아 있는 마커 */
function activeMarkers(s: GameState, kind: 'soup' | 'sausage', side: Side): HexId[] {
  const cb = cbPeek(s);
  if (!cb || currentStep(s.pos).id !== 'supply') return [];
  return cb.placed.filter((m) => m.kind === kind && m.side === side && m.turn === s.pos.turn && m.pt === s.pos.playerTurn).map((m) => m.hex);
}
const enemyCombatAt = (s: GameState, side: Side, hex: HexId) => s.units.some((u) => u.side !== side && u.hex === hex && !u.dead && u.kind !== 'transport' && u.kind !== 'extender');

/** 마커를 놓을 수 있는가. 문자열 = 못 놓는 이유 */
function markerProblem(s: GameState, map: MapData, kind: 'soup' | 'sausage', hex: HexId): string | null {
  const side = phasingSide(s.pos);
  const h = map.hex(hex);
  const cb = cbMarkers(s);
  if (!side || currentStep(s.pos).id !== 'supply') return '자기 보급 페이즈에만';
  if (!h) return '지도 헥스가 아님';
  if (kind === 'soup') {
    if (cb.soup[side] <= 0) return '가진 Tree Bark Soup 마커가 없음';
    if (!(h.zone ?? '').startsWith('GB')) return 'GBII 지도에서만 (1.10)';
    if (!h.terrains.includes('heavywoods')) return '울창한 숲 헥스에만 (1.10)';
    if (enemyCombatAt(s, side, hex) || h.neighbors.some((n) => enemyCombatAt(s, side, n))) return '적 전투 유닛이 있거나 인접한 헥스에는 못 놓음 (1.10)';
  } else {
    if (side !== 'axis') return 'Sausage는 추축만 (1.11)';
    if (cb.sausages <= 0) return '남은 Sausage 마커가 없음';
    if (h.features.settlement !== 'majorCity' && h.features.settlement !== 'minorCity') return '대도시·소도시 헥스에만 (1.11)';
    if (enemyCombatAt(s, side, hex)) return '적이 있는 헥스';
  }
  if (cb.placed.some((m) => m.hex === hex && m.kind === kind && m.turn === s.pos.turn && m.pt === s.pos.playerTurn)) return '이미 이 헥스에 놓았음';
  return null;
}

/** Soup 마커에서 적 ZOC 없는 경로로 5헥스 안에 닿는 헥스 (상태마다 한 번만 계산) */
const soupReachCache = new WeakMap<GameState, Map<string, Set<HexId>>>();
function soupReach(s: GameState, map: MapData, side: Side): Set<HexId> {
  let per = soupReachCache.get(s);
  if (!per) soupReachCache.set(s, (per = new Map()));
  const key = `${side}:${s.pos.turn}:${s.pos.playerTurn}:${cbMarkers(s).placed.length}`;
  let out = per.get(key);
  if (out) return out;
  out = new Set<HexId>();
  const ezoc = enemyZoc(s, map, side);
  const enemyAt = new Set(s.units.filter((x) => x.side !== side && !x.dead && x.hex).map((x) => x.hex!));
  for (const start of activeMarkers(s, 'soup', side)) {
    // 유닛이 있는 끝 헥스는 적 ZOC여도 된다(포위된 유닛은 늘 적 옆). 지나가는 헥스는 적 ZOC·적 유닛이 없어야 하고 아군 유닛이 ZOC를 지우지 못한다 (1.10)
    let frontier: HexId[] = [start];
    const seen = new Set<HexId>([start]);
    out.add(start);
    for (let d = 0; d < 5; d++) {
      const next: HexId[] = [];
      for (const h of frontier) {
        if (h !== start && ezoc.has(h)) continue; // 적 ZOC 헥스에서는 더 뻗지 못한다
        for (const n of map.neighbors(h)) {
          if (seen.has(n) || enemyAt.has(n)) continue;
          seen.add(n); out.add(n); next.push(n);
        }
      }
      frontier = next;
    }
  }
  per.set(key, out);
  return out;
}

export const markersFeature: CbFeature = {
  name: '1.10 Tree Bark Soup · 1.11 Sausages',
  // 1.11 Sausage를 놓은 도시는 이번 보급 페이즈의 추축 보급원 (사령부가 여기서 끌어와 던질 수 있음)
  extraSupplySources: (s, _map, side) => activeMarkers(s, 'sausage', side),
  /** 1.10: Soup 마커에서 적 ZOC 없는 경로로 5헥스 안, 이동 모드면 MA가 도보(Leg), 전략 이동 모드 아님 */
  alwaysSupplied(s, map, u) {
  if (!u.hex || u.mode === 'strat' || u.faces.move.mobility !== 'leg') return false;
  if (!activeMarkers(s, 'soup', u.side).length) return false;
  return soupReach(s, map, u.side).has(u.hex);
  },
  hexActions(s, map, hex) {
    const side = phasingSide(s.pos);
  if (!side || currentStep(s.pos).id !== 'supply') return [];
  const cb = cbMarkers(s);
  const h = map.hex(hex);
    const out: HexAction[] = [];
  // 놓을 만한 헥스에서만 버튼을 보인다
  if (cb.soup[side] > 0 && h?.terrains.includes('heavywoods') && (h.zone ?? '').startsWith('GB')) {
    out.push({ id: 'soup', label: `Tree Bark Soup 놓기 (${cb.soup[side]}개)`, title: '5헥스 안의 도보(Leg) 아군이 이번 보급 페이즈에 보급선 있음. 쓴 마커는 상대에게 넘어감 (1.10)', disabled: markerProblem(s, map, 'soup', hex) ?? undefined });
  }
  // 1.11a: 이번 페이즈에 놓은 Sausage — 2T 이상을 포위망에 들였으면 굴려서 4–6이면 마커를 되돌려 받는다
  const here = cb.placed.find((m) => m.kind === 'sausage' && m.hex === hex && m.turn === s.pos.turn && m.pt === s.pos.playerTurn);
  if (side === 'axis' && here) {
    out.push({ id: 'sausage2t', label: '2T 반입 굴림 (1.11a)', title: '지난 추축 보급 페이즈 뒤로 2T 이상이 이 도시에서 도보 보급 수령 범위 안에 들어왔을 때만. 1–3 마커 제거, 4–6 마커를 되돌려 받음. 2T는 쓰지 않는다 (들어왔는지는 직접 확인)', disabled: here.rolled ? '이 마커는 이미 굴렸음' : undefined });
  }
  if (side === 'axis' && cb.sausages > 0 && (h?.features.settlement === 'majorCity' || h?.features.settlement === 'minorCity')) {
    out.push({ id: 'sausage', label: `Sausage 놓기 (${cb.sausages}개)`, title: '이 도시가 이번 보급 페이즈에 추축 보급원. 쓴 마커는 제거 — 2T를 반입했으면 놓은 뒤 2T 반입 굴림으로 되돌려 받을 수 있음 (1.11, 1.11a)', disabled: markerProblem(s, map, 'sausage', hex) ?? undefined });
  }
  return out;
  },
  actions: {
    sausage2t(s, _ctx, hex) {
    const cb = cbMarkers(s);
    const m = phasingSide(s.pos) === 'axis' && currentStep(s.pos).id === 'supply' ? cb.placed.find((x) => x.kind === 'sausage' && x.hex === hex && x.turn === s.pos.turn && x.pt === s.pos.playerTurn) : undefined;
    if (!m) throw new RuleError('이번 보급 페이즈에 Sausage를 놓은 헥스에서만 (1.11a)');
    if (m.rolled) throw new RuleError('이 마커는 이미 굴렸음');
    m.rolled = true;
    const r = d6(s.rng);
    if (r >= 4) cb.sausages++;
    const res = r >= 4 ? `마커를 되돌려 받음 (남은 ${cb.sausages}개)` : '마커 제거';
    logp(s, `추축: Sausage 2T 반입 굴림 (1.11a) ${hex}: ${r} → ${res}`);
    notify(s, 'Sausage 2T 반입 굴림 (1.11a)', [`${hex}: 주사위 ${r} → ${res}`, '이번 보급 페이즈의 보급 효과는 그대로'], 'roll');
    },
    soup: (s, ctx, hex) => place(s, ctx, 'soup', hex),
    sausage: (s, ctx, hex) => place(s, ctx, 'sausage', hex),
  },
};

function place(s: GameState, ctx: { map: MapData }, id: 'soup' | 'sausage', hex: HexId): void {
  const bad = markerProblem(s, ctx.map, id, hex);
  if (bad) throw new RuleError(bad);
  const side = phasingSide(s.pos)!;
  const cb = cbMarkers(s);
  cb.placed = cb.placed.filter((m) => m.turn === s.pos.turn && m.pt === s.pos.playerTurn); // 지난 페이즈의 마커는 치운다
  cb.placed.push({ kind: id, side, hex, turn: s.pos.turn, pt: s.pos.playerTurn });
  // 지도에 그릴 마커: 이번 플레이어 턴 동안만 보인다
  setCbMapMarkers(s, ['Soup', 'Sausage'], cb.placed.map((m) => ({
    hex: m.hex, side: m.side, turn: m.turn, playerTurn: m.pt, label: m.kind === 'soup' ? 'Soup' : 'Sausage',
    image: m.kind === 'sausage' ? 'GB2_10_22_S2-R07-C10B.png' : m.side === 'axis' ? 'Tree_Bark_Soup_Axis.png' : 'Tree_Bark_Soup_Sv.png',
  })));
  const who = side === 'axis' ? '추축' : '소련';
  if (id === 'soup') {
    cb.soup[side]--;
    cb.soup[side === 'axis' ? 'allied' : 'axis']++;
    logp(s, `${who}: Tree Bark Soup → ${hex} — 5헥스 안의 도보 유닛 보급 (1.10). 마커는 상대에게 넘어감`);
  } else {
    cb.sausages--;
    logp(s, `추축: Sausage → ${hex} — 이번 보급 페이즈의 보급원 (1.11). 마커 제거 (2T를 반입했다면 같은 헥스에서 '2T 반입 굴림' — 1.11a)`);
  }
  // 보급 페이즈 계획(보급 부족 후보)을 다시 계산
  s.supplyPlan = planSupplyPhase(s, ctx as never, side);
}
