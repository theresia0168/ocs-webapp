// OCS v4.3 Charts & Tables (MMP, © 2018) 수치.
// ⚠ MMP 저작물에서 옮긴 데이터다. 저장소를 공개할 때는 이 파일을 assets/private/ 쪽으로 빼야 한다.
// 출처: OCSv4.3Charts.pdf. 전투표는 PDF의 글자 좌표로 복원했고 규칙서 9.8 예시 3개와 대조했다.

export type TerrainCat = 'open' | 'close' | 'vclose' | 'xclose';

/** 열의 비율 값 (공격:방어). 1:5 = 0.2 */
const r = (a: number, d: number) => a / d;

export const COMBAT_COLUMNS: Record<TerrainCat, number[]> = {
  open:   [r(1, 5), r(1, 4), r(1, 3), r(1, 2), 1, 2, 3, 4, 5, 7, 9, 11, 13],
  close:  [r(1, 4), r(1, 3), r(1, 2), 1, 2, 3, 4, 6, 8, 10, 12, 15, 18],
  vclose: [r(1, 3), r(1, 2), 1, 2, 3, 4, 6, 9, 12, 15, 18, 21, 24],
  xclose: [r(1, 2), 1, 2, 3, 4, 8, 12, 16, 20, 28, 36, 44, 52],
};

