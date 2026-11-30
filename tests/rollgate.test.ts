// 직접 굴리기: 굴리기 전 창에는 처음부터 정해진 굴림만 — 결과에 딸린 굴림(LST 복귀·노획 등)은 드러나지 않음
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame } from '../src/engine/state';
import { applyCommand, cmd, rollCheck } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import type { Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { shipsDone } from './sicily2-helpers';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const ctx: Ctx = { map, rules: SICILY2_RULES };

describe('굴리기 전 미리보기 (직접 굴리기)', () => {
  it('ALT 상륙 묶음은 9곳 모두 보이고, 결과에 따라 생기는 LST 복귀·노획 묶음은 경우마다 다르면 보이지 않음', () => {
    for (const seed of [3, 11, 27]) {
      const s = shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed }))));
      const rc = rollCheck(ctx, s, cmd('titleCmd', 'landAll'));
      expect(rc.rolls).toBe(true);
      const titles = (rc.groups ?? []).map((g) => g.title);
      // 결과에 딸린 묶음이 미리보기에 있으면, 그 묶음은 굴린 값이 무엇이든 늘 나와야 함 (안 그러면 결과가 새어 나감)
      for (const t of titles) {
        for (const salt of [1, 2, 3, 99, 12345]) {
          const n = applyCommand(ctx, s, cmd('rolled', salt, cmd('titleCmd', 'landAll')));
          expect((n.notices ?? []).slice((s.notices ?? []).length).some((x) => x.title === t)).toBe(true);
        }
      }
      expect(titles.some((t) => /3\.2c|LST 복귀|노획/.test(t))).toBe(false);
      // 결과에 딸린 굴림 알림은 followUp 표시 — 실제로 굴리면 나오기도 하지만 미리보기에는 없음
      const real = applyCommand(ctx, s, cmd('rolled', 7, cmd('titleCmd', 'landAll')));
      for (const n of (real.notices ?? []).slice((s.notices ?? []).length)) if (/3\.2c|노획/.test(n.title)) expect(n.followUp).toBe(true);
    }
  });
});
