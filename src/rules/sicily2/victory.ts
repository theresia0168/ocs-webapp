// Sicily II 승리 판정 — 규칙서 5.0(캠페인·시나리오 4~6)과 6.0의 시나리오 1·2·3 조건.
// 턴 번호: 2 = 7월 14일, 4 = 7월 21일, 8 = 8월 3일, 10 = 8월 10일, 16 = 8월 31일.
// '점령'은 헥스 통제(전투 유닛이 마지막으로 들어간 진영, 13.3h)로 판단한다.

import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import type { GameState } from '../../engine/game';
import { inTraceSupply, supplyCoverage, type Ctx } from '../../engine/supply';
import { isCombatUnit, onMap, stepsLeft } from '../../engine/units';
import { isToe } from './index';

export interface VictoryReport { lines: string[]; verdict: string; vp?: number }

const MESSINA_PORT = '57.33';
const ctrl = (s: GameState, h: HexId) => s.control[h] ?? null;
const cityHexes = (ctx: Ctx, name: string) => [...ctx.map.hexes].filter(([, h]) => h.features.names?.some((n: string) => n.includes(name)) && h.features.settlement === 'city').map(([id]) => id);

/** 5.1d '연합' = 일반 보급(직접·사령부)을 받는 연합 전투 유닛 */
function suppliedAllies(s: GameState, ctx: Ctx) {
  const cov = supplyCoverage(s, ctx, 'allied');
  return s.units.filter((u) => u.side === 'allied' && onMap(u) && isCombatUnit(u) && inTraceSupply(s, ctx, u, cov));
}

/** 5.1b 시간 점수: 지도 턴 기록 트랙 (8월 10일 이전 0 … 8월 31일 6) */
export const timeVP = (turn: number) => Math.max(0, Math.min(6, turn - 10));

/** 5.1c 집계 점수 */
export function tally(s: GameState, ctx: Ctx): { steps: number; ships: number; vp: number } {
  const steps = s.units.filter((u) => u.side === 'axis' && !u.dead && isCombatUnit(u) && u.ar >= 3 && (u.hex === 'box:The Toe' || (u.hex && !u.hex.startsWith('box:') && isToe(ctx.map, u.hex)))).reduce((a, u) => a + stepsLeft(u), 0);
  const ships = s.ships.filter((x) => x.side === 'allied' && x.kind !== 'landingCraft').reduce((a, x) => a + (x.dead ? 6 : x.damaged ? 2 : 0), 0);
  const total = steps + ships;
  const vp = total <= 5 ? 0 : Math.min(6, Math.floor((total - 6) / 6) + 1);
  return { steps, ships, vp };
}

/** 5.1d 상황 점수 판정 (기록하지 않음): 7월 21일(4턴) 또는 8월 3일(8턴) 기준으로 지금 상태를 본다 */
function judgeSituational(s: GameState, ctx: Ctx, at: 4 | 8): { pts: number; lines: string[]; near: number; cat: boolean; pal: boolean } {
  const allies = suppliedAllies(s, ctx);
  const near = allies.length ? Math.min(...allies.map((u) => hexDistance(u.hex!, MESSINA_PORT))) : Infinity;
  const inCity = (name: string) => { const hs = cityHexes(ctx, name); return allies.some((u) => hs.includes(u.hex!)); };
  const limit = at === 4 ? 12 : 6;
  let pts = 0;
  const lines: string[] = [];
  if (near <= limit) { pts--; lines.push(`보급받는 연합 전투 유닛이 메시나 항구에서 ${near}헥스 (${limit} 이하) → −1`); }
  else lines.push(`메시나 항구까지 가장 가까운 보급받는 연합 유닛 ${near === Infinity ? '없음' : near + '헥스'} → 0`);
  const cat = inCity('Catania'), pal = inCity('Palermo');
  const plus = at === 4 ? !cat && !pal : !cat || !pal;
  if (plus) { pts++; lines.push(`연합이 ${at === 4 ? '카타니아와 팔레르모 모두에 없음' : '카타니아나 팔레르모 중 한 곳 이상에 없음'} → +1`); }
  else lines.push(`카타니아 ${cat ? '있음' : '없음'}, 팔레르모 ${pal ? '있음' : '없음'} → 0`);
  return { pts, lines, near, cat, pal };
}

