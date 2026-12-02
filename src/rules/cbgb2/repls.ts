// Case Blue + GBII 1.13 보충표 (VASSAL 모듈 CB Axis/Soviet Repl Table.jpg)와 1.13a 싼 소련 보병, 1.13b 소련 보충 두 번.
//   1.13b: 추축 전투 유닛이 돈 강 북쪽(EatG C7.26–C46.07 사이)에 있으면 소련은 보충표를 두 번 굴린다.
//   '돈 강 북쪽'은 지도 데이터로 가릴 수 없어, 소련 플레이어가 조건을 확인하고 버튼으로 두 번째 굴림을 한다 (턴에 한 번, EatG 지도 C에 추축 전투 유닛이 있을 때만 버튼이 보임).

import type { GameState } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import type { MapData } from '../../engine/mapdata';
import type { Side } from '../../engine/units';
import { logp, notify, RuleError } from '../../engine/game';
import { hexDistance } from '../../engine/hexgrid';
import { enemyZoc } from '../../engine/movement';
import { d6, roll2d6 } from '../../engine/rng';
import { currentStep, phasingSide } from '../../engine/sequence';
import { onMap } from '../../engine/units';
import { cbDate } from './calendar';
import { halve, holder, moscowFallen } from './control';
import { cbOutsideArea } from './area';
import { ASTRAKHAN, BASKUNCHAK } from './places';
import { cbMarkers, cbPaxAvailable, cbPeek, cbScenario, cbTakePax, pickIndex, type CbMapSet } from './state';
import { cbStalinHex } from './area';
import { cbMainEffortOf } from './supplyTable';
import type { CbFeature } from './feature';
import { cbRollStep } from './feature';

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

// ---------------- 1.13a 싼 소련 보병 ----------------
/** 싼 재건 대상: 전투면이 12-2-2, 11-1-1, 10-0-1인 소련 보병(소총) 사단 */
export function cbCheapDivision(u: { name: string; nationality?: string; ar?: number; faces: { combat?: { strength: number; ma: number } } }): boolean {
  const c = u.faces.combat;
  if (u.nationality !== 'Soviet' || !/\bRD\b/.test(u.name) || !c) return false;
  const k = `${c.strength}-${u.ar ?? 0}-${c.ma}`;
  return k === '12-2-2' || k === '11-1-1' || k === '10-0-1';
}
/** 보충표의 재건 대상: 데드 파일의 소련 포병·카츄샤 여단 (1.13) */
const artyPool = (s: GameState) => s.units.filter((u) => u.side === 'allied' && u.dead && !u.noRebuild && u.kind === 'artillery' && /(Arty|Katyusha|Katy) Bde/.test(u.name));
/** 포병 여단 재건을 이 헥스에 못 하는 이유 (null = 가능) */
export function artyRebuildProblem(s: GameState, map: MapData, hex: HexId): string | null {
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '소련 증원 페이즈에만 (1.13)';
  const a = cbPeek(s)?.artyRepl;
  if (!a || a.turn !== s.pos.turn || a.left < 1) return '이번 턴 보충표에서 받은 포병 재건이 없음 (1.13)';
  if (!artyPool(s).length) return '데드 파일에 포병·카츄샤 여단이 없음 (1.13)';
  if (!map.hex(hex)) return '지도 헥스가 아님';
  if (enemyZoc(s, map, 'allied').has(hex)) return '적 ZOC 안에서는 재건 불가 (4.5a K)';
  if (!sovietHqNear(s, hex)) return '2헥스 안에 전투 모드 HQ 필요 (13.5a) — 스탈린도 HQ 노릇을 함 (4.5)';
  return null;
}
/** 13.5a의 재건 사령부: 2헥스 안의 전투 모드 소련 HQ, 또는 스탈린 (4.5) */
function sovietHqNear(s: GameState, hex: HexId): boolean {
  const st = cbStalinHex(s);
  if (st && hexDistance(st, hex) <= 2) return true;
  return s.units.some((h) => h.side === 'allied' && h.kind === 'hq' && onMap(h) && hexDistance(h.hex!, hex) <= 2 && h.orientation === 'combat' && (h.mode === null || h.mode === 'dg'));
}
const ARTY_MAX = 8;

