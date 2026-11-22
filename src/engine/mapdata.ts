// data/<game>/ 의 JSON을 읽어 조회하기 쉬운 형태로 묶는다.
// 데이터 파일은 사용자가 검수한 원본이므로 여기서는 읽기만 한다.

import type { HexId, GridSpec } from './hexgrid';

export type TerrainKey = 'sea' | 'open' | 'lowhills' | 'hills' | 'rough' | 'mountain' | 'lava';
export type Mobility = 'leg' | 'truck' | 'track';

/** TEC 이동 칸 값: 숫자(MP), 'P'(금지), 'All'(MA 전부), 'ot'(다른 지형을 따름), '+3' 같은 가산값 */
export type MoveEntry = number | string;

export interface PortInfo { name?: string; capacity: string; damageTrack?: string[] }

export interface HexFeatures {
  settlement?: 'city' | 'village';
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
  px: { x: number; y: number };
  terrains: TerrainKey[];
  coastal?: boolean;
  underDisplay?: boolean;
  neighbors: HexId[];
  features: HexFeatures;
  review?: string[];
}

export interface HexsideRecord {
  id: string;
  hexes: [HexId, HexId];
  road?: boolean;
  track?: boolean;
  railroad?: boolean;
  river?: boolean;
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
  grid: { dx: number; dy: number; x0: number; y0: number; hexRadius: number };
  numbering: { maxRow: number };
  offMapDisplays?: Record<string, { x0: number; y0: number; x1: number; y1: number }>;
}

export class MapData {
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
    return !!h && !(h.terrains.length === 1 && h.terrains[0] === 'sea');
  }

  neighbors(id: HexId): HexId[] {
    return (this.hexes.get(id)?.neighbors ?? []).filter((n) => this.hexes.has(n));
  }
}

/** 브라우저에서 루트 기준 상대경로로 읽는다 (예: base = 'data/sicily2/') */
export async function loadMapData(base: string): Promise<MapData> {
  const get = async <T>(f: string): Promise<T> => {
    const r = await fetch(base + f, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${base + f} 읽기 실패: ${r.status}`);
    return (await r.json()) as T;
  };
  const [hexes, sides, terrain, meta] = await Promise.all([
    get<HexRecord[]>('hexes.json'),
    get<HexsidesFile>('hexsides.json'),
    get<TerrainFile>('terrain_types.json'),
    get<MapMeta>('map_meta.json'),
  ]);
  return new MapData(hexes, sides, terrain, meta);
}
