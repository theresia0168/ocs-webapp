// 명령(docs/multiplayer.md 0단계): 같은 시작 상태 + 같은 명령 기록 → 같은 결과 (온라인 대전·리플레이의 바탕)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MapData, type HexRecord, type TerrainFile } from '../src/engine/mapdata';
import { beginGame, prepareLoaded, reachFor, RuleError, type GameState } from '../src/engine/state';
import { actingSide, currentStep } from '../src/engine/sequence';
import type { Ctx } from '../src/engine/supply';
import { SICILY2_RULES } from '../src/rules/sicily2';
import { attackTargets } from '../src/engine/combat';
import { onMap } from '../src/engine/units';
import { actorOf, applyCommand, cmd, isCommand, mayIssue, rollCheck, type Command } from '../src/engine/commands';
import { buildSicily2Scenario as buildScenario } from '../src/scenarios/sicily2-build';
import { clearPending, pendD, pendL, resolvePendingDrop, resolvePendingLanding } from './sicily2-helpers';
import { sicilyPeek } from '../src/rules/sicily2/state';

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf-8')) as T;
const map = new MapData(read<HexRecord[]>('data/sicily2/hexes.json'), read<any>('data/sicily2/hexsides.json'), read<TerrainFile>('data/sicily2/terrain_types.json'), read<any>('data/sicily2/map_meta.json'));
const ctx: Ctx = { map, rules: SICILY2_RULES };
const start = (id: string, seed: number): GameState => beginGame(ctx, buildScenario(read<any>(`data/sicily2/scenarios/${id}.json`), read<any>('data/sicily2/counters.json'), map, { seed }));

function lcg(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; }

/** 무작위로 명령을 골라 진행하며, 받아들여진 명령만 기록 (JSON으로 한 번 오가게 해서 네트워크와 같게) */
function play(s0: GameState, seed: number, turns: number): { log: Command[]; end: GameState } {
  const r = lcg(seed);
  let s = s0;
  const log: Command[] = [];
  const tryCmd = (c: Command): boolean => {
    const wire = JSON.parse(JSON.stringify(c)) as Command;
    try { s = applyCommand(ctx, s, wire); log.push(wire); return true; } catch (e) { if (e instanceof RuleError) return false; throw e; }
  };
  const t0 = s.pos.turn;
  for (let k = 0; k < 2000 && !s.over && s.pos.turn < t0 + turns; k++) {
    if (s.setupPhase) { tryCmd(cmd('autoAssignSetup', undefined)); tryCmd(cmd('finishSetupSide')); continue; }
    for (const p of [...pendL(s)]) tryCmd(cmd('resolvePendingLanding', p.hex));
    for (const p of [...pendD(s)]) tryCmd(cmd('resolvePendingDrop', p.hex));
    { const w = sicilyPeek(s).dropIntercept; if (w && s.titleWait) tryCmd(cmd('titleCmd', 'dropIntercept', w.candidates[0]!)); }
    const st = currentStep(s.pos), side = actingSide(s.pos);
    if (side && st.groundMove) {
      const mine = s.units.filter((u) => u.side === side && onMap(u) && !u.moved && u.mpSpent === 0);
      for (let i = 0; i < Math.min(5, mine.length); i++) {
        const u = mine[Math.floor(r() * mine.length)]!;
        const reach = [...reachFor(ctx, s, [u.id]).keys()].filter((h) => h !== u.hex);
        if (reach.length) tryCmd(cmd('moveUnits', [u.id], reach[Math.floor(r() * reach.length)]!));
      }
    }
    if (side && (st.id === 'cb.combat' || st.id === 'ex.combat')) {
      for (const [hex, t] of attackTargets(s, ctx, side)) {
        if (!tryCmd(cmd('attack', t.eligible.map((u) => u.id), hex, { askDefender: true }))) continue;
        for (let i = 0; i < 6 && s.pending; i++) {
          const p = s.pending;
          if (p.stage === 'defSupply') tryCmd(cmd('defSupply', true));
          else if (p.stage === 'attacker') tryCmd(cmd('attackerChoice', {}));
          else if (p.stage === 'defender') tryCmd(cmd('defenderChoice', {}));
          else if (p.stage === 'advance') tryCmd(cmd('advance', p.suppliedAttackers.slice(0, 1)));
        }
      }
    }
    tryCmd(cmd('next'));
  }
  return { log, end: s };
}