/** 5.1d 상황 점수: 7월 21일(4턴)·8월 3일(8턴) 끝에 판정해서 기록 */
export function situationalAtTurnEnd(s: GameState, ctx: Ctx, ended: number): string[] {
  if (ended !== 4 && ended !== 8) return [];
  const sc = s.scenario;
  if (!sc || !sc.victory.some((v) => v.startsWith('5.'))) return [];
  if (ended < sc.startTurn) return [];
  const { pts, lines } = judgeSituational(s, ctx, ended as 4 | 8);
  (s.vpSituational ??= []).push({ turn: ended, pts });
  return [`상황 점수 (5.1d, ${ended === 4 ? '7월 21일' : '8월 3일'} 끝): ${pts > 0 ? '+' : ''}${pts}`, ...lines];
}

/** 승리 조건 칸 (시나리오 4~6, 5.1): 지금 점수와, 다음 판정·끝까지 갔을 때의 예상. 그 밖의 시나리오는 null */
export function victoryOutlook(s: GameState, ctx: Ctx): string[] | null {
  const sc = s.scenario;
  if (!sc || !sc.victory.some((v) => v.startsWith('5.'))) return null;
  const turn = s.pos.turn;
  const ta = tally(s, ctx);
  const done = s.vpSituational ?? [];
  const sitDone = done.reduce((a, x) => a + x.pts, 0);
  const pending = ([4, 8] as const).filter((t) => t >= Math.max(turn, sc.startTurn) && !done.some((x) => x.turn === t));
  const out: string[] = [];
  out.push(`시간 점수 (5.1b): 지금 끝나면 ${timeVP(turn)} · 8월 31일까지 가면 6 — 8월 10일(10턴) 전에 끝나면 0, 그 뒤 한 턴마다 +1. 게임을 일찍 끝내는 길은 섬의 항구·페리를 모두 잡거나 ZOC로 막는 것 (5.1a)`);
  out.push(`집계 점수 (5.1c): ${ta.vp} VP — 이탈리아 끝 AR 3+ 추축 스텝 ${ta.steps} + 연합 전투함 피해 ${ta.ships} (감소 2·격침 6, 상륙정 제외) = ${ta.steps + ta.ships} (6마다 +1, 36 이상 6)`);
  out.push(`상황 점수 (5.1d): 판정 끝 ${sitDone > 0 ? '+' : ''}${sitDone}${done.length ? ` (${done.map((x) => `${x.turn}턴 ${x.pts > 0 ? '+' : ''}${x.pts}`).join(', ')})` : ''}`);
  for (const at of pending) {
    const j = judgeSituational(s, ctx, at);
    out.push(`  다음 판정 ${at === 4 ? '7월 21일(4턴 끝)' : '8월 3일(8턴 끝)'} — 지금 상태라면 ${j.pts > 0 ? '+' : ''}${j.pts}: ${j.lines.join(' / ')}`);
  }
  const sitAll = sitDone + pending.reduce((a, at) => a + judgeSituational(s, ctx, at).pts, 0);
  const proj = 6 + ta.vp + sitAll;
  out.push(`예상: 이대로 8월 31일까지 가면 합계 ${proj} VP → ${proj >= 7 ? '추축 승리' : proj === 6 ? '무승부' : '연합 승리'} (5.2: 7+ 추축, 6 무승부, 5 이하 연합)`);
  return out;
}

/** 시나리오 3: 7월 14일 끝에 아우구스타 점령 여부 기록 */
export function scenarioMarksAtTurnEnd(s: GameState, ended: number): string[] {
  if (s.scenarioId === 'sicily2-3b' && ended === 2) {
    const ok = ctrl(s, '56.13') === 'allied';
    (s.vpMarks ??= {}).augusta14 = ok;
    return [`7월 14일 끝 아우구스타(56.13): ${ok ? '연합 점령' : '연합 미점령'} (시나리오 3 승리 조건)`];
  }
  return [];
}

