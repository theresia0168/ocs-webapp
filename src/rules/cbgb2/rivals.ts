// Case Blue + GBII 2.6b Hungarians vs. Rumanians.
//   헝가리와 루마니아 유닛(지상·항공)은 결코 (1) 함께 쌓이거나 (2) 같은 헥스를 공격하거나 (3) 같은 항공 기지를 쓰거나 같은 임무를 날 수 없다.
//   어기면(실수로라도) 두 나라의 유닛을 모두 영구 제거한다.
// 여기서는 어기지 못하게 막는 쪽으로 구현한다 — 규칙의 벌(두 나라 전부 제거)은 자동으로 집행하지 않는다:
//   - 같은 헥스 공격·같은 임무·상대 나라 항공기가 있는 기지로의 기지 이동은 거부한다.
//   - 지상 이동으로 상대 나라의 지상 유닛·항공기가 있는 헥스에 들어가지 못한다 (rivalsForbidden — 엔진 훅 unitForbiddenHex).
//     가정: 지나가기만 하는 것도 막는다 — 엔진의 이동 계산에 '지나갈 수만 있는 헥스'가 없고, 규칙도 '실수로라도'라고 한다.
//   - 후퇴·수송 같은 다른 경로로 생긴 쌓임과 기지 공유는 단계가 바뀔 때 찾아서 경고한다 (한 턴에 같은 자리는 한 번).

import type { GameRules, GameState } from '../../engine/game';
import { logp, notify, RuleError } from '../../engine/game';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

const HU = 'Hungarian', RU = 'Rumanian';
const both = (nats: Iterable<string | undefined>): boolean => { const s = new Set(nats); return s.has(HU) && s.has(RU); };
const PENALTY = '헝가리·루마니아 유닛은 함께할 수 없음 (2.6b) — 어기면 두 나라 유닛을 모두 영구 제거해야 함';

/** 같은 헥스를 함께 공격할 수 없다 — 전투 선언을 거부한다 (엔진의 onCombatDeclared에서) */
export const rivalsOnCombat: NonNullable<GameRules['onCombatDeclared']> = (_s, info) => {
  if (both(info.attackers.map((u) => u.nationality))) throw new RuleError(`헝가리와 루마니아 유닛은 같은 헥스를 함께 공격할 수 없음 (2.6b)`);
  return null;
};

// 상대 나라가 있는 헥스: 같은 상태에서는 한 번만 센다 (이동 범위 계산이 헥스마다 부른다)
const rivalMemo = new WeakMap<GameState, Record<string, Set<string>>>();
function rivalHexes(s: GameState): Record<string, Set<string>> {
  let m = rivalMemo.get(s);
  if (!m) {
    m = { [HU]: new Set<string>(), [RU]: new Set<string>() };
    for (const u of s.units) if (u.side === 'axis' && !u.dead && u.hex && !u.hex.startsWith('box:') && (u.nationality === HU || u.nationality === RU)) m[u.nationality]!.add(u.hex);
    for (const a of s.aircraft) if (a.side === 'axis' && !a.dead && a.base && a.arrivesTurn === undefined && (a.nationality === HU || a.nationality === RU)) m[a.nationality]!.add(a.base);
    rivalMemo.set(s, m);
  }
  return m;
}
/** 헝가리·루마니아 지상 유닛은 상대 나라의 유닛·항공기가 있는 헥스에 들어가지 못한다 (엔진 훅 unitForbiddenHex — true = 못 들어감) */
export const rivalsForbidden: NonNullable<GameRules['unitForbiddenHex']> = (s, u, hex) => {
  if (u.side !== 'axis' || (u.nationality !== HU && u.nationality !== RU)) return false;
  return rivalHexes(s)[u.nationality === HU ? RU : HU]!.has(hex);
};