/** 보충표의 트럭 소모로 없앨 수 있는 트럭: 지도 위 추축의 정규(편제가 아닌) 트럭 */
const lossTrucks = (s: GameState, hex: HexId) => s.units.filter((u) => u.side === 'axis' && u.kind === 'transport' && !u.organic && !u.dead && u.hex === hex && u.faces.move.mobility === 'truck' && !/Wagon/i.test(u.name));
/** 트럭 소모를 이 헥스에서 못 하는 이유 (null = 가능) */
export function truckLossProblem(s: GameState, hex: HexId): string | null {
  if (!(cbPeek(s)?.truckLoss ?? 0)) return '보충표에서 나온 트럭 소모가 없음 (1.13)';
  if (!lossTrucks(s, hex).length) return '이 헥스에 추축의 정규 트럭이 없음 (편제 트럭은 제외)';
  return null;
}

const cheapPool = (s: GameState) => s.units.filter((u) => u.side === 'allied' && u.dead && !u.noRebuild && cbCheapDivision(u as never));
/** 싼 재건을 이 헥스에 못 하는 이유 (null = 가능) */
export function cheapProblem(s: GameState, map: MapData, hex: HexId): string | null {
  const ch = cbPeek(s)?.cheap;
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '소련 증원 페이즈에만 (1.13a)';
  if (ch?.usedTurn === s.pos.turn) return '싼 재건은 턴에 한 번 (1.13a)';
  if (ch?.paxTurn !== s.pos.turn) return '이번 턴 보충표에서 Pax를 받지 못했음 — 그 턴에 처음 받은 Pax만 쓸 수 있음 (1.13a)';
  if (!cbPaxAvailable(s, 'allied', hex)) return 'Pax 보충이 없음 — 이 헥스에 Pax 보충 카운터를 놓거나, 아직 놓지 않은 Pax가 있어야 함';
  if (!cheapPool(s).length) return '데드 파일에 12-2-2·11-1-1·10-0-1 소총 사단이 없음 (1.13a)';
  if (!map.hex(hex)) return '지도 헥스가 아님';
  if (enemyZoc(s, map, 'allied').has(hex)) return '적 ZOC 안에서는 재건 불가 (4.5a K)';
  if (!sovietHqNear(s, hex)) return '2헥스 안에 전투 모드 HQ 필요 (13.5a) — 스탈린도 HQ 노릇을 함 (4.5)';
  return null;
}

