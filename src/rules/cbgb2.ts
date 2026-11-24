// Case Blue (OCS #10) + Guderian's Blitzkrieg II (OCS #4-08) 게임 규칙.
// 출처: MMP/OCS/GB II/Case-Blue-Rules-v2.04-12-2015.pdf (두 게임 공용 규칙서 v2.04), GBII-Reprint-Rules-only.pdf.
// ⚠ MMP 저작물 요약 — 공개 저장소에서는 분리할 것.
//
// 구현한 것
//   1.6a·b 지도 가장자리 보급원 (추축: 서쪽 가장자리 철도 헥스 / 소련: 동쪽 가장자리 철도·도로·소로 헥스 + 살스크·엘리스타·프롤로보)
//   1.7    항구는 1 SP 이상이면 점유 측 보급원 (해역 제한은 미구현)
//   1.3    날씨표 (주사위 1개 = 지면 상태, 1개 = 비행). 제한 비행이면 항공 작전은 이동 페이즈에만
//   1.10   Tree Bark Soup, 1.11 Sausages: 보급 페이즈에 헥스 정보 칸의 버튼으로 마커를 놓는다
//   1.13   보충표: 증원 페이즈에 2d6(1941년 −1, 1943년 +1) → 전투기·그 밖 항공·Pax·Eq (지도 세트 일부만 쓰면 포인트마다 주사위로 세트 배정)
//   1.13a  싼 소련 보병: 그 턴 보충표에서 Pax를 받았으면 Pax 1로 12-2-2·11-1-1·10-0-1 소총 사단 하나를 무작위로 완편 재건 (증원 페이즈, 헥스 버튼)
//   3.1    대규모 공세: 소련 이동 단계에 선언(횟수 = 시나리오 파일의 마커 수) → 그 턴 추축 반응 페이즈 없음, 다음 턴 소련 선공. 2.6e 경보 대대 굴림 알림
//   1.5    보급표: 증원 페이즈에 2d6 → 받는 SP (지도 세트별 보급 상태 + 역사상 주공 +2). 1.12a 철도 수송량(세트 합계)
//   2.1·3.4a 힙 샷: 독일만
//   지형 효과표(보통 날씨), 하천 종류(소·대·볼가급), 호수 헥스변
// 아직 수동·미구현 (docs/cbgb2.md 참고)
//   1.3 날씨의 지형 효과(진창·결빙 칸)와 2.3 겨울 규칙, 1.5 보급표, 1.9 경제, 1.10 Tree Bark Soup, 1.11 Sausages, 1.12 철도 궤간·구역별 수송량,
//   1.13 보충표, 1.14 비상 풀, 2.x·3.x·4.x 특별 규칙(대규모 공세, 파르티잔, 스탈린 등), 5.0 승리 점수
// 값이 규칙서에 없어 가정한 것은 '가정'이라고 적었다.

import type { GameRules, GameState } from '../engine/game';
import type { HexId } from '../engine/hexgrid';
import type { MapData, Mobility, MoveEntry } from '../engine/mapdata';
import type { Side, UnitDef } from '../engine/units';
import { d6, roll2d6 } from '../engine/rng';
import { logp, notify, RuleError } from '../engine/game';
import { hexDistance } from '../engine/hexgrid';
import { enemyZoc } from '../engine/movement';
import { onMap } from '../engine/units';
import { currentStep, phasingSide } from '../engine/sequence';
import { planSupplyPhase } from '../engine/supply';

// ---------------- 1.13 보충표 (VASSAL 모듈 CB Axis/Soviet Repl Table.jpg) ----------------
export interface CbRepl { fighter: number; otherAir: number; pax: number; eq: number; truck: number; arty: number; emergency: number }
const R = (fighter = 0, otherAir = 0, pax = 0, eq = 0, truck = 0, arty = 0, emergency = 0): CbRepl => ({ fighter, otherAir, pax, eq, truck, arty, emergency });
/** 수정된 2d6 → 결과. 독일 1–3은 트럭 손실(음수) */
const GE_REPL: Record<number, CbRepl> = {
  1: R(0, 0, 0, 0, -2), 2: R(0, 0, 0, 0, -1), 3: R(0, 0, 0, 0, -1), 4: R(), 5: R(0, 0, 1), 6: R(0, 0, 1), 7: R(1, 0, 2), 8: R(1, 0, 2, 1),
  9: R(1, 1, 2, 1), 10: R(2, 1, 2, 1), 11: R(2, 1, 2, 2, 1, 0, 1), 12: R(2, 2, 3, 2, 1, 0, 2),
};
const SV_REPL: Record<number, CbRepl> = {
  4: R(), 5: R(0, 0, 1), 6: R(0, 0, 2), 7: R(1, 0, 2, 1), 8: R(1, 0, 3, 1), 9: R(1, 1, 4, 1, 0, 1), 10: R(2, 1, 5, 2, 1, 1, 1),
  11: R(2, 2, 6, 2, 1, 1, 2), 12: R(3, 2, 6, 3, 2, 2, 2),
};
/** 보충표 한 번: 2d6 합과 연도 → 결과 (수정: 1941년 −1, 1942년 0, 1943년 +1) */
export function cbReplRoll(side: Side, dice: number, year: number): CbRepl {
  const r = dice + (year <= 1941 ? -1 : year >= 1943 ? 1 : 0);
  return side === 'axis' ? GE_REPL[Math.max(1, Math.min(12, r))]! : SV_REPL[Math.max(4, Math.min(12, r))]!;
}
/** 지도 세트 일부만 쓸 때 보충 포인트 하나가 가는 곳: 주사위 1–3 GBII, 4–5 EatG, 6 주공 세트 (CB만 쓰면 6은 CB) */
export function cbReplGoesTo(die: number, sets: CbMapSet[], main: CbMapSet): CbMapSet {
  if (die <= 3) return 'GBII';
  if (die <= 5) return 'EatG';
  return sets.length === 1 && sets[0] === 'CB' ? 'CB' : main;
}

// ---------------- 1.10 Tree Bark Soup, 1.11 Sausages ----------------
/** 마커 상태 (GameState에 얹는다: s.cb). 놓은 마커는 그 보급 페이즈 동안만 효과 */
export interface CbMarkers { soup: Record<Side, number>; sausages: number; placed: Array<{ kind: 'soup' | 'sausage'; side: Side; hex: HexId; turn: number; pt: number; /** 1.11a 굴림을 했음 */ rolled?: boolean }>;
  /** 1.13a 싼 소련 보병: 보충표에서 Pax를 받은 턴, 이미 쓴 턴 */
  cheap?: { paxTurn: number; usedTurn: number };
  /** 3.1 대규모 공세: 선언한 턴들, 남은 추축 경보 대대 굴림(2.6e) */
  massive?: { turns: number[]; alertRolls: number; /** 남은 횟수 (시나리오 파일의 마커 수) */ left: number; /** 시나리오가 대규모 공세 도중에 시작 (11월 19일 시나리오) */ atStart?: boolean } }
