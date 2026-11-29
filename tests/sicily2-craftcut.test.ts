import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { cutLandingCraft } from '../src/rules/sicily2/craftcut';
import type { GameState } from '../src/engine/game';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('7월 14일 상륙정·DUKW 줄이기 — 실린 짐', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const fresh = () => {
    const s = buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 1 }) as GameState;
    const tpl = s.units.find((u) => /DUKW/.test(u.name))!;
    for (const u of s.units) if (/DUKW/.test(u.name)) { u.dead = true; u.hex = null; }
    s.ships = s.ships.filter((x) => !x.dukwUnitId);
    for (let i = 0; i < 4; i++) s.units.push({ ...structuredClone(tpl), id: `tD${i}`, dead: false, hex: i < 2 ? 'box:Floating Forces' : '45.19', points: 2 });
    return s;
  };

  it('없어진 DUKW에 보급이 남지 않고, 그 자리에 내림', () => {
    const s = fresh();
    const dukws = s.units.filter((u) => /DUKW/.test(u.name) && !u.dead && u.hex);
    expect(dukws.reduce((a, u) => a + (u.points ?? 1), 0)).toBeGreaterThan(4);
    for (const u of dukws) { u.hex = '45.19'; s.dumps.push({ id: `D${s.nextId++}`, side: u.side, hex: null, tokens: 4, onUnitId: u.id }); }
    const before = s.dumps.reduce((a, d) => a + d.tokens, 0);
    cutLandingCraft(s);
    const live = new Set(s.units.filter((u) => !u.dead).map((u) => u.id));
    expect(s.dumps.filter((d) => d.onUnitId && !live.has(d.onUnitId))).toEqual([]);
    expect(s.dumps.reduce((a, d) => a + d.tokens, 0)).toBe(before);
    expect(s.units.filter((u) => /DUKW/.test(u.name) && !u.dead).reduce((a, u) => a + (u.points ?? 1), 0)).toBe(4);
    for (const u of s.units.filter((x) => /DUKW/.test(x.name) && !x.dead)) {
      expect(s.dumps.filter((d) => d.onUnitId === u.id).reduce((a, d) => a + d.tokens, 0)).toBeLessThanOrEqual((u.points ?? 1) * 4);
    }
  });

  it('빈 것부터 줄임', () => {
    const s = fresh();
    const dukws = s.units.filter((u) => /DUKW/.test(u.name) && !u.dead && u.hex);
    const keep = dukws[0]!;
    s.dumps.push({ id: `D${s.nextId++}`, side: keep.side, hex: null, tokens: 1, onUnitId: keep.id });
    cutLandingCraft(s);
    expect(keep.dead).toBe(false);
  });
});
