// 게임 데이터(JSON) 읽기 — 모든 데이터 읽기는 이 함수 하나로 한다.
//
// - 개발 서버(npm run dev): data/·assets/의 JSON을 fetch로 바로 읽는다 (헥스 편집기로 고치고 새로고침하면 반영).
// - 빌드(npm run build → dist/): 빌드할 때 JSON마다 같은 이름 + '.js' 파일이 만들어진다 (vite.config.ts의 ocsStatic).
//   그 파일을 <script>로 읽으므로 index.html을 더블클릭(file://)해도 열리고, 서버·Artifact에서도 똑같이 동작한다.
//   필요한 타이틀의 파일만 그때 읽는다.
// 나중에 온라인(서버에서 받기)으로 바꿀 때도 이 함수만 고치면 된다.

type Waiter = { ok: (v: unknown) => void; fail: (e: Error) => void };
const waiting = new Map<string, Waiter[]>();
const cache = new Map<string, Promise<unknown>>();

declare global {
  interface Window { __ocsData?: (path: string, data: unknown) => void }
}

if (typeof window !== 'undefined') {
  window.__ocsData = (path, data) => {
    const ws = waiting.get(path);
    waiting.delete(path);
    for (const w of ws ?? []) w.ok(data);
  };
}

function viaScript(path: string): Promise<unknown> {
  return new Promise((ok, fail) => {
    const list = waiting.get(path) ?? [];
    list.push({ ok, fail });
    waiting.set(path, list);
    const s = document.createElement('script');
    s.src = path + '.js';
    s.async = true;
    s.onload = () => {
      s.remove();
      // 파일은 읽었는데 __ocsData가 불리지 않음 (이름이 다른 파일)
      if (waiting.get(path) === list) { waiting.delete(path); for (const w of list) w.fail(new Error(`${path} 형식이 맞지 않음`)); }
    };
    s.onerror = () => {
      s.remove();
      if (waiting.get(path) === list) waiting.delete(path);
      for (const w of list) w.fail(new Error(`${path} 읽기 실패`));
    };
    document.head.appendChild(s);
  });
}

async function viaFetch(path: string): Promise<unknown> {
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${path} 읽기 실패: ${r.status}`);
  return r.json();
}

/** 페이지 기준 상대 경로의 JSON (예: 'data/sicily2/hexes.json') */
export function loadJSON<T>(path: string): Promise<T> {
  if (import.meta.env?.DEV || typeof document === 'undefined') return viaFetch(path) as Promise<T>;
  let p = cache.get(path);
  if (!p) {
    p = viaScript(path);
    // 실패는 기억하지 않음 (다시 시도할 수 있게)
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p as Promise<T>;
}

/** 없어도 되는 파일: 못 읽으면 null */
export async function loadOptionalJSON<T>(path: string): Promise<T | null> {
  try { return await loadJSON<T>(path); } catch { return null; }
}