type CbState = GameState & { cb?: CbMarkers };
export const cbMarkers = (s: GameState): CbMarkers => ((s as CbState).cb ??= { soup: { axis: 0, allied: 0 }, sausages: 0, placed: [] });
// ---------------- 1.13a 싼 소련 보병 ----------------
/** 싼 재건 대상: 전투면이 12-2-2, 11-1-1, 10-0-1인 소련 보병(소총) 사단 */
export function cbCheapDivision(u: { name: string; nationality?: string; ar?: number; faces: { combat?: { strength: number; ma: number } } }): boolean {
  const c = u.faces.combat;
  if (u.nationality !== 'Soviet' || !/\bRD\b/.test(u.name) || !c) return false;
  const k = `${c.strength}-${u.ar ?? 0}-${c.ma}`;
  return k === '12-2-2' || k === '11-1-1' || k === '10-0-1';
}
/** 0..n-1 가운데 고르게 하나 (주사위 여러 개를 6진수로 이어 붙이고, 범위를 넘으면 다시) */
function pickIndex(s: GameState, n: number): number {
  let digits = 1, span = 6;
  while (span < n) { span *= 6; digits++; }
  for (;;) {
    let v = 0;
    for (let i = 0; i < digits; i++) v = v * 6 + d6(s.rng) - 1;
    if (v < span - (span % n)) return v % n;
  }
}
const cheapPool = (s: GameState) => s.units.filter((u) => u.side === 'allied' && u.dead && !u.noRebuild && cbCheapDivision(u as never));
/** 싼 재건을 이 헥스에 못 하는 이유 (null = 가능) */
export function cheapProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const ch = (s as CbState).cb?.cheap;
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '소련 증원 페이즈에만 (1.13a)';
  if (ch?.usedTurn === s.pos.turn) return '싼 재건은 턴에 한 번 (1.13a)';
  if (ch?.paxTurn !== s.pos.turn) return '이번 턴 보충표에서 Pax를 받지 못했음 — 그 턴에 처음 받은 Pax만 쓸 수 있음 (1.13a)';
  if (s.repls.allied.pax < 1) return 'Pax 보충이 없음';
  if (!cheapPool(s).length) return '데드 파일에 12-2-2·11-1-1·10-0-1 소총 사단이 없음 (1.13a)';
  if (!map.hex(hex)) return '지도 헥스가 아님';
  if (enemyZoc(s, map, 'allied').has(hex)) return '적 ZOC 안에서는 재건 불가 (4.5a K)';
  if (!s.units.some((h) => h.side === 'allied' && h.kind === 'hq' && onMap(h) && hexDistance(h.hex!, hex) <= 2 && h.orientation === 'combat' && (h.mode === null || h.mode === 'dg'))) return '2헥스 안에 전투 모드 HQ 필요 (13.5a)';
  return null;
}

// ---------------- 3.1 대규모 공세 ----------------
/** 대규모 공세를 지금 선언할 수 없는 이유 (null = 가능) */
export function massiveProblem(s: GameState): string | null {
  const ma = (s as CbState).cb?.massive;
  const d = cbDate(s.pos.turn);
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'mv.move') return '소련 이동 단계에만 선언 (3.1)';
  if ((ma?.left ?? 0) <= 0) return '남은 대규모 공세가 없음 (3.1)';
  if (ma?.turns.some((t) => t === s.pos.turn || t === s.pos.turn - 1)) return '대규모 공세가 진행 중 (두 턴 동안)';
  if (d && d[0] === 1941 && d[1] < 12) return '1941년 12월 1일 전에는 선언할 수 없음 (3.1)';
  if (s.scenario && s.pos.turn === s.scenario.startTurn && s.pos.firstPlayer !== 'allied') return '시나리오 첫 턴에는 소련이 선공일 때만 (3.1)';
  return null;
}
/** 3.1 특별 날씨를 고를 수 있는 때: 대규모 공세로 시작하는 시나리오의 첫 턴, 소련 정비·증원 페이즈 */
function flightChoiceOpen(s: GameState): boolean {
  const ma = (s as CbState).cb?.massive;
  const st = currentStep(s.pos).id;
  return !!ma?.atStart && s.scenario?.startTurn === s.pos.turn && phasingSide(s.pos) === 'allied' && (st === 'refit' || st === 'reinforcement') && !!cbWeatherParse(s.weather);
}
/** 이 턴에 대규모 공세가 선언됐는가 */
const massiveOn = (s: GameState, turn: number) => !!(s as CbState).cb?.massive?.turns.includes(turn);

/** 지금 보급 페이즈에 살아 있는 마커 */
function activeMarkers(s: GameState, kind: 'soup' | 'sausage', side: Side): HexId[] {
  const cb = (s as CbState).cb;
  if (!cb || currentStep(s.pos).id !== 'supply') return [];
  return cb.placed.filter((m) => m.kind === kind && m.side === side && m.turn === s.pos.turn && m.pt === s.pos.playerTurn).map((m) => m.hex);
}
const enemyCombatAt = (s: GameState, side: Side, hex: HexId) => s.units.some((u) => u.side !== side && u.hex === hex && !u.dead && u.kind !== 'transport' && u.kind !== 'extender');

/** 마커를 놓을 수 있는가. 문자열 = 못 놓는 이유 */
function markerProblem(s: GameState, map: MapData, kind: 'soup' | 'sausage', hex: HexId): string | null {
  const side = phasingSide(s.pos);
  const h = map.hex(hex);
  const cb = cbMarkers(s);
  if (!side || currentStep(s.pos).id !== 'supply') return '자기 보급 페이즈에만';
  if (!h) return '지도 헥스가 아님';
  if (kind === 'soup') {
    if (cb.soup[side] <= 0) return '가진 Tree Bark Soup 마커가 없음';
    if (!(h.zone ?? '').startsWith('GB')) return 'GBII 지도에서만 (1.10)';
    if (!h.terrains.includes('heavywoods')) return '울창한 숲 헥스에만 (1.10)';
    if (enemyCombatAt(s, side, hex) || h.neighbors.some((n) => enemyCombatAt(s, side, n))) return '적 전투 유닛이 있거나 인접한 헥스에는 못 놓음 (1.10)';
  } else {
    if (side !== 'axis') return 'Sausage는 추축만 (1.11)';
    if (cb.sausages <= 0) return '남은 Sausage 마커가 없음';
    if (h.features.settlement !== 'majorCity' && h.features.settlement !== 'minorCity') return '대도시·소도시 헥스에만 (1.11)';
    if (enemyCombatAt(s, side, hex)) return '적이 있는 헥스';
  }
  if (cb.placed.some((m) => m.hex === hex && m.kind === kind && m.turn === s.pos.turn && m.pt === s.pos.playerTurn)) return '이미 이 헥스에 놓았음';
  return null;
}

