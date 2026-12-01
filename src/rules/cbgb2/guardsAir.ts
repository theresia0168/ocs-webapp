// Case Blue + GBII 3.4e Guards Aircraft Conversions — 근위 항공기 전환.
//   도착표의 'Available for Guards Air Unit Exchange'가 나온 날부터, 소련은 (그 턴이나 나중) 증원 페이즈에
//   근위가 아닌 항공기 하나를 지도에서 빼 데드 파일에 넣고(다음 소련 턴부터 재건 가능), 새 근위 항공기를 비활성으로 소련 항공 기지에 놓는다.
//   빼는 항공기는 손상돼 있어도 되고 근위는 늘 완편으로 온다. 공대공 수치의 종류(괄호 여부)가 같아야 한다 — 폭격기를 근위 전투기로 못 바꾼다.
//   근위 항공기는 보통의 항공 보충으로 재건·스텝 회복을 못 한다. 격추되면 전환 풀로 돌아가 다음 소련 증원 페이즈부터 다시 전환으로 들여온다.
// 도착표의 전환 (모두 GBII 몫): 1941년 12월 8일 LaGG.3 ×1, 1942년 3월 8일 Yak.7b ×2, 11월 22일 La.5 ×2, 1943년 2월 8일 Yak.9 ×2.
// 시나리오를 만들 때 근위 카운터를 본(template)으로 상태에 넣어 두고 여기서 복사해 놓는다.
// 가정: 새 근위 항공기는 빼는 항공기가 있던 기지에 놓는다 (규칙은 '아무 소련 항공 기지' — 그 뒤 기지 이동으로 옮기면 된다).
//   시나리오 시작 날짜보다 앞선 전환은 이미 쓴 것으로 보고 세지 않는다 (시작 배치에 반영돼 있다고 봄).
//   전환으로 온 근위 항공기만 다룬다 — 증원으로 오는 근위 항공기(Pe.2·IL.2 …)는 보통 항공기처럼 둔다.
//   전환 대상 기종의 근위 항공기는 보통의 항공 보충으로 재건·스텝 회복을 못 한다 (guardsAirRebuildBlocked — 엔진 훅 airRebuildBlocked).

import type { GameRules, GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Aircraft } from '../../engine/units';
import { cbDate } from './calendar';
import { cbMarkers, cbPeek, cbScenario } from './state';
import type { CbFeature } from './feature';

/** 도착표의 전환: [yyyymmdd, 근위 카운터 이름, 장수] */
export const GUARDS_AIR: ReadonlyArray<readonly [number, string, number]> = [
  [19411208, 'Sv Gd LaGG.3', 1], [19420308, 'Sv Gd Yak.7b', 2], [19421122, 'Sv Gd La.5', 2], [19430208, 'Sv Gd Yak.9', 2],
];
const PREFIX = 'gdair-';
const ymd = (turn: number): number | null => { const d = cbDate(turn); return d ? d[0] * 10000 + d[1] * 100 + d[2] : null; };
const isGuards = (a: Aircraft): boolean => /(^|\s)Gd(\s|$)|\(Gd\)/.test(a.name);

/** 3.4e: 근위 항공기(전환 대상 기종)는 보통의 항공 보충으로 재건·스텝 회복을 못 한다 (엔진 훅 airRebuildBlocked) */
export const guardsAirRebuildBlocked: NonNullable<GameRules['airRebuildBlocked']> = (_s, a) =>
  a.side === 'allied' && GUARDS_AIR.some(([, name]) => name === a.name) ? `${a.name}: 근위 항공기는 보통의 항공 보충으로 재건·스텝 회복 불가 — 격추되면 전환 풀로 돌아가 다시 전환으로 들여옴 (3.4e)` : null;

