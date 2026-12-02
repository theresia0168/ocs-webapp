// Sicily II 전용 상태. 엔진의 GameState에는 타이틀 전용 칸 하나(s.sicily)만 얹고, 엔진은 그 안을 모른다.
// ⚠ 온라인 손님에게도 상태가 그대로 가므로 상대에게 숨길 정보는 두지 않는다.
// 옛 저장 파일은 이 값들을 GameState 맨 위(s.loyalty 등)에 두었다 — 읽을 때 옮겨 담는다.

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { Side } from '../../engine/units';

/** 시나리오 5: 이미 상륙정이 도착해 ALT 굴림만 남은 상륙 (규칙서 6.0) */
export interface PendingLanding { hex: HexId; side: Side; unitIds: string[]; tokens: number; lcIds: string[] }
/** 시나리오 5: 이미 놓인 공수 임무 (판정만 남음) */
export interface PendingDrop { hex: HexId; side: Side; unitIds: string[]; aircraftIds: string[] }

export interface SicilyState {
  /** 2.6b 충성도 검사 결과: 편제(f:이름, 없으면 u:유닛 id) → 통과/항복 */
  loyalty?: Record<string, 'passed' | 'failed'>;
  /** 3.3d 편제별로 강하(낙하산·글라이더)한 BG 수 */
  airborneDropped?: Record<string, number>;
  /** 3.3d: 7월 14일 끝에 튀니지에 남은 여분 BG — 죽은 BG와 1:1 교환 가능 (그 다음 턴 동안) */
  airborneTrade?: { turn: number; extras: string[]; formations: string[] };
  /** 4.1 (선택 규칙): 29 PG 사단 방출 대기 */
  pg29?: { released: boolean };
  /** 시나리오 5 상륙·공수 대기 (scenario5.ts) */
  /** 3.4c 북부 상륙 (선택 규칙): 18.28 NRP를 처음부터 쓸 수 있음 */
  northernInvasion?: boolean;
  /** 1.10b 미군·영연방 상륙정 나눔을 지키는 턴 (시나리오 6: 7월 10일) — landing.ts */
  lcSplitTurn?: number;
  /** 4.4 추축 비밀 배치: 편제 → 기록한 헥스 — axisdeploy.ts */
  axisDeploy?: { picks: Record<string, string> };
  /** 시나리오 배치표 'within N': 유닛 id → [중심 헥스, 반경] — setupspread.ts */
  setupSpread?: Record<string, [HexId, number]>;
  /** 3.3f: 공수 강하로 내린 턴 (유닛 id → 턴) */
  droppedTurn?: Record<string, number>;
  /** 2.2c 연합이 들어와 영구히 없어진 고유 대공 헥스 */
  flakGone?: string[];
  /** 1.3: 시나리오 시작 때 있던 항공 기지 헥스 (새로 지은 기지 수를 세려고) */
  startAirbases?: string[];
  /** 4.5 연합 항구 수비대 (선택 규칙): 8월부터 */
  portGarrison?: boolean;
  pendingLandings?: PendingLanding[];
  pendingDrops?: PendingDrop[];
  /** 시나리오 5 시작 순서: 함선 이동(과 전투기 소탕)을 마쳤다고 확인함 — 그 뒤에 ALT 상륙 (규칙서 6.0). 옛 저장에는 없음(막지 않음) */
  s5?: { shipsDone: boolean };
  /** 시나리오 5 미리 놓인 상륙에서 살아남은 LST: id → 그 상륙 페이즈 키. 같은 ALT 굴림으로 항구 전환 가능 (18.4f) */
  lstSameRoll?: Record<string, string>;
  /** 시나리오 5 공수 강하: 방어측 요격 결정 대기 (14.5) — 그 강하 헥스와 고를 수 있는 전투기 */
  dropIntercept?: { hex: HexId; candidates: string[] };
  /** 7월 14일 도착표: 연합이 줄일 상륙정·DUKW를 고르는 중 (craftcut.ts) */
  craftCut?: boolean;
}

const LEGACY = ['loyalty', 'airborneDropped', 'airborneTrade', 'pg29', 'pendingLandings', 'pendingDrops'] as const;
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
