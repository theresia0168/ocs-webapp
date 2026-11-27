// Case Blue + GBII 3.2 Seaborne Assaults — 소련의 해상 강습.
//   게임에 네 번, 한 턴에 한 번. 소련 이동 페이즈에 미리 계획하지 않고, 평소 해상 수송으로는 못 가는 해안(항구가 없거나 적 항구)에
//   유닛과 SP를 내린다. ALT 굴림 없이 자동 성공, 전투 유닛은 전투·이동 모드 그대로, SP는 항구가 없어도 그 헥스에 놓는다. 상륙 뒤 이동 없음.
//   a) 상륙 용량: 노보로시스크(J4.33)를 소련이 갖고 있으면 6 RE, 아니면 3 RE.
//   b) 상륙 헥스: Case Blue 지도 F·G·J의 비어 있는 해안 헥스. 흑해는 지도 F에서 xx.17보다 남쪽, 아조프해는 소련 전투 유닛이 있는
//      (얼지 않은) 케르치 해협 헥스에서 10헥스 안.
//   c) 짐은 수송 환산(4.7)으로 세고, 흑해의 어느 항구에서든 (한 번의 강습에 여러 항구에서) 실을 수 있다.
//   d) 쓰지 않은 용량은 남겨 두지 못한다 — 조금이라도 쓰면 네 번 가운데 한 번을 쓴 것. f) 해상 수송량을 쓰지 않는다.
// 쓰는 법 (헥스 정보 칸): 흑해 항구 헥스에서 실을 유닛·SP를 고르고 → 상륙할 해안 헥스에서 '해상 강습 상륙'.
//   같은 턴에 용량이 남아 있으면 다른 해안 헥스에 더 내릴 수 있다 (한 번의 강습).
// 해안 헥스 = 바다·호수 헥스와 닿아 있는 육지 헥스. 보탬(가정): 해안선이 헥스 안을 지나는 곳(육지 지형인데 물이 섞인 헥스)과 항구 헥스도 해안.
//   지도 F에서 17행 이북과 지도 G는 아조프해 쪽으로 보고 케르치 조건을 건다 (지도 F 북서쪽의 흑해 해안은 규칙상 어차피 금지).
//   케르치 해협 헥스는 지도의 줄무늬 헥스 여섯 (places.ts). 싣는 유닛은 이번 페이즈에 움직이지 않은 것.
//   케르치 해협이 얼면(ports.ts kerchFrozen) 아조프해 쪽과 해협 헥스에는 내릴 수 없다 (3.2 b·g).
// 아직 안 넣은 것: 적이 가진 항구 헥스의 판정 세부.

import type { GameState } from '../../engine/game';
import { dumpsAt, logp, RuleError } from '../../engine/game';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentStep, phasingSide } from '../../engine/sequence';
import { transportEquivalent, type Unit } from '../../engine/units';
import { holder } from './control';
import { cbPortAt, KERCH_STRAIT_SIDES, NOVOROSSIYSK } from './places';
import { cbWeatherParse } from './weather';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const SEABORNE_MAX = 4;
const waterOf = (map: MapData, hex: HexId): number => Number((map.hex(hex)?.features as { water?: number } | undefined)?.water ?? 0);
/** 헥스 전체가 물인 헥스 (바다·호수) */
const wet = (map: MapData, hex: HexId): boolean => { const h = map.hex(hex); return !!h && (h.terrains.includes('sea') || h.terrains.includes('lake')); };
/**
 * 해안 헥스인가: 바다·호수 헥스와 닿아 있는 육지 헥스.
 * 지도 데이터의 바다·호수는 헥스 전체가 물인 곳만이라, 해안선이 헥스 안을 지나는 곳(육지 지형인데 물이 섞인 헥스)과 항구 헥스도 해안으로 친다 —
 * 그러지 않으면 노보로시스크·세바스토폴처럼 온전한 바다 헥스와는 한 칸 떨어진 항구가 빠진다.
 */
export function isCoast(map: MapData, hex: HexId): boolean {
  if (!map.hex(hex) || wet(map, hex)) return false;
  return map.neighbors(hex).some((n) => wet(map, n)) || waterOf(map, hex) >= 0.05 || !!cbPortAt(hex);
}

const st = (s: GameState) => cbPeek(s)?.seaborne;
export const seaborneLeft = (s: GameState): number => SEABORNE_MAX - (st(s)?.used ?? 0);
/** 이번 강습의 상륙 용량 (RE) */
export const seaborneCap = (s: GameState): number => (NOVOROSSIYSK.every((h) => holder(s, h) === 'allied') ? 6 : 3);
const usedRe = (s: GameState): number => (st(s)?.turn === s.pos.turn ? st(s)!.re : 0);
/** 지금 실어 둔 짐 (유닛과 항구별 SP 토큰) */
export function seaborneCargo(s: GameState): { units: Unit[]; tokens: Record<HexId, number>; re: number } {
  const c = st(s)?.loadTurn === s.pos.turn ? st(s) : undefined; // 실어 둔 짐은 그 턴에만
  const units = (c?.loaded ?? []).map((id) => s.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && !u.dead && !!u.hex);
  const tokens = c?.tokens ?? {};
  const re = units.reduce((a, u) => a + transportEquivalent(u), 0) + Object.values(tokens).reduce((a, n) => a + n, 0) / 4;
  return { units, tokens, re };
}

