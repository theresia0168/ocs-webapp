// Case Blue + GBII 2.3 1941–42년 겨울 (Weather of 1941-42): 날씨 결정 단계에 그 날씨가 처음 나온 턴에 한 번씩.
//   2.3a 수레 징발 (첫 약한 진창·첫 진창, 지도 세트별)   — 독일이 가진 대·소도시 헥스를 북서쪽부터 하나 걸러 하나씩, 그 헥스에 수레 1포인트
//   2.3b 트럭 소모 (진창 뒤 첫 결빙, 지도 전체)          — 독일 트럭 포인트마다 주사위, 1이면 제거
//   2.3c 동상 (1941년 첫 결빙)                           — 추축 보병 사단마다 주사위, 1–3이면 1스텝 손실
//   2.3d 얼어붙은 엔진 (첫 보통·강한 결빙)               — 추축 노란 기호(기갑류) 유닛마다 주사위, 1–2면 제거
// 2.3a·b는 1941년 12월 29일까지 안 일어났으면 그 턴에 실행. 1942년 1월 뒤에 시작하는 시나리오는 모두 끝난 것으로 본다.

import type { GameState, TitleTodo } from '../../engine/game';
import { logp, RuleError } from '../../engine/game';
import { d6 } from '../../engine/rng';
import { loseStep } from '../../engine/supply';
import { onMap, type Unit } from '../../engine/units';
import { hexDistance, type HexId } from '../../engine/hexgrid';
import { cbMap, cbOutsideArea } from './area';
import { cbDate } from './calendar';
import { holder } from './control';
import { cbMarkers, cbPeek, cbScenario } from './state';
import type { CbFeature } from './feature';
import type { CbWeather } from './weather';

export interface Winter41 { /** 끝난 수레 징발: '북부:약한 진창' 등 */ panje: string[]; mudSeen: boolean; trucks: boolean; frost: boolean; engines: boolean; /** 2.3c 동상으로 스텝을 잃은 사단 (그 턴 동안 5헥스 안의 분견 연대로 손실을 옮길 수 있다) */ frostHits?: Array<{ id: string; hex: HexId; turn: number }> }

/**
 * 시나리오 시작 날짜로 본 처음 상태 (GBII 시나리오 책의 Special Rules: 1941년 11월 15일 시작 = 2.3a·b·c 적용됨,
 * 12월 5일 뒤 시작 = 2.3a–d 적용됨. 10월 1일 시작 = 아무것도 안 일어남). Case Blue 쪽 1941년 시나리오도 같은 날짜 기준 — 가정
 */
export function winter41Initial(y: number, m: number): Winter41 {
  const all = ['북부:약한 진창', '북부:진창', '남부:약한 진창', '남부:진창'];
  if (y > 1941 || m >= 12) return { panje: all, mudSeen: true, trucks: true, frost: true, engines: true };
  if (m === 11) return { panje: all, mudSeen: true, trucks: true, frost: true, engines: false };
  return { panje: [], mudSeen: false, trucks: false, frost: false, engines: false };
}

/**
 * 2.3a: 그 지역의 지도 세트마다, 독일이 가진 대·소도시 헥스를 북서쪽 구석부터 차례로 훑어 '수레…건너뜀…수레…' 식으로 고른다.
 * 훑는 순서는 줄(위에서 아래로) 안에서 왼쪽부터. 돌려주는 것은 수레가 생기는 헥스와 훑은 도시 헥스 수
 */
export function panjeHexes(s: GameState, region: '북부' | '남부'): { hexes: HexId[]; cities: number } {
  const map = cbMap();
  if (!map) return { hexes: [], cities: 0 };
  const sets = cbScenario(s)?.mapSets;
  const prefixes = (region === '남부' ? [['CB', 'CB ']] : [['GBII', 'GB '], ['EatG', 'EatG ']]).filter(([set]) => !sets?.length || sets.includes(set as never)).map(([, p]) => p!);
  const out: HexId[] = [];
  let cities = 0;
  for (const pre of prefixes) {
    const held = [...map.hexes.entries()].filter(([id, h]) => id.startsWith(pre) && !h.partial && (h.features.settlement === 'majorCity' || h.features.settlement === 'minorCity') && !cbOutsideArea(id, s) && holder(s, id) === 'axis');
    const band = map.grid.dy; // 같은 줄로 치는 높이
    held.sort(([, a], [, b]) => Math.round(a.px.y / band) - Math.round(b.px.y / band) || a.px.x - b.px.x);
    cities += held.length;
    held.forEach(([id], i) => { if (i % 2 === 0) out.push(id); });
  }
  return { hexes: out, cities };
}

