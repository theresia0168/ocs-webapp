// QA 플레이 도구: 진영 하나를 맡은 플레이어(사람·AI)가 전장의 안개(4.9a) 안에서 보고 명령을 낸다.
// 상태는 qa-runs/<판 이름>/state.json, 낸 명령은 commands.jsonl (재현용). 진영마다 본 기록·알림 위치를 따로 기억.
// 쓰는 법 (ocs-webapp 폴더에서):
//   npx vite-node tools/qa-play/play.ts -- <판> new [seed]          새 판 (Sicily II 시나리오 5, 선택 규칙 없음)
//   npx vite-node tools/qa-play/play.ts -- <판> status <side>       지금 단계·누구 차례·결정 대기·할 일·새 기록·새 알림
//   ... units <side> [헥스]   내 유닛·보급·항공기·함선     ... enemy <side>   보이는 적 (스택 맨 위만)
//   ... hex <side> <헥스> [반경]   지형·도로·도시·항구와 그 헥스에 보이는 것
//   ... reach <side> <id,id,...>   이 스택이 지금 갈 수 있는 헥스 (MP)
//   ... do <side> '<JSON 명령>'    예: '{"t":"next","a":[]}', '{"t":"moveUnits","a":[["U1","U2"],"43.12"]}'
//   ... log <side> [n]           최근 기록 n줄 (상대 비공개 행동은 가림)
// ⚠ 플레이어는 state.json을 직접 읽지 않는다 (상대 정보가 다 들어 있음). 이 도구의 출력만 본다.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { MapData } from '../../src/engine/mapdata';
import { beginGame, bindCtx, describeStep, moveContext, RuleError } from '../../src/engine/state';
import { currentStep } from '../../src/engine/sequence';
import { actorOf, applyCommand, cmd, isCommand, mayIssue, type Command } from '../../src/engine/commands';
import { visibleTop, visibleTopAir } from '../../src/engine/fog';
import { reachable } from '../../src/engine/movement';
import { airCombatWaiting } from '../../src/engine/air';
import { allowedBases, setupPending } from '../../src/engine/setup';
import { fuelSingle, hasFuel, needsFuel } from '../../src/engine/supply';
import { sicilyPeek } from '../../src/rules/sicily2/state';
import { victoryOutlook } from '../../src/rules/sicily2/victory';
import { SICILY2_RULES } from '../../src/rules/sicily2';
import { buildSicily2Scenario } from '../../src/scenarios/sicily2-build';
import { splitOwn, type GameState } from '../../src/engine/game';
import type { Ctx } from '../../src/engine/supply';
import type { Side, Unit } from '../../src/engine/units';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf-8'));
const map = new MapData(read('data/sicily2/hexes.json'), read('data/sicily2/hexsides.json'), read('data/sicily2/terrain_types.json'), read('data/sicily2/map_meta.json'));
const ctx: Ctx = { map, rules: SICILY2_RULES };
bindCtx(ctx); // 앱처럼 규칙 문맥을 묶는다 — 없으면 LST 복귀(3.2c C) 같은 act() 뒤처리가 빠짐

const [game, op, ...rest] = process.argv.slice(2).filter((x) => x !== '--');
if (!game || !op) { console.log('사용: play.ts <판> <new|status|units|enemy|hex|reach|do|log> ...'); process.exit(1); }
const dir = `qa-runs/${game}`;
const statePath = `${dir}/state.json`, metaPath = `${dir}/meta.json`;
type Meta = { log: Record<Side, number>; notices: Record<Side, number> };
const KO: Record<Side, string> = { axis: '추축', allied: '연합' };

function load(): GameState { return read(statePath) as GameState; }
function save(s: GameState): void { writeFileSync(statePath, JSON.stringify(s)); }
function meta(): Meta { return existsSync(metaPath) ? read(metaPath) : { log: { axis: 0, allied: 0 }, notices: { axis: 0, allied: 0 } }; }
function sideArg(x: string | undefined): Side { if (x !== 'axis' && x !== 'allied') { console.log('진영은 axis 또는 allied'); process.exit(1); } return x; }

