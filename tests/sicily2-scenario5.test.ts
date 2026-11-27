// Sicily II 시나리오 5: 상륙·공수 대기는 시작하자마자가 아니라 전투기 소탕·함선 이동 뒤에 단계별로 판정 (규칙서 6.0)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData } from '../src/engine/mapdata';
import { autoSetupAll, beginGame, changeMode } from '../src/engine/state';
import { effectiveMA } from '../src/engine/units';
import { applyCommand, cmd } from '../src/engine/commands';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { drawPath, type Ctx } from '../src/engine/supply';
import { buildSicily2Scenario } from '../src/scenarios/sicily2-build';
import { pendD, pendL, shipsDone } from './sicily2-helpers';
import { currentStep } from '../src/engine/sequence';

const read = (p: string) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf-8'));

describe('시나리오 5 상륙·공수 할 일 (규칙서 6.0)', () => {
  const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
  const ctx: Ctx = { map, rules: SICILY2_RULES };
  const start0 = () => autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 11 })));
  const start = () => shipsDone(ctx, start0());

  it('시작 순서: 함선 이동을 마쳤다고 확인하기 전에는 ALT 판정 불가, 순서 안내가 맨 위에', () => {
    const s = start0();
    const todos = SICILY2_RULES.titleTodos!(s, ctx);
    const road = todos.find((t) => t.steps)!;
    expect(road.steps!.find((x) => x.state === 'now')!.text).toContain('함선 이동');
    expect(todos.some((t) => t.buttons.some((b) => b.cmd === 's5ShipsDone'))).toBe(true);
    expect(todos.some((t) => t.buttons.some((b) => b.cmd === 'landAll' || b.cmd === 'dropAll'))).toBe(false);
    expect(() => applyCommand(ctx, s, cmd('titleCmd', 'landAll'))).toThrow(/함선 이동/);
    const g = shipsDone(ctx, s);
    expect(SICILY2_RULES.titleTodos!(g, ctx).find((t) => t.steps)!.steps!.find((x) => x.state === 'now')!.text).toContain('ALT');
  });

  it('상륙·공수가 따로 나뉘고, 공수에는 규칙서의 소탕 안내와 요격기 강조, 상륙만 따로 판정할 수 있다', () => {
    let s = start();
    const todos = SICILY2_RULES.titleTodos!(s, ctx);
    const texts = todos.map((t) => t.text).join('\n');
    expect(todos.map((t) => t.note).join(' ')).toContain('전투기 소탕'); // 디자이너 안내는 메모로만 (필수 단계 아님)
    expect(todos.filter((t) => !t.steps).every((t) => t.buttons.length > 0)).toBe(true);
    expect(todos.some((t) => t.buttons.some((b) => b.cmd === 'landAll'))).toBe(true);
    const drop = todos.find((t) => t.buttons.some((b) => b.cmd === 'dropAll'))!;
    // 이 시드에서는 추축 활성 전투기가 강하 목표를 요격할 수 있음 → 경고와 지도 강조
    expect(drop.buttons[0]!.label).toContain('요격 가능');
    expect(drop.intercept?.candidates.length).toBeGreaterThan(0);
    const nd = pendD(s).length;
    s = applyCommand(ctx, s, cmd('titleCmd', 'landAll'));
    expect(pendL(s)).toHaveLength(0);
    expect(pendD(s)).toHaveLength(nd); // 공수는 그대로 기다림
    expect(SICILY2_RULES.titleTodos!(s, ctx).some((t) => t.buttons.some((b) => b.cmd === 'landAll'))).toBe(false);
  });

  it('상륙 직후 상륙 후 이동 전에는 전투·이동 모드를 고를 수 있고, 남은 이동력은 새 MA의 1/2 (18.5c·h)', () => {
    let s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const u = s.units.find((x) => x.landedMp !== undefined && !x.dead && x.faces.combat && x.mode === null && x.kind !== 'transport')!;
    expect(u).toBeTruthy();
    const to = u.orientation === 'combat' ? 'move' : 'combat';
    s = changeMode(ctx, s, u.id, to, null);
    const v = s.units.find((x) => x.id === u.id)!;
    expect(v.orientation).toBe(to);
    expect(v.mpSpent).toBe(effectiveMA(v, 'movement') / 2);
    expect(() => changeMode(ctx, s, u.id, 'move', 'reserve')).toThrow(/18\.5c/);
    // 움직이기 시작한 뒤에는 바꿀 수 없음
    const moved = structuredClone(s); moved.units.find((x) => x.id === u.id)!.mpSpent += 1;
    expect(() => changeMode(ctx, moved, u.id, u.orientation, null)).toThrow(/5\.4/);
  });

  it('ALT 판정 알림의 단계마다 그 굴림의 유닛 id (화면이 카운터로 보여 줌)', () => {
    const s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const steps = (s.notices ?? []).filter((n) => n.title.startsWith('ALT')).flatMap((n) => n.steps ?? []);
    expect(steps.length).toBeGreaterThan(0);
    const withUnits = steps.filter((st) => st.unitIds?.length);
    expect(withUnits.length).toBeGreaterThan(0);
    for (const st of withUnits) for (const id of st.unitIds!) expect(st.place).toContain(s.units.find((u) => u.id === id)!.name);
  });

  it('트럭 MP로 적 ZOC에 들어와 멈춘 유닛은 그 헥스에서 오버런할 수 있음 (4.5a A) — 더 이동은 못 함', () => {
    const st0 = shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 12 }))));
    let s = applyCommand(ctx, st0, cmd('titleCmd', 'landAll'));
    const id = s.units.find((u) => u.name === 'CW 1 Canadian ID' && !u.dead)!.id;
    if (s.units.find((u) => u.id === id)!.orientation !== 'move') s = changeMode(ctx, s, id, 'move', null);
    s = applyCommand(ctx, s, cmd('moveUnits', [id], '55.04'));
    const u = s.units.find((x) => x.id === id)!;
    expect(u.zocHalt).toBe(true);
    expect(u.moved).toBe(false);
    expect(() => applyCommand(ctx, s, cmd('moveUnits', [id], '54.04'))).toThrow(/4\.5a A/);
    const after = applyCommand(ctx, s, cmd('overrun', [id], '56.03', true, undefined, id)); // 9.6: 공격측이 밝힌 AR 유닛
    if (after.pending) expect(after.pending.pre?.arAttacker).toBe(id);
    expect(after.log.slice(s.log.length).join(' ')).toMatch(/56\.03/);
    // 방어 유닛이 모두 항복해 ZOC가 없어지면 다시 움직일 수 있음
    const v = after.units.find((x) => x.id === id)!;
    if (!after.pending && !after.units.some((x) => x.side === 'axis' && x.hex === '56.03' && !x.dead)) expect(v.zocHalt).toBeFalsy();
  });

  it('방어 보급 경로 (12.3d·4.5b): 적 전투 유닛 헥스는 모드와 상관없이 못 지나가고, 방어 헥스 자체의 적 ZOC는 방어 유닛이 무효화', () => {
    const st0 = shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 12 }))));
    const s = applyCommand(ctx, st0, cmd('titleCmd', 'landAll'));
    // 56.02에 전투 모드 연합 유닛 → 56.03·55.03은 적 ZOC. 56.03은 추축 방어 유닛이 있어 무효화, 55.04는 56.02와 붙어 있지 않음
    expect(s.units.some((u) => u.hex === '56.02' && u.side === 'allied' && u.orientation === 'combat')).toBe(true);
    expect(drawPath(s, ctx, 'axis', '49.05', '56.03')?.path.slice(-2)).toEqual(['55.04', '56.03']);
    // 55.04에 연합 유닛이 있으면 (이동 모드여도) 그 길은 막힘 — 다른 길도 없어 49.05에서 못 받음
    const c1 = s.units.find((u) => u.name === 'CW 1 Canadian ID')!;
    c1.hex = '55.04'; c1.orientation = 'move';
    expect(drawPath(s, ctx, 'axis', '49.05', '56.03')).toBeNull();
    // 보낸 판처럼 56.02·54.02의 연합 유닛이 상륙 뒤 혼란(DG)이면 ZOC가 없음 (4.5: ZOC는 전투 모드만, DG는 따로인 모드 5.10) → 55.03을 지나 56.03으로
    for (const u of s.units) if ((u.hex === '56.02' || u.hex === '54.02') && u.side === 'allied') u.mode = 'dg';
    const dp = drawPath(s, ctx, 'axis', '49.05', '56.03');
    expect(dp?.path.slice(-2)).toEqual(['55.03', '56.03']);
  });

  it('연합 보급원 (3.1a·19.0e·18.4f D): LST 항구는 적 ZOC여도 아군 전투 유닛이 있으면 보급원 (4.5a F), 1T 항구(스코글리티 43.05)는 보급원 아님', () => {
    const st0 = shipsDone(ctx, autoSetupAll(ctx, beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed: 12 }))));
    const s = applyCommand(ctx, st0, cmd('titleCmd', 'landAll'));
    const lst = s.ships.find((x) => x.side === 'allied' && /LST/.test(x.name) && !x.dead)!;
    lst.hex = '55.06'; lst.portDeployed = true; lst.deployedAt = 'old';
    const al = s.units.find((u) => u.side === 'allied' && u.hex && map.hex(u.hex) && !u.dead && u.faces.combat?.attackCapable)!;
    al.hex = '55.06';
    const ax = s.units.find((u) => u.side === 'axis' && !u.dead && u.hex && map.hex(u.hex) && u.faces.combat?.attackCapable && !u.coastal)!;
    ax.hex = map.neighbors('55.06').find((h) => map.isLand(h) && !s.units.some((u) => u.hex === h))!; ax.orientation = 'combat'; ax.mode = null; ax.outOfSupply = false;
    expect(SICILY2_RULES.supplySources(s, map, 'allied')).toContain('55.06');
    // 18.4f E: 전환한 페이즈에는 작동 안 함 — 다음 페이즈부터 보급원
    lst.deployedAt = `${s.pos.turn}:${s.pos.playerTurn}:${currentStep(s.pos).phase}`;
    expect(SICILY2_RULES.supplySources(s, map, 'allied')).not.toContain('55.06');
    lst.deployedAt = 'old';
    // 아군 전투 유닛이 없으면 ZOC가 무효화되지 않아 보급원 아님
    for (const u of s.units) if (u.side === 'allied' && u.hex === '55.06') u.hex = '54.02';
    expect(SICILY2_RULES.supplySources(s, map, 'allied')).not.toContain('55.06');
    // 1T 항구는 연합 소유여도 보급원 아님 (19.0e: 1 SP 미만)
    s.ports['43.05'] = { owner: 'allied', hits: 0, usedT: 0 };
    expect(SICILY2_RULES.supplySources(s, map, 'allied')).not.toContain('43.05');
  });

  it('상륙정으로 들어온 페이즈에는 철도 수송을 못 씀 (4.7d)', () => {
    let s = applyCommand(ctx, start(), cmd('titleCmd', 'landAll'));
    const u = s.units.find((x) => x.landedMp !== undefined && !x.dead && x.faces.combat && x.mode === null && x.kind !== 'transport')!;
    if (u.orientation !== 'move') s = changeMode(ctx, s, u.id, 'move', null);
    expect(() => applyCommand(ctx, s, cmd('rail', [u.id], 0, u.hex!, u.hex!))).toThrow(/4\.7d/);
  });

  it('이번 턴 공수 강하한 유닛은 지도 칩 빈헥스공격 (3.3f), 공격하면 사라짐', () => {
    const s = start();
    const u = s.units.find((x) => x.hex && !x.hex.startsWith('box:') && !x.dead && x.faces.combat?.attackCapable)!;
    (s as any).sicily = { ...(s as any).sicily, droppedTurn: { [u.id]: s.pos.turn } };
    expect(SICILY2_RULES.unitChips!(s, u)).toEqual([{ t: '빈헥스공격', k: 'act' }]);
    u.attacked = true;
    expect(SICILY2_RULES.unitChips!(s, u)).toEqual([]);
  });
});
