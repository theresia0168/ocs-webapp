// Sicily II 선택 규칙(4.1·4.2·4.3·4.5·3.4c)을 모두 켜고 시나리오 5·6을 8월(10턴)까지 단계만 진행: 규칙이 진행을 막아 멈추지 않는지.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MapData, type HexRecord, type TerrainFile } from '../../src/engine/mapdata';
import { advanceStep, autoSetupAll, beginGame, RuleError, type GameState } from '../../src/engine/state';
import { applyCommand, cmd } from '../../src/engine/commands';
import { currentStep, phasingSide } from '../../src/engine/sequence';
import type { Ctx } from '../../src/engine/supply';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import { answerIntercept, pendD, pendL, resolvePendingDrop, resolvePendingLanding, autoLoss } from '../sicily2-helpers';
const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
it('선택 규칙을 모두 켠 시나리오 5·6이 10턴까지 멈추지 않고 진행', async () => {
  const { buildSicily2Scenario } = await import('../../src/scenarios/sicily2-build');
  const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), read<TerrainFile>('data/sicily2/terrain_types.json'), read<any>('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  for (const id of ['sicily2-6b', 'sicily2-5b']) {
    let s: GameState = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed: 5, optionals: ['4.1', '4.2', '4.3', '4.5', '3.4c'] })));
    const reasons = new Map<string, number>();
    let k = 0;
    for (; k < 4000 && !s.over && s.pos.turn < 10; k++) {
      for (const p of [...pendL(s)]) s = resolvePendingLanding(ctx, s, p.hex);
      for (const p of [...pendD(s)]) s = resolvePendingDrop(ctx, s, p.hex);
      s = answerIntercept(ctx, s);
      // 4.5 수비대: 할 일 버튼대로
      for (const td of SICILY2_RULES.titleTodos!(s, ctx)) for (const b of td.buttons) if (b.cmd === 'garrison') {
        const ch = b.args[1] as any; if (ch?.choices?.length) { try { s = applyCommand(ctx, s, cmd('titleCmd', 'garrison', b.args[0] as string, ch.choices[0][1])); } catch (e) { if (!(e instanceof RuleError)) throw e; } }
      }
      for (const td of SICILY2_RULES.titleTodos!(s, ctx)) for (const b of td.buttons) if (b.cmd === 'airborneSkip') s = applyCommand(ctx, s, cmd('titleCmd', 'airborneSkip'));
      try { s = advanceStep(ctx, autoLoss(ctx, s)); } catch (e) {
        if (!(e instanceof RuleError)) throw e;
        const m = `${currentStep(s.pos).id}/${phasingSide(s.pos)}: ${e.message}`; reasons.set(m, (reasons.get(m) ?? 0) + 1);
        if ((reasons.get(m) ?? 0) > 3) break;
      }
    }
    expect([...reasons], id).toEqual([]);
    expect(s.pos.turn, id).toBeGreaterThanOrEqual(10);
    expect(s.log.some((l) => l.includes('3.4c')), id).toBe(true);
  }
}, 600000);