function hexActions(s: GameState, map: MapData, hex: HexId): Array<{ id: string; label: string; title?: string; disabled?: string }> {
  const side = phasingSide(s.pos);
  if (flightChoiceOpen(s)) {
    // 3.1 특별 날씨: 대규모 공세로 시작하는 시나리오의 첫 턴은 소련이 비행 날씨를 고른다
    const lim = !!cbWeatherParse(s.weather)?.limited;
    return [{ id: 'flight', label: `비행 날씨를 '${lim ? '정상' : '제한'}'으로 (지금 ${lim ? '제한' : '정상'})`, title: '대규모 공세로 시작하는 시나리오: 첫 턴은 비행 굴림 없이 소련이 고름. 소련 정비·증원 페이즈 동안 바꿀 수 있음 (3.1)' }];
  }
  if (side === 'allied' && currentStep(s.pos).id === 'mv.move') {
    // 3.1: 선언할 수 있을 때(또는 진행 중일 때)만 보인다. 게임 전체 효과라 어느 헥스에서나 같다
    const bad = massiveProblem(s), left = (s as CbState).cb?.massive?.left ?? 0;
    if (bad && !/진행 중/.test(bad)) return [];
    return [{ id: 'massive', label: `대규모 공세 선언 (남은 ${left}회)`, title: '이번 턴 추축 반응 페이즈 없음 + 다음 턴 소련 선공. 한 번 쓰면 사라짐 (3.1)', disabled: bad ?? undefined }];
  }
  if (side === 'allied' && currentStep(s.pos).id === 'reinforcement') {
    // 1.13a: 재건할 수 있는 곳(전투 모드 HQ 2헥스 안)에서만 보인다
    const bad = cheapProblem(s, map, hex);
    if (bad && /HQ 필요|증원 페이즈|지도 헥스|Pax를 받지|소총 사단이 없음/.test(bad)) return [];
    return [{ id: 'cheap', label: `싼 보병 사단 재건 (Pax 1, 후보 ${cheapPool(s).length}개)`, title: '데드 파일의 12-2-2·11-1-1·10-0-1 소총 사단 가운데 하나를 무작위로 골라 완편으로 이 헥스에. 턴에 한 번 (1.13a)', disabled: bad ?? undefined }];
  }
  if (!side || currentStep(s.pos).id !== 'supply') return [];
  const cb = cbMarkers(s);
  const h = map.hex(hex);
  const out: Array<{ id: string; label: string; title?: string; disabled?: string }> = [];
  // 놓을 만한 헥스에서만 버튼을 보인다
  if (cb.soup[side] > 0 && h?.terrains.includes('heavywoods') && (h.zone ?? '').startsWith('GB')) {
    out.push({ id: 'soup', label: `Tree Bark Soup 놓기 (${cb.soup[side]}개)`, title: '5헥스 안의 도보(Leg) 아군이 이번 보급 페이즈에 보급선 있음. 쓴 마커는 상대에게 넘어감 (1.10)', disabled: markerProblem(s, map, 'soup', hex) ?? undefined });
  }
  // 1.11a: 이번 페이즈에 놓은 Sausage — 2T 이상을 포위망에 들였으면 굴려서 4–6이면 마커를 되돌려 받는다
  const here = cb.placed.find((m) => m.kind === 'sausage' && m.hex === hex && m.turn === s.pos.turn && m.pt === s.pos.playerTurn);
  if (side === 'axis' && here) {
    out.push({ id: 'sausage2t', label: '2T 반입 굴림 (1.11a)', title: '지난 추축 보급 페이즈 뒤로 2T 이상이 이 도시에서 도보 보급 수령 범위 안에 들어왔을 때만. 1–3 마커 제거, 4–6 마커를 되돌려 받음. 2T는 쓰지 않는다 (들어왔는지는 직접 확인)', disabled: here.rolled ? '이 마커는 이미 굴렸음' : undefined });
  }
  if (side === 'axis' && cb.sausages > 0 && (h?.features.settlement === 'majorCity' || h?.features.settlement === 'minorCity')) {
    out.push({ id: 'sausage', label: `Sausage 놓기 (${cb.sausages}개)`, title: '이 도시가 이번 보급 페이즈에 추축 보급원. 쓴 마커는 제거 — 2T를 반입했으면 놓은 뒤 2T 반입 굴림으로 되돌려 받을 수 있음 (1.11, 1.11a)', disabled: markerProblem(s, map, 'sausage', hex) ?? undefined });
  }
  return out;
}

function doHexAction(prev: GameState, ctx: { map: MapData; rules: GameRules }, id: string, hex: HexId): GameState {
  if (id === 'sausage2t') {
    const s = structuredClone(prev);
    const cb = cbMarkers(s);
    const m = phasingSide(s.pos) === 'axis' && currentStep(s.pos).id === 'supply' ? cb.placed.find((x) => x.kind === 'sausage' && x.hex === hex && x.turn === s.pos.turn && x.pt === s.pos.playerTurn) : undefined;
    if (!m) throw new RuleError('이번 보급 페이즈에 Sausage를 놓은 헥스에서만 (1.11a)');
    if (m.rolled) throw new RuleError('이 마커는 이미 굴렸음');
    m.rolled = true;
    const r = d6(s.rng);
    if (r >= 4) cb.sausages++;
    const res = r >= 4 ? `마커를 되돌려 받음 (남은 ${cb.sausages}개)` : '마커 제거';
    logp(s, `추축: Sausage 2T 반입 굴림 (1.11a) ${hex}: ${r} → ${res}`);
    notify(s, 'Sausage 2T 반입 굴림 (1.11a)', [`${hex}: 주사위 ${r} → ${res}`, '이번 보급 페이즈의 보급 효과는 그대로'], 'roll');
    return s;
  }
  if (id === 'flight') {
    const s = structuredClone(prev);
    if (!flightChoiceOpen(s)) throw new RuleError('비행 날씨는 대규모 공세로 시작하는 시나리오의 첫 턴, 소련 정비·증원 페이즈에만 고름 (3.1)');
    const w = cbWeatherParse(s.weather)!;
    w.limited = !w.limited;
    s.weather = s.weather.replace(/북부 .+? · 남부 .+? · 비행 (제한|정상)/, cbWeatherText(w));
    logp(s, `소련: 첫 턴 비행 날씨를 '${w.limited ? '제한' : '정상'}'으로 고름 (3.1 특별 날씨)`);
    return s;
  }
  if (id === 'massive') {
    const s = structuredClone(prev);
    const bad = massiveProblem(s);
    if (bad) throw new RuleError(bad);
    const ma = cbMarkers(s).massive!;
    ma.turns.push(s.pos.turn);
    ma.alertRolls = 2;
    ma.left--;
    logp(s, `소련: 대규모 공세 선언 (남은 ${ma.left}회, 3.1) — 이번 턴 추축 반응 페이즈 없음, 다음 턴 소련 선공`);
    notify(s, '소련 대규모 공세 선언 (3.1)', [`남은 대규모 공세 ${ma.left}회. 이번 턴 추축 반응 페이즈 없음`, '다음 턴은 굴림 없이 소련이 첫 플레이어', '추축은 다음 두 번의 증원 페이즈에 경보 대대를 굴림 (2.6e)'], 'warn');
    return s;
  }
  if (id === 'cheap') {
    const s = structuredClone(prev);
    const bad = cheapProblem(s, ctx.map, hex);
    if (bad) throw new RuleError(bad);
    const pool = cheapPool(s);
    const u = pool[pickIndex(s, pool.length)]!;
    s.repls.allied.pax -= 1;
    u.dead = false; u.hex = hex; u.stepsLost = 0; u.mode = null; u.internal = 'ok'; u.outOfSupply = false;
    cbMarkers(s).cheap!.usedTurn = s.pos.turn;
    logp(s, `소련: 싼 보병 재건 (1.13a) — 후보 ${pool.length}개 가운데 ${u.name} → ${hex} (완편, Pax 1)`);
    notify(s, '싼 소련 보병 재건 (1.13a)', [`후보 ${pool.length}개 가운데 무작위: ${u.name}`, `${hex}에 완편으로 재건 (Pax 1)`], 'roll');
    return s;
  }
  if (id !== 'soup' && id !== 'sausage') throw new RuleError(`모르는 행동: ${id}`);
  const s = structuredClone(prev);
  const bad = markerProblem(s, ctx.map, id, hex);
  if (bad) throw new RuleError(bad);
  const side = phasingSide(s.pos)!;
  const cb = cbMarkers(s);
  cb.placed = cb.placed.filter((m) => m.turn === s.pos.turn && m.pt === s.pos.playerTurn); // 지난 페이즈의 마커는 치운다
  cb.placed.push({ kind: id, side, hex, turn: s.pos.turn, pt: s.pos.playerTurn });
  // 지도에 그릴 마커: 이번 플레이어 턴 동안만 보인다
  s.mapMarkers = cb.placed.map((m) => ({
    hex: m.hex, side: m.side, turn: m.turn, playerTurn: m.pt, label: m.kind === 'soup' ? 'Soup' : 'Sausage',
    image: m.kind === 'sausage' ? 'GB2_10_22_S2-R07-C10B.png' : m.side === 'axis' ? 'Tree_Bark_Soup_Axis.png' : 'Tree_Bark_Soup_Sv.png',
  }));
  const who = side === 'axis' ? '추축' : '소련';
  if (id === 'soup') {
    cb.soup[side]--;
    cb.soup[side === 'axis' ? 'allied' : 'axis']++;
    logp(s, `${who}: Tree Bark Soup → ${hex} — 5헥스 안의 도보 유닛 보급 (1.10). 마커는 상대에게 넘어감`);
  } else {
    cb.sausages--;
    logp(s, `추축: Sausage → ${hex} — 이번 보급 페이즈의 보급원 (1.11). 마커 제거 (2T를 반입했다면 같은 헥스에서 '2T 반입 굴림' — 1.11a)`);
  }
  // 보급 페이즈 계획(보급 부족 후보)을 다시 계산
  s.supplyPlan = planSupplyPhase(s, ctx as never, side);
  return s;
}

