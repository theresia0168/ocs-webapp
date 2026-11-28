// Case Blue + GBII 3.5j Ski Units — 겨울에 현지에서 편성한 스키 부대.
//   독립 스키 대대 (1941/42 겨울): 도착표에 나온 날부터(GBII 1941년 10월 26일, EatG 11월 8일) 소련 이동 페이즈에
//     보병 사단이 있는 헥스에서 만든다 — 사단의 스텝 하나를 없애고 스키 대대 둘 (분견대의 AR 조건을 따른다).
//     같은 헥스에 스키 대대 둘이 있으면 사단이 다시 흡수할 수 있고, 흡수한 대대는 몇 번이든 다시 쓴다.
//     1942년 4월 12일 소련 증원 페이즈에 남은 대대는 모두 해산 — 대대 하나에 Pax 1.
//   스키 여단 (1942/43 겨울): 도착표에 나온 날부터(GBII 1942년 10월 1일, EatG 11월 1일) Pax 1로 하나를 만든다.
//     1943년 4월 12일 소련 증원 페이즈에 남은 여단은 모두 해산 — 여단 하나에 Pax 1.
//   동시에 지도 위에 둘 수 있는 수: 대대 7 (GBII를 쓰면 16), 여단 13 (GBII를 쓰면 20).
//   전투·소모로 잃은 스키 부대는 재건도 재사용도 못 하고, 잃은 만큼 위 한도가 줄어든다.
// 시나리오를 만들 때 카운터를 본(template)으로 상태에 넣어 두고 여기서 복사해 놓는다 (workers.ts와 같은 방식).
// 가정: 스키 여단은 소련 증원 페이즈에 소련 HQ가 있는 헥스에서 만든다 (규칙은 'Pax로 만든다'고만 함 — 보통 재건의 자리).
//   해산으로 돌아온 Pax는 보충 풀에 더한다 (규칙은 스탈린이나 군 HQ 헥스에 놓으라고 함 — 풀은 자리가 없다).
//   Case Blue 지도만 쓰는 판에는 스키 부대가 없다 (도착표에 CB 몫이 없음).
// 아직 안 넣은 것: 6.3f 선택 규칙(스키 이동 능력).

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Unit } from '../../engine/units';
import { cbDate } from './calendar';
import { cbMarkers, cbPeek, cbScenario, cbPaxAvailable, cbTakePax } from './state';
import type { CbFeature } from './feature';

type Kind = 'bn' | 'bde';
const PREFIX: Record<Kind, string> = { bn: 'skibn-', bde: 'skibde-' };
const NAME: Record<Kind, string> = { bn: '스키 대대', bde: '스키 여단' };
/** [GBII를 쓸 때, 안 쓸 때]의 한도 */
const LIMIT: Record<Kind, [number, number]> = { bn: [16, 7], bde: [20, 13] };
/** 쓸 수 있게 되는 날 [GBII, EatG]와 해산하는 날 (yyyymmdd) */
const FROM: Record<Kind, [number, number]> = { bn: [19411026, 19411108], bde: [19421001, 19421101] };
const UNTIL: Record<Kind, number> = { bn: 19420412, bde: 19430412 };

const day = (s: GameState): number | null => { const d = cbDate(s.pos.turn); return d ? d[0] * 10000 + d[1] * 100 + d[2] : null; };
/** 보병 사단: 소총 사단(RD — 근위·산악 포함)과 'Inf Div' 이름의 다단계 유닛 */
const isInfDiv = (u: Unit): boolean => u.steps >= 2 && /(^| )RD( |$)|Inf Div/i.test(u.name);
const isSki = (u: Unit, k: Kind): boolean => u.id.startsWith(PREFIX[k]);
const live = (s: GameState, k: Kind): Unit[] => s.units.filter((u) => isSki(u, k) && !u.dead && !!u.hex);
const lost = (s: GameState, k: Kind): number => s.units.filter((u) => isSki(u, k) && u.dead).length;

/** 이 판의 한도 (잃은 만큼 줄어든다). 스키 부대가 없는 판이면 0 */
export function skiLimit(s: GameState, k: Kind): number {
  const sets = cbScenario(s)?.mapSets ?? [];
  if (!cbPeek(s)?.ski?.[k] || !(sets.includes('GBII') || sets.includes('EatG'))) return 0;
  return Math.max(0, LIMIT[k][sets.includes('GBII') ? 0 : 1] - lost(s, k));
}
export const skiOnMap = (s: GameState, k: Kind): number => live(s, k).length;

