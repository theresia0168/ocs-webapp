import { loadJSON } from '../loadData';
// data/<game>/ 의 JSON을 읽어 조회하기 쉬운 형태로 묶는다.
// 데이터 파일은 사용자가 검수한 원본이므로 여기서는 읽기만 한다.

import type { HexId, GridSpec } from './hexgrid';
import { setAxialCoords } from './hexgrid';

export type TerrainKey = 'sea' | 'open' | 'lowhills' | 'hills' | 'rough' | 'mountain' | 'lava'
  // Case Blue + GBII
  | 'lake' | 'drylake' | 'lightwoods' | 'heavywoods' | 'swamp';
/** 물만 있는 헥스의 지형 */
const WATER: ReadonlySet<string> = new Set(['sea', 'lake']);
export type RiverKind = 'minor' | 'major' | 'volga';
export type Mobility = 'leg' | 'truck' | 'track';

/** TEC 이동 칸 값: 숫자(MP), 'P'(금지), 'All'(MA 전부), 'ot'(다른 지형을 따름), '+3' 같은 가산값 */
export type MoveEntry = number | string;

export interface PortInfo { name?: string; capacity: string; damageTrack?: string[] }

export interface HexFeatures {
  settlement?: 'city' | 'village' | 'majorCity' | 'minorCity';
  names?: string[];
  port?: PortInfo;
  ports?: PortInfo[];
  ferryPort?: boolean | object;
  flak?: number;
  aep?: unknown;
  nrp?: unknown;
  seaMines?: unknown;
  dangerous?: unknown;
  [k: string]: unknown;
}

export interface HexRecord {
  id: HexId;
  col: number;
  row: number;
  /** 축좌표 (있으면 거리·이웃을 여기서 구함) */
  q?: number;
  r?: number;
  zone?: string;
  px: { x: number; y: number };
  terrains: TerrainKey[];
  coastal?: boolean;
  underDisplay?: boolean;
  neighbors: HexId[];
  features: HexFeatures;
  review?: string[];
  /** 지도 가장자리의 반쪽 헥스 (4.3 B: 절반 이상 보여 플레이는 가능). 지도 '끝'을 따질 때는 온전한 헥스만 본다 */
  partial?: boolean;
}

export interface HexsideRecord {
  id: string;
  hexes: [HexId, HexId];
  road?: boolean;
  track?: boolean;
  railroad?: boolean;
  /** 복선 철도 (multi-track, 13.3). 없으면 단선. railroad인 헥스변에만 */
  multiTrack?: boolean;
  /** true = 소하천 (Sicily II). Case Blue + GBII는 하천 종류 */
  river?: boolean | RiverKind;
  /** 호수 헥스변 (Case Blue: 통행·공격 불가) */
  lakeSide?: boolean;
  seaBlocked?: boolean;
  review?: string[];
}

export interface FerryRoute { from: HexId; to: HexId; names?: string[] }

export interface HexsidesFile {
  schemaVersion: number;
  rules?: unknown;
  ferryRoutes: FerryRoute[];
  hexsides: HexsideRecord[];
}

export interface TerrainRow {
  name: string;
  nameKo: string;
  combatLine: string;
  move: Record<Mobility, MoveEntry>;
  mod: Record<string, string>;
}

export interface TerrainFile {
  hexTerrain: Record<TerrainKey, TerrainRow>;
  hexFeatures: Record<string, TerrainRow>;
  lineFeatures: Record<string, TerrainRow>;
}

export interface MapMeta {
  image: { path: string; width: number; height: number };
  /** 큰 지도: 보드별 타일 피라미드 (없으면 image.path 한 장) */
  tiles?: { base: string; size: number; levels: number; boards: Array<{ name: string; key: string; x: number; y: number; w: number; h: number }> };
  grid: { dx: number; dy: number; x0: number; y0: number; hexRadius: number };
  numbering: { maxRow: number };
  offMapDisplays?: Record<string, { x0: number; y0: number; x1: number; y1: number }>;
}

/** 이동 칸을 물을 때의 상황 (날씨에 따라 지형 칸이 달라지는 게임용) */
export interface MoveCtx { weather?: string; side?: 'axis' | 'allied' }

export class MapData {
  /**
   * 게임 규칙이 꽂는 이동 칸 바꿔치기 (예: Case Blue의 진창·결빙 칸). undefined를 돌려주면 terrain_types.json의 보통 칸을 쓴다.
   * kind 'hex' = hexTerrain 행, 'line' = lineFeatures 행. at = 그 지형이 있는 헥스(헥스변이면 들어가는 헥스)
   */
  moveLookup?: (kind: 'hex' | 'line', key: string, m: Mobility, at: HexId, c: MoveCtx) => MoveEntry | undefined;