const onMapHex = (h: string | null | undefined): h is string => !!h && !h.includes(':');
/** 상대 비공개 행동의 기록 줄은 가림 */
const logLine = (s: GameState, i: number, me: Side): string => (s.logPriv?.[i] && s.logPriv[i] !== me ? `(${KO[s.logPriv[i]!]} 비공개 행동)` : s.log[i]!);

/** 지도에 없는 유닛의 자리: 실은 배의 헥스, 시나리오 5 상륙·강하 대기, 증원 */
function whereOff(s: GameState, u: Unit): string {
  if (u.dead) return '죽음';
  if (u.arrivesTurn !== undefined) return `증원 ${u.arrivesTurn}턴`;
  const sh = u.onShip ? s.ships.find((x) => x.id === u.onShip) : undefined;
  if (sh?.hex) return `${sh.hex} (${sh.id}에 실림)`;
  const x = sicilyPeek(s);
  const pl = x.pendingLandings?.find((p) => p.unitIds.includes(u.id));
  if (pl) return `${pl.hex} 상륙 대기`;
  const pd = x.pendingDrops?.find((p) => p.unitIds.includes(u.id));
  if (pd) return `${pd.hex} 공수 강하 대기`;
  return '?';
}

function unitLine(s: GameState, u: Unit): string {
  const f = u.orientation === 'combat' ? u.faces.combat ?? u.faces.move : u.faces.move;
  const bits = [
    `${u.id} ${u.name}`, `@${u.hex ?? whereOff(s, u)}`,
    `${u.orientation === 'combat' ? '전투' : '이동'}면${u.mode ? `·${u.mode}` : ''}`, `힘 ${f?.strength ?? '-'} MA ${f?.ma ?? '-'}(${f?.mobility ?? '-'})`,
    `AR ${u.ar} RE ${u.re}`, `스텝 ${u.steps - u.stepsLost}/${u.steps}`,
  ];
  if (u.mpSpent) bits.push(`MP 씀 ${u.mpSpent}`);
  if (u.moved) bits.push('이동 끝');
  if (u.outOfSupply) bits.push('보급 끊김');
  if (u.internal && u.internal !== 'ok') bits.push(`내부비축 ${u.internal}`);
  if (u.fuel !== 'none') bits.push(`연료 ${u.fuel}`);
  if (u.formation) bits.push(`편제 ${u.formation}`);
  if (u.points !== undefined) bits.push(`포인트 ${u.points}`);
  const load = s.dumps.filter((d) => d.onUnitId === u.id).reduce((a, d) => a + d.tokens, 0);
  if (load) bits.push(`실은 보급 ${load}T`);
  if (u.onShip) { const sh = s.ships.find((x) => x.id === u.onShip); bits.push(`함선 ${u.onShip}에${sh?.hex ? ` (배는 ${sh.hex})` : ''}`); }
  return bits.join(' | ');
}

/** 4.9: 상대 진영 알림은 publicLines만, 한 진영 전용 줄(§side§)은 그 진영만 — 화면(main.ts)과 같은 거르기 */
function noticeLines(n: NonNullable<GameState['notices']>[number], me: Side): string[] {
  const ls = n.owner && n.owner !== me && n.publicLines ? n.publicLines : n.lines;
  return ls.flatMap((l) => { const o = splitOwn(l); return o.side && o.side !== me ? [] : [o.text]; });
}

function newNotices(s: GameState, m: Meta, me: Side): string[] {
  const all = s.notices ?? [];
  if (m.notices[me] > all.length) m.notices[me] = 0;
  const out = all.slice(m.notices[me]).map((n) => `■ ${n.title}${n.tone ? ` [${n.tone}]` : ''}\n${noticeLines(n, me).map((l) => `   ${l}`).join('\n')}${(n.steps ?? []).map((st) => `\n   · ${st.place}: ${st.dice.length ? st.dice.join(',') : '굴림 없음 (정해진 값)'}${st.mod ? ` (${st.mod})` : ''} → ${st.result}`).join('')}`);
  m.notices[me] = all.length;
  return out;
}

function newLog(s: GameState, m: Meta, me: Side): string[] {
  if (m.log[me] > s.log.length) m.log[me] = 0;
  const out: string[] = [];
  for (let i = m.log[me]; i < s.log.length; i++) out.push(logLine(s, i, me));
  m.log[me] = s.log.length;
  return out.filter((l, i, a) => !(l.startsWith('(') && a[i - 1] === l)); // 가린 줄 연달아 하나로
}