const isGermanTruck = (u: Unit) => u.side === 'axis' && u.kind === 'transport' && u.nationality === 'German' && u.faces.move.mobility === 'truck' && !/Wagon/i.test(u.name);
const isInfDivision = (u: Unit) => u.side === 'axis' && u.kind === 'combat' && u.steps > 1 && /\b(ID|Div)\b/.test(u.name);
const isYellow = (u: Unit) => u.side === 'axis' && u.combatClass === 'armor' && (u.kind === 'combat' || u.kind === 'artillery');

function afterWeather(s: GameState, w: CbWeather): string[] {
  const st = cbPeek(s)?.winter41;
  const d = cbDate(s.pos.turn);
  if (!st || !d || d[0] !== 1941) return []; // 옛 저장(상태 없음)과 1942년 뒤에는 아무 일도 없다
  const sets = cbScenario(s)?.mapSets;
  const regions: Array<['북부' | '남부', number]> = [];
  if (!sets?.length || sets.includes('GBII') || sets.includes('EatG')) regions.push(['북부', w.north]);
  if (!sets?.length || sets.includes('CB')) regions.push(['남부', w.south]);
  const lastTurn = d[1] === 12 && d[2] === 29;
  const lines: string[] = [];
  const w41 = cbMarkers(s).winter41!;

  // 2.3a 수레 징발: 지역별로 첫 약한 진창, 첫 진창
  for (const [name, g] of regions) {
    for (const [kind, idx] of [['약한 진창', 1], ['진창', 2]] as const) {
      const key = `${name}:${kind}`;
      if (w41.panje.includes(key) || !(g === idx || lastTurn)) continue;
      w41.panje.push(key);
      const why = `${name} 첫 ${kind}${g === idx ? '' : ' (12월 29일까지 안 일어나 지금 실행)'}`;
      const tpl = cbPeek(s)?.wagonTpl;
      const { hexes, cities } = panjeHexes(s, name);
      if (!tpl) {
        lines.push(`▶ 수레 징발 (2.3a) — ${why}: 독일이 가진 대·소도시를 북서쪽부터 하나 걸러 하나씩 세어, 도시마다 수레 1포인트 놓기`);
        logp(s, `2.3a 수레 징발: ${why} (수레 포인트는 수동)`);
        continue;
      }
      for (const hex of hexes) s.units.push({ ...structuredClone(tpl), id: `panje-${s.nextId++}`, hex, points: 1, dead: false });
      lines.push(`수레 징발 → 수레 ${hexes.length}포인트`);
      if (hexes.length) lines.push(`· 놓인 곳: ${hexes.slice(0, 10).join(', ')}${hexes.length > 10 ? ` … 외 ${hexes.length - 10}곳` : ''}`);
      lines.push(`※ 수레 징발 (2.3a) — ${why}: 독일이 가진 대·소도시 헥스 ${cities}곳을 북서쪽부터 하나 걸러 하나씩, 그 헥스에 수레 1포인트`);
      logp(s, `2.3a 수레 징발: ${why} — 도시 헥스 ${cities}곳 → 수레 ${hexes.length}포인트${hexes.length ? ` (${hexes.join(', ')})` : ''}`);
    }
  }
  const anyMud = regions.some(([, g]) => g === 1 || g === 2);
  const anyFreeze = regions.some(([, g]) => g >= 3);
  const hardFreeze = regions.some(([, g]) => g >= 4);

  // 2.3b 트럭 소모: 진창이 있은 뒤 첫 결빙. 지도 전체, 한 번
  if (!w41.trucks && ((w41.mudSeen && anyFreeze) || lastTurn)) {
    w41.trucks = true;
    let rolled = 0, lost = 0;
    for (const u of s.units) {
      if (!isGermanTruck(u) || u.dead || !onMap(u)) continue;
      const pts = u.points ?? 1;
      let gone = 0;
      for (let i = 0; i < pts; i++) { rolled++; if (d6(s.rng) === 1) gone++; }
      if (!gone) continue;
      lost += gone;
      if (gone >= pts) {
        // 실은 짐은 땅에 내려놓는다 (편제 트럭 하역 제한의 예외)
        for (const dump of s.dumps) if (dump.onUnitId === u.id) { dump.onUnitId = undefined; dump.hex = u.hex!; }
        u.dead = true; u.hex = null;
        logp(s, `  ✖ ${u.name} 제거 (2.3b 트럭 소모)`);
      } else {
        u.points = pts - gone;
        logp(s, `  − ${u.name} 트럭 ${gone}포인트 손실 (남은 ${u.points}, 2.3b)`);
      }
    }
    // 한 줄에 한 가지: 결과 → 할 일(▶) → 근거(※)
    lines.push(`트럭 소모 → ${lost}포인트 손실`);
    if (lost) lines.push('▶ 트럭 소모 뒤 정리: 연장 보급대에 든 트럭과, 줄어든 트럭의 넘치는 짐');
    lines.push(`※ 트럭 소모 (2.3b): 독일 트럭 ${rolled}포인트마다 주사위, 1이면 제거 (다시 만들 수 있음)`);
    logp(s, `2.3b 트럭 소모: ${rolled}포인트 굴림 → ${lost}포인트 손실`);
  }
  if (anyMud) w41.mudSeen = true;

  // 2.3c 동상: 1941년 첫 결빙. 추축 보병 사단마다, 한 번
  if (!w41.frost && anyFreeze) {
    w41.frost = true;
    const hit: string[] = [];
    let n = 0;
    for (const u of [...s.units]) {
      if (!isInfDivision(u) || u.dead || !onMap(u)) continue;
      n++;
      if (d6(s.rng) <= 3) { (w41.frostHits ??= []).push({ id: u.id, hex: u.hex!, turn: s.pos.turn }); loseStep(s, u); hit.push(u.name); }
    }
    lines.push(`동상 → 사단 ${hit.length}개가 1스텝 손실`);
    if (hit.length) lines.push(`· ${hit.slice(0, 8).join(', ')}${hit.length > 8 ? ` … 외 ${hit.length - 8}개` : ''}`);
    if (hit.length && frostSwaps(s).length) lines.push(`▶ (선택) 동상 손실을 5헥스 안의 분견 연대에서 대신 잃기 — 할 일 칸의 버튼 (이번 턴 동안, 사단 ${frostSwaps(s).length}개)`);
    lines.push(`※ 동상 (2.3c): 추축 보병 사단 ${n}개마다 주사위, 1–3이면 1스텝 손실`);
    logp(s, `2.3c 동상: 사단 ${n}개 굴림 → ${hit.length}개가 1스텝 손실`);
  }

  // 2.3d 얼어붙은 엔진: 첫 보통·강한 결빙. 추축 노란 기호 유닛마다, 한 번
  if (!w41.engines && hardFreeze) {
    w41.engines = true;
    const hit: string[] = [];
    let n = 0;
    for (const u of [...s.units]) {
      if (!isYellow(u) || u.dead || !onMap(u)) continue;
      n++;
      if (d6(s.rng) <= 2) {
        hit.push(u.name);
        for (const dump of s.dumps) if (dump.onUnitId === u.id) dump.tokens = 0;
        u.dead = true; u.hex = null;
        logp(s, `  ✖ ${u.name} 제거 (2.3d 얼어붙은 엔진)`);
      }
    }
    lines.push(`얼어붙은 엔진 → 유닛 ${hit.length}개 제거`);
    if (hit.length) lines.push(`· ${hit.slice(0, 8).join(', ')}${hit.length > 8 ? ` … 외 ${hit.length - 8}개` : ''}`);
    lines.push(`※ 얼어붙은 엔진 (2.3d): 추축 노란 기호(기갑류) 유닛 ${n}개마다 주사위, 1–2면 제거`);
    logp(s, `2.3d 얼어붙은 엔진: ${n}개 굴림 → ${hit.length}개 제거`);
  }
  return lines;
}

