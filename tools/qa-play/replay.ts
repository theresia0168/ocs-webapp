// 진행자 전용: 스냅샷에서 commands.jsonl을 다시 적용해 특정 명령 직전 상태를 찾는다.
// npx vite-node tools/qa-play/replay.ts -- <판> <스냅 번호> find        → 스냅 이후 명령의 시작 위치 찾기·단계 출력
// npx vite-node tools/qa-play/replay.ts -- <판> <스냅 번호> upto <start> <end>  → start..end-1 적용한 상태를 out.json으로
import { readFileSync, writeFileSync } from 'node:fs';
import { MapData } from '../../src/engine/mapdata';
import { bindCtx, describeStep } from '../../src/engine/state';
import { actorOf, applyCommand, mayIssue, type Command } from '../../src/engine/commands';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import type { GameState } from '../../src/engine/game';
import type { Ctx } from '../../src/engine/supply';
const read = (p: string) => JSON.parse(readFileSync(p, 'utf-8'));
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const ctx: Ctx = { map, rules: SICILY2_RULES };
bindCtx(ctx);
const [game, n, op, a1, a2] = process.argv.slice(2).filter((x) => x !== '--');
const dir = `qa-runs/${game}`;
const snap = read(`${dir}/snaps/${n}.json`).game as GameState;
const cmds = readFileSync(`${dir}/commands.jsonl`, 'utf-8').trim().split('\n').map((l) => JSON.parse(l) as { side: string; c: Command });
const cur = read(`${dir}/state.json`) as GameState;
function run(start: number, end: number, verbose: boolean): GameState | null {
  let s = snap;
  for (let i = start; i < end; i++) {
    try {
      const who = actorOf(s, cmds[i]!.c);
      const ok = mayIssue(s, cmds[i]!.c, cmds[i]!.side as 'axis' | 'allied');
      s = applyCommand(ctx, s, cmds[i]!.c);
      if (verbose) console.log(i, cmds[i]!.side, JSON.stringify(cmds[i]!.c).slice(0, 80), '| actor', who, ok ? '' : '⚠ 차례 아님', '→', describeStep(s));
    } catch (e) { if (verbose) console.log(i, '오류', (e as Error).message); return null; }
  }
  return s;
}
if (op === 'find') {
  for (let st = cmds.length - 1; st >= Math.max(0, cmds.length - 400); st--) {
    const r = run(st, cmds.length, false);
    if (r && r.log.length === cur.log.length && JSON.stringify(r.pos) === JSON.stringify(cur.pos) && r.log.at(-1) === cur.log.at(-1)) { console.log('start =', st); run(st, cmds.length, true); break; }
  }
} else if (op === 'upto') {
  const r = run(Number(a1), Number(a2), false);
  if (r) { writeFileSync(`${dir}/replay-out.json`, JSON.stringify(r)); console.log('저장 →', describeStep(r), 'log', r.log.length); }
}