function pendingLines(s: GameState, me?: Side): string[] {
  const out: string[] = [];
  if (s.pending && s.pending.stage !== 'done') out.push(`전투 진행 중: ${JSON.stringify({ hex: (s.pending as { hex?: string }).hex, stage: s.pending.stage, attacker: s.pending.attackerSide })}`);
  if (s.pending && s.pending.stage === 'defSupply') out.push(`  방어 보급 (9.5B, 방어측이 정함): {"t":"defSupply","a":[true]} 냄 / {"t":"defSupply","a":[false]} 안 냄 — 둘째 인자로 방어 AR 유닛 id를 줄 수 있음`);
  if (s.pendingLoss) out.push(`손실 고르기: ${s.pendingLoss.hex} ${s.pendingLoss.n}스텝 (${KO[s.pendingLoss.side]}) — chooseLoss`);
  if (s.pendingDisplace) out.push(`수송 포인트 이탈 위치: ${s.pendingDisplace.from} (${KO[s.pendingDisplace.side]}) — chooseDisplace`);
  if (s.pendingIntercept) {
    // 4.9a: 상대 임무의 짐(유닛 id)·기체 id는 숨김 — 종류·목표·기체 수와 결정할 진영만
    const pi = s.pendingIntercept;
    const decider: Side = pi.stage === 'abort' ? pi.side : pi.side === 'axis' ? 'allied' : 'axis';
    const stageKo = pi.stage === 'base' ? '목표 기지에서 뺄 항공기 (14.3d A)' : pi.stage === 'abort' ? '임무기 이탈 (14.3d)' : '요격 (14.5)';
    out.push(`항공 임무 결정 대기 — ${stageKo}: ${KO[pi.side]} ${pi.opts.type} 임무 → ${pi.target}, 임무기 ${pi.missionIds.length}기 · 결정할 진영 ${KO[decider]}`
      + (me === pi.side ? ` · 임무기 ${pi.missionIds.join(',')}` : '')
      + (me === decider && pi.candidates.length && pi.stage !== 'abort' ? ` · 고를 수 있는 기체 ${pi.candidates.join(',')}` : ''));
  }
  if (s.airCombat) {
    const w = airCombatWaiting(s);
    const last = s.airCombat.rounds.at(-1);
    out.push(`공중전 진행 중 (${s.airCombat.kind}) — ${w ? `${KO[w.side]}이 ${w.role === 'atk' ? '공격기' : '맞설 기체'}를 고를 차례 (airPick 기체id, 또는 airAuto 진영)` : '처리 중'}`
      + (w ? `\n   후보: ${w.candidates.map((a) => `${a.id} ${a.name}`).join(', ')}${w.against ? `\n   상대 공격기: ${w.against.name}` : ''}` : '')
      + (last ? `\n   지난 라운드: ${last.aName} vs ${last.dName} 주사위 ${last.dice.join('+')} → ${last.result}${last.losses.map((l) => ` · ${l.name} ${l.killed ? '격추' : l.hit ? '피해' : '무사'}`).join('')}` : '')
      + `\n   자동으로 고르는 진영: ${(s.airCombat.auto ?? []).map((x) => KO[x as Side]).join(', ') || '없음'}`);
  }
  if (s.pendingReturn) out.push(`귀환 기지 고르기 (${KO[s.pendingReturn.side]}) — chooseReturn`);
  if (s.titleWait) out.push(`타이틀 결정 대기 (${KO[s.titleWait.side]}): ${s.titleWait.text}`);
  if (s.supplyToPlace?.length) out.push(`받은 보급 놓기: ${s.supplyToPlace.map((x) => `${x.id} ${x.tokens}T (${x.why}, ${KO[x.side]})`).join(', ')} — placeArrivedSupply`);
  if (s.setupPhase) out.push(`게임 전 배치 중: ${JSON.stringify(s.setupPhase)}`);
  if (s.airActivation && !s.airActivation.done) out.push(`활성 추축 항공 고르기: ${JSON.stringify(s.airActivation.rolls)}`);
  return out;
}

