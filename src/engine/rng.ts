// 재현 가능한 주사위. 상태(seed)를 GameState에 넣어 되돌리기·리플레이·네트워크 대전에서 같은 결과가 나오게 한다.

export interface RngState {
  seed: number;
  /** 화면용: 이 명령에서 나온 주사위 눈 (명령 처리 중에만 붙였다가 떼어 GameState.lastRolls로) */
  trace?: number[];
}

/** mulberry32 */
function next(r: RngState): number {
  r.seed = (r.seed + 0x6d2b79f5) | 0;
  let t = r.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function d6(r: RngState): number {
  const v = 1 + Math.floor(next(r) * 6);
  r.trace?.push(v);
  return v;
}

export function roll2d6(r: RngState): { total: number; dice: [number, number] } {
  const a = d6(r), b = d6(r);
  return { total: a + b, dice: [a, b] };
}

export function newRng(seed = Date.now()): RngState {
  return { seed: seed | 0 };
}