/** 전투표 (9.9). 행 = 수정된 주사위 1 이하 … 15 이상, 열 = 위 13칸 */
export const COMBAT_TABLE: string[][] = [
  ['AL2', 'AL2', 'AL2', 'AL2', 'AL2', 'AL2', 'AL2', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'AL1 Do1', 'AL1 DL1o1'],
  ['AL2', 'AL2', 'AL2', 'AL2', 'AL2', 'AL2', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'AL1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1'],
  ['AL2', 'AL2', 'AL2', 'AL2', 'AL2', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'AL1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o1'],
  ['AL2', 'AL2', 'AL2', 'AL2', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2'],
  ['AL2', 'AL2', 'AL2', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2'],
  ['AL2', 'AL2', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ae4 DL1o2', 'Ae4 DL1o2'],
  ['AL1o1', 'AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG'],
  ['AL1o1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG'],
  ['AL1o1 Do1', 'AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG'],
  ['AL1o1 Do1', 'AL1o1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae2 DL2o3DG'],
  ['AL1o1 Do1', 'AL1 Do1', 'Ao1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ae4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae2 DL2o3DG'],
  ['AL1o1 Do1', 'Ao1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG'],
  ['Ao1 Do1', 'Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 DL1o2', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG'],
  ['Ao1 Do1', 'Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG'],
  ['Ao1 DL1o1', 'Ao1 DL1o1', 'Ao1 e4 DL1o2', 'Ae4 DL1o2', 'Ae4 DL1o2', 'Ae3 DL2o2DG', 'Ae3 DL2o2DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG', 'Ae2 DL2o3DG'],
];

export interface SideResult { loss: number; option: number; exploit?: number; dg?: boolean }
export interface CombatResult { attacker: SideResult; defender: SideResult; text: string }

/** 'Ao1 e4 DL1o2' → 구조 */
export function parseCombatResult(text: string): CombatResult {
  const a: SideResult = { loss: 0, option: 0 }, d: SideResult = { loss: 0, option: 0 };
  const norm = text.replace(/\s+e(\d)/, 'e$1');
  for (const tok of norm.split(/\s+/)) {
    const side = tok[0] === 'A' ? a : d;
    const body = tok.slice(1);
    const L = /L(\d)/.exec(body); if (L) side.loss = Number(L[1]);
    const o = /o(\d)/.exec(body); if (o) side.option = Number(o[1]);
    const e = /e(\d)/.exec(body); if (e) side.exploit = Number(e[1]);
    if (body.endsWith('DG')) side.dg = true;
  }
  return { attacker: a, defender: d, text };
}

/** 기습 (9.8): 2d6 + AR차 (−1 진지) */
export const SURPRISE = {
  overrun: { attacker: 9, defender: 6 },
  regular: { attacker: 10, defender: 5 },
};

// ---------------- 포격표 (10.0a) ----------------
export const BARRAGE_COLUMNS: Array<{ min: number; max: number; costT: number }> = [
  { min: -Infinity, max: 1, costT: 1 }, { min: 2, max: 2, costT: 1 }, { min: 3, max: 4, costT: 2 }, { min: 5, max: 7, costT: 2 },
  { min: 8, max: 11, costT: 2 }, { min: 12, max: 16, costT: 3 }, { min: 17, max: 24, costT: 3 }, { min: 25, max: 40, costT: 4 },
  { min: 41, max: 68, costT: 6 }, { min: 69, max: 116, costT: 8 }, { min: 117, max: Infinity, costT: 10 },
];
/** 행 = 2d6 2…12. '-' 효과 없음, 'DG', '[1/2]', '1/2', '1', '2', '3' */
export const BARRAGE_TABLE: string[][] = [
  ['-', '-', '-', '-', '-', '-', '-', '-', '-', 'DG', 'DG'],
  ['-', '-', '-', '-', '-', '-', '-', '-', 'DG', 'DG', 'DG'],
  ['-', '-', '-', '-', '-', '-', '-', 'DG', 'DG', 'DG', 'DG'],
  ['-', '-', '-', '-', '-', '-', 'DG', 'DG', 'DG', 'DG', '[1/2]'],
  ['-', '-', '-', '-', '-', 'DG', 'DG', 'DG', 'DG', '[1/2]', '[1/2]'],
  ['-', '-', '-', '-', 'DG', 'DG', 'DG', 'DG', '[1/2]', '[1/2]', '1/2'],
  ['-', '-', '-', 'DG', 'DG', 'DG', 'DG', '[1/2]', '[1/2]', '1/2', '1/2'],
  ['-', '-', 'DG', 'DG', 'DG', '[1/2]', '[1/2]', '[1/2]', '1/2', '1/2', '1/2'],
  ['-', 'DG', 'DG', 'DG', '[1/2]', '[1/2]', '1/2', '1/2', '1/2', '1', '1'],
  ['DG', 'DG', 'DG', '1/2', '1/2', '1/2', '1/2', '1/2', '1', '1', '2'],
  ['DG', '1/2', '1/2', '1/2', '1/2', '1', '1', '1', '1', '2', '3'],
];

/** 밀도 이동 (RE, 반올림 안 함) — 음수 = 왼쪽 */
export function densityShift(re: number): number {
  if (re <= 1) return -1;
  if (re <= 3) return 0;
  if (re <= 4) return 1;
  if (re <= 5) return 2;
  if (re <= 6) return 3;
  return 4;
}

/** 함포의 지상 포격 결과 감소 (18.3b) */
export function shipToShore(res: string): string {
  if (res === '1/2' || res === '[1/2]') return 'DG';
  if (res === '1') return '1/2';
  if (res === '2') return '1';
  return res;
}

// ---------------- 시설 포격표 (10.0c) — 1d6 ----------------
export const FACILITY_COLUMNS: Array<{ min: number; max: number; costT: number }> = [
  { min: -Infinity, max: 1, costT: 1 }, { min: 2, max: 2, costT: 1 }, { min: 3, max: 4, costT: 1 }, { min: 5, max: 10, costT: 1 },
  { min: 11, max: 20, costT: 2 }, { min: 21, max: 40, costT: 4 }, { min: 41, max: 80, costT: 6 }, { min: 81, max: Infinity, costT: 8 },
];
/** 결과: hits(기지 레벨 감소/항구 피해), train(S=항공 저지 성공), planeCheck(괄호 숫자: 이 값 이상이면 항공기 손실) */
export interface FacilityResult { hits: number; train: boolean; planeCheck: number | null }
const F = (hits: number, train: boolean, plane: number | null): FacilityResult => ({ hits, train, planeCheck: plane });
const N = F(0, false, null);
export const FACILITY_TABLE: FacilityResult[][] = [
  [N, N, N, N, N, N, F(0, false, 5), F(1, false, 5)],
  [N, N, N, N, N, F(0, false, 5), F(1, false, 4), F(1, false, 4)],
  [N, N, N, N, F(0, false, 5), F(1, false, 5), F(1, false, 4), F(1, false, 4)],
  [N, N, N, F(0, true, 6), F(1, true, 5), F(1, true, 4), F(1, true, 4), F(2, true, 4)],
  [N, F(0, false, 6), F(0, true, 6), F(1, true, 5), F(1, true, 4), F(2, true, 4), F(2, true, 4), F(2, true, 3)],
  [F(0, false, 6), F(0, true, 5), F(1, true, 5), F(1, true, 4), F(1, true, 4), F(2, true, 4), F(2, true, 3), F(2, true, 3)],
];

/** 항구 피해에 따른 용량 비율 (19.0b) — 지도에 전용 피해 트랙이 없는 항구 */
export const PORT_DAMAGE_PCT = [1, 0.8, 0.6, 0.4, 0.2];

// ---------------- 소모표 (12.8b) ----------------
/** AR별 [1스텝, 2스텝, 4스텝, 전멸]이 되는 최소 주사위 값. AR 5…0 */
export const ATTRITION: Record<number, [number, number, number, number]> = {
  5: [9, 11, 12, 13],
  4: [8, 10, 11, 12],
  3: [6, 8, 10, 12],
  2: [4, 6, 8, 10],
  1: [3, 5, 7, 9],
  0: [2, 4, 6, 8],
};
export function attritionLoss(ar: number, roll: number, steps: number): number | 'all' {
  const row = ATTRITION[Math.max(0, Math.min(5, ar))]!;
  const r2 = roll + (steps >= 5 ? 3 : 0);
  if (r2 >= row[3]) return 'all';
  if (r2 >= row[2]) return 4;
  if (r2 >= row[1]) return 2;
  if (r2 >= row[0]) return 1;
  return 0;
}

// ---------------- 노획표 (9.14b, c) — 1d6, % ----------------
export const CAPTURE = {
  dump: [0, 25, 25, 50, 50, 75],
  trucks: [0, 0, 25, 50, 50, 75], // 나머지는 10헥스까지 이동
  wagons: [0, 0, 25, 50, 75, 100], // 나머지는 5헥스까지 이동
};

/** 보급 저장소 파괴 (12.11a) — 1d6 → 파괴 % */
export const DUMP_BLOW = [25, 50, 50, 75, 75, 100];

// ---------------- 항공 ----------------
/** 공중전 (14.3e): 2d6 + 공격 등급 − 방어 등급 */
export function airCombatResult(mod: number): 'attacker' | 'both' | 'defender' {
  if (mod <= 6) return 'attacker';
  if (mod === 7) return 'both';
  return 'defender';
}
export const AIR_LOSS_DIE = 5; // 손실 주사위 5–6이면 스텝 손실

/** 대공 (14.4e): 수정 2d6 ≥ 11 이면 1스텝 손실 */
export const FLAK_KILL = 11;

/** 임무 손실표 (14.4f) — 1d6, 'W' 가장 약한 기체, 'S' 가장 강한 기체 (포격력 기준) */
export const MISSION_LOSS: Record<number, Array<number | 'W' | 'S'>> = {
  1: [1, 1, 1, 1, 1, 1],
  2: [1, 1, 1, 2, 2, 2],
  3: [1, 1, 2, 2, 3, 3],
  4: [1, 2, 3, 4, 'W', 'S'],
};

/** 항공 수송 성공 (14.10d): 성공에 필요한 최소 2d6 */
export const AIR_DROP_SUCCESS = {
  friendly: { clear: 5, closed: 6 },
  enemy: { clear: 6, closed: 7 },
  gliderDRM: 1,
};

/** 항공 기지 노획 (9.14f): 2d6 ≤ 6 이면 스텝 손실. +2 Active, +2 전투 후 전진으로 노획 */
export const AIRBASE_CAPTURE_LOSS_MAX = 6;
