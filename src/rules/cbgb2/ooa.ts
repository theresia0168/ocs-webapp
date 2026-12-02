// Case Blue + GBII 도착표(Order of Arrival)의 제거·해산·이전 알림 (1.4c).
//   도착표에는 증원 말고도 'Remove'(제거)·'Disband'(해산)·'Transfer'(지도 세트 사이 이전)가 날짜마다 적혀 있다.
//   이 항목들은 VASSAL 시나리오 파일에 없어 게임이 알려 주지 못했다 — 그 날짜의 증원 페이즈에 알림으로 보여 준다.
//   Transfer (1.4c): 두 지도 세트를 다 쓰면 효과 없음(무시). 떠나는 세트만 쓰면 그 유닛을 제거하고, 가는 세트만 쓰면 증원으로 받는다
//   (두 세트가 이어졌을 지도 가장자리의 자기 쪽 헥스로, 데드 파일의 유닛으로도 가능).
// 유닛을 실제로 빼는 것은 플레이어가 한다 (유닛 메뉴의 '제거') — 도착표의 이름과 카운터 이름을 자동으로 맞추기에는 표기가 제각각이고,
//   항공기는 어느 것을 뺄지 플레이어가 고른다.
// 자료: ooaData.ts (tools/cbgb2/parse_ooa_removals.py가 도착표에서 뽑음).
//   Exchange (추축): 도착표의 'X becomes Y'·'X for Y' — 새 유닛은 증원으로 오지만 옛 유닛을 빼야 한다. 알림으로 알려 준다 (옛 유닛 자리에 새 유닛을).
//     소련의 근위 교환은 guardsExchange.ts·guardsCorps.ts·guardsAir.ts가 따로 한다.
//   At any … HQ (놓을 곳 지정): 진입 헥스가 아니라 적힌 곳(보급선 있는 사령부 헥스 등)에 놓는 증원 — 알림으로 알려 준다 (창의 '수동 배치'로).
//   Optional: 받지 않아도 되는 증원 — 알림으로 알려 준다 (할 일 칸의 '증원 받지 않기').
// 아직 안 넣은 것: 자동 제거, 이전으로 받는 증원의 자동 등록, 지도 세트를 정하지 않은 시나리오(일부 Case Blue 시나리오)의 알림.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { Side } from '../../engine/units';
import { cbDate } from './calendar';
import { OOA_NOTES } from './ooaData';
import { cbOptionOn, cbScenario } from './state';
import type { CbFeature } from './feature';

const ymd = (turn: number): number | null => { const d = cbDate(turn); return d ? d[0] * 10000 + d[1] * 100 + d[2] : null; };
const SET_KO: Record<string, string> = { GBII: 'GBII', EatG: 'EatG', CB: 'Case Blue' };

/** 도착표의 '놓을 곳' 조건을 우리말로 (원문을 괄호로 남긴다) */
const PLACE_KO = (cond: string): string => {
  const who = /German/i.test(cond) ? '독일' : /Rumanian/i.test(cond) ? '루마니아' : /Italian/i.test(cond) ? '이탈리아' : /Hungarian/i.test(cond) ? '헝가리' : /Soviet/i.test(cond) ? '소련' : /Axis/i.test(cond) ? '추축' : '';
  const where = /Airbase or HQ/i.test(cond) ? '항공 기지나 사령부' : /Airbase/i.test(cond) ? '항공 기지' : /adjacent/i.test(cond) ? '사령부 헥스나 그 옆' : '사령부 헥스';
  return `${/trace supply/i.test(cond) ? '보급선이 있는 ' : ''}${who ? `${who} ` : ''}${where}에 (${cond})`;
};

