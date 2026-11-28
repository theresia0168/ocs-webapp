// Case Blue + GBII 5.0 Strategic Victory와 2.5 German Strategic Choice. 바닥 모듈만 본다 (점유는 control.ts).
//   - 1941년 말(12월 29일 턴 끝), 1942년 말, 게임 끝(1943년)에 평가. 목표 하나 = 전략 승리 점수(SVP) 1.
//     1941: 모스크바, 하리코프, 세바스토폴, 로스토프
//     1942: 모스크바, 세바스토폴, 독일의 전략 선택 (스탈린그라드 또는 마이코프·그로즈니 유전)
//     끝:   스몰렌스크, 하리코프, 로스토프, 세바스토폴, 독일의 전략 선택
//   - 목표의 모든 헥스를 차지했거나 마지막으로 지나간 쪽이 점수. 목표가 있는 지도가 판에 없으면 아무도 못 얻는다.
//   - 여러 시기를 하면 점수를 모두 더하고, 상대보다 2점 이상 많아야 승리.
//   - 2.5: 독일은 1941년 12월 31일(또는 1942년 9월 전에 시작하는 1942년 시나리오의 시작)에 남부 목표를 고른다.
//     유전을 고르면 두 유전 지대를 모두 가져야 한다. 세 게임을 모두 이으면 모스크바를 1942년 목표로 고를 수 있고, 그러면 1942년은 모스크바만 본다.
// 가정: 한 목표의 헥스를 양쪽이 나눠 가지면 아무도 점수를 못 얻는다. 독일이 고르지 않은 채 평가하면 전략 선택 점수는 아무도 못 얻는다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';
import { logp, RuleError } from '../../engine/game';
import { phasingSide } from '../../engine/sequence';
import { cbOutsideArea } from './area';
import { cbDate } from './calendar';
import { holder, updateControl } from './control';
import { KHARKOV, MOSCOW, OIL_GROZNY, OIL_MAIKOP, ROSTOV, SEVASTOPOL, SMOLENSK, STALINGRAD } from './places';
import { cbMarkers, cbPeek, cbScenario } from './state';
import type { CbFeature } from './feature';

export type StrategicChoice = 'stalingrad' | 'oil' | 'moscow';
export const CHOICE_KO: Record<StrategicChoice, string> = { stalingrad: '스탈린그라드', oil: '마이코프·그로즈니 유전', moscow: '모스크바' };
type Period = 1941 | 1942 | 1943;
interface Objective { name: string; hexes: readonly HexId[] }

const O = {
  moscow: { name: '모스크바', hexes: MOSCOW }, kharkov: { name: '하리코프', hexes: KHARKOV }, sevastopol: { name: '세바스토폴', hexes: SEVASTOPOL },
  rostov: { name: '로스토프', hexes: ROSTOV }, smolensk: { name: '스몰렌스크', hexes: SMOLENSK },
  stalingrad: { name: '스탈린그라드', hexes: STALINGRAD }, oil: { name: '마이코프·그로즈니 유전', hexes: [...OIL_MAIKOP, ...OIL_GROZNY] },
} satisfies Record<string, Objective>;

/** 이 판이 5.0으로 승패를 가리는가: EatG나 Case Blue 지도를 쓰고, 시나리오 고유 판정이 없을 때 */
export function usesStrategic(s: GameState): boolean {
  const sc = cbScenario(s);
  return !!sc?.mapSets?.some((m) => m === 'EatG' || m === 'CB') && !sc.hexVictory && !sc.cityVictory && !sc.placeVp;
}

/** 그 시기의 목표 (독일의 선택에 따라) */
export function objectivesOf(period: Period, choice: StrategicChoice | undefined): Objective[] {
  const pick: Objective[] = choice === 'stalingrad' ? [O.stalingrad] : choice === 'oil' ? [O.oil] : [];
  if (period === 1941) return [O.moscow, O.kharkov, O.sevastopol, O.rostov];
  if (period === 1942) return choice === 'moscow' ? [O.moscow] : [O.moscow, O.sevastopol, ...pick];
  return [O.smolensk, O.kharkov, O.rostov, O.sevastopol, ...pick];
}

/** 목표를 가진 쪽: 모든 헥스가 한 진영 것일 때만. 지도에 없는 목표·나눠 가진 목표는 null */
export function objectiveHolder(s: GameState, o: Objective): Side | null {
  // 목표가 있는 지도 세트가 판에 없거나(5.0) 플레이 구역 밖이면 아무도 못 얻는다
  const sets = cbScenario(s)?.mapSets;
  const setOf = (h: HexId) => (h.startsWith('GB ') ? 'GBII' : h.startsWith('EatG ') ? 'EatG' : 'CB');
  if (o.hexes.some((h) => cbOutsideArea(h, s) || (sets && !sets.includes(setOf(h))))) return null;
  const first = holder(s, o.hexes[0]!);
  return o.hexes.every((h) => holder(s, h) === first) ? first : null;
}

export interface SvpCount { axis: number; allied: number; detail: string }
/** 그 시기 목표로 지금 세면 */
export function countSvp(s: GameState, period: Period): SvpCount {
  const choice = cbPeek(s)?.strategic?.choice;
  const c: SvpCount = { axis: 0, allied: 0, detail: '' };
  const parts: string[] = [];
  for (const o of objectivesOf(period, choice)) {
    const h = objectiveHolder(s, o);
    if (h) c[h]++;
    parts.push(`${o.name} ${h === 'axis' ? '독일' : h === 'allied' ? '소련' : '없음'}`);
  }
  if (period !== 1941 && !choice) parts.push('독일의 전략 선택 미정 — 점수 없음');
  c.detail = parts.join(', ');
  return c;
}

