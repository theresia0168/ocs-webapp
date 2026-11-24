// 게임 저장·불러오기 — 브라우저 저장소(localStorage)의 칸 + JSON 파일 내보내기/가져오기.
// GameState는 순수 JSON(배열·레코드)이라 그대로 직렬화한다. 되돌리기 기록은 저장하지 않는다.

import type { GameState } from './engine/game';
import type { PlayMode } from './titles';
import type { ChatMsg, GameRecord } from './record';

export const SAVE_VERSION = 1;
export const AUTO_SLOT = 'auto';

export interface SaveMeta {
  slot: string;
  titleId: string;
  titleName: string;
  scenarioId: string;
  scenarioName: string;
  mode: PlayMode;
  optionals: string[];
  /** 저장 시점 진행 (예: "3턴 · 연합 이동 페이즈") */
  where: string;
  savedAt: number;
  label?: string;
  /** 온라인(P2P) 판: 방장의 진영 — 불러오면 이 진영으로 방을 다시 연다 */
  hostSide?: 'allied' | 'axis';
  /** 기보의 수 (리플레이할 수 있는 저장) */
  moves?: number;
}

export interface SaveFile extends SaveMeta {
  app: 'ocs-webapp';
  v: number;
  game: GameState;
  /** 기보: 시작 상태 + 명령들 (리플레이) */
  record?: GameRecord;
  chat?: ChatMsg[];
}

const INDEX_KEY = 'ocs.saves';
const slotKey = (slot: string) => `ocs.save.${slot}`;

function readIndex(): SaveMeta[] {
  try { return JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]') as SaveMeta[]; } catch { return []; }
}
function writeIndex(list: SaveMeta[]): void {
  localStorage.setItem(INDEX_KEY, JSON.stringify(list));
}

/** 저장 목록 (자동 저장이 맨 위, 나머지는 최근 순) */
export function listSaves(): SaveMeta[] {
  return readIndex().sort((a, b) => (a.slot === AUTO_SLOT ? -1 : b.slot === AUTO_SLOT ? 1 : b.savedAt - a.savedAt));
}

export const metaOf = (f: SaveFile): SaveMeta => {
  const { app: _a, v: _v, game: _g, record: _r, chat: _c, ...m } = f;
  return m;
};

/** 칸에 저장. 저장소가 가득 차거나 막혀 있으면 오류를 던진다 */
export function writeSave(f: SaveFile): void {
  localStorage.setItem(slotKey(f.slot), JSON.stringify(f));
  writeIndex([...readIndex().filter((m) => m.slot !== f.slot), metaOf(f)]);
}

export function readSave(slot: string): SaveFile | null {
  try {
    const raw = localStorage.getItem(slotKey(slot));
    return raw ? parseSave(raw) : null;
  } catch { return null; }
}

export function deleteSave(slot: string): void {
  try { localStorage.removeItem(slotKey(slot)); writeIndex(readIndex().filter((m) => m.slot !== slot)); } catch { /* 저장소 없음 */ }
}

export const newSlotId = () => `s${Date.now().toString(36)}`;

/** 파일·저장소에서 읽은 글을 검사해 SaveFile로. 형식이 다르면 오류 */
export function parseSave(text: string): SaveFile {
  const f = JSON.parse(text) as Partial<SaveFile>;
  if (f?.app !== 'ocs-webapp' || typeof f.v !== 'number' || !f.game || !f.titleId) throw new Error('OCS 웹앱 저장 파일이 아닙니다');
  if (f.v > SAVE_VERSION) throw new Error(`더 새 버전에서 만든 저장 파일입니다 (형식 ${f.v})`);
  return f as SaveFile;
}

export function saveFileName(m: SaveMeta): string {
  const d = new Date(m.savedAt);
  const p = (n: number) => String(n).padStart(2, '0');
  return `ocs-${m.titleId}-${m.scenarioId}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}
