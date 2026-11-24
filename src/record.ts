// 기보(명령 기록)·채팅. 저장 파일에 같이 넣어 이어 하기·리플레이·기록 내보내기에 쓴다.
// 기보 = 시작 상태 + 그 뒤 실행한 명령들. 엔진이 결정론적이라(주사위 = 상태 안의 시드, 직접 굴린 값은 명령 안에)
// 시작 상태에 명령을 차례로 다시 실행하면 어느 시점이든 똑같이 재현된다.

import type { GameState } from './engine/game';
import type { Actor, Command } from './engine/commands';
import type { Side } from './engine/units';

export interface RecordEntry {
  c: Command;
  /** 행동한 진영 */
  by: Actor;
  /** 실행 시각 (ms) */
  at: number;
}

export interface GameRecord {
  /** 기보를 만든 앱 버전 — 버전이 다르면 데이터·규칙이 달라 재현이 어긋날 수 있음 */
  app: string;
  start: GameState;
  cmds: RecordEntry[];
}

export interface ChatMsg {
  from: Side | 'watch';
  text: string;
  at: number;
}

export const CHAT_MAX = 500;
export const CHAT_LEN = 300;

export const cloneState = (g: GameState): GameState => JSON.parse(JSON.stringify(g)) as GameState;

const hhmm = (t: number) => { const d = new Date(t); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

/** 기록(게임 로그)·채팅을 글로 (내보내기용) */
export function logText(o: { title: string; scenario: string; log: string[]; chat: ChatMsg[]; sideKo: (s: Side | 'watch') => string; moves?: number }): string {
  const lines = [
    `OCS ${o.title} — ${o.scenario}`,
    `내보낸 때: ${hhmm(Date.now())}${o.moves !== undefined ? ` · 기보 ${o.moves}수` : ''}`,
    '',
    '===== 게임 기록 =====',
    ...o.log.map((l) => (l.startsWith('→') ? `\n[${l.slice(1).trim()}]` : l)),
  ];
  if (o.chat.length) lines.push('', '===== 채팅 =====', ...o.chat.map((m) => `${hhmm(m.at)} ${o.sideKo(m.from)}: ${m.text}`));
  return lines.join('\r\n') + '\r\n';
}