/** 지금 전환할 수 있는 근위 항공기: 이름 → 남은 장수 (도착표에 나온 수 − 지금 살아 있는 수) */
export function guardsAirPool(s: GameState): Record<string, number> {
  const tpl = cbPeek(s)?.guardsAir;
  const now = ymd(s.pos.turn), start = ymd(s.scenario?.startTurn ?? s.pos.turn);
  const out: Record<string, number> = {};
  if (!tpl || !now || !start || !cbScenario(s)?.mapSets?.includes('GBII')) return out;
  for (const [day, name, n] of GUARDS_AIR) {
    if (day > now || day < start || !tpl[name]) continue;
    const left = n - s.aircraft.filter((a) => a.id.startsWith(PREFIX) && a.name === name && !a.dead).length;
    if (left > 0) out[name] = left;
  }
  return out;
}

/** 이 기지에서 이 근위 항공기로 바꿀 수 있는 항공기 (손상된 것, 공대공이 낮은 것부터) */
function candidates(s: GameState, hex: HexId, tpl: Aircraft): Aircraft[] {
  return s.aircraft.filter((a) => a.side === 'allied' && !a.dead && a.base === hex && !isGuards(a) && a.full.airCombatParen === tpl.full.airCombatParen)
    .sort((a, b) => b.stepsLost - a.stepsLost || a.full.airCombat - b.full.airCombat);
}

export function guardsAirProblem(s: GameState, hex: HexId, name: string): string | null {
  const tpl = cbPeek(s)?.guardsAir?.[name];
  if (!tpl) return '이 판에는 근위 항공기 전환이 없음 (3.4e)';
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '근위 항공기 전환은 소련 증원 페이즈에 (3.4e)';
  if (!guardsAirPool(s)[name]) return `${name}: 지금 전환할 수 있는 장수가 없음 (3.4e — 도착표)`;
  if (!s.airbases.some((b) => b.hex === hex && b.side === 'allied')) return '소련 항공 기지에서만 (3.4e)';
  if (!candidates(s, hex, tpl).length) return `이 기지에 바꿀 항공기가 없음 — 근위가 아니고 공대공 수치의 종류(괄호 여부)가 같아야 함 (3.4e)`;
  return null;
}

function convert(name: string) {
  return (s: GameState, _ctx: unknown, hex: HexId): void => {
    const bad = guardsAirProblem(s, hex, name);
    if (bad) throw new RuleError(bad);
    const tpl = cbMarkers(s).guardsAir![name]!;
    const old = candidates(s, hex, tpl)[0]!;
    old.dead = true; old.base = null; old.active = false;
    s.aircraft.push({ ...structuredClone(tpl), id: `${PREFIX}${s.nextId++}`, base: hex, active: false, stepsLost: 0, dead: false, flown: false });
    logp(s, `소련: ${old.name}${old.stepsLost ? '(손상)' : ''} → ${name} 근위 전환, ${hex} 기지에 비활성으로 (3.4e). 뺀 항공기는 데드 파일로 — 다음 소련 턴부터 재건 가능`);
  };
}

export const guardsAirFeature: CbFeature = {
  name: '3.4e 근위 항공기 전환',
  /** 격추된 근위 항공기는 데드 파일에 남지 않고 전환 풀로 돌아간다 (보통의 항공 보충으로 재건 불가) */
  onStepEnter(s) {
    if (s.aircraft.some((a) => a.id.startsWith(PREFIX) && a.dead)) s.aircraft = s.aircraft.filter((a) => !(a.id.startsWith(PREFIX) && a.dead));
  },
  hexActions(s, _map, hex) {
    if (!cbPeek(s)?.guardsAir || phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return [];
    if (!s.airbases.some((b) => b.hex === hex && b.side === 'allied')) return [];
    return Object.entries(guardsAirPool(s)).map(([name, n]) => ({
      id: `gdair:${name}`, label: `근위 전환: ${name.replace(/^Sv /, '')} (남은 ${n})`,
      title: '이 기지의 근위가 아닌 항공기 하나(손상된 것·공대공이 낮은 것부터)를 데드 파일로 보내고 근위 항공기를 완편·비활성으로 놓는다 (3.4e)',
      disabled: guardsAirProblem(s, hex, name) ?? undefined,
    }));
  },
  actions: Object.fromEntries(GUARDS_AIR.map(([, name]) => [`gdair:${name}`, convert(name)])),
};