const periodOf = (turn: number): Period | null => { const d = cbDate(turn); return d ? (d[0] <= 1941 ? 1941 : d[0] === 1942 ? 1942 : 1943) : null; };
const KO: Record<Period, string> = { 1941: '1941년 말', 1942: '1942년 말', 1943: '게임 끝' };

/** 턴 끝 평가: 12월 29일 턴이 끝나면 그 해의 점수를 기록 (상태를 고친다). 반환 = 알림 줄 */
export function strategicAtTurnEnd(s: GameState, ended: number): string[] {
  updateControl(s);
  if (!usesStrategic(s)) return [];
  const d = cbDate(ended);
  if (!d || d[1] !== 12 || d[2] !== 29 || d[0] > 1942) return [];
  const period = d[0] as 1941 | 1942;
  const st = (cbMarkers(s).strategic ??= {});
  const rec = (st.record ??= {});
  if (rec[period]) return [];
  const c = countSvp(s, period);
  rec[period] = { axis: c.axis, allied: c.allied };
  logp(s, `5.0 전략 승리 — ${KO[period]}: 독일 ${c.axis} SVP, 소련 ${c.allied} SVP (${c.detail})`);
  const lines = [`전략 승리 평가 — ${KO[period]} (5.0): 독일 ${c.axis} SVP · 소련 ${c.allied} SVP`, c.detail];
  if (period === 1941 && !st.choice) lines.push('독일: 1942년의 남부 전략 목표를 고르세요 — 자기 차례에 아무 헥스나 골라 버튼으로 (2.5). 고른 뒤에는 바꿀 수 없음');
  return lines;
}

/** 지금까지의 합계 + 진행 중인 시기를 지금 세면 */
export function strategicTotals(s: GameState): { axis: number; allied: number; lines: string[] } {
  const rec = cbPeek(s)?.strategic?.record ?? {};
  const now = periodOf(s.pos.turn) ?? 1943;
  let axis = 0, allied = 0;
  const lines: string[] = [];
  for (const p of [1941, 1942] as const) {
    const r = rec[p];
    if (r) { axis += r.axis; allied += r.allied; lines.push(`${KO[p]} (확정): 독일 ${r.axis} · 소련 ${r.allied}`); }
  }
  if (!rec[now as 1941 | 1942]) {
    const c = countSvp(s, now);
    axis += c.axis; allied += c.allied;
    lines.push(`${KO[now]} (지금 세면): 독일 ${c.axis} · 소련 ${c.allied} — ${c.detail}`);
  }
  // 4.5: 스탈린과 정부를 피난시킬 때마다 독일이 전략 승리 점수 1
  const evac = cbPeek(s)?.stalin?.evacuations ?? 0;
  if (evac) { axis += evac; lines.push(`스탈린 피난 ${evac}회: 독일 +${evac} (4.5)`); }
  return { axis, allied, lines };
}

/** 독일이 지금 전략 선택을 할 수 있는가: 1941년 12월 29일 턴부터, 또는 1942년 9월 전에 시작한 1942년 시나리오 */
function choiceOpen(s: GameState): boolean {
  if (!usesStrategic(s) || cbPeek(s)?.strategic?.choice) return false;
  const d = cbDate(s.pos.turn);
  if (!d) return false;
  if (d[0] === 1941) return d[1] === 12 && d[2] === 29;
  const start = cbDate(s.scenario?.startTurn ?? s.pos.turn);
  return d[0] === 1942 && (!start || start[0] === 1941 || start[1] < 9);
}

export const strategicFeature: CbFeature = {
  name: '2.5 독일의 전략 선택 · 5.0 전략 승리',
  hexActions(s) {
    if (phasingSide(s.pos) !== 'axis' || !choiceOpen(s)) return [];
    const all3 = cbScenario(s)?.mapSets?.length === 3;
    const title = '1942년의 남부 전략 목표 (2.5). 고르면 바꿀 수 없고, 1942년 말과 게임 끝의 전략 승리 점수에 들어간다. 유전을 고르면 두 유전 지대를 모두 가져야 함';
    return [
      { id: 'choice-stalingrad', label: '전략 목표: 스탈린그라드', title },
      { id: 'choice-oil', label: '전략 목표: 마이코프·그로즈니 유전', title },
      ...(all3 ? [{ id: 'choice-moscow', label: '전략 목표: 모스크바 (1942년은 모스크바만 봄)', title }] : []),
    ];
  },
  actions: Object.fromEntries((['stalingrad', 'oil', 'moscow'] as const).map((c) => [`choice-${c}`, (s: GameState) => {
    if (phasingSide(s.pos) !== 'axis' || !choiceOpen(s)) throw new RuleError('전략 선택은 독일이 1941년 12월 말(또는 1942년 9월 전에 시작한 1942년 시나리오)에 한 번만 (2.5)');
    if (c === 'moscow' && cbScenario(s)?.mapSets?.length !== 3) throw new RuleError('모스크바는 세 게임을 모두 이은 판에서만 고를 수 있음 (2.5)');
    (cbMarkers(s).strategic ??= {}).choice = c;
    // 규칙은 '비밀로' 고르게 한다 — 한 화면에서 하는 판이라 기록에는 고른 사실만 남긴다 (무엇인지는 상태에만)
    logp(s, '추축: 1942년 전략 목표를 골랐음 (2.5) — 1942년 말 평가 때 공개');
  }])),
};
