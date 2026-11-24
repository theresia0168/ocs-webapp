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

// 큰 판(Case Blue 합본 등)은 저장 한 칸이 수백만 자라 브라우저 저장 공간(오리진당 약 500만 자)을 넘는다 →
// 일정 크기가 넘으면 deflate로 압축해 base64로 저장 (머리 'OCSZ1:'). 옛 저장(압축 안 함)도 그대로 읽는다
const ZHEAD = 'OCSZ1:';
const ZMIN = 100_000;

async function pipeBytes(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());
}
function toB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)));
  return btoa(s);
}
function fromB64(t: string): Uint8Array {
  const s = atob(t); const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
/** 저장할 글: 크면 압축 */
export async function packSave(json: string): Promise<string> {
  if (json.length < ZMIN || typeof CompressionStream === 'undefined') return json;
  return ZHEAD + toB64(await pipeBytes(new TextEncoder().encode(json), new CompressionStream('deflate-raw')));
}
/** 저장소에서 읽은 글 → JSON 글 (압축이면 풂) */
export async function unpackSave(raw: string): Promise<string> {
  if (!raw.startsWith(ZHEAD)) return raw;
  return new TextDecoder().decode(await pipeBytes(fromB64(raw.slice(ZHEAD.length)), new DecompressionStream('deflate-raw')));
}

// 자동 저장이 겹쳐도 순서대로 (나중 것이 이긴다)
let writeQ: Promise<void> = Promise.resolve();

/** 칸에 저장. 저장소가 가득 차거나 막혀 있으면 오류 (Promise 거부) */
export function writeSave(f: SaveFile): Promise<void> {
  const json = JSON.stringify(f);
  const job = writeQ.then(async () => {
    localStorage.setItem(slotKey(f.slot), await packSave(json));
    writeIndex([...readIndex().filter((m) => m.slot !== f.slot), metaOf(f)]);
  });
  writeQ = job.catch(() => { /* 실패는 부른 쪽이 처리 */ });
  return job;
}

export async function readSave(slot: string): Promise<SaveFile | null> {
  try {
    await writeQ; // 쓰는 중이면 끝난 뒤에
    const raw = localStorage.getItem(slotKey(slot));
    return raw ? parseSave(await unpackSave(raw)) : null;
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