/** Soup 마커에서 적 ZOC 없는 경로로 5헥스 안에 닿는 헥스 (상태마다 한 번만 계산) */
const soupReachCache = new WeakMap<GameState, Map<string, Set<HexId>>>();
function soupReach(s: GameState, map: MapData, side: Side): Set<HexId> {
  let per = soupReachCache.get(s);
  if (!per) soupReachCache.set(s, (per = new Map()));
  const key = `${side}:${s.pos.turn}:${s.pos.playerTurn}:${cbMarkers(s).placed.length}`;
  let out = per.get(key);
  if (out) return out;
  out = new Set<HexId>();
  const ezoc = enemyZoc(s, map, side);
  const enemyAt = new Set(s.units.filter((x) => x.side !== side && !x.dead && x.hex).map((x) => x.hex!));
  for (const start of activeMarkers(s, 'soup', side)) {
    // 유닛이 있는 끝 헥스는 적 ZOC여도 된다(포위된 유닛은 늘 적 옆). 지나가는 헥스는 적 ZOC·적 유닛이 없어야 하고 아군 유닛이 ZOC를 지우지 못한다 (1.10)
    let frontier: HexId[] = [start];
    const seen = new Set<HexId>([start]);
    out.add(start);
    for (let d = 0; d < 5; d++) {
      const next: HexId[] = [];
      for (const h of frontier) {
        if (h !== start && ezoc.has(h)) continue; // 적 ZOC 헥스에서는 더 뻗지 못한다
        for (const n of map.neighbors(h)) {
          if (seen.has(n) || enemyAt.has(n)) continue;
          seen.add(n); out.add(n); next.push(n);
        }
      }
      frontier = next;
    }
  }
  per.set(key, out);
  return out;
}

/** 1.10: Soup 마커에서 적 ZOC 없는 경로로 5헥스 안, 이동 모드면 MA가 도보(Leg), 전략 이동 모드 아님 */
function alwaysSupplied(s: GameState, map: MapData, u: import('../engine/units').Unit): boolean {
  if (!u.hex || u.mode === 'strat' || u.faces.move.mobility !== 'leg') return false;
  if (!activeMarkers(s, 'soup', u.side).length) return false;
  return soupReach(s, map, u.side).has(u.hex);
}

// ---------------- 1.2d 공용 재건표 (VASSAL 모듈 CB Rebuild Table.jpg) ----------------
export interface CbRebuild { eq: number; pax: number; /** 재건 불가 ('No Rebuild') 또는 풀로 돌아감 ('Return to Pool') */ none?: 'no' | 'pool'; /** 'rebuilds two': 보충 1로 둘을 재건 */ two?: boolean }
const RB = (eq: number, pax: number, extra: Partial<CbRebuild> = {}): CbRebuild => ({ eq, pax, ...extra });

/**
 * 유닛 이름·종류 → 재건 비용 (다단계 유닛은 스텝당). 표는 병과 이름으로 돼 있어 카운터 이름의 낱말로 찾는다.
 * 표 각주: 산악·차량화 변형은 기본 병과와 같다. 이름으로 못 찾으면 크기로 (대대·중대 Pax 1, 그 밖 Pax 2 — 보병 줄과 같음)
 */
export function cbRebuild(u: Pick<UnitDef, 'name' | 'kind' | 'nationality' | 'combatClass' | 'faces'>): CbRebuild {
  const n = u.name;
  const has = (re: RegExp) => re.test(n);
  const bn = has(/\b(Bn|Abt)\b/), co = has(/\bCo\b/), rgt = has(/\bRgt\b/), bde = has(/\bBde\b/), div = has(/\b(Div|RD|ID)\b/);
  // 재건 불가 / 풀로
  if (has(/Aerosan|Train\b|Oil Exploitation|Stalin|Funklenk|\bFkl\b|\bFlm\b|Commando|Brandenburg|T-34|\bRR\b.*Arty|Rail Arty|\bBdr Rgt\b/)) return RB(0, 0, { none: 'no' });
  if (has(/\bAG\b/) && co) return RB(0, 0, { none: 'no' });
  if (u.nationality === 'German' && has(/\bAufk\b/) && bn) return RB(0, 0, { none: 'no' });
  if (has(/\bAlert\b|\bAlarm\b|\bIrreg|Partisan/) || (has(/\bSki\b/) && bn)) return RB(0, 0, { none: 'pool' });
  if (u.kind === 'hq') return RB(1, 1);
  if (u.kind === 'artillery' || has(/\bArty\b|Werfer|Katy|Mortar/)) {
    if (has(/Bty|Battery/)) return RB(1, 0, { two: true });
    return RB(rgt || bde || has(/\bGrp\b/) ? 2 : 1, 0);
  }
  if (has(/Pontoon/)) return RB(1, 0);
  if (has(/\bFlak\b/)) return RB(1, 0, co ? { two: true } : {});
  if (has(/\b(PJ|AT|AG|Arm Car|Arm Rec|Arm Recon)\b/)) return RB(1, 0);
  if (has(/\b(Tk|Tank|Pz|Tiger)\b/) && !has(/\bPz Gren|\bPG\b/)) {
    if (div) return RB(1, 0);
    if (co) return RB(1, 0, { two: true });
    if (bde) return RB(u.nationality === 'Soviet' ? 1 : 2, 0);
    return RB(1, 0);
  }
  if (has(/\bPG\b/) && rgt) return RB(1, 1);
  if (has(/\bMech\b/) && bde) return RB(1, 1);
  if (has(/\b(MC|Krd)\b/)) return bn ? (u.faces.move.mobility === 'track' ? RB(1, 0) : RB(0, 1)) : RB(0, 2);
  if (has(/\b(Abn|Para)\b/)) return RB(0, bn ? 2 : 3);
  if (has(/\b(Pio|Pioneer|Eng|Sapper)\b/)) return RB(0, 2);
  if (has(/\b(Ost|Pol|Police|Territorial)\b/) && bn) return RB(0, 1, { two: true });
  if (has(/\bSec\b/)) return RB(0, 1, bn ? { two: true } : {});
  if (has(/\b(Pol|Police)\b/)) return RB(0, 1);
  if (has(/\b(MG|Schnell|Koruck|UR|RR|Ski|Militia)\b/)) return RB(0, 1);
  if (has(/\b(Lw|LW)\b/)) return RB(0, 1);
  if (has(/Naval/)) return RB(0, 2);
  if (has(/\b(Jager|Jg)\b/)) return RB(0, bn ? 1 : 2);
  if (has(/\bCav\b/)) return RB(0, bn ? 1 : 2);
  // 보병과 그 변형(산악·차량화·자전거·흑셔츠 등): 대대 1, 연대·여단·사단 스텝 2
  return RB(0, bn || co ? 1 : 2);
}

let rulesMap: MapData | null = null;

/** 지도 가장자리 보급원 헥스 (지도 데이터에서 한 번 계산) */
const edgeCache = new WeakMap<MapData, Record<Side, HexId[]>>();

/** 1.6a 살스크, 엘리스타, 프롤로보 — 독일 전투 유닛이 없으면 소련 보급원. 엘리스타는 추축이 점유하면 추축 보급원(1.6b) */
const SALSK = 'CB G49.21', ELISTA = 'CB H16.19', FROLOVO = 'EatG C43.15';
/** 1.6b 헤르손 근처 철도 진입 헥스 */
const KHERSON_RAIL = 'CB F12.35';

/** 시나리오가 쓰는 지도 범위 (규칙서 'Map Area'). zones = 인쇄 지도 구역('GB C' 등), boards = VASSAL 보드 */
export interface CbArea { zones?: string[]; boards?: string[] }

