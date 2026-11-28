// Case Blue 6.2 Kharkov 1942 — 소련 특별 증원: 24 전차 군단 (4 근위·54 전차 여단, 24 차량화 보병 여단).
//   남부 전선의 예비로, 역사에서는 이 전투에 투입되지 않았다. 들여오는 길은 둘:
//   1) 조건 충족: 독일 유닛이 오스콜 강(A40.08) 동쪽에서 도네츠 강 북쪽으로 가거나, 도네츠 남쪽이라도 A48.xx 동쪽으로 가면 —
//      소련은 아군 이동 단계가 시작될 때(반응·돌파 포함) A40.xx 동쪽의 아군 헥스에 군단을 연료가 채워진 채로, 1 SP를 실은 트럭과 함께 놓는다.
//   2) 값을 치르고: 첫 턴 뒤의 아무 증원 페이즈에 A52.00에 보통 증원으로 (연료·트럭 없이) — 승리 점수 2를 낸다.
// 가정: 1)의 '도네츠 북쪽'은 지도 데이터로 가릴 수 없어 플레이어가 확인한다 (A48 동쪽에 독일 유닛이 있으면 앱이 알려 준다).
//       1)은 버튼을 누른 헥스 한 곳에 군단 전체를 놓는다 (규칙은 여러 헥스에 나눠도 된다 — 놓은 뒤 옮기면 된다).
//       2)의 A52.00은 지도 아래 가장자리 밖이라, 그 열의 맨 아랫줄 A52.01에 놓는다.
//       '연료가 채워진'은 정리 페이즈까지 가는 연료 표시로 둔다.

import type { GameState } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import { currentStep, phasingSide } from '../../engine/sequence';
import type { Unit } from '../../engine/units';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const TK24_UNITS = ['Sv 24.Tk 4 Gd Tk Bde', 'Sv 24.Tk 54 Tk Bde', 'Sv 24.Tk 24 Mot Inf Bde'];
export const TK24_ENTRY: HexId = 'EatG A52.01';
export const TK24_COST = 2;
export interface Tk24 { tpl: Unit[]; used?: 'bought' | 'free' }

const colOf = (hex: HexId): number | null => { const m = /^EatG A(\d+)\./.exec(hex); return m ? Number(m[1]) : null; };
const onBoard = (u: Unit) => !u.dead && !!u.hex && !u.hex.startsWith('box:');
/** 조건 가운데 앱이 가릴 수 있는 쪽: A48.xx 동쪽에 독일 유닛이 있는가 */
export const tk24EastTrigger = (s: GameState): boolean => s.units.some((u) => u.side === 'axis' && onBoard(u) && (colOf(u.hex!) ?? 0) > 48);

/** 24 전차 군단을 이 헥스에 못 놓는 이유 (null = 가능) */
export function tk24Problem(s: GameState, map: MapData, hex: HexId, how: 'buy' | 'free'): string | null {
  const t = cbPeek(s)?.tk24;
  if (!t) return '이 시나리오에는 24 전차 군단이 없음';
  if (t.used) return '24 전차 군단은 이미 들어옴';
  if (!map.hex(hex) || !map.isLand(hex)) return '육지 헥스가 아님';
  if (s.units.some((u) => u.side === 'axis' && u.hex === hex && !u.dead)) return '적 유닛이 있는 헥스';
  if (how === 'buy') {
    if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '소련 증원 페이즈에만';
    if (s.pos.turn <= (s.scenario?.startTurn ?? 0)) return '첫 턴 뒤의 증원 페이즈부터';
    if (hex !== TK24_ENTRY) return `${TK24_ENTRY}에만 (시나리오의 A52.00 — 지도 가장자리)`;
    return null;
  }
  if ((colOf(hex) ?? 0) <= 40) return 'A40.xx 동쪽의 헥스에만';
  if (!s.units.some((u) => u.side === 'allied' && u.hex === hex && !u.dead)) return '아군 유닛이 있는 헥스에만 (아군 헥스)';
  return null;
}

function place(s: GameState, hex: HexId, fueled: boolean): string[] {
  const t = cbMarkers(s).tk24!;
  const names: string[] = [];
  for (const tpl of t.tpl) {
    s.units.push({ ...structuredClone(tpl), id: `tk24-${s.nextId++}`, hex, phaseStartHex: hex, dead: false, ...(fueled ? { fuel: 'cleanup' as const } : {}) });
    names.push(tpl.name.replace(/^Sv 24\.Tk /, ''));
  }
  return names;
}

export const tk24Feature: CbFeature = {
  name: '6.2 24 전차 군단',
  hexActions(s, map, hex) {
    const t = cbPeek(s)?.tk24;
    if (!t || t.used) return [];
    const out = [];
    if (!tk24Problem(s, map, hex, 'buy')) out.push({ id: 'tk24-buy', label: `24 전차 군단 투입 (승리 점수 −${TK24_COST})`, title: '첫 턴 뒤의 증원 페이즈에 보통 증원으로 — 연료·트럭 없이. 소련 승리 점수에서 2를 뺀다 (시나리오 6.2)' });
    if (!tk24Problem(s, map, hex, 'free')) out.push({ id: 'tk24-free', label: `24 전차 군단 배치 — 조건 충족 (${tk24EastTrigger(s) ? 'A48 동쪽에 독일 유닛 있음' : '독일이 도네츠 북쪽·오스콜 동쪽으로 갔는지 확인'})`, title: '독일 유닛이 오스콜 강(A40.08) 동쪽에서 도네츠 북쪽으로 가거나 A48.xx 동쪽으로 갔을 때: 아군 이동 단계가 시작될 때 이 헥스에 군단을 연료가 채워진 채로, 1 SP를 실은 트럭과 함께 (승리 점수 비용 없음)' });
    return out;
  },
  actions: {
    'tk24-buy'(s, ctx, hex) {
      const bad = tk24Problem(s, ctx.map, hex, 'buy');
      if (bad) throw new RuleError(bad);
      const names = place(s, hex, false);
      cbMarkers(s).tk24!.used = 'bought';
      logp(s, `소련: 24 전차 군단 투입 (6.2) — ${names.join(', ')} → ${hex}. 승리 점수 −${TK24_COST}`);
    },
    'tk24-free'(s, ctx, hex) {
      const bad = tk24Problem(s, ctx.map, hex, 'free');
      if (bad) throw new RuleError(bad);
      const names = place(s, hex, true);
      const truck = cbPeek(s)?.truckTpl?.allied;
      if (truck) {
        const id = `tk24-${s.nextId++}`;
        s.units.push({ ...structuredClone(truck), id, hex, phaseStartHex: hex, points: 1, dead: false });
        s.dumps.push({ id: `D${s.nextId++}`, side: 'allied', hex: null, tokens: 4, onUnitId: id });
      }
      cbMarkers(s).tk24!.used = 'free';
      logp(s, `소련: 24 전차 군단 배치 (6.2, 조건 충족) — ${names.join(', ')}${truck ? ' + 1 SP 실은 트럭' : ''} → ${hex}. 연료 채움, 승리 점수 비용 없음`);
    },
  },
};