  /**
   * 물 헥스변(lakeSide·seaBlocked) 통행을 규칙이 바꿈 (예: Case Blue의 호수 헥스변 결빙, 규칙서가 지정한 막힌 헥스변).
   * 'open' = 막지 않음, 'blocked' = 막음(데이터에 표시가 없어도), undefined = 데이터대로. 도로류로 건너는 것은 그대로 됨
   */
  waterSideLookup?: (a: HexId, b: HexId, c: MoveCtx) => 'open' | 'blocked' | undefined;
  /** 전부 물인 헥스가 얼어 들어갈 수 있는지 (예: Case Blue 큰 호수의 강한 결빙). 비용은 moveLookup의 그 지형 칸 */
  frozenWaterHex?: (id: HexId, c: MoveCtx) => boolean;
  /**
   * 전투 칸 바꿔치기 (예: 결빙한 늪·하천·호수 헥스변). kind 'hex' = 헥스 지형, 'line' = 헥스변 특징(minorRiver·majorRiver·volgaRiver·lakeSide).
   * at = 방어 헥스. undefined = 표의 보통 칸 (lakeSide는 보통 칸이 없어 결빙일 때만 돌려줌)
   */
  combatLookup?: (kind: 'hex' | 'line', key: string, at: HexId, c: MoveCtx) => Pick<TerrainRow, 'nameKo' | 'combatLine' | 'mod'> | undefined;

  /** 이동 칸 값: 바꿔치기가 있으면 그것, 없으면 표의 보통 칸 */
  moveEntry(kind: 'hex' | 'line', key: string, m: Mobility, at: HexId, c: MoveCtx = {}): MoveEntry | undefined {
    const o = this.moveLookup?.(kind, key, m, at, c);
    if (o !== undefined) return o;
    return (kind === 'hex' ? this.terrain.hexTerrain[key as TerrainKey] : this.terrain.lineFeatures[key])?.move[m];
  }

  readonly hexes = new Map<HexId, HexRecord>();
  private readonly sides = new Map<string, HexsideRecord>();
  readonly ferryRoutes: FerryRoute[];

  constructor(
    hexList: HexRecord[],
    sidesFile: HexsidesFile,
    readonly terrain: TerrainFile,
    readonly meta: MapMeta,
  ) {
    for (const h of hexList) this.hexes.set(h.id, h);
    for (const s of sidesFile.hexsides) {
      this.sides.set(`${s.hexes[0]}~${s.hexes[1]}`, s);
      this.sides.set(`${s.hexes[1]}~${s.hexes[0]}`, s);
    }
    this.ferryRoutes = sidesFile.ferryRoutes ?? [];
    // 축좌표가 있는 지도면 거리 계산에 등록 (한 번에 한 타이틀만 열려 있다)
    if (hexList.length && hexList[0]!.q !== undefined) {
      const ax = new Map<HexId, { q: number; r: number }>();
      for (const h of hexList) ax.set(h.id, { q: h.q!, r: h.r! });
      setAxialCoords(ax);
      for (const h of hexList) {
        const k = `${Math.floor(h.px.x / MapData.CELL)},${Math.floor(h.px.y / MapData.CELL)}`;
        (this.buckets.get(k) ?? this.buckets.set(k, []).get(k)!).push(h);
      }
    } else setAxialCoords(null);
  }

  private static readonly CELL = 150;
  private readonly buckets = new Map<string, HexRecord[]>();
  get axial(): boolean { return this.buckets.size > 0; }

  /** 지도 좌표 → 가장 가까운 헥스 (축좌표 지도 전용) */
  hexAtPixel(x: number, y: number): HexId | null {
    const cx = Math.floor(x / MapData.CELL), cy = Math.floor(y / MapData.CELL);
    let best: HexRecord | null = null, bd = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const h of this.buckets.get(`${cx + i},${cy + j}`) ?? []) {
        const d = (h.px.x - x) ** 2 + (h.px.y - y) ** 2;
        if (d < bd) { bd = d; best = h; }
      }
    }
    return best && bd < 75 * 75 ? best.id : null;
  }

  /** 헥스변의 하천 종류 (없으면 null) */
  riverKind(a: HexId, b: HexId): RiverKind | null {
    const r = this.side(a, b)?.river;
    return r ? (r === true ? 'minor' : r) : null;
  }

  get grid(): GridSpec {
    const g = this.meta.grid;
    return { dx: g.dx, dy: g.dy, x0: g.x0, y0: g.y0, maxRow: this.meta.numbering.maxRow };
  }

  hex(id: HexId): HexRecord | undefined {
    return this.hexes.get(id);
  }

  /** 특징이 없는 헥스변은 undefined */
  side(a: HexId, b: HexId): HexsideRecord | undefined {
    return this.sides.get(`${a}~${b}`);
  }

  isLand(id: HexId): boolean {
    const h = this.hexes.get(id);
    return !!h && !(h.terrains.length === 1 && WATER.has(h.terrains[0]!));
  }

  neighbors(id: HexId): HexId[] {
    return (this.hexes.get(id)?.neighbors ?? []).filter((n) => this.hexes.has(n));
  }
}

/** 브라우저에서 루트 기준 상대경로로 읽는다 (예: base = 'data/sicily2/') */
export async function loadMapData(base: string): Promise<MapData> {
  const get = <T>(f: string): Promise<T> => loadJSON<T>(base + f);
  const [hexes, sides, terrain, meta] = await Promise.all([
    get<HexRecord[]>('hexes.json'),
    get<HexsidesFile>('hexsides.json'),
    get<TerrainFile>('terrain_types.json'),
    get<MapMeta>('map_meta.json'),
  ]);
  return new MapData(hexes, sides, terrain, meta);
}
