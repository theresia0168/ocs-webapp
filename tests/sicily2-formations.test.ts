import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { traceFormationOf } from '../src/rules/sicily2/formations';
import type { GameState } from '../src/engine/game';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('2.4 KG Ens·KG Flrd의 12.6f 묶음', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const s = buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 1 }) as GameState;
  it('편제 값이 없는 Ens·Flrd 유닛을 각각 한 편제로 묶고, 연료 편제는 그대로 없음', () => {
    const ens = s.units.filter((u) => /^Ge Ens /.test(u.name) && !u.dead);
    const flrd = s.units.filter((u) => /^Ge Flrd /.test(u.name) && !u.dead);
    expect(ens.length).toBeGreaterThan(0);
    expect(flrd.length).toBeGreaterThan(0);
    for (const u of ens) { expect(traceFormationOf(s, u)).toBe(u.formation ?? 'KG Ens'); }
    for (const u of flrd) { expect(traceFormationOf(s, u)).toBe(u.formation ?? 'KG Flrd'); }
    const other = s.units.find((u) => u.formation === 'HG.Pz')!;
    expect(traceFormationOf(s, other)).toBe('HG.Pz');
  });
  it('4.4에서 KG Krnr에 합쳐지면 그 편제로', () => {
    const u = { ...s.units.find((x) => /^Ge Ens /.test(x.name))!, formation: 'KG Krnr' };
    expect(traceFormationOf(s, u)).toBe('KG Krnr');
  });
});