/** 이번 턴에 이 진영이 챙겨야 할 도착표 항목 (알림 줄). 앞 턴 날짜 뒤부터 이번 턴 날짜까지의 것 */
export function ooaNotesDue(s: GameState, side: Side): string[] {
  const sets: string[] = cbScenario(s)?.mapSets ?? [];
  const now = ymd(s.pos.turn), prev = ymd(s.pos.turn - 1) ?? 0;
  if (!sets.length || !now || s.pos.turn <= (s.scenario?.startTurn ?? 0)) return []; // 시작 턴의 것은 시작 배치에 반영돼 있다고 본다
  const out: string[] = [];
  for (const [who, day, kind, set, to, text] of OOA_NOTES) {
    if (who !== side || day <= prev || day > now) continue;
    if (kind === 'transfer') {
      const from = sets.includes(set), dest = sets.includes(to);
      if (from === dest) continue; // 둘 다 쓰거나 둘 다 안 쓰면 효과 없음
      out.push(from ? `이전으로 제거 [${SET_KO[set]} → ${SET_KO[to]}]: ${text}` : `이전으로 증원 [${SET_KO[set]} → ${SET_KO[to]}]: ${text} — 두 지도 세트가 이어지는 가장자리의 자기 쪽 헥스로`);
    } else if (kind === 'place') {
      if (set && !sets.includes(set)) continue;
      out.push(`놓을 곳 지정${set ? ` [${SET_KO[set]}]` : ''}: ${text} — ${PLACE_KO(to)} ('증원 배치' 창에서 고른 뒤 그 헥스를 누르고 '수동 배치')`);
    } else if (kind === 'optional') {
      if (set && !sets.includes(set)) continue;
      if (BLUE_DIV_NOTE.test(text) && s.optionals) { if (cbOptionOn(s, '6.2d')) out.push(`선택 규칙 6.2d Spanish Blue Division: ${text} 도착 — 보통 증원처럼 놓음`); continue; } // 끈 판에는 오지 않는다 (onStepEnter가 뺀다)
      out.push(`선택 증원${set ? ` [${SET_KO[set]}]` : ''}: ${text} — 받지 않으려면 할 일 칸의 '증원 받지 않기'`);
    } else if (kind === 'emRelease' || kind === 'emAdd') {
      if (set && !sets.includes(set)) continue;
      out.push(kind === 'emRelease'
        ? `비상 증원 방출${set ? ` [${SET_KO[set]}]` : ''}: ${text} — 아직 풀에 있으면 할 일 칸의 '도착표의 방출'로 꺼냄 (보충표의 수를 쓰지 않음)`
        : `비상 증원 풀에 추가${set ? ` [${SET_KO[set]}]` : ''}: ${text} — 풀에 더해짐 (증원으로 오지 않음 — 보충표의 Emergency 결과나 도착표의 방출로 들여옴)`);
    } else if (kind === 'exchange') {
      if (set && !sets.includes(set)) continue;
      out.push(`교환${set ? ` [${SET_KO[set]}]` : ''}: ${text} — 옛 유닛을 빼고 그 자리에 새 유닛을 (새 유닛은 '증원 배치' 창에 와 있음: 유닛 패널의 '수동 배치'로 그 헥스에)`);
    } else {
      if (set && !sets.includes(set)) continue;
      out.push(`${kind === 'disband' ? '해산' : '제거'}${set ? ` [${SET_KO[set]}]` : ''}: ${text}`);
    }
  }
  return out;
}

/** 이번 턴에 도착표가 비상 증원 풀에서 방출시키는 유닛의 글 (1.14 — emergency.ts가 방출 버튼을 띄울 때 쓴다) */
export function ooaEmergencyReleases(s: GameState, side: Side): string[] {
  const sets: string[] = cbScenario(s)?.mapSets ?? [];
  const now = ymd(s.pos.turn), prev = ymd(s.pos.turn - 1) ?? 0;
  if (!sets.length || !now) return [];
  return OOA_NOTES.filter(([who, day, kind, set]) => who === side && kind === 'emRelease' && day > prev && day <= now && (!set || sets.includes(set))).map((n) => n[5]);
}

function notify(s: GameState, side: Side): string[] {
  const due = ooaNotesDue(s, side);
  if (!due.length) return [];
  const who = side === 'axis' ? '추축' : '소련';
  for (const l of due) logp(s, `${who} 도착표: ${l}`);
  // 두 묶음으로: 판에서 빼거나 옮기는 것 / 도착표가 놓는 법을 따로 정한 증원
  const special = due.filter((l) => /^(놓을 곳 지정|선택 증원|비상 증원)/.test(l)), rest = due.filter((l) => !special.includes(l));
  return [
    ...(rest.length ? [`▶ 도착표의 제거·이전 (1.4c) ${rest.length}건 — 유닛 메뉴의 '제거'로 처리 (데드 파일에 있으면 재건하지 않기)`, ...rest.map((l) => `· ${l}`)] : []),
    ...(special.length ? [`▶ 도착표가 놓는 법을 따로 정한 증원 ${special.length}건`, ...special.map((l) => `· ${l}`)] : []),
  ];
}

/** 선택 규칙 6.2d: 스페인 청색 사단(250 보병 사단)은 이 선택 규칙을 켠 판에만 온다 (도착표의 'Optional' — 1941년 10월 12일) */
export const BLUE_DIV = 'Sp 250 ID';
const BLUE_DIV_NOTE = /\(250 Sp\)/;
function dropBlueDivision(s: GameState): void {
  // 선택 규칙을 고르는 틀이 생기기 전의 저장(optionals 없음)은 전과 같게 둔다 — 사단이 오고 '증원 받지 않기'로 뺀다
  if (!s.optionals || cbOptionOn(s, '6.2d')) return;
  const n = s.units.length;
  s.units = s.units.filter((u) => !(u.name === BLUE_DIV && !u.dead && (!u.hex || u.hex.startsWith('box:')))); // 증원 대기·증원 박스의 것만 (지도에 이미 놓인 것은 그대로)
  if (s.units.length < n) logp(s, '선택 규칙 6.2d(Spanish Blue Division)를 쓰지 않는 판: 스페인 250 보병 사단은 증원으로 오지 않음');
}

export const ooaFeature: CbFeature = { name: '1.4c 도착표의 제거·이전', beforeArrivals: notify, onStepEnter: dropBlueDivision };