/** 같은 임무를 날 수 없고, 상대 나라 항공기가 있는 기지로 옮길 수 없다 */
export const rivalsMissionBlocked: NonNullable<GameRules['missionBlocked']> = (s, m) => {
  if (m.side !== 'axis' || !m.aircraft?.length) return null;
  const nats = m.aircraft.map((a) => a.nationality);
  if (both(nats)) return '헝가리와 루마니아 항공기는 같은 임무를 날 수 없음 (2.6b)';
  if (m.type === 'transfer' && m.target) {
    const there = s.aircraft.filter((a) => a.side === 'axis' && !a.dead && a.base === m.target).map((a) => a.nationality);
    if (both([...nats, ...there])) return '헝가리와 루마니아 항공기는 같은 항공 기지를 쓸 수 없음 (2.6b)';
  }
  return null;
};

/**
 * 시작 배치·증원 도착 묶음 'hu'(헝가리 항공기)·'ru'(루마니아 항공기): 상대 나라의 지상 유닛이나 항공기가 있는 기지는 뺀다.
 * 남는 기지가 없으면 엔진 기본값(아군 기지 아무 곳)
 */
export const rivalsSetupBases: NonNullable<GameRules['setupBases']> = (s, _ctx, where, own) => {
  if (where !== 'hu' && where !== 'ru') return null;
  const rival = where === 'hu' ? RU : HU;
  const taken = new Set<string>();
  for (const u of s.units) if (u.side === 'axis' && !u.dead && u.hex && u.nationality === rival) taken.add(u.hex);
  for (const a of s.aircraft) if (a.side === 'axis' && !a.dead && a.base && a.nationality === rival) taken.add(a.base);
  const ok = own.filter((h) => !taken.has(h));
  return ok.length ? ok : null;
};

/** 지금 어기고 있는 자리: 함께 쌓인 헥스, 함께 쓰는 기지 */
export function rivalViolations(s: GameState): Array<{ where: string; kind: 'stack' | 'base' }> {
  const at = new Map<string, Set<string>>(), base = new Map<string, Set<string>>();
  const put = (m: Map<string, Set<string>>, k: string, n: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(n);
  for (const u of s.units) if (u.side === 'axis' && !u.dead && u.hex && !u.hex.startsWith('box:') && (u.nationality === HU || u.nationality === RU)) put(at, u.hex, u.nationality);
  for (const a of s.aircraft) if (a.side === 'axis' && !a.dead && a.base && a.arrivesTurn === undefined && (a.nationality === HU || a.nationality === RU)) put(base, a.base, a.nationality);
  // 지상 유닛과 항공기가 한 헥스(기지)에 있는 것도 함께 쌓인 것으로 본다
  for (const [k, v] of base) for (const n of v) if (at.has(k)) put(at, k, n);
  return [
    ...[...at].filter(([, v]) => v.size === 2).map(([where]) => ({ where, kind: 'stack' as const })),
    ...[...base].filter(([k, v]) => v.size === 2 && !(at.get(k)?.size === 2)).map(([where]) => ({ where, kind: 'base' as const })),
  ];
}

function onStepEnter(s: GameState): void {
  const v = rivalViolations(s);
  if (!v.length) return;
  const seen = cbPeek(s)?.rivalsWarned;
  const fresh = v.filter((x) => !(seen?.turn === s.pos.turn && seen.where.includes(x.where)));
  if (!fresh.length) return;
  const st = cbMarkers(s);
  st.rivalsWarned = { turn: s.pos.turn, where: [...(seen?.turn === s.pos.turn ? seen.where : []), ...fresh.map((x) => x.where)] };
  const list = fresh.map((x) => `${x.where} (${x.kind === 'stack' ? '함께 쌓임' : '같은 항공 기지'})`).join(', ');
  logp(s, `2.6b 위반: 헝가리와 루마니아 유닛이 ${list}`);
  notify(s, '헝가리·루마니아 유닛이 함께 있음 (2.6b)', [`함께 있는 곳: ${list}`, `※ ${PENALTY}`, '▶ 떼어 놓거나, 규칙대로 두 나라 유닛을 제거 (앱이 자동으로 제거하지 않음)'], 'warn');
}

export const rivalsFeature: CbFeature = { name: '2.6b 헝가리 대 루마니아', onStepEnter };
