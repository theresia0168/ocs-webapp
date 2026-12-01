// 재현 가능한 주사위. 상태(seed)를 GameState에 넣어 되돌리기·리플레이·네트워크 대전에서 같은 결과가 나오게 한다.

export interface RngState {
  seed: number;
  /** 화면용: 이 명령에서 나온 주사위 눈 (명령 처리 중에만 붙였다가 떼어 GameState.lastRolls로) */
  trace?: number[];
  /** 굴림마다 따로 굴리기 (직접 굴리기의 '하나씩'): i번째 주사위는 (base, i, salts[i])로만 정해짐 — 앞 주사위를 굴린 뒤 다음 주사위의 값을 버튼을 누를 때 정할 수 있게.
   *  salts[i]가 없으면(아직 안 굴린 주사위) 자리 채움 값. 명령 처리 중에만 붙음 */
  each?: { base: number; salts: Array<number | null>; i: number };
}

/** mulberry32 */
function next(r: RngState): number {
  r.seed = (r.seed + 0x6d2b79f5) | 0;
  let t = r.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 32비트 해시 → [0,1) */
function hash01(a: number, b: number, c: number): number {
  let h = (a ^ Math.imul(b + 1, 0x9e3779b1) ^ Math.imul(c | 0, 0x85ebca6b)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function d6(r: RngState): number {
  const e = r.each;
  let v: number;
  if (e) { const i = e.i++; const salt = e.salts[i]; v = 1 + Math.floor(hash01(e.base, i, salt ?? (0x51ed ^ i)) * 6); next(r); }
  else v = 1 + Math.floor(next(r) * 6);
  r.trace?.push(v);
  return v;
}

/** 주사위로 0..n-1 하나를 고르게 (n ≤ 36 — 6 이하면 주사위 1개, 넘치면 다시 굴림) */
export function dieIndex(r: RngState, n: number): number {
  if (n <= 1) return 0;
  for (;;) {
    const v = n <= 6 ? d6(r) : (d6(r) - 1) * 6 + d6(r);
    if (v <= n) return v - 1;
  }
}

export function roll2d6(r: RngState): { total: number; dice: [number, number] } {
  const a = d6(r), b = d6(r);
  return { total: a + b, dice: [a, b] };
}

export function newRng(seed = Date.now()): RngState {
  return { seed: seed | 0 };
}