/** 5.1a 조기 종료: 섬의 모든 항구·페리가 연합에 점령되거나 연합 유닛·ZOC로 막힘 */
export function earlyEnd(s: GameState, ctx: Ctx): string | null {
  const sc = s.scenario;
  if (!sc || !sc.victory.some((v) => v.startsWith('5.'))) return null;
  const { map } = ctx;
  const island = [...map.hexes].filter(([id, h]) => !isToe(map, id) && map.isLand(id) && (h.features.port || h.features.ports || h.features.ferryPort)).map(([id]) => id);
  const alliedZoc = new Set<HexId>();
  for (const u of s.units) if (u.side === 'allied' && onMap(u) && isCombatUnit(u)) { alliedZoc.add(u.hex!); for (const n of map.neighbors(u.hex!)) alliedZoc.add(n); }
  const open = island.filter((h) => ctrl(s, h) !== 'allied' && (s.ports[h]?.owner ?? null) !== 'allied' && !alliedZoc.has(h));
  return open.length ? null : '섬의 모든 항구·페리가 연합에 점령되거나 막힘 (5.1a) — 즉시 종료';
}

/** 지금 상태로 판정 (게임 중에는 '지금 끝나면'의 예상) */
export function evaluateVictory(s: GameState, ctx: Ctx): VictoryReport {
  const id = s.scenarioId;
  if (id === 'sicily2-1a') {
    const objs: Array<[string, HexId]> = [['31.25', '31.25'], ['팔레르모', '20.24'], ['트라파니', '6.19'], ['마르살라', '5.15']];
    const got = objs.filter(([, h]) => ctrl(s, h) === 'allied');
    return { lines: objs.map(([n, h]) => `${n} (${h}): ${ctrl(s, h) === 'allied' ? '연합 점령' : '추축'}`), verdict: got.length >= 3 ? `연합 승리 (목표 ${got.length}/4)` : `추축 승리 (연합 목표 ${got.length}/4, 3곳 필요)` };
  }
  if (id === 'sicily2-2a') {
    const a = ctrl(s, '41.07') === 'axis', b = ctrl(s, '40.07') === 'axis' && ctrl(s, '43.05') === 'axis';
    return { lines: [`41.07: ${a ? '추축 점령' : '연합'}`, `40.07·43.05: ${ctrl(s, '40.07') ?? '-'}·${ctrl(s, '43.05') ?? '-'}`], verdict: a || b ? '추축 승리' : '연합 승리' };
  }
  if (id === 'sicily2-3b') {
    const aug = s.vpMarks?.augusta14, cat = ctrl(s, '52.18') === 'allied';
    return { lines: [`7월 14일 끝 아우구스타: ${aug === undefined ? '아직 판정 전' : aug ? '연합 점령' : '미점령'}`, `카타니아(52.18): ${cat ? '연합 점령' : '추축'}`], verdict: aug && cat ? '연합 승리' : aug === undefined ? `판정 전 (카타니아 ${cat ? '연합' : '추축'})` : '추축 승리' };
  }
  // 시나리오 4~6: 5.1 VP
  const t = timeVP(s.over ? s.pos.turn - 1 : s.pos.turn);
  const ta = tally(s, ctx);
  const sit = (s.vpSituational ?? []).reduce((a, x) => a + x.pts, 0);
  const vp = t + ta.vp + sit;
  const verdict = vp >= 7 ? '추축 승리' : vp === 6 ? '무승부' : '연합 승리';
  return {
    vp,
    lines: [
      `시간 점수 ${t} (5.1b)`,
      `집계 점수 ${ta.vp} — 이탈리아 끝의 AR 3+ 추축 스텝 ${ta.steps} + 연합 함선 피해 ${ta.ships} = ${ta.steps + ta.ships} (5.1c)`,
      `상황 점수 ${sit > 0 ? '+' : ''}${sit}${(s.vpSituational ?? []).length ? ` (${(s.vpSituational ?? []).map((x) => `${x.turn}턴 ${x.pts}`).join(', ')})` : ' (7월 21일·8월 3일 끝에 판정)'} (5.1d)`,
    ],
    verdict: `합계 ${vp} VP → ${verdict} (5.2: 7+ 추축, 6 무승부, 5 이하 연합)`,
  };
}