/** 지금 게임의 플레이 구역 헥스 (null = 지도 전체). forbiddenHex가 상태를 받지 않아 모듈에 둔다 — 시나리오를 만들 때와 보급원 계산 때 맞춘다 */
let playArea: { key: string; hexes: Set<HexId>; sources: Record<Side, HexId[]> } | null = null;

export function cbPlayArea(): ReadonlySet<HexId> | null { return playArea?.hexes ?? null; }

export function setCbPlayArea(map: MapData, area: CbArea | undefined, key: string): void {
  if (!area) { playArea = null; return; }
  if (playArea?.key === key) return;
  const rects = (area.boards ?? []).map((b) => map.meta.tiles?.boards.find((x) => x.name === b)).filter((b): b is NonNullable<typeof b> => !!b);
  const zones = new Set(area.zones ?? []);
  const hexes = new Set<HexId>();
  for (const [id, h] of map.hexes) {
    if (zones.has(h.zone ?? '') || rects.some((r) => h.px.x >= r.x && h.px.x < r.x + r.w && h.px.y >= r.y && h.px.y < r.y + r.h)) hexes.add(id);
  }
  playArea = { key, hexes, sources: edgeSourcesOf(map, hexes) };
}

/** 구역의 서쪽·동쪽 가장자리 보급원 (1.6a·b: 가장자리는 '쓰는 지도' 기준) */
function edgeSourcesOf(map: MapData, area: ReadonlySet<HexId> | null): Record<Side, HexId[]> {
  const out: Record<Side, HexId[]> = { axis: [], allied: [] };
  for (const [id, h] of map.hexes) {
    if (area && !area.has(id)) continue;
    if (!map.isLand(id)) continue;
    const nb = h.neighbors.filter((n) => !area || area.has(n));
    if (nb.length >= 6) continue;
    // 이웃이 빠진 방향 = 구역 밖. 서쪽이 비면 서쪽 가장자리, 동쪽이 비면 동쪽 가장자리
    let west = true, east = true;
    for (const n of nb) { const o = map.hex(n); if (!o) continue; if (o.px.x < h.px.x - 40) west = false; if (o.px.x > h.px.x + 40) east = false; }
    const sides = nb.map((n) => map.side(id, n));
    const rail = sides.some((s) => s?.railroad);
    const anyRoad = rail || sides.some((s) => s?.road || s?.track);
    if (west && rail) out.axis.push(id);
    if (east && anyRoad) out.allied.push(id);
  }
  if (map.hex(KHERSON_RAIL) && (!area || area.has(KHERSON_RAIL))) out.axis.push(KHERSON_RAIL);
  return out;
}

function edgeSources(map: MapData): Record<Side, HexId[]> {
  if (playArea) return playArea.sources;
  const hit = edgeCache.get(map);
  if (hit) return hit;
  const o = edgeSourcesOf(map, null);
  edgeCache.set(map, o);
  return o;
}

function supplySources(s: GameState, map: MapData, side: Side): HexId[] {
  installCbWeatherTerrain(map);
  rulesMap = map;
  // 저장한 게임을 불러온 경우에도 플레이 구역이 맞도록
  setCbPlayArea(map, (s.scenario as { area?: CbArea } | undefined)?.area, s.scenarioId);
  const sc = s.scenario?.supplySources?.[side];
  const out = new Set<HexId>(sc ?? edgeSources(map)[side]);
  if (!sc) {
    const axisAt = (h: HexId) => s.units.some((u) => u.side === 'axis' && u.hex === h && !u.dead);
    const inArea = (h: HexId) => !!map.hex(h) && (!playArea || playArea.hexes.has(h));
    if (side === 'allied') for (const h of [SALSK, ELISTA, FROLOVO]) if (inArea(h) && !axisAt(h)) out.add(h);
    if (side === 'axis' && inArea(ELISTA) && axisAt(ELISTA)) out.add(ELISTA);
  }
  // 1.11 Sausage를 놓은 도시는 이번 보급 페이즈의 추축 보급원 (사령부가 여기서 끌어와 던질 수 있음)
  for (const h of activeMarkers(s, 'sausage', side)) out.add(h);
  // 1.7 항구 (1 SP 이상, 점유 측)
  if (s.scenario?.portsAreSources?.[side] !== false) {
    for (const [hex, p] of Object.entries(s.ports)) if (p.owner === side && CBGB2_RULES.portCapacityT(map, hex, p.hits) >= 4) out.add(hex);
  }
  return [...out];
}

/** 턴 번호 → 날짜. 1 = 1941년 9월 1일, 한 달 9턴(2월은 8턴) */
const TURN_DATES: Array<[number, number, number]> = [];
for (let y = 1941, m = 9; y < 1943 || m <= 5; m === 12 ? (y++, m = 1) : m++) {
  for (const d of [1, 5, 8, 12, 15, 19, 22, 26, 29]) if (!(m === 2 && d === 29)) TURN_DATES.push([y, m, d]);
}
export function cbDate(turn: number): [number, number, number] | undefined { return TURN_DATES[turn - 1]; }

// ---------------- 1.3 날씨표 (VASSAL 모듈 CB Weather Table.jpg) ----------------
/** 지면 상태. 북부(GBII·EatG 지도) 기준 — 남부(Case Blue 지도)는 같은 주사위로 한 단계 가벼운 칸 */
export const CB_GROUND = ['Dry', 'Lt Mud', 'Mud', 'Lt Freeze', 'Mod Freeze', 'Deep Freeze'] as const;
const GROUND_KO = ['건조', '약한 진창', '진창', '약한 결빙', '보통 결빙', '강한 결빙'];
/** 남부 지면 상태: 북부 칸 → 남부 칸 (표 머리줄: Dry/Dry, Lt Mud/Dry, Mud/Lt Mud, Lt Frze/Lt Mud, Mod Frze/Lt Frze, Dp Frze/Mod Frze) */
const SOUTH_OF = [0, 0, 1, 1, 3, 4];
/** [월, 시작 일, 끝 일, 주사위 1–6의 북부 지면 상태, 제한 비행이 되는 비행 주사위 최댓값] */
const WEATHER_ROWS: Array<[number, number, number, number[], number]> = [
  [1, 1, 8, [5, 5, 5, 5, 5, 5], 3], [1, 12, 19, [4, 4, 5, 5, 5, 5], 3], [1, 22, 29, [3, 3, 4, 4, 5, 5], 3],
  [2, 1, 8, [3, 3, 4, 4, 4, 5], 3], [2, 12, 19, [3, 3, 3, 4, 4, 4], 4], [2, 22, 26, [3, 3, 3, 3, 3, 4], 4],
  [3, 1, 8, [3, 3, 3, 3, 3, 3], 3], [3, 12, 19, [1, 2, 2, 3, 3, 3], 3], [3, 22, 29, [1, 1, 1, 2, 2, 3], 3],
  [4, 1, 8, [1, 1, 1, 1, 2, 2], 2], [4, 12, 19, [0, 1, 1, 1, 2, 2], 2], [4, 22, 29, [0, 0, 0, 1, 1, 1], 2],
  [5, 1, 29, [0, 0, 0, 0, 0, 0], 1], [6, 1, 29, [0, 0, 0, 0, 0, 0], 1], [7, 1, 29, [0, 0, 0, 0, 0, 0], 1], [8, 1, 29, [0, 0, 0, 0, 0, 0], 1], [9, 1, 29, [0, 0, 0, 0, 0, 0], 1],
  [10, 1, 8, [0, 0, 0, 0, 0, 0], 1], [10, 12, 19, [0, 0, 0, 0, 1, 1], 1], [10, 22, 29, [0, 0, 1, 1, 1, 2], 2],
  [11, 1, 8, [1, 1, 1, 2, 3, 3], 3], [11, 12, 15, [1, 1, 2, 3, 3, 3], 3], [11, 19, 29, [3, 3, 3, 3, 4, 5], 4],
  [12, 1, 8, [3, 3, 4, 4, 5, 5], 4], [12, 12, 19, [3, 4, 4, 5, 5, 5], 4], [12, 22, 29, [5, 5, 5, 5, 5, 5], 4],
];