function status(s: GameState, me: Side, m: Meta): void {
  const actor = actorOf(s, cmd('next'));
  console.log(`== ${describeStep(s)} (단계 ${JSON.stringify(s.pos)}) · 마지막 턴 ${s.lastTurn}${s.over ? ' · 게임 끝' : ''}`);
  if (s.over) console.log('게임이 끝났습니다 — 아래 판정이 최종 결과');
  else console.log(`지금 행동할 진영: ${actor === 'either' ? '누구나' : KO[actor]}${actor === me || actor === 'either' ? ' ← 당신 차례' : ' (기다림)'}`);
  for (const l of pendingLines(s, me)) console.log(`! ${l}`);
  // 게임 전 배치: 남은 항공기와 고를 수 있는 기지, 명령 (화면의 배치 창과 같은 정보)
  const wait = setupPending(s).filter((a) => a.side === me);
  if (wait.length) {
    const groups = new Map<string, string[]>();
    for (const a of wait) groups.set(a.setup!, [...(groups.get(a.setup!) ?? []), a.id]);
    console.log(`할 일: 배치 대기 항공기 ${wait.length}기를 기지에 — 자동: {"t":"autoAssignSetup","a":["${me}"]}`);
    for (const [k, ids] of groups) { const g = s.setupGroups?.[k]; console.log(`   ${g?.label ?? k}: ${ids.join(',')} → 기지 ${g ? allowedBases(s, ctx, g).join(' ') : '?'} — {"t":"assignSetupBase","a":[["id",...],"기지"]}`); }
  }
  // 승리 조건 칸 (시나리오 4~6): 지금 점수, 다음 상황 점수 판정, 끝까지 갔을 때의 예상
  const vo = s.over ? null : victoryOutlook(s, ctx); // 끝난 판은 예상 대신 아래 최종 판정만
  if (vo) { console.log('-- 승리 조건 (5.0)'); for (const l of vo) console.log(`   ${l}`); }
  for (const t of ctx.rules.titleTodos?.(s, ctx) ?? []) {
    if (t.side && t.side !== me) { console.log('· (상대 결정 대기)'); continue; }
    console.log(`할 일: ${t.text}${t.note ? ` — ${t.note}` : ''}`);
    for (const st of t.steps ?? []) console.log(`   [${st.state}] ${st.text}`);
    for (const b of [...t.buttons, ...(t.more?.buttons ?? [])]) console.log(`   버튼 "${b.label}" → {"t":"titleCmd","a":${JSON.stringify([b.cmd, ...b.args])}}`);
  }
  const no = newNotices(s, m, me);
  if (no.length) console.log(`-- 새 알림 --\n${no.join('\n')}`);
  const lg = newLog(s, m, me);
  if (lg.length) console.log(`-- 새 기록 (${lg.length}줄) --\n${lg.slice(-60).join('\n')}${lg.length > 60 ? `\n(앞 ${lg.length - 60}줄은 log 명령으로)` : ''}`);
  if (s.over || s.pos.turn > s.lastTurn) { const v = ctx.rules.victory?.evaluate(s, ctx); if (v) console.log(`판정: ${v.verdict}\n${v.lines.join('\n')}`); }
}

