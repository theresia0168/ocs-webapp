// Sicily II 4.4 추축 배치 (선택 규칙): 비밀 헥스 기록 → 7월 10일 추축 반응 페이즈에 그 헥스·인접 헥스로 배치
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { actingSide, currentStep } from '../src/engine/sequence';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { AXIS_WAIT_BOX } from '../src/rules/sicily2/axisdeploy';
import { clearPending } from './sicily2-helpers';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('4.4 추축 배치', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const build = () => beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 3, optionals: ['4.4'] }));

  it('세 편제(Ens·Flrd는 Krnr)가 대기 칸으로, 헥스를 기록해야 추축 배치를 마침', () => {
    let s = build();
    const w = s.units.filter((u) => u.hex === AXIS_WAIT_BOX);
    expect(new Set(w.map((u) => u.formation))).toEqual(new Set(['HG.Pz', 'KG Schm', 'KG Krnr']));
    expect(w.some((u) => /^Ge Ens /.test(u.name))).toBe(true);
    s = applyCommand(ctx, s, cmd('autoAssignSetup', 'axis'));
    expect(() => applyCommand(ctx, s, cmd('finishSetupSide'))).toThrow(/4\.4/);
    s = applyCommand(ctx, s, cmd('titleCmd', 'axisDeployPick', 'HG.Pz', '43.12'));
    expect(() => applyCommand(ctx, s, cmd('titleCmd', 'axisDeployPick', 'KG Schm', '43.12'))).toThrow(/다른 편제/);
    s = applyCommand(ctx, s, cmd('titleCmd', 'axisDeployPick', 'KG Schm', '47.20'));
    s = applyCommand(ctx, s, cmd('titleCmd', 'axisDeployPick', 'KG Krnr', '34.14'));
    s = applyCommand(ctx, s, cmd('finishSetupSide'));
    expect(s.log.some((l) => /43\.12|47\.20|34\.14/.test(l) && l.includes('4.4'))).toBe(false); // 기록에 헥스가 드러나지 않음
  });

  it('추축 반응 페이즈 전엔 놓을 수 없고, 그때 기록 헥스·인접에만 놓으며, 다 놓아야 넘어감', () => {
    let s = autoSetupAll(ctx, build());
    clearPending(s);
    const hg = s.units.find((u) => u.hex === AXIS_WAIT_BOX && u.formation === 'HG.Pz')!;
    const picks = (s as any).sicily.axisDeploy.picks as Record<string, string>;
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [hg.id], [], picks['HG.Pz']!))).toThrow(/4\.4/);
    for (let i = 0; i < 20 && !(currentStep(s.pos).id === 're.move' && actingSide(s.pos) === 'axis'); i++) s = applyCommand(ctx, s, cmd('next'));
    expect(currentStep(s.pos).id).toBe('re.move');
    expect(() => applyCommand(ctx, s, cmd('next'))).toThrow(/4\.4/);
    const far = picks['KG Schm']!;
    expect(() => applyCommand(ctx, s, cmd('boxToMap', [hg.id], [], far))).toThrow(/4\.4 B/);
    const adj = map.neighbors(picks['HG.Pz']!).find((h) => map.isLand(h))!;
    s = applyCommand(ctx, s, cmd('boxToMap', [hg.id], [], adj));
    expect(s.units.find((u) => u.id === hg.id)!.hex).toBe(adj);
    for (const f of ['HG.Pz', 'KG Schm', 'KG Krnr']) {
      const ids = s.units.filter((u) => u.hex === AXIS_WAIT_BOX && u.formation === f).map((u) => u.id);
      if (ids.length) s = applyCommand(ctx, s, cmd('boxToMap', ids, [], picks[f]!));
    }
    expect(s.units.some((u) => u.hex === AXIS_WAIT_BOX)).toBe(false);
    expect(() => applyCommand(ctx, s, cmd('next'))).not.toThrow();
  });
});