// ---------------- 2.3c 동상 손실을 분견 연대에서 대신 잃기 ----------------

export const FROST_CMD = 'cbFrostSwap';
export const FROST_RANGE = 5;
/** 이번 턴에 동상으로 스텝을 잃은 사단과, 그 5헥스 안에 살아 있는 같은 나라 분견 연대 */
export function frostSwaps(s: GameState): Array<{ div: Unit; hex: HexId; regiments: Unit[] }> {
  const hits = (cbPeek(s)?.winter41?.frostHits ?? []).filter((h) => h.turn === s.pos.turn);
  const out: Array<{ div: Unit; hex: HexId; regiments: Unit[] }> = [];
  for (const h of hits) {
    const div = s.units.find((u) => u.id === h.id);
    if (!div || div.stepsLost < 1) continue;
    const regiments = s.units.filter((u) => u.side === 'axis' && u.breakdown && !u.dead && onMap(u) && (u.nationality ?? 'German') === (div.nationality ?? 'German') && hexDistance(u.hex!, h.hex) <= FROST_RANGE);
    if (regiments.length) out.push({ div, hex: h.hex, regiments });
  }
  return out;
}
/** 사단의 동상 손실을 분견 연대 하나로 옮긴다: 연대를 제거하고 사단의 스텝을 되돌린다 */
export function frostSwap(s: GameState, divId: string, regId: string): void {
  const x = frostSwaps(s).find((o) => o.div.id === divId);
  if (!x) throw new RuleError('이번 턴에 동상으로 스텝을 잃은 사단이 아니거나, 5헥스 안에 분견 연대가 없음 (2.3c)');
  const reg = x.regiments.find((u) => u.id === regId);
  if (!reg) throw new RuleError('그 사단에서 5헥스 안의 같은 나라 분견 연대가 아님 (2.3c)');
  const from = reg.hex;
  loseStep(s, reg);
  x.div.stepsLost -= 1;
  if (x.div.dead) { x.div.dead = false; x.div.hex = x.hex; } // 마지막 스텝을 잃어 제거됐던 사단은 그 자리로
  const w41 = cbMarkers(s).winter41!;
  w41.frostHits = (w41.frostHits ?? []).filter((h) => h.id !== divId);
  logp(s, `2.3c 동상: ${x.div.name}의 손실을 분견 연대 ${reg.name} (${from})에서 대신 잃음`);
}
/** 할 일 칸: 동상이 난 턴 동안, 손실을 분견 연대로 옮길 수 있는 사단마다 버튼 */
export function frostTodo(s: GameState): TitleTodo[] {
  if (s.over || s.pending) return [];
  const xs = frostSwaps(s);
  if (!xs.length) return [];
  const short = (n: string) => n.replace(/^(Ge|Axis|Hun|Ru|It) /, '');
  return [{
    side: 'axis',
    text: `동상 손실을 분견 연대에서 대신 잃을 수 있음 — 사단 ${xs.length}개 (2.3c, 이번 턴 동안 · 안 해도 됨)`,
    note: '동상으로 잃은 스텝은 그 사단에서 5헥스 안의 분견 연대에서 대신 잃을 수 있다. 고르면 그 분견 연대가 제거되고 사단의 스텝이 돌아온다.',
    buttons: [],
    more: { label: '동상 손실 옮기기', buttons: xs.map((x) => ({ label: `${short(x.div.name)} (${x.hex})`, cmd: FROST_CMD, args: [x.div.id, { pick: 'choice' as const, title: `${short(x.div.name)} 대신 잃을 분견 연대`, choices: x.regiments.map((r): [string, string] => [`${short(r.name)} (${r.hex})`, r.id]) }], hexes: [x.hex] })) },
  }];
}

export const winter41Feature: CbFeature = { name: '2.3 1941–42년 겨울', afterWeather };
