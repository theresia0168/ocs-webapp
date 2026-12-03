// Case Blue + GBII 2.6f Captured Rolling Stock — 독일이 노획한 소련 궤간 열차.
//   독일 유닛이 처음 그 헥스에 들어갈 때 생긴다: 브랸스크(2T), 크라스노그라드(EatG A20.14, 1 SP), 멜리토폴(Case Blue F43.32, 1 SP).
//   소련 궤간 철도 헥스로만 다니는 독일 트럭처럼 쓰고(싣고 내리려면 하차 가능 헥스), 연료가 필요 없고 날씨의 영향을 받지 않는다.
//   소련은 노획할 수 없고, 소련 유닛이 그 헥스에 들어오면 파괴된다 (후퇴 불가). 1942년 2월 1일 증원 페이즈에 모두 제거.
// 넣은 것: 발생(단계가 바뀔 때 그 헥스에 독일 유닛이 있으면), 소련 유닛이 들어온 헥스의 열차 파괴, 1942년 2월 1일 제거.
// 가정: '독일 유닛'은 독일 국적의 지상 유닛. 판이 1942년 2월 1일 뒤에 시작하면 열차는 없다.
//   시작 때 이미 독일이 그 헥스에 있는 판에서는 첫 단계에 바로 생긴다 (모듈이 이미 놓아 둔 열차가 있으면 그것을 쓴다).
//   철도가 지나는 헥스로만 움직인다 (trainOffRail — 엔진 훅 unitForbiddenHex).
//   독일 궤간 헥스(철도 종점 포함)에는 못 들어간다 — 궤간을 따지는 판(선택 규칙 1.12b)에서만.
// 아직 안 넣은 것: 연료 면제·날씨 무관.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { cbMap, cbOutsideArea } from './area';
import { cbDate } from './calendar';
import { cbGermanGaugeHex, cbMarkers, cbPeek, cbRailHex } from './state';
import type { CbFeature } from './feature';

/** 열차: 카운터 이름, 생기는 헥스, 수송 용량(SP) */
export const TRAINS: ReadonlyArray<{ name: string; hex: HexId; sp: number; ko: string }> = [
  { name: 'Ge Bryansk Train', hex: 'GB C28.32', sp: 0.5, ko: '브랸스크' },
  { name: 'Ge Krasnograd Train', hex: 'EatG A20.14', sp: 1, ko: '크라스노그라드' },
  { name: 'Ge Melitopol Train', hex: 'CB F43.32', sp: 1, ko: '멜리토폴' },
];
const GONE = 19420201;
const day = (s: GameState): number | null => { const d = cbDate(s.pos.turn); return d ? d[0] * 10000 + d[1] * 100 + d[2] : null; };
const isTrain = (name: string): boolean => TRAINS.some((t) => t.name === name);

/** 2.6f: 노획 열차는 철도가 지나는 헥스로만 움직인다 (엔진 훅 unitForbiddenHex — true = 못 들어감) */
export function trainOffRail(u: { name: string }, hex: HexId, s?: GameState): boolean {
  if (!isTrain(u.name)) return false;
  const map = cbMap();
  if (!!map && !cbRailHex(map, hex)) return true;
  // 소련 궤간으로만 다닌다: 독일 궤간 헥스(철도 종점 포함)에는 못 들어간다 (궤간을 따지는 판에서만)
  return !!s && cbGermanGaugeHex(s, hex);
}

function onStepEnter(s: GameState): void {
  const tr = cbPeek(s)?.trains, now = day(s);
  if (!tr || !now) return;
  // 1942년 2월 1일(또는 그 뒤 첫 단계): 모두 제거
  if (now >= GONE) {
    if (tr.done) return;
    const live = s.units.filter((u) => isTrain(u.name) && !u.dead);
    for (const u of live) { u.dead = true; u.hex = null; u.arrivesTurn = undefined; u.noRebuild = true; }
    s.dumps = s.dumps.filter((d) => !live.some((u) => u.id === d.onUnitId));
    cbMarkers(s).trains!.done = true;
    if (live.length) logp(s, `2.6f 노획 열차: 1942년 2월 1일 — 남은 ${live.length}개 모두 제거`);
    return;
  }
  // 소련 유닛이 들어온 헥스의 열차는 파괴
  for (const u of s.units) {
    if (!isTrain(u.name) || u.dead || !u.hex || u.hex.startsWith('box:')) continue;
    if (s.units.some((x) => x.side === 'allied' && !x.dead && x.hex === u.hex && x.kind !== 'transport')) {
      logp(s, `2.6f 노획 열차: ${u.name} — 소련 유닛이 ${u.hex}에 들어와 파괴됨`);
      s.dumps = s.dumps.filter((d) => d.onUnitId !== u.id);
      u.dead = true; u.hex = null; u.noRebuild = true;
    }
  }
  // 발생: 독일 유닛이 처음 그 헥스에 들어갔을 때
  for (const t of TRAINS) {
    if (tr.made.includes(t.name) || !tr.tpl[t.name] || cbOutsideArea(t.hex, s)) continue;
    if (s.units.some((u) => u.name === t.name && (u.dead || !!u.hex))) { cbMarkers(s).trains!.made.push(t.name); continue; } // 모듈이 이미 놓아 둔 열차
    if (!s.units.some((u) => u.side === 'axis' && !u.dead && u.hex === t.hex && u.nationality === 'German' && !isTrain(u.name))) continue;
    s.units.push({ ...structuredClone(tr.tpl[t.name]!), id: `train-${s.nextId++}`, hex: t.hex, dead: false, points: t.sp, noRebuild: true });
    cbMarkers(s).trains!.made.push(t.name);
    logp(s, `2.6f 노획 열차: 독일 유닛이 ${t.ko}(${t.hex})에 들어가 ${t.name.replace(/^Ge /, '')}(용량 ${t.sp} SP)이 생김 — 소련 궤간 철도로만 다님, 1942년 2월 1일 제거`);
  }
}

export const trainsFeature: CbFeature = { name: '2.6f 노획 열차', onStepEnter };
