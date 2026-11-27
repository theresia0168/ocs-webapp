// Sicily II 1.7b 분견대 카운터 장수 제한
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { currentStep, phasingSide } from '../src/engine/sequence';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import type { GameState } from '../src/engine/game';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('Sicily II: 확장기지 없음 (카운터 시트에 없음)', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  it('트럭을 확장기지로 바꾸는 명령을 막음', () => {
    let s = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-2a.json'), read('data/sicily2/counters.json'), map, { seed: 1 })));
    for (let i = 0; i < 20 && !(currentStep(s.pos).id === 'mv.move' && phasingSide(s.pos) === 'allied'); i++) s = applyCommand(ctx, s, cmd('next'));
    const t = s.units.find((u) => u.kind === 'transport' && !u.dead)!;
    expect(t).toBeTruthy();
    expect(() => applyCommand(ctx, s, cmd('makeExtender', t.id))).toThrow(/확장기지 카운터가 없음/);
  });
});
