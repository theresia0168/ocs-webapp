// 헥스 격자 기하 (VASSAL buildFile.xml HexGrid 기준, data/sicily2/map_meta.json의 grid와 같은 값)
// flat-top, 열 단위 배치. 인쇄 번호 `열.행`, 행은 아래에서 위로 증가.
// 짝수 인쇄 열이 반 칸 아래로 내려가 있다.

export interface GridSpec {
  dx: number;
  dy: number;
  x0: number;
  y0: number;
  maxRow: number; // 35
}

export const SICILY2_GRID: GridSpec = { dx: 94.9, dy: 109.7, x0: 71, y0: 57, maxRow: 35 };

export type HexId = string;

export function hexId(col: number, row: number): HexId {
  return `${col}.${String(row).padStart(2, '0')}`;
}

export function parseHexId(id: HexId): { col: number; row: number } {
  const [c, r] = id.split('.');
  return { col: Number(c), row: Number(r) };
}

/** 헥스 중심 픽셀 좌표 (지도 이미지 좌표계) */
export function hexCenter(g: GridSpec, col: number, row: number): { x: number; y: number } {
  const x = g.x0 + (col - 1) * g.dx;
  const y = col % 2 === 1
    ? g.y0 + (g.maxRow - row) * g.dy
    : g.y0 + (g.maxRow - 1 - row) * g.dy + g.dy / 2;
  return { x, y };
}

export function hexRadius(g: GridSpec): number {
  return g.dx / 1.5;
}

/** flat-top 헥스 꼭짓점 6개 */
export function hexCorners(g: GridSpec, cx: number, cy: number): Array<{ x: number; y: number }> {
  const R = hexRadius(g);
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  }
  return pts;
}

/** 인접 6헥스 (지도 밖일 수도 있음 — 호출하는 쪽에서 존재 여부 확인) */
export function neighborCoords(col: number, row: number): Array<{ col: number; row: number }> {
  const d = col % 2 === 1 ? -1 : 1;
  return [
    { col, row: row + 1 },
    { col, row: row - 1 },
    { col: col + 1, row },
    { col: col + 1, row: row + d },
    { col: col - 1, row },
    { col: col - 1, row: row + d },
  ];
}

/** 축(axial) 좌표. 거리 계산용. */
function toAxial(col: number, row: number): { q: number; r: number } {
  const down = col % 2 === 1 ? 35 - row : 34 - row + 0.5;
  return { q: col, r: down - (col - 1) / 2 };
}

/** 열.행 산술로 거리·이웃을 구할 수 없는 지도(Case Blue + GBII: 구역마다 번호 원점이 다름)는 헥스별 축좌표를 등록해 쓴다 */
let AXIAL: Map<HexId, { q: number; r: number }> | null = null;
export function setAxialCoords(m: Map<HexId, { q: number; r: number }> | null): void { AXIAL = m; }
export const usesAxialCoords = (): boolean => AXIAL !== null;

export function hexDistance(a: HexId, b: HexId): number {
  if (AXIAL) {
    const A = AXIAL.get(a), B = AXIAL.get(b);
    if (!A || !B) return Infinity;
    const dq = A.q - B.q, dr = A.r - B.r;
    return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
  }
  const pa = parseHexId(a), pb = parseHexId(b);
  const A = toAxial(pa.col, pa.row), B = toAxial(pb.col, pb.row);
  const dq = A.q - B.q, dr = A.r - B.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** 픽셀 → 헥스 (가장 가까운 중심). 지도 밖 판정은 호출하는 쪽에서. */
export function pixelToHex(g: GridSpec, x: number, y: number): { col: number; row: number } {
  const approxCol = Math.round((x - g.x0) / g.dx) + 1;
  let best = { col: approxCol, row: 0 }, bestD = Infinity;
  for (let col = approxCol - 1; col <= approxCol + 1; col++) {
    const off = col % 2 === 1 ? 0 : g.dy / 2 - g.dy;
    const approxRow = Math.round(g.maxRow - (y - g.y0 - off) / g.dy);
    for (let row = approxRow - 1; row <= approxRow + 1; row++) {
      const c = hexCenter(g, col, row);
      const d = (c.x - x) ** 2 + (c.y - y) ** 2;
      if (d < bestD) { bestD = d; best = { col, row }; }
    }
  }
  return best;
}