describe('명령 (온라인·리플레이)', () => {
  it('같은 시작 + 같은 명령 기록 → 같은 결과 (주사위 포함)', () => {
    const { log, end } = play(start('sicily2-1a', 11), 4, 2);
    expect(log.length).toBeGreaterThan(20);
    let s = start('sicily2-1a', 11);
    for (const c of log) s = applyCommand(ctx, s, c);
    expect(JSON.stringify(s)).toBe(JSON.stringify(end));
  }, 120000);

  it('다른 주사위 시드면 결과가 달라질 수 있음 (시드가 실제로 쓰임)', () => {
    const a = start('sicily2-1a', 11), b = start('sicily2-1a', 12);
    expect(a.rng.seed).not.toBe(b.rng.seed);
  });

  it('명령 검사: 모르는 명령·모양이 틀린 데이터는 거부', () => {
    expect(isCommand({ t: 'moveUnits', a: [[], '31.25'] })).toBe(true);
    expect(isCommand({ t: 'hack', a: [] })).toBe(false);
    expect(isCommand({ t: 'moveUnits' })).toBe(false);
    expect(isCommand({ t: '__proto__', a: [] })).toBe(false);
    expect(() => applyCommand(ctx, start('sicily2-1a', 1), { t: 'hack', a: [] } as unknown as Command)).toThrow(RuleError);
  });

  it('차례 검사: 행동 진영만 명령, 턴 준비·지도 트랙은 누구나', () => {
    let s = start('sicily2-1a', 3);
    while (s.setupPhase) s = applyCommand(ctx, applyCommand(ctx, s, cmd('autoAssignSetup', undefined)), cmd('finishSetupSide'));
    for (let i = 0; i < 40 && !actingSide(s.pos); i++) {
      expect(actorOf(s, cmd('next'))).toBe('either');
      s = applyCommand(ctx, s, cmd('next'));
    }
    const side = actingSide(s.pos)!;
    const other = side === 'allied' ? 'axis' : 'allied';
    expect(mayIssue(s, cmd('next'), side)).toBe(true);
    expect(mayIssue(s, cmd('next'), other)).toBe(false);
    expect(mayIssue(s, cmd('setGroundSupport', side, 1), other)).toBe(true);
  });
  it('직접 굴리기: 굴린 사람의 값(salt)이 주사위에 섞이고, 같은 값이면 같은 결과', () => {
    let s = start('sicily2-1a', 5);
    while (s.setupPhase) s = applyCommand(ctx, s, cmd('finishSetupSide')); // 게임 전 배치(시작 모드)
    // 주사위를 쓰는 '다음 단계'가 나올 때까지
    let i = 0;
    while (!rollCheck(ctx, s, cmd('next')).rolls && i++ < 200) s = applyCommand(ctx, s, cmd('next'));
    const rc = rollCheck(ctx, s, cmd('next'));
    expect(rc.rolls).toBe(true);
    expect(rc.rollers.length).toBeGreaterThan(0);
    const a1 = applyCommand(ctx, s, cmd('rolled', 123, cmd('next')));
    const a2 = applyCommand(ctx, s, JSON.parse(JSON.stringify(cmd('rolled', 123, cmd('next')))) as Command);
    expect(JSON.stringify(a1)).toBe(JSON.stringify(a2));
    const b = applyCommand(ctx, s, cmd('rolled', 456, cmd('next')));
    expect(b.rng.seed).not.toBe(a1.rng.seed);
    expect(actorOf(s, cmd('rolled', 1, cmd('next')))).toBe(actorOf(s, cmd('next')));
    expect(() => applyCommand(ctx, s, cmd('rolled', 1, cmd('rolled', 2, cmd('next'))))).toThrow(RuleError);
  });
});

describe('저장 압축 (큰 판)', () => {
  it('큰 저장은 압축되고 그대로 풀리며, 작은 저장·옛 저장은 그대로', async () => {
    const { packSave, unpackSave } = await import('../src/saves');
    const big = JSON.stringify({ app: 'ocs-webapp', units: Array.from({ length: 5000 }, (_, i) => ({ id: `u${i}`, name: '독일 보병 사단', hex: `${i % 60}.${i % 35}` })) });
    const packed = await packSave(big);
    expect(packed.startsWith('OCSZ1:')).toBe(true);
    expect(packed.length).toBeLessThan(big.length / 4);
    expect(await unpackSave(packed)).toBe(big);
    expect(await packSave('{"a":1}')).toBe('{"a":1}');
    expect(await unpackSave('{"a":1}')).toBe('{"a":1}');
  });
});

describe('온라인: 상대 진영의 공수 강하 계획은 보내지 않음 (14.10b)', () => {
  it('stripState는 받는 진영의 계획만 남기고 시드를 지움', async () => {
    const { stripState } = await import('../src/net/room');
    const g = { rng: { seed: 7 }, notices: [], units: [{ id: 'a', side: 'allied' }, { id: 'x', side: 'axis' }], dropPlans: [{ unitId: 'a', hex: '5.05', turn: 3 }, { unitId: 'x', hex: '6.06', turn: 4 }] } as unknown as Parameters<typeof stripState>[0];
    expect(stripState(g, 'allied').dropPlans.map((p) => p.unitId)).toEqual(['a']);
    expect(stripState(g, 'axis').dropPlans.map((p) => p.unitId)).toEqual(['x']);
    expect(stripState(g, 'watch').dropPlans.length).toBe(2);
    expect(stripState(g, 'allied').rng.seed).toBe(0);
  });
});

describe('항모는 항모마다 별개 기지 (18.2, Sicily II 시나리오 3)', () => {
  it('시작부터 같은 헥스의 두 항모에 탑재기가 이름대로 따로 묶임, Ju.88만 활성 (시나리오 3 특별 규칙)', () => {
    const s = start('sicily2-3b', 1);
    const cvs = s.ships.filter((x) => x.kind === 'carrier');
    expect(new Set(cvs.map((x) => x.hex)).size).toBe(1);
    for (const a of s.aircraft.filter((x) => /CV-[IF]/.test(x.name))) {
      const cv = cvs.find((x) => x.id === a.carrierId)!;
      expect(cv).toBeTruthy();
      expect(cv.name.startsWith(a.name.includes('CV-I') ? 'Indom' : 'Formid')).toBe(true);
    }
    expect(s.aircraft.filter((a) => a.active).every((a) => a.name.includes('Ju.88'))).toBe(true);
  });
  it('예전 저장(탑재기가 항모에 안 묶임)도 불러올 때 항모마다 묶임', () => {
    const old = structuredClone(start('sicily2-3b', 1));
    for (const a of old.aircraft) a.carrierId = undefined;
    const g = prepareLoaded(ctx, old);
    const ids = new Set(g.aircraft.filter((a) => /CV-[IF]/.test(a.name)).map((a) => a.carrierId));
    expect(ids.size).toBe(2);
    expect(ids.has(undefined)).toBe(false);
    expect(prepareLoaded(ctx, g)).toBe(g); // 이미 묶였으면 그대로
  });
});
