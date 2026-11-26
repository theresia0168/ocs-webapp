// Case Blue + GBII 3.5a Guards Infantry Exchanges — 근위 교환.
//   도착표의 'Guards Exchange'로 오는 근위 유닛은 증원처럼 그냥 들어오지 않는다. 소련은 (그 턴이나 나중) 증원 페이즈에
//   지도 위의 같은 종류·근위가 아닌 유닛 하나를 골라 그 자리에서 근위 유닛과 바꾼다 — 바꿀 유닛의 AR은 근위 유닛보다 2까지만 낮아도 된다.
//   뺀 유닛은 데드 파일로 (다음 소련 턴부터 재건 가능). 근위 유닛은 뺀 유닛의 스텝 손실·내부 비축·보급 끊김·DG를 그대로 물려받는다
//   (스텝 수가 달라도 잃은 스텝 하나는 그대로 하나).
// 어떤 유닛이 교환으로 오는지는 도착표에서 뽑은 목록(guardsExchangeData.ts — tools/cbgb2/parse_guards_exchange.py)으로 안다.
// 전에는 이 유닛들이 보통 증원처럼 공짜로 들어왔다.
// 가정: '같은 종류'는 이름으로 본다 — 소총 사단(RD)끼리, 보병 여단(Inf Bde)끼리, 전차 여단(Tk Bde)끼리.
//   버튼은 풀에서 가장 먼저 온 근위 유닛과 이 헥스의 가장 약한 적격 유닛(AR 낮은 것, 스텝을 많이 잃은 것)을 짝짓는다 —
//   다른 근위 유닛을 쓰려면 '다음 근위 유닛' 버튼으로 차례를 넘긴다.
// 4.7c: 모스크바 함락 중에는 AR 4 근위 유닛으로는 바꿀 수 없다 (풀에 남는다).
// 아직 안 넣은 것: 공수 군단(여단 셋)을 근위 사단으로 바꾸는 예외. 3.5b 근위 군단 교환은 guardsCorps.ts.

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Side, Unit } from '../../engine/units';
import { moscowFallen } from './control';
import { GUARDS_EXCHANGE_UNITS } from './guardsExchangeData';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

