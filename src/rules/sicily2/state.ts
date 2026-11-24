// Sicily II 전용 상태. 엔진의 GameState에는 타이틀 전용 칸 하나(s.sicily)만 얹고, 엔진은 그 안을 모른다.
// ⚠ 온라인 손님에게도 상태가 그대로 가므로 상대에게 숨길 정보는 두지 않는다.
// 옛 저장 파일은 이 값들을 GameState 맨 위(s.loyalty 등)에 두었다 — 읽을 때 옮겨 담는다.

import type { GameState } from '../../engine/game';

export interface SicilyState {
  /** 2.6b 충성도 검사 결과: 편제(f:이름, 없으면 u:유닛 id) → 통과/항복 */
  loyalty?: Record<string, 'passed' | 'failed'>;
  /** 3.3d 편제별로 강하(낙하산·글라이더)한 BG 수 */
  airborneDropped?: Record<string, number>;
  /** 3.3d: 7월 14일 끝에 튀니지에 남은 여분 BG — 죽은 BG와 1:1 교환 가능 (그 다음 턴 동안) */
  airborneTrade?: { turn: number; extras: string[]; formations: string[] };
  /** 4.1 (선택 규칙): 29 PG 사단 방출 대기 */
  pg29?: { released: boolean };
}

const LEGACY = ['loyalty', 'airborneDropped', 'airborneTrade', 'pg29'] as const;
type Legacy = { [K in (typeof LEGACY)[number]]?: SicilyState[K] };
type WithSicily = GameState & { sicily?: SicilyState } & Legacy;

/** 읽고 쓰기 (없으면 만들고, 옛 저장의 맨 위 칸을 옮겨 담는다). act() 안에서만 부를 것 */
export function sicily(s: GameState): SicilyState {
  const x = s as WithSicily;
  if (!x.sicily) x.sicily = {};
  for (const k of LEGACY) {
    if (x[k] !== undefined) { if (x.sicily[k] === undefined) (x.sicily as Legacy)[k] = x[k] as never; delete x[k]; }
  }
  return x.sicily;
}

/** 읽기만 (상태를 바꾸지 않는다). 옛 저장의 맨 위 칸도 본다 */
export function sicilyPeek(s: GameState): Readonly<SicilyState> {
  const x = s as WithSicily;
  const out: SicilyState = { ...(x.sicily ?? {}) };
  for (const k of LEGACY) if (out[k] === undefined && x[k] !== undefined) (out as Legacy)[k] = x[k] as never;
  return out;
}