export interface CbWeather { north: number; south: number; limited: boolean }

/** 날씨표 한 번 읽기: 지면 주사위·비행 주사위 → 북부·남부 지면 상태와 비행 */
export function cbWeather(month: number, day: number, groundDie: number, flightDie: number): CbWeather {
  const row = WEATHER_ROWS.find((r) => r[0] === month && day >= r[1] && day <= r[2]);
  if (!row) throw new Error(`날씨표에 없는 날짜: ${month}월 ${day}일`);
  const north = row[3][groundDie - 1]!;
  return { north, south: SOUTH_OF[north]!, limited: flightDie <= row[4] };
}

/** s.weather 문자열 ↔ 구조 (엔진은 날씨를 문자열 하나로 들고 있다) */
export function cbWeatherText(w: CbWeather): string {
  return `북부 ${GROUND_KO[w.north]} · 남부 ${GROUND_KO[w.south]} · 비행 ${w.limited ? '제한' : '정상'}`;
}
export function cbWeatherParse(text: string): CbWeather | null {
  const m = /북부 (.+?) · 남부 (.+?) · 비행 (제한|정상)/.exec(text);
  if (!m) return null;
  return { north: GROUND_KO.indexOf(m[1]!), south: GROUND_KO.indexOf(m[2]!), limited: m[3] === '제한' };
}

type WeatherRows = Record<string, Record<string, Partial<Record<Mobility, MoveEntry>>>>;

/** 진창 칸의 '8—3'(독일 궤도—소련 궤도) 같은 값에서 진영 몫을 고른다 */
function sideValue(v: MoveEntry | undefined, side: Side | undefined): MoveEntry | undefined {
  if (typeof v !== 'string' || !v.includes('—')) return v;
  const part = v.split('—')[side === 'allied' ? 1 : 0]!;
  return /^\d+$/.test(part) ? Number(part) : part;
}

/**
 * 날씨에 따른 이동 칸 (Terrain Effects on Movement의 Lt Mud·Mud·Frozen 칸). 값은 data/cbgb2/terrain_types.json의 weather.
 *  - 북부 = GBII·EatG 지도 구역, 남부 = Case Blue 지도 구역 (날씨표 North vs South)
 *  - 약한 진창·진창: 그 칸에 값이 있는 지형만 바뀜 (산악·대하천 등은 보통 칸과 같음). 마른 호수 = 개활지 칸
 *  - 보통 결빙: 소하천·늪 결빙 / 강한 결빙: 모든 하천·늪 결빙 (호수·케르치 해협은 헥스 데이터가 물이라 아직 미적용)
 *  - 약한 결빙은 이동 칸이 보통과 같다 (볼가급 하천의 유빙은 통과 불가로 같음)
 */
export function installCbWeatherTerrain(map: MapData): void {
  rulesMap = map; // 보급표가 진입 헥스를 찾을 때 쓴다 (시나리오를 만들 때·보급원 계산 때 불림)
  if (map.moveLookup) return;
  const W = (map.terrain as unknown as { weather?: WeatherRows }).weather;
  if (!W) return;
  map.moveLookup = (_kind, key0, m, at, c) => {
    const w = c.weather ? cbWeatherParse(c.weather) : null;
    if (!w) return undefined;
    const south = (map.hex(at)?.zone ?? '').startsWith('CB');
    const g = south ? w.south : w.north;
    const key = key0 === 'drylake' ? 'open' : key0;
    if (g === 1 || g === 2) return sideValue(W[g === 1 ? 'ltMud' : 'mud']?.[key]?.[m], c.side);
    if (g === 4 && (key === 'minorRiver' || key === 'swamp')) return W['frozen']?.[key]?.[m];
    if (g === 5 && (key === 'minorRiver' || key === 'majorRiver' || key === 'volgaRiver' || key === 'swamp')) return W['frozen']?.[key]?.[m];
    return undefined;
  };
}

function rollWeather(s: GameState): string {
  const d = cbDate(s.pos.turn);
  if (!d) return '맑음';
  const g = d6(s.rng), f = d6(s.rng);
  const w = cbWeather(d[1], d[2], g, f);
  // GBII 시나리오 5.1·5.2·5.3·7.1: 1941년 10월 1일은 비행 굴림 없이 항상 비행 가능
  const freeFlight = d[0] === 1941 && d[1] === 10 && d[2] === 1 && s.scenario?.startTurn === s.pos.turn;
  if (freeFlight) w.limited = false;
  // 3.1 특별 날씨: 대규모 공세로 시작하는 시나리오의 첫 턴은 소련이 고른다 (기본 정상, 헥스 버튼으로 바꿈)
  if ((s as CbState).cb?.massive?.atStart && s.scenario?.startTurn === s.pos.turn) {
    w.limited = false;
    return `${cbWeatherText(w)} (지면 주사위 ${g}, 비행은 소련이 고름 — 3.1)`;
  }
  return `${cbWeatherText(w)} (지면 주사위 ${g}${freeFlight ? ', 첫 턴은 비행 굴림 없음' : `, 비행 주사위 ${f}`})`;
}

// ---------------- 1.5 보급표, 1.12a 철도·해상 수송량 (VASSAL 모듈 CB Axis/Soviet Supply Tables.jpg) ----------------
export type CbMapSet = 'GBII' | 'EatG' | 'CB';
/** 보급 관련 시나리오 값 (src/scenarios/cbgb2.ts의 CbScenario) */
interface CbSupplyScenario { mapSets?: CbMapSet[]; supplyFactor?: { mult: number; round: 'up' | 'down' }; spPerTurn?: Partial<Record<Side, number>> }

/** 2d6 → 표의 행 (2–3, 4–5, 6–8, 9–10, 11–12) */
const diceRow = (r: number): number => (r <= 3 ? 0 : r <= 5 ? 1 : r <= 8 ? 2 : r <= 10 ? 3 : 4);
/** 독일 보급표: 보급 상태 1 이하 … 13 이상 */
const GE_SUPPLY = [
  [1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13],
  [2, 2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 15, 18],
  [2, 3, 4, 5, 6, 8, 10, 11, 12, 13, 15, 18, 21],
  [2, 3, 5, 6, 7, 9, 12, 13, 14, 15, 17, 20, 24],
  [3, 4, 5, 6, 8, 10, 13, 14, 16, 18, 20, 24, 28],
];
/** 소련 보급표: 보급 상태 1 이하 … 12 이상 */
const SV_SUPPLY = [
  [1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14],
  [2, 3, 5, 6, 8, 10, 11, 13, 14, 16, 18, 19],
  [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24],
  [2, 5, 7, 9, 12, 14, 16, 18, 21, 23, 25, 28],
  [3, 5, 8, 10, 13, 15, 18, 20, 23, 25, 28, 30],
];
const ym = (y: number, m: number) => y * 12 + m;
/** 독일 보급 상태의 시기: 0 = 41년 10–11월(9월 포함), 1 = 41년 12월–42년 1월, 2 = 42년 2–3월, 3 = 42년 4–12월, 4 = 43년 1월 이후 */
const gePeriod = (y: number, m: number): number => (ym(y, m) <= ym(1941, 11) ? 0 : ym(y, m) <= ym(1942, 1) ? 1 : ym(y, m) <= ym(1942, 3) ? 2 : ym(y, m) <= ym(1942, 12) ? 3 : 4);
const GE_STATUS: Record<CbMapSet, number[]> = { GBII: [6, 4, 5, 5, 4], EatG: [2, 1, 2, 3, 4], CB: [0, 1, 1, 2, 2] };
const SV_STATUS: Record<CbMapSet, number[]> = { GBII: [5, 5], EatG: [3, 5], CB: [1, 2] }; // 1941 / 1942–43
/** 철도 수송량: 독일은 41년 10–11월 / 12–1월 / 42년 2–3월 / 4월 이후, 소련은 1941 / 1942 이후 */
const GE_RAIL: Record<CbMapSet | 'main', number[]> = { GBII: [4, 0, 4, 5], EatG: [2, 0, 2, 4], CB: [0, 0, 1, 2], main: [5, 3, 3, 4] };
const SV_RAIL: Record<CbMapSet | 'main', number[]> = { GBII: [9, 10], EatG: [4, 6], CB: [2, 2], main: [6, 8] };