/** 증원 페이즈: 보충표 굴림 (1.13). 지도 세트가 없는 시나리오는 굴리지 않는다 */
function rollCbRepls(s: GameState, side: Side): string[] {
  const sc = cbScenario(s);
  const d = cbDate(s.pos.turn);
  if (!sc || (!sc.mapSets?.length && !sc.replDirect) || sc.noRepl || !d) return [];
  const sets = sc.mapSets ?? [];
  const who = side === 'axis' ? '추축' : '소련';
  const rolled = roll2d6(s.rng);
  const r = rolled.total;
  const extra = sc.replMod?.[side] ?? 0; // 시나리오의 주사위 수정 (연도 수정에 더한다)
  // 소련 보충표의 수정: 독일이 모스크바를 가지면 −3 (표의 'Moscow German Held' — 가정: 4.7과 같은 기준, 대도시 헥스 7개 가운데 4개)
  const moscow = side === 'allied' && moscowFallen(s) ? -3 : 0;
  const res = { ...cbReplRoll(side, r + extra + moscow, d[0]) };
  const mod = `${d[0] <= 1941 ? ' −1' : d[0] >= 1943 ? ' +1' : ''}${extra ? ` ${extra > 0 ? '+' : '−'}${Math.abs(extra)}(시나리오)` : ''}${moscow ? ' −3(모스크바 함락)' : ''}`;
  const lines: string[] = [];
  // 소련 항공 보충: 독일이 베르흐니 바스쿤차크나 아스트라한을 점령하고 있으면 항공 보충 −1 (가정: 그 밖 항공에서 먼저 빼고, 없으면 전투기에서)
  if (side === 'allied' && res.fighter + res.otherAir > 0) {
    const taken = [BASKUNCHAK, ...ASTRAKHAN].filter((h) => !cbOutsideArea(h, s) && holder(s, h) === 'axis');
    if (taken.length) {
      if (res.otherAir > 0) res.otherAir -= 1; else res.fighter -= 1;
      lines.push(`※ 항공 보충 −1: 독일이 ${taken.includes(BASKUNCHAK) ? '바스쿤차크' : '아스트라한'}${taken.length > 1 ? ' 등' : ''}을 점령 (소련 보충표)`);
    }
  }
  if (sc.noTruckAttrition?.includes(side) && res.truck < 0) res.truck = 0;
  // 세 세트를 다 쓰지 않으면 포인트마다 주사위: 쓰지 않는 세트로 간 것은 잃는다 (시나리오가 그대로 받게 했으면 배정하지 않는다)
  const all = sets.length === 3 || !!sc.replDirect;
  const say = (x: typeof res) => [x.fighter && `전투기 ${x.fighter}`, x.otherAir && `그 밖 항공 ${x.otherAir}`, x.pax && `Pax ${x.pax}`, x.eq && `Eq ${x.eq}`, x.truck && `트럭 ${x.truck > 0 ? '+' : '−'}${Math.abs(x.truck)}`, x.arty && `포병 재건 ${x.arty}`].filter(Boolean).join(', ') || '없음';
  cbRollStep({ place: `${who} 보충표 (1.13) — 이번 턴에 받는 보충`, dice: [...rolled.dice], mod: `2d6${mod || ' (수정 없음)'}`, result: say(res) });
  let lost = 0;
  if (!all) {
    const main = cbMainEffortOf(s, side);
    const setDice: number[] = [];
    for (const k of ['fighter', 'otherAir', 'pax', 'eq'] as const) {
      let keep = 0;
      for (let i = 0; i < res[k]; i++) { const x = d6(s.rng); setDice.push(x); if (sets.includes(cbReplGoesTo(x, sets, main))) keep++; else lost++; }
      res[k] = keep;
    }
    cbRollStep({ place: `${who} 보충의 지도 세트 배정 (1.13) — 포인트마다 주사위 하나`, dice: setDice, mod: `쓰는 세트 ${sets.join('·')}로 간 포인트만 받음`, result: `받음: ${say({ ...res, truck: 0, arty: 0 })}${lost ? ` · 다른 세트로 간 ${lost}포인트는 잃음` : ''}` });
  }
  // 4.7a·d: 모스크바가 넘어가 있으면 소련 보충은 절반(보통 반올림), 트럭 증원 없음
  const plum = side === 'allied' && moscowFallen(s);
  if (plum) {
    for (const k of ['fighter', 'otherAir', 'pax', 'eq'] as const) res[k] = halve(res[k]);
    if (res.truck > 0) res.truck = 0;
    lines.push('모스크바 함락 (4.7): 보충은 절반, 트럭 증원 없음. AR 4 유닛은 재건할 수 없음 (자동)');
  }
  const pool = s.repls[side];
  pool.pax += res.pax; pool.eq += res.eq; pool.air += res.fighter + res.otherAir;
  if (side === 'allied' && res.pax > 0) {
    const cb = cbMarkers(s);
    cb.cheap = { paxTurn: s.pos.turn, usedTurn: cb.cheap?.usedTurn ?? -1 };
    if (cheapPool(s).length) lines.push(`▶ (선택) 싼 보병 재건 가능 (1.13a): 전투 모드 HQ 2헥스 안의 헥스를 골라 '싼 보병 사단 재건' — Pax 1로 소총 사단 하나를 무작위 완편 재건`);
  }
  const got = [res.fighter && `전투기 ${res.fighter}`, res.otherAir && `그 밖 항공 ${res.otherAir}`, res.pax && `Pax ${res.pax}`, res.eq && `Eq ${res.eq}`].filter(Boolean).join(', ') || '없음';
  lines.unshift(`보충 → ${got}`);
  lines.push(`※ 보충표 2d6 = ${r}${mod}${lost ? ` · 다른 지도 세트로 간 ${lost}포인트 제외` : ''}`);
  const onlyCb = sets.length === 1 && sets[0] === 'CB';
  if (res.truck > 0) {
    // 1.13: 트럭 증원은 잃은 것에 한정되지 않는다 — 새 트럭 포인트를 증원 박스에 놓는다 (거기서 평소 증원처럼 배치)
    const tpl = cbPeek(s)?.truckTpl?.[side];
    if (tpl) {
      s.units.push({ ...structuredClone(tpl), id: `repltruck-${s.nextId++}`, points: res.truck, dead: false });
      lines.push(`▶ 트럭 ${res.truck}포인트 증원 — '증원 배치' 창에 나옴 (평소 증원처럼 배치)`);
    } else lines.push(`트럭 ${res.truck}포인트 증원 — 이 판에는 트럭 카운터가 없어 놓지 못함`);
  }
  if (res.truck < 0 && !onlyCb) {
    const cb = cbMarkers(s);
    cb.truckLoss = (cb.truckLoss ?? 0) - res.truck;
    lines.push(`▶ 트럭 소모 ${-res.truck}포인트: 정규 트럭이 있는 헥스를 골라 '트럭 소모' 버튼 (편제 트럭 제외${cb.truckLoss > -res.truck ? `, 밀린 것까지 ${cb.truckLoss}포인트` : ''})`);
  }
  if (res.arty && side === 'allied') {
    const cb = cbMarkers(s);
    cb.artyRepl = { turn: s.pos.turn, left: (cb.artyRepl?.turn === s.pos.turn ? cb.artyRepl.left : 0) + res.arty };
    lines.push(artyPool(s).length ? `▶ (선택) 포병·카츄샤 여단 재건 ${res.arty}개 가능 — 전투 모드 HQ 2헥스 안의 헥스를 골라 '포병 여단 재건' (이번 증원 페이즈에만, 데드 파일 후보 ${artyPool(s).length}개)` : `포병·카츄샤 여단 재건 ${res.arty}개 — 데드 파일에 포병·카츄샤 여단이 없어 쓸 수 없음`);
  }
  if (res.emergency) {
    // 1.14: 풀이 있는 판이면 수를 적어 두고 할 일 칸의 버튼으로 방출한다 (emergency.ts가 읽는다)
    const e = cbMarkers(s).emergency;
    if (e) e.credit = { side, turn: s.pos.turn, n: (e.credit && e.credit.side === side && e.credit.turn === s.pos.turn ? e.credit.n : 0) + res.emergency };
    lines.push(e?.tpl[side].length ? `▶ (선택) 비상 증원 풀에서 카운터 ${res.emergency}개 방출 가능 (1.14) — 할 일 칸의 '비상 증원 방출'로 하나씩 고름` : `비상 증원 ${res.emergency}개 방출 가능 (1.14) — 풀에 남은 유닛이 없음`);
  }
  if (res.fighter + res.otherAir) lines.push(side === 'axis' ? '항공 보충은 받는 즉시 써야 함: 전투기 = Bf109·Fw190, 그 밖 = Ju88·He111·Ju87' : '항공 보충은 받는 즉시 써야 함. 재건 불가: SB-2, I-15, I-16, G-2, TB-3, Su-2');
  logp(s, `${who} 보충표 (1.13): 2d6 ${r}${mod} → ${got}`);
  return lines;
}