function units(s: GameState, me: Side, hex?: string): void {
  const us = s.units.filter((u) => u.side === me && !u.dead && (!hex || u.hex === hex));
  const where = (u: Unit) => (onMapHex(u.hex) ? 0 : u.hex ? 1 : 2);
  for (const u of us.sort((a, b) => where(a) - where(b) || String(a.hex).localeCompare(String(b.hex)))) if (u.hex || !hex) console.log(unitLine(s, u));
  if (hex) return;
  const ds = s.dumps.filter((d) => d.side === me && !d.onUnitId);
  if (ds.length) console.log(`-- 보급 저장소 --\n${ds.map((d) => `${d.id} @${d.hex} ${d.unlimited ? '무제한' : `${d.tokens}T`}`).join('\n')}`);
  const air = s.aircraft.filter((a) => a.side === me && !a.dead);
  if (air.length) console.log(`-- 항공기 --\n${air.map((a) => `${a.id} ${a.name} ${a.setup ? '배치 대기' : `기지 ${a.base ?? '-'}`} ${(a as { arrivesTurn?: number }).arrivesTurn !== undefined ? `증원 ${(a as { arrivesTurn?: number }).arrivesTurn}턴 도착 · ` : ''}${a.active ? '활성' : '비활성'} 스텝손실 ${a.stepsLost}${(a as { used?: boolean }).used ? ' 출격함' : ''}`).join('\n')}`);
  const sh = s.ships.filter((x) => x.side === me && !x.dead);
  if (sh.length) console.log(`-- 함선 --\n${sh.map((x) => `${x.id} ${x.name} @${x.hex}${x.arrivesTurn !== undefined ? ` (${x.arrivesTurn}턴 도착 예정 — 아직 못 씀)` : ''} ${x.kind}${x.capacity !== undefined ? ` 용량 ${x.capacity}` : ''}${x.nationality ? ` ${x.nationality}` : ''}`).join('\n')}`);
  const ab = s.airbases.filter((b) => b.side === me);
  if (ab.length) console.log(`-- 항공 기지 --\n${ab.map((b) => `${b.hex} 레벨 ${b.level} · 항공기 ${s.aircraft.filter((a) => !a.dead && a.base === b.hex).length}기`).join('\n')}`);
  console.log(`예비 마커 ${s.reserveMarkers?.[me] ?? '-'}`);
}

function enemy(s: GameState, me: Side): void {
  const foe: Side = me === 'axis' ? 'allied' : 'axis';
  const byHex = new Map<string, Unit[]>();
  for (const u of s.units) if (u.side === foe && !u.dead && onMapHex(u.hex)) byHex.set(u.hex!, [...(byHex.get(u.hex!) ?? []), u]);
  for (const [h, us] of [...byHex].sort()) {
    const top = visibleTop(us)!;
    const f = top.orientation === 'combat' ? top.faces.combat ?? top.faces.move : top.faces.move;
    console.log(`${h}: 맨 위 ${top.name} (${top.orientation === 'combat' ? '전투' : '이동'}면, 힘 ${f?.strength ?? '-'}${top.mode === 'strat' ? ', 전략 이동' : ''}${top.outOfSupply ? ', 보급 끊김' : ''}) — 스택 속은 안 보임`);
  }
  const bases = new Map<string, typeof s.aircraft>();
  for (const a of s.aircraft) if (a.side === foe && !a.dead && onMapHex(a.base)) bases.set(a.base!, [...(bases.get(a.base!) ?? []), a]);
  for (const [h, as] of bases) console.log(`항공 기지 ${h}: 맨 위 ${visibleTopAir(as)?.name}`);
  for (const x of s.ships) if (x.side === foe && !x.dead && x.hex) console.log(`함선 ${x.name} [${x.id}] @${x.hex}`);
  if (s.hedgehogs.length) console.log(`진지(양측): ${s.hedgehogs.map((h) => `${h.hex}(${h.level})`).join(', ')}`);
}

function hexInfo(s: GameState, me: Side, id: string, r: number): void {
  const seen = new Set([id]); let ring = [id];
  for (let i = 0; i < r; i++) { const nx: string[] = []; for (const h of ring) for (const n of map.neighbors(h)) if (!seen.has(n)) { seen.add(n); nx.push(n); } ring = nx; }
  for (const h of [...seen].sort()) {
    const rec = map.hex(h);
    if (!rec) { console.log(`${h}: 없는 헥스`); continue; }
    const f = rec.features;
    const sides = map.neighbors(h).map((n) => { const sd = map.side(h, n); const k = [sd?.road && '도로', sd?.track && '소로', sd?.railroad && '철도', map.riverKind(h, n)].filter(Boolean); return k.length ? `${n}:${k.join('+')}` : ''; }).filter(Boolean);
    const mine = s.units.filter((u) => u.hex === h && u.side === me && !u.dead).length;
    const foeUs = s.units.filter((u) => u.hex === h && u.side !== me && !u.dead);
    console.log(`${h}: ${rec.terrains.join('/')}${f.settlement ? ` ${f.settlement}` : ''}${f.names?.length ? ` "${f.names.join('/')}"` : ''}${f.port || f.ports ? ' 항구' : ''}${rec.coastal ? ' 해안' : ''}${f.nrp ? ' NRP' : ''}${(() => { const b = s.airbases.find((x) => x.hex === h); return b ? ` 항공기지(${KO[b.side]} 레벨 ${b.level})` : ''; })()}`
      + `${sides.length ? ` | ${sides.join(' ')}` : ''}${mine ? ` | 아군 ${mine}` : ''}${foeUs.length ? ` | 적 맨 위 ${visibleTop(foeUs)!.name}` : ''} | 통제 ${s.control[h] ? KO[s.control[h] as Side] : '-'}`);
  }
}

