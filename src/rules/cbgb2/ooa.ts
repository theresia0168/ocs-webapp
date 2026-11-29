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
// 아직 안 넣은 것: 자동 제거, 이전으로 받는 증원의 자동 등록, 지도 세트를 정하지 않은 시나리오(일부 Case Blue 시나리오)의 알림.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { Side } from '../../engine/units';
import { cbDate } from './calendar';
import { OOA_NOTES } from './ooaData';
import { cbScenario } from './state';
import type { CbFeature } from './feature';

const ymd = (turn: number): number | null => { const d = cbDate(turn); return d ? d[0] * 10000 + d[1] * 100 + d[2] : null; };
const SET_KO: Record<string, string> = { GBII: 'GBII', EatG: 'EatG', CB: 'Case Blue' };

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

function notify(s: GameState, side: Side): string[] {
  const due = ooaNotesDue(s, side);
  if (!due.length) return [];
  const who = side === 'axis' ? '추축' : '소련';
  for (const l of due) logp(s, `${who} 도착표: ${l}`);
  return [`▶ 도착표의 제거·이전 (1.4c) ${due.length}건 — 유닛 메뉴의 '제거'로 처리 (데드 파일에 있으면 재건하지 않기)`, ...due.map((l) => `· ${l}`)];
}

export const ooaFeature: CbFeature = { name: '1.4c 도착표의 제거·이전', beforeArrivals: notify };