const EXCHANGE = new Set(GUARDS_EXCHANGE_UNITS);
const isGuards = (u: Unit): boolean => /(^|[ .])Gd /.test(u.name);
/** 교환의 '종류': 소총 사단·보병 여단·전차 여단 */
function kindOf(name: string): 'rd' | 'infBde' | 'tkBde' | null {
  if (/(^| )RD( |\(|$)/.test(name)) return 'rd';
  if (/(^| )Inf Bde( |\(|$)/.test(name)) return 'infBde';
  if (/(^| )(Tk|Tank) Bde( |\(|$)/.test(name)) return 'tkBde';
  return null;
}

/** 교환을 기다리는 근위 유닛 (온 차례대로) */
export function guardsPool(s: GameState): Unit[] {
  const ids = cbPeek(s)?.guardsPool ?? [];
  return ids.map((id) => s.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
}

/** 이 헥스에서 이 근위 유닛과 바꿀 수 있는 유닛 (가장 약한 것부터) */
export function exchangeCandidates(s: GameState, hex: HexId, gd: Unit): Unit[] {
  const k = kindOf(gd.name);
  return s.units.filter((u) => u.side === 'allied' && !u.dead && u.hex === hex && !isGuards(u) && k !== null && kindOf(u.name) === k && u.ar >= gd.ar - 2)
    .sort((a, b) => a.ar - b.ar || b.stepsLost - a.stepsLost);
}

/** 이 헥스에서 할 수 있는 교환: [근위 유닛, 뺄 유닛] (없으면 null) */
export function exchangePair(s: GameState, hex: HexId): [Unit, Unit] | null {
  const fallen = moscowFallen(s); // 4.7c: 모스크바 함락 중에는 AR 4로의 근위 전환 불가
  for (const gd of guardsPool(s)) { if (fallen && gd.ar >= 4) continue; const c = exchangeCandidates(s, hex, gd)[0]; if (c) return [gd, c]; }
  return null;
}

const inPhase = (s: GameState): boolean => phasingSide(s.pos) === 'allied' && currentStep(s.pos).id === 'reinforcement';

/** 증원 페이즈 시작: 이번 턴까지 올 교환 근위 유닛을 도착 전에 빼서 교환 풀에 넣는다 */
function hold(s: GameState, side: Side): string[] {
  if (side !== 'allied') return [];
  const got: string[] = [];
  for (const u of s.units) {
    if (u.side !== 'allied' || u.arrivesTurn === undefined || u.arrivesTurn > s.pos.turn || !EXCHANGE.has(u.name)) continue;
    u.arrivesTurn = undefined; u.dead = true; u.hex = null; u.noRebuild = true; // 풀에 있는 동안은 데드 파일의 재건 대상이 아니다
    (cbMarkers(s).guardsPool ??= []).push(u.id);
    got.push(u.name.replace(/^Sv /, ''));
  }
  const n = guardsPool(s).length;
  if (got.length) logp(s, `3.5a 근위 교환: ${got.join(', ')} — 증원으로 들어오지 않고 교환 풀로 (풀 ${n}개)`);
  return got.length ? [`근위 교환 가능 (3.5a): ${got.join(', ')} — 같은 종류의 유닛이 있는 헥스를 골라 '근위 교환' (풀 ${n}개)`]
    : n ? [`근위 교환 풀에 ${n}개 남음 (3.5a) — 증원 페이즈에 헥스를 골라 '근위 교환'`] : [];
}

export const guardsExchangeFeature: CbFeature = {
  name: '3.5a 근위 교환',
  beforeArrivals: hold,
  hexActions(s, _map, hex) {
    if (!inPhase(s) || !guardsPool(s).length) return [];
    const p = exchangePair(s, hex);
    if (!p) return [];
    const [gd, old] = p;
    const out = [{ id: 'gd-exchange', label: `근위 교환: ${old.name.replace(/^Sv /, '')} → ${gd.name.replace(/^Sv /, '')}`, title: `이 헥스의 ${old.name}(AR ${old.ar})를 데드 파일로 보내고 ${gd.name}(AR ${gd.ar})를 그 자리에 놓는다 — 스텝 손실·내부 비축·보급 끊김·DG는 물려받음 (3.5a)` }];
    if (guardsPool(s).filter((g) => !(moscowFallen(s) && g.ar >= 4) && exchangeCandidates(s, hex, g).length).length > 1) out.push({ id: 'gd-exchange-next', label: '다음 근위 유닛', title: '이 헥스에서 쓸 수 있는 다른 근위 유닛으로 차례를 넘긴다 (풀의 순서만 바꿈)' });
    return out;
  },
  actions: {
    'gd-exchange'(s, _ctx, hex) {
      if (!inPhase(s)) throw new RuleError('근위 교환은 소련 증원 페이즈에 (3.5a)');
      const p = exchangePair(s, hex);
      if (!p) throw new RuleError('이 헥스에 근위 유닛과 바꿀 수 있는 유닛이 없음 — 같은 종류·근위가 아님·AR이 근위 유닛보다 2까지만 낮아야 함 (3.5a)');
      const [gd, old] = p;
      gd.dead = false; gd.noRebuild = undefined; gd.hex = hex; gd.phaseStartHex = hex;
      gd.stepsLost = Math.min(old.stepsLost, gd.steps - 1);
      gd.orientation = old.orientation; gd.mode = old.mode; gd.internal = old.internal; gd.outOfSupply = old.outOfSupply;
      old.dead = true; old.hex = null;
      const cb = cbMarkers(s);
      cb.guardsPool = (cb.guardsPool ?? []).filter((id) => id !== gd.id);
      logp(s, `소련 근위 교환 (3.5a): ${hex}의 ${old.name} → ${gd.name}. 뺀 유닛은 데드 파일로 — 다음 소련 턴부터 재건 가능 (풀 ${cb.guardsPool.length}개 남음)`);
    },
    'gd-exchange-next'(s, _ctx, hex) {
      const p = exchangePair(s, hex);
      if (!p) throw new RuleError('이 헥스에서 쓸 근위 유닛이 없음');
      const cb = cbMarkers(s);
      cb.guardsPool = [...(cb.guardsPool ?? []).filter((id) => id !== p[0].id), p[0].id];
    },
  },
};