function reach(s: GameState, me: Side, ids: string[]): void {
  const mc = moveContext(s);
  if (!mc) { console.log('지금은 이동 단계가 아님'); return; }
  const us = ids.map((i) => s.units.find((u) => u.id === i)).filter((u): u is Unit => !!u && u.side === me);
  // 12.5a: 연료가 필요한데 받을 곳이 없으면 움직일 수 없음 — 갈 수 있는 곳보다 먼저 알림
  const noFuel = us.filter((u) => needsFuel(u) && !hasFuel(s, ctx, u) && (() => { try { const c = structuredClone(s); fuelSingle(c, ctx, c.units.find((x) => x.id === u.id)!); return false; } catch { return true; } })());
  if (noFuel.length) console.log(`⚠ 연료 없음 — 움직일 수 없음 (12.5a): ${noFuel.map((u) => u.name).join(', ')}. 아래는 연료를 받았을 때 갈 수 있는 곳`);
  const rch = reachable(s, map, us, mc.phase, ctx.rules.forbiddenHex);
  console.log([...rch].filter(([h]) => h !== us[0]?.hex).map(([h, n]) => `${h}(${n.spent}${n.stop ? '!' : ''})`).sort().join(' ') || '갈 곳 없음');
}

/** 스냅샷: AAR 화면 캡처용 (진행자만 본다). 앱에 불러올 수 있는 저장 파일 모양 */
function snap(st: GameState, who: Side | 'auto', label: string): void {
  mkdirSync(`${dir}/snaps`, { recursive: true });
  const idx = `${dir}/snaps/index.jsonl`;
  const n = String((existsSync(idx) ? readFileSync(idx, 'utf-8').split('\n').filter(Boolean).length : 0) + 1).padStart(3, '0');
  writeFileSync(`${dir}/snaps/${n}.json`, JSON.stringify({ app: 'ocs-webapp', v: 1, slot: `qa${n}`, label, titleId: 'sicily2', titleName: 'Sicily II', scenarioId: st.scenarioId, scenarioName: st.scenario?.name ?? st.scenarioId, mode: 'hotseat', optionals: [], where: describeStep(st), savedAt: Date.now(), game: st }));
  appendFileSync(idx, `${JSON.stringify({ n, who, label, where: describeStep(st), log: st.log.length })}\n`);
}

