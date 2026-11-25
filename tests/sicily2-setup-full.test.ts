// Sicily II 6.0 b): 편제 트럭과 노새 포인트는 언제나 가득 실은 채로 배치
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

it('모든 시나리오에서 배치된 편제 트럭·노새는 가득 (6.0 b)', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  for (const e of read('data/sicily2/scenarios/index.json') as Array<{ id: string }>) {
    const s = buildSicily2Scenario(read(`data/sicily2/scenarios/${e.id}.json`), read('data/sicily2/counters.json'), map, { seed: 1 });
    for (const u of s.units.filter((x) => x.kind === 'transport' && !x.dead && x.arrivesTurn === undefined && (x.organic || /Mule/.test(x.name)))) {
      const load = s.dumps.filter((d) => d.onUnitId === u.id).reduce((a, d) => a + d.tokens, 0);
      expect(load, `${e.id} ${u.name}`).toBe(Math.round((u.points ?? 1) * 4));
    }
  }
});
