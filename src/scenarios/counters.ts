// data/<game>/counters.json (카운터 이미지에서 받아 적은 수치) → 엔진 객체.
// 생성 도구: tools/counters/build_counters.py

import type { HexId } from '../engine/hexgrid';
import { makeUnit, type Aircraft, type AirType, type Ship, type Unit, type UnitDef, type UnitFace } from '../engine/units';

export interface CounterUnit {
  n: number; id: string; name: string; side: 'axis' | 'allied'; nationality: string; images: [string, string | null];
  kind: UnitDef['kind']; type: string; size?: string; combatClass: UnitDef['combatClass']; at: UnitDef['at'];
  ar: number; re: number; steps: number; faces: { combat?: UnitFace; move: UnitFace };
  range?: number; noRebuild?: boolean; para?: boolean; engineer?: boolean; breakdown?: boolean; coastalDefense?: boolean;
  formation?: string; points?: number; pointsFlip?: number; organic?: boolean; notes?: string;
}
export interface CounterAir {
  n: number; id: string; name: string; side: 'axis' | 'allied'; nationality: string; images: [string, string | null];
  airType: AirType; range: number;
  full: { airCombat: number; airCombatParen: boolean; barrage: number; torpedo: boolean; capacityT?: number };
  reduced: { airCombat: number; airCombatParen: boolean; barrage: number; torpedo: boolean; capacityT?: number };
  integralGlider?: boolean;
}
export interface CounterShip {
  n: number; id: string; name: string; side: 'axis' | 'allied'; nationality: string; images: [string, string | null];
  kind: Ship['kind']; class?: string; barrage?: number; barrageDamaged?: number; flak?: number; range?: number; protection?: number; capacity?: number;
}
export interface CounterFile {
  units: CounterUnit[];
  aircraft: CounterAir[];
  ships: CounterShip[];
  formations: Array<{ n: number; name: string; side: string; formation: string }>;
}

export async function loadCounters(base: string): Promise<CounterFile> {
  const r = await fetch(base + 'counters.json', { cache: 'no-store' });
  if (!r.ok) throw new Error(`${base}counters.json 읽기 실패`);
  return (await r.json()) as CounterFile;
}

/** 파일명의 공백은 복사할 때 _로 바꿨다 (assets/counters/<게임>/) */
const img = (i: [string, string | null]): [string, string | null] => [i[0].replace(/ /g, '_'), i[1] ? i[1].replace(/ /g, '_') : null];

/** VASSAL 카운터 이름 앞의 국적 표기 */
const AIR_TYPE_MAP: Record<string, AirType> = { F: 'F', T: 'T', S: 'S', Tpt: 'Tpt', 'T/Tpt': 'T/Tpt' };

/** 카운터 1장 → 지도 위 유닛. 같은 카운터를 여러 장 쓰는 경우(트럭·분견대) suffix로 id 구분 */
export function unitFromCounter(c: CounterUnit, hex: HexId | null, suffix = ''): Unit {
  const def: Partial<UnitDef> & Pick<UnitDef, 'id' | 'side' | 'name' | 'faces'> = {
    id: c.id + suffix, side: c.side, name: c.name, nationality: c.nationality,
    type: c.type === 'unit' ? (c.combatClass === 'armor' ? 'arm' : c.combatClass === 'mech' ? 'mech' : 'inf') : c.type === 'art' ? 'art' : c.type,
    kind: c.kind, combatClass: c.combatClass, at: c.at, ar: c.ar, re: c.re, steps: c.steps,
    faces: c.faces, range: c.range, noRebuild: c.noRebuild, para: c.para, engineer: c.engineer, breakdown: c.breakdown,
    formation: c.formation, points: c.points, organic: c.organic, images: img(c.images),
  };
  const u = makeUnit(def, hex);
  // 편제 트럭은 카운터에 용량이 T로 적혀 있음 (Sicily II 1.6a: 6T·4T·2T) → 수송 포인트(1 = 4T)로
  if (c.organic && c.points) u.points = c.points / 4;
  if (c.coastalDefense) u.coastal = true; // Sicily II 2.6 해안 방어(CD) 유닛
  return u;
}

export function aircraftFromCounter(c: CounterAir, base: string | null, suffix = ''): Aircraft {
  return {
    id: c.id + suffix, side: c.side, name: c.name, nationality: c.nationality, airType: AIR_TYPE_MAP[c.airType] ?? 'T',
    range: c.range, full: c.full, reduced: c.reduced, images: img(c.images), stepsLost: 0, active: true, base, flown: false, dead: false,
  };
}

export function shipFromCounter(c: CounterShip, hex: HexId | null, suffix = ''): Ship {
  return {
    id: c.id + suffix, side: c.side, name: c.name, nationality: c.nationality, kind: c.kind, barrage: c.barrage ?? 0, barrageDamaged: c.barrageDamaged ?? 0,
    range: c.range ?? 0, flak: c.flak ?? 0, protection: c.protection ?? 1, slow: c.kind === 'landingCraft', damaged: false, dg: false,
    hex, mpSpent: 0, firedGroundTurn: null, firedPhase: false, capacity: c.capacity, dead: false, images: img(c.images),
  };
}