/** 도착표의 '역사상 주공(Schwerpunkt / Main Effort)' — 1.5a: 전체 캠페인이 아니면 이 배정을 따른다 */
export function cbMainEffort(side: Side, y: number, m: number): CbMapSet {
  const t = ym(y, m);
  if (side === 'axis') return t <= ym(1942, 5) ? 'GBII' : 'EatG';
  if (t <= ym(1942, 3)) return 'GBII';
  if (t === ym(1942, 6)) return 'GBII';
  return 'EatG';
}

/** 보급 상태 (지도 세트 합계 + 수정). 유전·모스크바·아스트라한 수정은 아직 넣지 않았다 */
export function cbSupplyStatus(side: Side, sets: CbMapSet[], y: number, m: number, d: number): number {
  let st = 0;
  for (const k of sets) st += side === 'axis' ? GE_STATUS[k][gePeriod(y, m)]! : SV_STATUS[k][y <= 1941 ? 0 : 1]!;
  if (sets.includes(cbMainEffort(side, y, m))) st += 2;
  // 소련 '스탈린그라드 수송' −1: 1942년 11월 19일 – 1943년 1월 29일, 그 지역(EatG)이 게임에 없을 때
  if (side === 'allied' && !sets.includes('EatG')) {
    const day = ym(y, m) * 100 + d;
    if (day >= ym(1942, 11) * 100 + 19 && day <= ym(1943, 1) * 100 + 29) st -= 1;
  }
  return st;
}

/** 보급표 값: 2d6 합과 보급 상태 → SP */
export function cbSupplyRoll(side: Side, dice: number, status: number): number {
  const t = side === 'axis' ? GE_SUPPLY : SV_SUPPLY;
  return t[diceRow(dice)]![Math.max(1, Math.min(t[0]!.length, status)) - 1]!;
}

export function cbRailCap(side: Side, sets: CbMapSet[], y: number, m: number): number {
  const t = side === 'axis' ? GE_RAIL : SV_RAIL;
  const i = side === 'axis' ? Math.min(3, gePeriod(y, m)) : y <= 1941 ? 0 : 1;
  let cap = 0;
  for (const k of sets) cap += t[k][i]!;
  if (sets.includes(cbMainEffort(side, y, m))) cap += t.main[i]!;
  return cap;
}

/** 새 SP가 놓일 곳: 1.8의 '지도 가장자리 철도·도로 헥스' 가운데 아군 사령부에 가장 가깝고 적이 없는 곳 (도시 진입 헥스 선택은 수동) */
function supplyEntryHex(s: GameState, map: MapData, side: Side): HexId | null {
  const src = edgeSources(map)[side].filter((h) => !s.units.some((u) => u.side !== side && u.hex === h && !u.dead));
  if (!src.length) return null;
  const hqs = s.units.filter((u) => u.side === side && u.kind === 'hq' && u.hex && !u.dead && map.hex(u.hex));
  if (!hqs.length) return src[0]!;
  let best = src[0]!, bd = Infinity;
  for (const h of src) {
    const a = map.hex(h)!;
    for (const q of hqs) { const b = map.hex(q.hex!)!; const d = Math.abs(a.q! - b.q!) + Math.abs(a.r! - b.r!) + Math.abs(a.q! + a.r! - b.q! - b.r!); if (d < bd) { bd = d; best = h; } }
  }
  return best;
}

/** 증원 페이즈: 보충표 굴림 (1.13). 지도 세트가 없는 시나리오는 굴리지 않는다 */
function rollCbRepls(s: GameState, side: Side): string[] {
  const sc = s.scenario as (CbSupplyScenario & { noRepl?: boolean }) | undefined;
  const d = cbDate(s.pos.turn);
  if (!sc?.mapSets?.length || sc.noRepl || !d) return [];
  const who = side === 'axis' ? '추축' : '소련';
  const r = roll2d6(s.rng).total;
  const res = { ...cbReplRoll(side, r, d[0]) };
  const mod = d[0] <= 1941 ? ' −1' : d[0] >= 1943 ? ' +1' : '';
  const lines: string[] = [];
  // 세 세트를 다 쓰지 않으면 포인트마다 주사위: 쓰지 않는 세트로 간 것은 잃는다
  const all = sc.mapSets.length === 3;
  let lost = 0;
  if (!all) {
    const main = cbMainEffort(side, d[0], d[1]);
    for (const k of ['fighter', 'otherAir', 'pax', 'eq'] as const) {
      let keep = 0;
      for (let i = 0; i < res[k]; i++) { if (sc.mapSets.includes(cbReplGoesTo(d6(s.rng), sc.mapSets, main))) keep++; else lost++; }
      res[k] = keep;
    }
  }
  const pool = s.repls[side];
  pool.pax += res.pax; pool.eq += res.eq; pool.air += res.fighter + res.otherAir;
  if (side === 'allied' && res.pax > 0) {
    const cb = cbMarkers(s);
    cb.cheap = { paxTurn: s.pos.turn, usedTurn: cb.cheap?.usedTurn ?? -1 };
    if (cheapPool(s).length) lines.push(`싼 보병 재건 가능 (1.13a): 전투 모드 HQ 2헥스 안의 헥스를 골라 '싼 보병 사단 재건' — Pax 1로 소총 사단 하나를 무작위 완편 재건`);
  }
  const got = [res.fighter && `전투기 ${res.fighter}`, res.otherAir && `그 밖 항공 ${res.otherAir}`, res.pax && `Pax ${res.pax}`, res.eq && `Eq ${res.eq}`].filter(Boolean).join(', ') || '없음';
  lines.push(`보충표: 2d6 = ${r}${mod} → ${got}${lost ? ` (다른 지도 세트로 간 ${lost}포인트 제외)` : ''}`);
  const onlyCb = sc.mapSets.length === 1 && sc.mapSets[0] === 'CB';
  if (res.truck > 0) lines.push(`트럭 ${res.truck}포인트 증원 — 직접 추가하세요`);
  if (res.truck < 0 && !onlyCb) lines.push(`트럭 소모: 정규 트럭 ${-res.truck}포인트를 골라 제거하세요 (편제 트럭 제외)`);
  if (res.arty) lines.push(`포병·카츄샤 여단 재건 ${res.arty}개 가능 — 데드 파일에 있을 때만 (수동)`);
  if (res.emergency) lines.push(`비상 증원 풀에서 카운터 ${res.emergency}개 방출 가능 (1.14, 수동)`);
  if (res.fighter + res.otherAir) lines.push(side === 'axis' ? '항공 보충은 받는 즉시 써야 함: 전투기 = Bf109·Fw190, 그 밖 = Ju88·He111·Ju87' : '항공 보충은 받는 즉시 써야 함. 재건 불가: SB-2, I-15, I-16, G-2, TB-3, Su-2');
  logp(s, `${who} 보충표 (1.13): 2d6 ${r}${mod} → ${got}`);
  return lines;
}