/** 지금이 이 스키 부대를 만들 수 있는 때인가 (없으면 이유) */
function season(s: GameState, k: Kind): string | null {
  const sets = cbScenario(s)?.mapSets ?? [];
  if (!skiLimit(s, k) && !lost(s, k)) return `이 판에는 ${NAME[k]}가 없음 (3.5j)`;
  const t = day(s);
  const from = FROM[k][sets.includes('GBII') ? 0 : 1];
  if (!t || t < from || t >= UNTIL[k]) return `${NAME[k]}는 ${k === 'bn' ? '1941/42' : '1942/43'} 겨울에만 (3.5j — 도착표의 날부터 4월 12일 전까지)`;
  return null;
}

/** 이 헥스에서 스키 대대를 떼어 낼 수 있는 보병 사단 (없으면 이유) */
export function skiBnProblem(s: GameState, hex: HexId): string | null {
  const bad = season(s, 'bn');
  if (bad) return bad;
  if (phasingSide(s.pos) !== 'allied' || !currentStep(s.pos).id.startsWith('mv.')) return '스키 대대는 소련 이동 페이즈에 (3.5j)';
  const tpl = cbPeek(s)!.ski!.bn!;
  const divs = s.units.filter((u) => u.side === 'allied' && !u.dead && u.hex === hex && isInfDiv(u));
  if (!divs.length) return '보병 사단이 있는 헥스에서만 (3.5j)';
  if (!divs.some((u) => u.steps - u.stepsLost >= 2 && u.ar >= tpl.ar)) return '스텝이 둘 이상 남고 AR이 스키 대대 이상인 보병 사단이 필요 (3.5j, 분견대의 AR 조건)';
  if (skiOnMap(s, 'bn') + 2 > skiLimit(s, 'bn')) return `스키 대대는 동시에 ${skiLimit(s, 'bn')}개까지 (3.5j) — 지금 ${skiOnMap(s, 'bn')}개`;
  return null;
}

/** 이 헥스에서 스키 대대 둘을 사단이 다시 흡수할 수 있는가 */
export function skiAbsorbProblem(s: GameState, hex: HexId): string | null {
  if (phasingSide(s.pos) !== 'allied' || !currentStep(s.pos).id.startsWith('mv.')) return '소련 이동 페이즈에 (3.5j)';
  if (live(s, 'bn').filter((u) => u.hex === hex).length < 2) return '이 헥스에 스키 대대가 둘 있어야 함 (3.5j)';
  if (!s.units.some((u) => u.side === 'allied' && !u.dead && u.hex === hex && isInfDiv(u) && u.stepsLost > 0)) return '스텝을 잃은 보병 사단이 같은 헥스에 있어야 함 (3.5j)';
  return null;
}

export function skiBdeProblem(s: GameState, hex: HexId): string | null {
  const bad = season(s, 'bde');
  if (bad) return bad;
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '스키 여단은 소련 증원 페이즈에 (3.5j)';
  if (!s.units.some((u) => u.side === 'allied' && !u.dead && u.hex === hex && u.kind === 'hq')) return '소련 HQ가 있는 헥스에서만';
  if (!cbPaxAvailable(s, 'allied', hex)) return 'Pax 보충이 없음 — 이 헥스에 Pax 보충 카운터를 놓거나, 아직 놓지 않은 Pax가 있어야 함 (스키 여단 하나에 Pax 1, 3.5j)';
  if (skiOnMap(s, 'bde') + 1 > skiLimit(s, 'bde')) return `스키 여단은 동시에 ${skiLimit(s, 'bde')}개까지 (3.5j)`;
  return null;
}

