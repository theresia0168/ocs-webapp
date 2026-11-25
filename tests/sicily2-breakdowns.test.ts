// Sicily II 1.7b 분견대 카운터 장수 제한
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { currentStep, phasingSide } from '../src/engine/sequence';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { breakdownLimit } from '../src/rules/sicily2/breakdowns';
import type { Ctx } from '../src/engine/supply';
import type { GameState } from '../src/engine/game';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('1.7b 분견대 카운터 장수', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const start = (): GameState => {
    let s = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-2a.json'), read('data/sicily2/counters.json'), map, { seed: 1 })));
    for (let i = 0; i < 20 && !(currentStep(s.pos).id === 'mv.move' && phasingSide(s.pos) === 'allied'); i++) s = applyCommand(ctx, s, cmd('next'));
    return s;
  };
  const fill = (s: GameState, name: string, n: number) => {
    const t = (s.breakdownTemplates.American as Array<{ name: string }>).find((x) => x.name === name)!;
    for (let i = 0; i < n; i++) s.units.push({ ...structuredClone(s.units[0]!), ...t, id: `fake${name}${i}`, side: 'allied', hex: 'box:dummy', dead: false } as never);
  };

  it('장수만큼 살아 있으면 막고, 죽은 것은 다시 씀', () => {
    const s = start();
    expect(breakdownLimit(s, { name: 'US 5-4-3 Brkdwn' })).toBeNull();
    fill(s, 'US 5-4-3 Brkdwn', 2);
    expect(breakdownLimit(s, { name: 'US 5-4-3 Brkdwn' })).toMatch(/1\.7b/);
    s.units.find((u) => u.id === 'fakeUS 5-4-3 Brkdwn0')!.dead = true;
    expect(breakdownLimit(s, { name: 'US 5-4-3 Brkdwn' })).toBeNull();
  });

  it('AR 4 카운터를 다 쓰면 AR 3 분견대로, 둘 다 다 쓰면 막음', () => {
    const s = start();
    const parent = s.units.find((u) => u.side === 'allied' && u.nationality === 'American' && u.combatClass === 'other' && u.steps > 1 && u.stepsLost === 0 && u.ar >= 4 && u.hex && !u.hex.startsWith('box:') && u.mpSpent === 0);
    expect(parent).toBeTruthy();
    if (!parent) return;
    fill(s, 'US 5-4-3 Brkdwn', 2);
    const g = applyCommand(ctx, s, cmd('breakdown', parent.id));
    expect(g.units.find((u) => u.breakdown && u.hex === parent.hex && !u.id.startsWith('fake'))!.name).toBe('US 5-3-3 Brkdwn');
    fill(s, 'US 5-3-3 Brkdwn', 6);
    expect(() => applyCommand(ctx, s, cmd('breakdown', parent.id))).toThrow(/1\.7b/);
  });
});