/** 1.13b 두 번째 굴림을 지금 못 하는 이유 (null = 가능). 조건(돈 강 북쪽의 추축 유닛) 자체는 플레이어가 확인한다 */
export function secondReplProblem(s: GameState): string | null {
  if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return '소련 증원 페이즈에만 (1.13b)';
  const sc = cbScenario(s);
  if (!sc?.mapSets?.includes('EatG') || sc.noRepl) return '이 시나리오에는 해당 없음 (EatG 지도 C의 돈 강이 판에 없음)';
  if (cbPeek(s)?.repl2Turn === s.pos.turn) return '두 번째 굴림은 턴에 한 번 (1.13b)';
  if (!s.units.some((u) => u.side === 'axis' && !u.dead && u.kind === 'combat' && !!u.hex && u.hex.startsWith('EatG C'))) return 'EatG 지도 C에 추축 전투 유닛이 없음 (1.13b)';
  return null;
}

export const replsFeature: CbFeature = {
  name: '1.13 보충표',
  beforeArrivals: rollCbRepls,
  hexActions(s, map, hex) {
    // 1.13: 독일 트럭 소모 — 다 없앨 때까지 정규 트럭이 있는 헥스에 버튼
    const loss = truckLossProblem(s, hex) ? [] : [{ id: 'truck-loss', label: `트럭 소모: 이 헥스의 트럭 1포인트 제거 (남은 ${cbPeek(s)!.truckLoss})`, title: '보충표의 트럭 소모 (1.13): 정규 트럭 1포인트를 없앤다. 다 없어진 트럭 유닛의 짐은 그 헥스에 내려놓는다' }];
    if (phasingSide(s.pos) !== 'allied' || currentStep(s.pos).id !== 'reinforcement') return loss;
    // 1.13a: 재건할 수 있는 곳(전투 모드 HQ 2헥스 안)에서만 보인다
    const second = secondReplProblem(s) ? [] : [{ id: 'repl2', label: '보충표 한 번 더 (1.13b)', title: '추축 전투 유닛이 돈 강 북쪽, EatG C7.26과 C46.07 사이(양 끝 포함)에 있으면 소련은 보충표를 두 번 굴린다. 조건을 직접 확인하고 누르세요 — 턴에 한 번' }];
    // 1.13: 보충표에서 받은 포병·카츄샤 여단 재건 — 데드 파일의 여단마다 버튼
    const arty = artyRebuildProblem(s, map, hex) ? [] : artyPool(s).slice(0, ARTY_MAX).map((u, i) => ({ id: `arty-rebuild:${i}`, label: `포병 여단 재건: ${u.name.replace(/^Sv /, '')} (남은 ${cbPeek(s)!.artyRepl!.left})`, title: '보충표에서 받은 재건으로 이 데드 파일의 포병·카츄샤 여단을 완편으로 이 헥스에 (1.13)' }));
    const bad = cheapProblem(s, map, hex);
    if (bad && /HQ 필요|증원 페이즈|지도 헥스|Pax를 받지|소총 사단이 없음/.test(bad)) return [...second, ...arty];
    return [...second, ...arty, { id: 'cheap', label: `싼 보병 사단 재건 (Pax 1, 후보 ${cheapPool(s).length}개)`, title: '데드 파일의 12-2-2·11-1-1·10-0-1 소총 사단 가운데 하나를 무작위로 골라 완편으로 이 헥스에. 턴에 한 번 (1.13a)', disabled: bad ?? undefined }];
  },
  actions: {
    'truck-loss'(s, _ctx, hex) {
      const bad = truckLossProblem(s, hex);
      if (bad) throw new RuleError(bad);
      // 짐을 덜 실은 트럭부터 (짐을 버리는 일이 적게)
      const load = (id: string) => s.dumps.filter((d) => d.onUnitId === id).reduce((a, d) => a + d.tokens, 0);
      const u = lossTrucks(s, hex).sort((a, b) => load(a.id) - load(b.id))[0]!;
      const pts = u.points ?? 1;
      const cb = cbMarkers(s);
      cb.truckLoss = cb.truckLoss! - 1;
      if (pts <= 1) {
        for (const d of s.dumps) if (d.onUnitId === u.id) { d.onUnitId = undefined; d.hex = hex; }
        u.dead = true; u.hex = null;
        logp(s, `추축: 보충표의 트럭 소모 (1.13) — ${u.name} 제거 (${hex}, 남은 소모 ${cb.truckLoss})`);
      } else {
        u.points = pts - 1;
        logp(s, `추축: 보충표의 트럭 소모 (1.13) — ${u.name} 1포인트 손실 (남은 ${u.points}포인트, ${hex}, 남은 소모 ${cb.truckLoss})`);
      }
      if (!cb.truckLoss) cb.truckLoss = undefined;
    },
    repl2(s) {
      const bad = secondReplProblem(s);
      if (bad) throw new RuleError(bad);
      cbMarkers(s).repl2Turn = s.pos.turn;
      if (!cbMarkers(s).donCrossed) { cbMarkers(s).donCrossed = true; logp(s, '3.5k: 독일이 돈 강 북쪽으로 건넌 것으로 표시 (1.13b와 같은 조건) — 소련의 레벨 3·4 진지 허용'); }
      const lines = rollCbRepls(s, 'allied');
      logp(s, '소련: 보충표 두 번째 굴림 (1.13b — 추축 전투 유닛이 돈 강 북쪽에 있음)');
      notify(s, '소련 보충표 두 번째 굴림 (1.13b)', lines, 'roll');
    },
    ...Object.fromEntries(Array.from({ length: ARTY_MAX }, (_, i) => [`arty-rebuild:${i}`, (s: GameState, ctx: { map: MapData }, hex: HexId) => {
      const bad = artyRebuildProblem(s, ctx.map, hex);
      if (bad) throw new RuleError(bad);
      const u = artyPool(s)[i];
      if (!u) throw new RuleError('그 여단은 데드 파일에 없음');
      u.dead = false; u.hex = hex; u.stepsLost = 0; u.mode = null; u.internal = 'ok'; u.outOfSupply = false;
      const a = cbMarkers(s).artyRepl!;
      a.left -= 1;
      logp(s, `소련: 보충표의 포병 재건 (1.13) — ${u.name} → ${hex} (완편, 남은 재건 ${a.left})`);
    }])),
    cheap(s, ctx, hex) {
    const bad = cheapProblem(s, ctx.map, hex);
    if (bad) throw new RuleError(bad);
    const pool = cheapPool(s);
    const u = pool[pickIndex(s, pool.length)]!;
    cbTakePax(s, 'allied', hex);
    u.dead = false; u.hex = hex; u.stepsLost = 0; u.mode = null; u.internal = 'ok'; u.outOfSupply = false;
    cbMarkers(s).cheap!.usedTurn = s.pos.turn;
    logp(s, `소련: 싼 보병 재건 (1.13a) — 후보 ${pool.length}개 가운데 ${u.name} → ${hex} (완편, Pax 1)`);
    notify(s, '싼 소련 보병 재건 (1.13a)', [`후보 ${pool.length}개 가운데 무작위: ${u.name}`, `${hex}에 완편으로 재건 (Pax 1)`], 'roll');
    },
  },
};