/** 4월 12일(또는 그 뒤 첫) 소련 증원 페이즈: 남은 스키 부대를 해산하고 하나에 Pax 1 */
function onStepEnter(s: GameState): void {
  const sk = cbPeek(s)?.ski;
  const t = day(s);
  if (!sk || !t || phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return;
  for (const k of ['bn', 'bde'] as const) {
    if (t < UNTIL[k] || !live(s, k).length) continue;
    const n = live(s, k).length;
    s.units = s.units.filter((u) => !(isSki(u, k) && !u.dead));
    s.repls.allied.pax += n;
    logp(s, `3.5j ${NAME[k]}: ${k === 'bn' ? 1942 : 1943}년 4월 12일 소련 증원 페이즈 — 남은 ${n}개 해산, Pax ${n} 회수`);
  }
}

export const skiFeature: CbFeature = {
  name: '3.5j 스키 부대',
  onStepEnter,
  hexActions(s, _map, hex) {
    if (!cbPeek(s)?.ski) return [];
    const out = [];
    const bn = skiBnProblem(s, hex);
    if (!bn || /동시에|스텝이 둘/.test(bn)) out.push({ id: 'ski-bn', label: `스키 대대 편성 (지도 위 ${skiOnMap(s, 'bn')}/${skiLimit(s, 'bn')})`, title: '이 헥스의 보병 사단에서 스텝 하나를 없애고 독립 스키 대대 둘을 만든다 (3.5j)', disabled: bn ?? undefined });
    if (!skiAbsorbProblem(s, hex)) out.push({ id: 'ski-absorb', label: '스키 대대 둘을 사단에 흡수', title: '이 헥스의 스키 대대 둘을 없애고 보병 사단의 스텝 하나를 되돌린다 — 대대는 다시 쓸 수 있음 (3.5j)' });
    const bde = skiBdeProblem(s, hex);
    if (!bde || /Pax 보충|동시에/.test(bde)) out.push({ id: 'ski-bde', label: `스키 여단 편성 (Pax 1, 지도 위 ${skiOnMap(s, 'bde')}/${skiLimit(s, 'bde')})`, title: '이 HQ 헥스에 스키 여단 하나를 만든다 (3.5j)', disabled: bde ?? undefined });
    return out;
  },
  actions: {
    'ski-bn'(s, _ctx, hex) {
      const bad = skiBnProblem(s, hex);
      if (bad) throw new RuleError(bad);
      const tpl = cbMarkers(s).ski!.bn!;
      const div = s.units.filter((u) => u.side === 'allied' && !u.dead && u.hex === hex && isInfDiv(u) && u.steps - u.stepsLost >= 2 && u.ar >= tpl.ar)
        .sort((a, b) => a.stepsLost - b.stepsLost)[0]!;
      div.stepsLost += 1;
      for (let i = 0; i < 2; i++) s.units.push({ ...structuredClone(tpl), id: `${PREFIX.bn}${s.nextId++}`, hex, dead: false, orientation: div.orientation, mode: div.mode, internal: div.internal, outOfSupply: div.outOfSupply });
      logp(s, `소련: ${div.name}의 스텝 하나로 스키 대대 둘을 ${hex}에 편성 (3.5j — 지도 위 ${skiOnMap(s, 'bn')}/${skiLimit(s, 'bn')})`);
    },
    'ski-absorb'(s, _ctx, hex) {
      const bad = skiAbsorbProblem(s, hex);
      if (bad) throw new RuleError(bad);
      const two = new Set(live(s, 'bn').filter((u) => u.hex === hex).slice(0, 2).map((u) => u.id));
      const div = s.units.find((u) => u.side === 'allied' && !u.dead && u.hex === hex && isInfDiv(u) && u.stepsLost > 0)!;
      s.units = s.units.filter((u) => !two.has(u.id));
      div.stepsLost -= 1;
      logp(s, `소련: ${hex}의 스키 대대 둘을 ${div.name}가 흡수 (3.5j)`);
    },
    'ski-bde'(s, _ctx, hex) {
      const bad = skiBdeProblem(s, hex);
      if (bad) throw new RuleError(bad);
      cbTakePax(s, 'allied', hex);
      s.units.push({ ...structuredClone(cbMarkers(s).ski!.bde!), id: `${PREFIX.bde}${s.nextId++}`, hex, dead: false });
      logp(s, `소련: 스키 여단을 ${hex}에 편성 (3.5j, Pax 1 — 지도 위 ${skiOnMap(s, 'bde')}/${skiLimit(s, 'bde')})`);
    },
  },
};