const inPhase = (s: GameState): boolean => phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'mv.move';
/** 소련이 쓸 수 있는 흑해 항구 헥스인가 (짐을 싣는 곳) */
const loadPort = (s: GameState, hex: HexId): boolean => { const p = cbPortAt(hex); return !!p && (p.sea === 'blackF' || p.sea === 'blackJ') && holder(s, hex) === 'allied'; };
const loadable = (s: GameState, hex: HexId): Unit[] => s.units.filter((u) => u.side === 'allied' && !u.dead && u.hex === hex && u.kind !== 'hq' && !u.moved && u.mpSpent === 0);

/** 이 헥스에 지금 상륙하지 못하는 이유 (null = 가능) */
export function seaborneLandProblem(s: GameState, map: MapData, hex: HexId): string | null {
  if (!cbPeek(s)?.seaborne) return '이 판에는 해상 강습이 없음 (3.2)';
  if (!inPhase(s)) return '해상 강습은 소련 이동 페이즈에 (3.2)';
  const c = st(s)!;
  if (c.turn !== s.pos.turn && seaborneLeft(s) < 1) return `해상 강습은 게임에 ${SEABORNE_MAX}번까지 (3.2)`;
  const m = /^CB ([FGJ])(\d+)\.(\d+)$/.exec(hex);
  if (!m) return 'Case Blue 지도 F·G·J의 해안 헥스에만 (3.2 b)';
  if (!isCoast(map, hex)) return '해안 헥스에만 (3.2 b)';
  if (s.units.some((u) => !u.dead && u.hex === hex)) return '비어 있는 헥스에만 (3.2 b)';
  if (cbPortAt(hex) && holder(s, hex) === 'allied') return '소련이 가진 항구는 평소 해상 수송으로 — 해상 강습은 항구가 없거나 적이 가진 항구에 (3.2)';
  const azov = m[1] === 'G' || (m[1] === 'F' && Number(m[3]) >= 17);
  const frozen = cbWeatherParse(s.weather)?.south === 5; // 케르치 해협 결빙 (가정: 남부 강한 결빙)
  if (frozen && (azov || KERCH_STRAIT_SIDES.includes(hex))) return '케르치 해협이 얼어 있어 아조프해 쪽과 해협 헥스에는 상륙할 수 없음 (3.2 b·g)';
  if (azov && !KERCH_STRAIT_SIDES.some((k) => hexDistance(k, hex) <= 10 && s.units.some((u) => u.side === 'allied' && !u.dead && u.hex === k && u.kind === 'combat')))
    return m[1] === 'F' ? '지도 F의 흑해 해안은 xx.17보다 남쪽만, 아조프해 쪽은 소련 전투 유닛이 있는 케르치 해협 헥스에서 10헥스 안만 (3.2 b)' : '아조프해 쪽은 소련 전투 유닛이 있는 케르치 해협 헥스에서 10헥스 안만 (3.2 b)';
  const cargo = seaborneCargo(s);
  if (!cargo.units.length && !Object.keys(cargo.tokens).length) return '실어 둔 짐이 없음 — 먼저 흑해 항구 헥스에서 유닛이나 SP를 싣기';
  if (usedRe(s) + cargo.re > seaborneCap(s) + 1e-9) return `상륙 용량 ${seaborneCap(s)} RE 초과 — 이번 강습에 ${usedRe(s)} RE 씀, 짐 ${cargo.re} RE (3.2 a)`;
  for (const u of cargo.units) if (!loadPort(s, u.hex!) || u.moved || u.mpSpent > 0) return `${u.name}: 소련이 가진 흑해 항구에 있고 이번 페이즈에 움직이지 않았어야 함 (3.2 c)`;
  for (const [h, n] of Object.entries(cargo.tokens)) if (dumpsAt(s, h, 'allied').filter((d) => !d.onUnitId).reduce((a, d) => a + d.tokens, 0) < n) return `${h}: 실을 보급이 모자람`;
  return null;
}

const ensure = (s: GameState) => { const c = cbMarkers(s).seaborne!; if (c.loadTurn !== s.pos.turn) { c.loadTurn = s.pos.turn; c.loaded = []; c.tokens = {}; } return c; };