/** 2.6e 독일 경보 부대: 대규모 공세가 시작된 뒤 추축의 첫 두 증원 페이즈에 2d6 → 그 수까지 경보 대대 (놓기는 수동) */
function alertRoll(s: GameState, side: Side): string[] {
  const ma = (s as CbState).cb?.massive;
  if (side !== 'axis' || !ma || ma.alertRolls <= 0) return [];
  const first = ma.alertRolls === 2;
  ma.alertRolls--;
  const r = roll2d6(s.rng).total;
  const sets = (s.scenario as CbSupplyScenario | undefined)?.mapSets ?? [];
  const cap = sets.length === 1 && sets[0] !== 'EatG' ? 7 : 20;
  logp(s, `추축 경보 대대 굴림 (2.6e): 2d6 ${r} → 최대 ${r}개 (지도 위 한도 ${cap}개)`);
  return [
    `경보 대대 (2.6e): 2d6 = ${r} → 최대 ${r}개 생성 가능 (지도 위 합계 한도 ${cap}개) — 직접 놓으세요`,
    '놓는 곳: 독일 HQ·추축 기지·독일이 점유한 마을/도시에서 3헥스 안, 한 곳에 하나씩 (적 헥스·금지 지형을 지나 뻗지 못함)',
    ...(first ? ['이번 대규모 공세의 첫 턴: Alarm KG HQ 하나를 새 경보 대대가 놓인 헥스에 추가'] : []),
  ];
}

/** 증원 페이즈: 보급표 굴림 (1.5)과 보충표 굴림 (1.13). 시나리오가 턴당 SP를 정했으면 보급표는 굴리지 않는다 */
function beforeArrivals(s: GameState, side: Side): { title: string; lines: string[] } | null {
  const a = supplyRoll(s, side), b = [...rollCbRepls(s, side), ...alertRoll(s, side)];
  if (!a && !b.length) return null;
  return { title: `${side === 'axis' ? '추축' : '소련'} 보급표·보충표 (1.5, 1.13)`, lines: [...(a?.lines ?? []), ...b] };
}

function supplyRoll(s: GameState, side: Side): { title: string; lines: string[] } | null {
  const sc = s.scenario as CbSupplyScenario | undefined;
  const d = cbDate(s.pos.turn);
  if (!sc?.mapSets?.length || sc.spPerTurn?.[side] !== undefined || !d || !rulesMap) return null;
  const status = cbSupplyStatus(side, sc.mapSets, d[0], d[1], d[2]);
  const r = roll2d6(s.rng).total;
  let sp = cbSupplyRoll(side, r, status);
  const f = sc.supplyFactor;
  if (f) sp = f.round === 'up' ? Math.ceil(sp * f.mult) : Math.floor(sp * f.mult);
  const who = side === 'axis' ? '추축' : '소련';
  const hex = supplyEntryHex(s, rulesMap, side);
  const lines = [`보급 상태 ${status} (지도 세트 ${sc.mapSets.join('·')}, 주공 ${cbMainEffort(side, d[0], d[1])}${sc.mapSets.includes(cbMainEffort(side, d[0], d[1])) ? ' +2' : ''}) · 2d6 = ${r} → ${sp} SP${f ? ` (시나리오: ×${f.mult})` : ''}`];
  if (hex && sp > 0) {
    s.dumps.push({ id: `D${s.nextId++}`, side, hex, tokens: sp * 4 });
    lines.push(`${hex}에 놓음 — 지도 가장자리 진입 헥스(1.8). 도시 진입 헥스로 받으려면 직접 옮기세요`);
  } else if (sp > 0) lines.push('놓을 진입 헥스가 없음 — 직접 배치하세요');
  lines.push('유전·모스크바·아스트라한 수정은 아직 자동으로 넣지 않음');
  logp(s, `${who} 보급표 (1.5): 상태 ${status}, 2d6 ${r} → ${sp} SP${hex ? ` → ${hex}` : ''}`);
  return { title: `${who} 보급표 굴림 (1.5)`, lines };
}

export const CBGB2_RULES: GameRules = {
  id: 'cbgb2',
  hexActions,
  doHexAction,
  // 3.1: 대규모 공세를 선언한 턴에는 추축 반응 페이즈가 없고, 다음 턴은 소련이 첫 플레이어
  skipStep: (s) => (currentStep(s.pos).phase === 'Reaction' && phasingSide(s.pos) === 'allied' && massiveOn(s, s.pos.turn) ? '소련 대규모 공세 (3.1)' : null),
  fixedFirstPlayer: (s) => (massiveOn(s, s.pos.turn - 1) ? { side: 'allied', why: '대규모 공세 둘째 턴 (3.1)' } : null),
  alwaysSupplied,
  beforeArrivals,
  // 1.3: 지면 주사위 1개 + 비행 주사위 1개 (엔진이 넘기는 2d6 값은 쓰지 않는다). 지형 효과는 installCbWeatherTerrain
  rollWeather: (s) => rollWeather(s),
  // 날씨표 Flight Effects: 제한 비행 = 항공 작전은 자기 정규 이동 페이즈에만 (정비는 평소대로)
  flightAllowed: (weather, phase) => !/비행 제한/.test(weather) || phase === 'movement',
  name: 'Case Blue + GBII',
  turnName: (t) => { const d = cbDate(t); return d ? `${d[0]}년 ${d[1]}월 ${d[2]}일` : `${t}턴`; },
  supplySources,
  // 1.12a 철도 수송량: 지도 세트별 값 + 주공 보너스. 엔진은 수송량이 하나라 쓰는 세트의 합계로 둔다 (세트별 한도·목적지 세트 규칙은 수동)
  railCap: (s, side) => {
    const sc = s.scenario as (CbSupplyScenario & { railCap?: Partial<Record<Side, number>> }) | undefined;
    if (sc?.railCap?.[side] !== undefined) return sc.railCap[side]!;
    const d = cbDate(s.pos.turn);
    if (!sc?.mapSets?.length || !d) return 0;
    const cap = cbRailCap(side, sc.mapSets, d[0], d[1]);
    const f = sc.supplyFactor;
    return f ? (f.round === 'up' ? Math.ceil(cap * f.mult) : Math.floor(cap * f.mult)) : cap;
  },
  // 해상 수송: 소련 흑해 4(1941)/2(1942 이후) — Case Blue 지도를 쓸 때. 독일 흑해 1은 세바스토폴 점령 조건이라 0으로 둠 (수동). 카스피해 3은 따로 (미구현)
  seaCap: (s, side) => {
    const sc = s.scenario as CbSupplyScenario | undefined;
    const d = cbDate(s.pos.turn);
    if (side !== 'allied' || !sc?.mapSets?.includes('CB') || !d) return 0;
    return d[0] <= 1941 ? 4 : 2;
  },
  hipShootNationalities: ['German'], // 2.1 독일만. 3.4a 소련 공군은 불가
  // 지도 일부만 쓰는 시나리오: 구역 밖으로는 못 나간다 (1.4b: 지도 밖으로 밀려난 유닛은 제거 — 여기서는 진입 자체를 막음)
  forbiddenHex: (_side, hex) => !!playArea && !playArea.hexes.has(hex),
  // 상륙표: 이 게임은 소련 해상 강습(3.2)만 있고 표가 다르다 — 미구현. 엔진 기본 형식만 채움 (가정)
  alt: { open: [2, 4] },
  altModifiers: () => [],
  // 1.13 보충표는 표에 Eq 칸·연도 수정·세트 배정이 있어 증원 페이즈 훅(rollCbRepls)에서 직접 굴린다 → 엔진의 일반 보충 굴림은 끔
  replGroups: { axis: [], allied: [] },
  rollRepl: () => ({ air: 0, paxOrEq: 0, pax: 0 }),
  // 1.2d 공용 재건표. 'rebuilds two'(보충 1로 둘 재건)는 아직 하나씩 1을 낸다
  rebuildCost(u) {
    const r = cbRebuild(u);
    return { eq: r.eq, pax: r.pax };
  },
  replsExpireEndOfPhase: false,
  airStripsAllowed: true, // 가정값 (시리즈 규칙 15.3)
  // 항구 용량이 지도에 인쇄돼 있으나 헥스 데이터에 아직 없다 → features.port.capacity가 있으면 쓰고 없으면 0
  portCapacityT(map, hex, hits) {
    const p = map.hex(hex)?.features.port;
    const cap = p ? Number(String(p.capacity).replace(/[^\d.]/g, '')) || 0 : 0;
    return Math.max(0, cap * 4 - hits * 4);
  },
};
