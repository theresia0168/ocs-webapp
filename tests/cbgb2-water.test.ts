// Case Blue + GBII 물 규칙 (src/rules/cbgb2/water.ts): 1.1f 호수 헥스변 결빙, 해안선은 얼지 않음, 1.1g 큰 호수 결빙, 각주의 막힌 헥스변 4곳, 결빙 전투 칸
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { setAxialCoords } from '../src/engine/hexgrid';
import { MapData, type HexRecord, type TerrainFile } from '../src/engine/mapdata';
import { canEnterForCombat, stepCost } from '../src/engine/movement';
import { cbWeatherText, installCbWeatherTerrain } from '../src/rules/cbgb2';
import { CB_SEA_LINE_SIDES, cbCombatLookup, installCbWater, lakeSideKinds } from '../src/rules/cbgb2/water';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
const D = 'data/cbgb2/';
const hexes = read<HexRecord[]>(D + 'hexes.json');
const map = new MapData(hexes, read<any>(D + 'hexsides.json'), read<TerrainFile>(D + 'terrain_types.json'), read<any>(D + 'map_meta.json'));
installCbWeatherTerrain(map);
installCbWater(map);
afterAll(() => setAxialCoords(null));

/** 지면 상태 g를 북부·남부 모두에 (0 건조, 3 약한 결빙, 4 보통 결빙, 5 강한 결빙) */
const wx = (g: number) => cbWeatherText({ north: g, south: g, limited: false });
const kinds = lakeSideKinds(map);
const key = (a: string, b: string) => (a < b ? `${a}~${b}` : `${b}~${a}`);
const passableLand = (id: string) => { const t = map.hex(id)?.terrains ?? []; return t.length > 0 && t.every((x) => x === 'open' || x === 'lightwoods' || x === 'hills'); };
/** 도로류 없이 땅 헥스 둘 사이에 있는 호수·바다 헥스변 하나 */
const pick = (kind: 'lake' | 'sea') => {
  for (const [k, v] of kinds) {
    if (v !== kind) continue;
    const [a, b] = k.split('~') as [string, string];
    const s = map.side(a, b)!;
    if (s.road || s.track || s.railroad || s.river) continue;
    if (passableLand(a) && passableLand(b)) return [a, b] as const;
  }
  throw new Error(`${kind} 헥스변 없음`);
};

describe('Case Blue 물 (1.1f·1.1g)', () => {
  it('lakeSide를 해안선·호수 헥스변으로 나누고, 각주의 4곳은 해안선', () => {
    const vals = [...kinds.values()];
    expect(vals.filter((v) => v === 'lake').length).toBeGreaterThan(50);
    expect(vals.filter((v) => v === 'sea').length).toBeGreaterThan(10);
    for (const [a, b] of CB_SEA_LINE_SIDES) expect(kinds.get(key(a, b))).toBe('sea');
  });

  it('호수 헥스변: 평소·약한 결빙엔 통행 불가, 보통·강한 결빙엔 얼어서 통행 (이동 효과 없음)', () => {
    const [a, b] = pick('lake');
    for (const g of [0, 3]) expect(stepCost(map, a, b, 'leg', { weather: wx(g) })).toBeNull();
    for (const g of [4, 5]) expect(stepCost(map, a, b, 'leg', { weather: wx(g) })).not.toBeNull();
    // 공격(9.1f)도 같은 판정
    expect(canEnterForCombat(map, a, b, 'leg', false, { weather: wx(0) })).toBe(false);
    expect(canEnterForCombat(map, a, b, 'leg', false, { weather: wx(5) })).toBe(true);
  });

  it('해안선은 얼지 않는다', () => {
    const [a, b] = pick('sea');
    for (const g of [0, 4, 5]) expect(stepCost(map, a, b, 'leg', { weather: wx(g) })).toBeNull();
  });

  it('각주의 막힌 헥스변 4곳: 데이터와 상관없이 도로 없이는 못 건넘', () => {
    for (const [a, b] of CB_SEA_LINE_SIDES) {
      if (!map.isLand(a) || !map.isLand(b)) continue;
      const s = map.side(a, b);
      if (s?.road || s?.track || s?.railroad) continue;
      for (const g of [0, 5]) expect(stepCost(map, a, b, 'leg', { weather: wx(g) }), `${a}~${b}`).toBeNull();
    }
  });

  it('큰 호수 헥스: 강한 결빙에만 들어감 — 궤도 P, 트럭·도보 1', () => {
    const lake = hexes.find((h) => h.terrains.length > 0 && h.terrains.every((t) => t === 'lake'));
    if (!lake) return; // 데이터에 큰 호수 헥스가 없으면 건너뜀
    const from = map.neighbors(lake.id).find((n) => map.isLand(n) && !map.side(n, lake.id))
      ?? map.neighbors(lake.id).find((n) => map.isLand(n));
    expect(from).toBeTruthy();
    expect(stepCost(map, from!, lake.id, 'leg', { weather: wx(4) })).toBeNull();
    const leg = stepCost(map, from!, lake.id, 'leg', { weather: wx(5) });
    if (!map.side(from!, lake.id)?.lakeSide || kinds.get(key(from!, lake.id)) === 'lake') {
      expect(leg).not.toBeNull();
      expect(stepCost(map, from!, lake.id, 'track', { weather: wx(5) })).toBeNull();
    }
  });

  it('결빙 전투 칸 (Terrain Effects on Combat의 Frozen 줄)', () => {
    const at = hexes.find((h) => h.zone?.startsWith('GB'))!.id;
    expect(cbCombatLookup(map, 'hex', 'swamp', at, { weather: wx(3) })).toBeUndefined();
    expect(cbCombatLookup(map, 'hex', 'swamp', at, { weather: wx(4) })?.mod).toEqual({ armor: 'x1/2', mech: '[x1/2]', other: 'x1' });
    expect(cbCombatLookup(map, 'line', 'minorRiver', at, { weather: wx(4) })?.mod.armor).toBe('[x1/2]');
    expect(cbCombatLookup(map, 'line', 'majorRiver', at, { weather: wx(4) })).toBeUndefined();
    expect(cbCombatLookup(map, 'line', 'majorRiver', at, { weather: wx(5) })?.mod).toEqual({ armor: '[x1/2]', mech: '[x1/2]', other: '[x1/2]' });
    expect(cbCombatLookup(map, 'line', 'volgaRiver', at, { weather: wx(5) })?.mod).toEqual({ armor: '[x1/4]', mech: '[x1/3]', other: '[x1/2]' });
    expect(cbCombatLookup(map, 'line', 'lakeSide', at, { weather: wx(4) })?.nameKo).toBe('결빙 호수 헥스변');
    expect(cbCombatLookup(map, 'hex', 'lake', at, { weather: wx(5) })?.mod.armor).toBe('[x0]');
    // 날씨가 CB 날씨가 아니면 바꾸지 않음
    expect(cbCombatLookup(map, 'hex', 'swamp', at, { weather: '맑음' })).toBeUndefined();
  });
});