export const seaborneFeature: CbFeature = {
  name: '3.2 해상 강습',
  hexActions(s, map, hex) {
    if (!cbPeek(s)?.seaborne || !inPhase(s)) return [];
    const c = st(s)!;
    if (c.turn !== s.pos.turn && seaborneLeft(s) < 1) return [];
    const cargo = seaborneCargo(s);
    const cur = { loaded: cargo.units.map((u) => u.id), tokens: cargo.tokens };
    const out: Array<{ id: string; label: string; title?: string; disabled?: string }> = [];
    if (loadPort(s, hex)) {
      loadable(s, hex).slice(0, 12).forEach((u, i) => out.push({ id: `seaborne-load:${i}`, label: `해상 강습: ${cur.loaded.includes(u.id) ? '내리기' : '싣기'} — ${u.name.replace(/^Sv /, '')} (${transportEquivalent(u)} RE)`, title: '이 유닛을 해상 강습의 짐에 넣거나 뺀다 (3.2 c)' }));
      if (dumpsAt(s, hex, 'allied').some((d) => !d.onUnitId && d.tokens > 0)) out.push({ id: 'seaborne-sp', label: `해상 강습: 보급 1 SP 싣기 (실은 것 ${(cur.tokens[hex] ?? 0) / 4} SP)`, title: '이 항구의 보급 1 SP를 짐에 넣는다 — 상륙 헥스에 그대로 놓인다 (3.2)' });
    }
    if (cur.loaded.length || Object.keys(cur.tokens).length) out.push({ id: 'seaborne-clear', label: `해상 강습: 짐 비우기 (${cargo.re} RE)`, title: '실어 둔 유닛·보급을 모두 내려놓는다 (아직 아무 일도 일어나지 않았음)' });
    const bad = seaborneLandProblem(s, map, hex);
    if (!bad || (/용량|보급이 모자람|움직이지 않았어야/.test(bad) && isCoast(map, hex))) out.push({ id: 'seaborne-land', label: `해상 강습 상륙 (${cargo.re} RE / 남은 용량 ${seaborneCap(s) - usedRe(s)} RE, 남은 강습 ${seaborneLeft(s)})`, title: '실어 둔 유닛·보급을 이 해안 헥스에 내린다 — 자동 성공, 상륙 뒤 이동 없음, 해상 수송량을 쓰지 않음 (3.2)', disabled: bad ?? undefined });
    return out;
  },
  actions: {
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`seaborne-load:${i}`, (s: GameState, _ctx: unknown, hex: HexId) => {
      if (!inPhase(s) || !loadPort(s, hex)) throw new RuleError('소련 이동 페이즈에, 소련이 가진 흑해 항구에서만 싣는다 (3.2 c)');
      const u = loadable(s, hex)[i];
      if (!u) throw new RuleError('실을 유닛이 없음');
      const c = ensure(s);
      c.loaded = c.loaded.includes(u.id) ? c.loaded.filter((x) => x !== u.id) : [...c.loaded, u.id];
    }])),
    'seaborne-sp'(s, _ctx, hex) {
      if (!inPhase(s) || !loadPort(s, hex)) throw new RuleError('소련 이동 페이즈에, 소련이 가진 흑해 항구에서만 싣는다 (3.2 c)');
      const c = ensure(s);
      const have = dumpsAt(s, hex, 'allied').filter((d) => !d.onUnitId).reduce((a, d) => a + d.tokens, 0);
      if ((c.tokens[hex] ?? 0) + 4 > have) throw new RuleError('이 항구에 실을 보급이 더 없음');
      c.tokens[hex] = (c.tokens[hex] ?? 0) + 4;
    },
    'seaborne-clear'(s) { const c = ensure(s); c.loaded = []; c.tokens = {}; },
    'seaborne-land'(s, ctx, hex) {
      const bad = seaborneLandProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      const c = cbMarkers(s).seaborne!;
      const cargo = seaborneCargo(s);
      if (c.turn !== s.pos.turn) { c.turn = s.pos.turn; c.re = 0; c.used += 1; }
      c.re += cargo.re;
      let total = 0;
      for (const [h, n] of Object.entries(cargo.tokens)) {
        let need = n;
        for (const d of dumpsAt(s, h, 'allied').filter((x) => !x.onUnitId)) { const t = Math.min(d.tokens, need); d.tokens -= t; need -= t; if (!need) break; }
        total += n;
      }
      s.dumps = s.dumps.filter((d) => d.tokens > 0 || d.unlimited);
      if (total) s.dumps.push({ id: `D${s.nextId++}`, side: 'allied', hex, tokens: total, movedBy: 'sea' });
      for (const u of cargo.units) { u.hex = hex; u.phaseStartHex = hex; u.moved = true; u.transportUsed = 'sea'; }
      c.loaded = []; c.tokens = {};
      logp(s, `소련 해상 강습 (3.2): ${[...cargo.units.map((u) => u.name), total ? `보급 ${total / 4} SP` : ''].filter(Boolean).join(', ')} → ${hex} (${cargo.re} RE, 이번 강습 ${c.re}/${seaborneCap(s)} RE) — 남은 강습 ${seaborneLeft(s)}번`);
    },
  },
};