/** 지난 next 뒤에 이 진영이 낸 명령이 있는가 (보급 해상·항공 수송처럼 유닛을 움직이지 않는 행동도 셈) */
function actedSinceNext(me: Side): boolean {
  const p = `${dir}/commands.jsonl`;
  if (!existsSync(p)) return false;
  const cs = readFileSync(p, 'utf-8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as { side: Side; c: Command });
  for (let i = cs.length - 1; i >= 0; i--) { if (cs[i]!.c.t === 'next') return false; if (cs[i]!.side === me) return true; }
  return false;
}

const m = meta();
if (op === 'new') {
  mkdirSync(dir, { recursive: true });
  const seed = Number(rest[0] ?? 5);
  const s = beginGame(ctx, buildSicily2Scenario(read('data/sicily2/scenarios/sicily2-5b.json'), read('data/sicily2/counters.json'), map, { seed }));
  save(s); writeFileSync(`${dir}/commands.jsonl`, ''); writeFileSync(metaPath, JSON.stringify({ log: { axis: 0, allied: 0 }, notices: { axis: 0, allied: 0 } }));
  console.log(`새 판 ${game}: 시나리오 5, seed ${seed}. ${describeStep(s)}`);
  process.exit(0);
}
const s = load();
if (op === 'whose') { const a = actorOf(s, cmd('next')); console.log(`${a} | ${describeStep(s)}${s.over ? ' | 게임 끝' : ''} | ${pendingLines(s).join(' / ')}`); process.exit(0); }
const me = sideArg(rest[0]);
if (op === 'status') status(s, me, m);
else if (op === 'units') units(s, me, rest[1]);
else if (op === 'enemy') enemy(s, me);
else if (op === 'hex') hexInfo(s, me, rest[1]!, Number(rest[2] ?? 0));
else if (op === 'reach') reach(s, me, (rest[1] ?? '').split(','));
else if (op === 'snap') { snap(s, me, rest.slice(1).join(' ') || '하이라이트'); console.log('스냅샷 저장 (AAR용, 진행자만 봄)'); }
else if (op === 'log') { const n = Number(rest[1] ?? 40); for (let i = Math.max(0, s.log.length - n); i < s.log.length; i++) console.log(logLine(s, i, me)); }
else if (op === 'do') {
  let c: Command;
  try { c = JSON.parse(rest[1] ?? ''); } catch { console.log('명령 JSON을 읽을 수 없음'); process.exit(1); }
  if (!isCommand(c)) { console.log('알 수 없는 명령 (src/engine/commands.ts의 REG 참고)'); process.exit(1); }
  // 9.5B: 앱 화면처럼 방어측에게 방어 보급을 묻는다 (명시하면 그 값)
  { const a = c.a as unknown[];
    if ((c.t === 'attack' || c.t === 'beach') && (a[2] == null || typeof a[2] === 'object')) a[2] = { askDefender: true, ...(a[2] as object ?? {}) };
    if (c.t === 'overrun' && a[2] == null) a[2] = true;
    // 9.12e: 앱처럼 적 ZOC 후퇴 손실을 소유자가 고르게 (명시하면 그 값)
    if ((c.t === 'attackerChoice' || c.t === 'defenderChoice') && (a[0] == null || typeof a[0] === 'object')) a[0] = { askLoss: true, ...(a[0] as object ?? {}) }; }
  if (s.over && c.t === 'next') { console.log('게임이 끝났습니다 — 더 넘길 단계가 없음'); process.exit(1); }
  // 앱처럼: 이동 단계를 한 유닛도 안 움직이고 넘기려 하면 한 번 묻는다 — 그래도 넘기려면 명령 뒤에 '확인'
  if (c.t === 'next' && currentStep(s.pos).id === 'mv.move' && !s.setupPhase && rest[2] !== '확인' && !s.units.some((u) => u.side === me && (u.moved || u.mpSpent > 0)) && !actedSinceNext(me)) {
    console.log("⚠ 이번 이동 단계에 아직 아무 유닛도 움직이지 않았습니다. 그대로 넘기면 이 이동 단계를 쓰지 못합니다 (이동·모드 변경·수송).\n  정말 넘기려면: do <진영> '{\"t\":\"next\",\"a\":[]}' 확인");
    process.exit(1);
  }
  if (!mayIssue(s, c, me)) { console.log(`지금 이 명령은 ${KO[actorOf(s, c) as Side] ?? '?'} 차례`); process.exit(1); }
  try {
    const r = applyCommand(ctx, s, c);
    save(r);
    appendFileSync(`${dir}/commands.jsonl`, `${JSON.stringify({ side: me, c })}\n`);
    if (r.pos.turn !== s.pos.turn || r.pos.playerTurn !== s.pos.playerTurn) snap(r, 'auto', `${describeStep(r)} 시작`);
    console.log(`OK — ${describeStep(r)}`);
    status(r, me, m);
  } catch (e) {
    const err = e as Error;
    const rule = e instanceof RuleError;
    console.log(`${rule ? '규칙 오류' : '⚠ 프로그램 오류'}: ${err.message}`);
    if (!rule) { console.log(err.stack?.split('\n').slice(0, 6).join('\n')); appendFileSync(`${dir}/crashes.log`, `${JSON.stringify({ side: me, c, msg: err.message, stack: err.stack })}\n`); }
  }
} else console.log('알 수 없는 동작');
writeFileSync(metaPath, JSON.stringify(m));
