// 마지막 턴이 끝나면 다음 턴의 날씨·지상 지원(1.9a) 굴림 없이 바로 끝남 (앞 턴의 턴 끝 이벤트는 처리)
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

it('시나리오 3을 끝까지: 끝난 뒤 지상 지원·날씨 굴림이 기록되지 않음', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  let s = autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-3b.json'), read('data/sicily2/counters.json'), map, { seed: 7 })));
  for (let i = 0; i < 300 && !s.over; i++) s = applyCommand(ctx, s, cmd('next'));
  expect(s.over).toBe(true);
  const start = s.log.findIndex((l) => l.startsWith(`→ ${s.lastTurn + 1}턴`));
  expect(start).toBeGreaterThan(0);
  expect(s.log.slice(start).some((l) => /지상 지원 폭격|날씨:/.test(l))).toBe(false);
  expect(s.log.slice(start).some((l) => l.startsWith('마지막 턴이 끝났습니다'))).toBe(true);
});
