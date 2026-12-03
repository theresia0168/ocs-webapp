// Case Blue + GBII 선택 규칙 6.2c No Crete Disaster.
//   크레타 침공에서 Ju-52 300여 기를 잃지 않았다고 본다: 독일은 시작 때 Ju-52 8기를 더 놓고,
//   7 공수사단(7 Flg Div)이 증원으로 오는 대신 캠페인 시작 때 독일 항공 기지 아무 곳에나 놓인다.
// 넣은 것 (1941년에 시작하는 판의 첫 단계에 한 번):
//   - Ju-52 8기를 '이번 턴에 도착하는 항공 증원'으로 더한다 → 첫 추축 증원 페이즈에 아군 항공 기지에 놓는다.
//   - 비상 증원 풀에 있는 7 공수사단의 연대들을 추축 증원 박스로 옮긴다 → 첫 증원 페이즈에 놓는다.
// 가정: '시작 때 놓는다'를 '첫 증원 페이즈에 놓는다'로 처리 (게임 전 배치가 끝난 뒤에야 이 단계가 온다).
//   7 공수사단을 '독일 항공 기지에' 놓아야 한다는 조건은 검사하지 않는다 (보통의 증원 배치 규칙으로 놓인다).
//   Ju-52의 본은 그 판의 다른 Ju-52(나중에 올 것 포함)에서 가져온다 — 그 판에 Ju-52가 하나도 없으면 더하지 못한다.

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import { cbDate } from './calendar';
import { cbMarkers, cbOptionOn } from './state';
import type { CbFeature } from './feature';

export const CRETE_OPTION = '6.2c';
export const CRETE_JU52 = 8;
const AXIS_BOX = 'box:추축 증원';
const isJu52 = (name: string): boolean => /\bJu[.\- ]?52\b/.test(name);
const is7Flg = (name: string): boolean => /^Ge 7 Flieger Div\b/.test(name);

function onStepEnter(s: GameState): void {
  if (!cbOptionOn(s, CRETE_OPTION)) return;
  const cb = cbMarkers(s);
  if (cb.crete) return;
  cb.crete = true;
  const d = cbDate(s.scenario?.startTurn ?? s.pos.turn);
  if (!d || d[0] !== 1941) return;
  // Ju-52 8기
  const tpl = s.aircraft.find((a) => a.side === 'axis' && isJu52(a.name));
  if (tpl) {
    for (let i = 1; i <= CRETE_JU52; i++) {
      s.aircraft.push({ ...tpl, full: { ...tpl.full }, reduced: { ...tpl.reduced }, id: `crete-ju52-${i}`, stepsLost: 0, active: true, base: null, flown: false, dead: false, deadAt: undefined, arrivesTurn: s.pos.turn, setup: 'arr-axis' });
    }
    logp(s, `선택 규칙 6.2c: Ju-52 ${CRETE_JU52}기가 이번 턴의 항공 증원으로 옴 (크레타에서 잃지 않은 수송기)`);
  } else logp(s, '선택 규칙 6.2c: 이 판에는 Ju-52가 없어 8기를 더하지 못함');
  // 7 공수사단: 비상 증원 풀 → 증원 박스
  const pool = cb.emergency?.tpl.axis;
  const div = pool?.filter((u) => is7Flg(u.name)) ?? [];
  if (pool && div.length) {
    cb.emergency!.tpl.axis = pool.filter((u) => !div.includes(u));
    for (const u of div) { u.hex = AXIS_BOX; u.phaseStartHex = AXIS_BOX; u.dead = false; u.arrivesTurn = undefined; s.units.push(u); }
    logp(s, `선택 규칙 6.2c: 7 공수사단(${div.length}개 연대)이 비상 증원 풀이 아니라 처음부터 옴 — 증원 배치`);
  }
}

export const creteFeature: CbFeature = { name: '선택 6.2c No Crete Disaster', onStepEnter };
