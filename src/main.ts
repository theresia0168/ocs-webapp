import { loadOptionalJSON } from './loadData';
import { loadMapData, type MapData } from './engine/mapdata';
import type { HexId } from './engine/hexgrid';
import { hexDistance } from './engine/hexgrid';
import { enemyZoc, negatedHexes, reachable } from './engine/movement';
import { currentStep, actingSide, phasingSide, PLAYER_TURN, PRE_TURN } from './engine/sequence';
import {
  Actions, advanceStep, beginGame, prepareLoaded, canMove, changeMode, describeStep, endMove, eliminateUnit, moveContext, moveUnits,
  reachFor, releaseReserve, RuleError, makeCtx, setupMoveTargets, type GameState,
} from './engine/state';
import { combatUnitsAt, dumpHex, airbaseAt, activeAirLimit, activeAirAt, hedgehogAt, enemyNonCombatAt, splitOwn } from './engine/game';
import { autoDisplace, isReconUnit, attackSupplyNeed, attackTargets, attackerIssue, combatForecast, defenseTerrainChoices, previewAttack, retreatOptions, type AttackTarget } from './engine/combat';
import { autoResolveLosses, barrageCost, facilityCost, barrageTargetHexes, noSpotterReason, artilleryIssue, shipIssue, type BarrageTarget } from './engine/barrage';
import { coreOn, featureOn, optionOn, railCapOf, seaCapOf } from './engine/options';
import { eachPreview, type EachItem } from './engine/commands';
import { airCombatWaiting, airDistance, cargoLoadT, transportCapT, consolidateAirIssue, carrierRoom, carriersAt, isOffMap, missionPrecheck, returnOptions, towsGlider, flakPreview, type AirCombatState, type MissionType } from './engine/air';
import { consolidateIssue, formationSwapIssue, replEntryHexes, replCountersAt } from './engine/reinforce';
import type { Ctx } from './engine/supply';
import { attackCostFn, hqThrowingTo, independentsOnly, isDivisional, defaultAttackPlan, ensureFuel, type SupplyPlan, accessibleDumps, totalTokens, barrageSupplySources, defaultBarragePlan, railNetwork, railCargoNet, drawPath } from './engine/supply';
import {
  airFace, effectiveAR, effectiveMA, face, fmtTokens, isCombatUnit, isDukw, modeName, onMap, otherSide, stepsLeft,
  type Aircraft, type Side, type Unit, landedTransportBlock, hasZoc,
  canAttack, transportEquivalent, isTransport as isTransportPlane,
} from './engine/units';
import { loadCounters } from './scenarios/counters';
import { MapView, type BoxHit, type ClickMods, type TrayBox } from './ui/mapView';
import { loadScenario } from './scenarios/vassal';
import { TITLES, titleById, type PlayMode, type TitleDef } from './titles';
import { AUTO_SLOT, SAVE_VERSION, newSlotId, writeSave, metaOf, type SaveFile, type SaveMeta } from './saves';
import { Menu, optionalList, type NewGameOpts } from './ui/menu';
import { QaPanel } from './qa/panel';
import { buildQaItem } from './qa/items';
import { autoSetupAll, setupSide, finishSetupSide, bindCtx, autoResolveTrivial, advanceSkippingIdle, reserveMarkersFree } from './engine/state';
import { placeFromBox, boxToMap, mapToBox, toggleSupplyPrefer, toggleSupplySkip, moveForbidden } from './engine/state';
import { allowedBases, assignSetupBase, autoAssignSetup, setupPending, airActivationLeft, autoStartActive, confirmStartActive, natKo, setStartActive, axisAir, activationNations } from './engine/setup';
import type { Notice } from './engine/game';
import { payOrder, supplyCoverage, traceSources, inTraceSupply, dumpDrawArea, hqRange, needsFuel, hasFuel, type SupplyCoverage } from './engine/supply';
import { ruleTitle } from './ui/ruleTitles';
import { openCharts, chartsOpen, type ChartTab, type CrtPreset } from './ui/charts';
import { visibleTop, visibleTopAir } from './engine/fog';
import { ferryRoutesFor, ferryStatus, lcLoad, overstacked, shipReach, shipSpeed, splittableLC, altQueuedCargo, altDefaultGroups, altMaxGroups, altLine } from './engine/logistics';
import { cargoRE, type DeadAt } from './engine/units';
import type { ReachNode } from './engine/movement';
import type { CounterFile } from './scenarios/counters';
import { actorOf, applyCommand, cmd, mayIssue, mixSeed, rollCheck, type Actor, type Command, type ModeItem } from './engine/commands';
import { SURPRISE } from './rules/ocs43-charts';
import { APP_VERSION, GuestRoom, HostRoom, type GateView, type Seat, type SeatInfo } from './net/room';
import { CHAT_LEN, CHAT_MAX, cloneState, logText, type ChatMsg, type GameRecord } from './record';

let title: TitleDef = TITLES[0]!;
/** 카운터 그림 묶음 (Artifact 배포판: 파일 수 한도 때문에 그림을 한 JSON에 data: URL로 묶음) */
const counterBundle = new Map<string, string>();
const counterUrl = (name: string) => counterBundle.get(name) ?? title.counters + name;
const thumb = (name: string | null | undefined, cls = 'thumb') => (name ? `<img class="${cls}" src="${esc(counterUrl(name))}" alt="">` : '');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** 진영 이름 — 타이틀마다 다르다 (Case Blue·GBII는 'allied' = 소련). ensureTitle이 바꾼다 */
const SIDE_KO: Record<Side, string> = { allied: '연합', axis: '추축' };
/**
 * 엔진이 만든 글(기록·알림·단계 이름)을 지금 타이틀에 맞게: 진영 이름('연합' → 소련 등)과 턴 번호(날짜로 세는 게임은 날짜).
 * 엔진 문구는 '연합'·'N턴'으로 고정돼 있어 화면에 낼 때 바꾼다
 */
function locText(text: string): string {
  let t = text;
  if (SIDE_KO.allied !== '연합') t = t.replace(/연합/g, SIDE_KO.allied);
  if (ctx?.rules.turnName) t = t.replace(/(^|[^\d.])(\d{1,3})턴(?!\s*중)/g, (_m, pre: string, n: string) => `${pre}${turnKo(Number(n))}`);
  return t;
}

/** 턴 이름: 날짜로 세는 게임은 날짜, 아니면 'N턴' */
const turnKo = (t: number): string => ctx?.rules.turnName?.(t) ?? `${t}턴`;
const MODE_KO: Record<string, string> = { combat: '전투 모드', move: '이동 모드', reserve: '예비 모드', strat: '전략 이동 모드', dg: '혼란 모드(DG)', exploit: '돌파 모드' };
const MOB_KO: Record<string, string> = { leg: '도보', truck: '차량화', track: '궤도' };
const CLASS_KO: Record<string, string> = { armor: '기갑', mech: '기계화', other: '기타 유형' };
const INTERNAL_KO: Record<string, string> = { low: '탄약 부족', exhausted: '탄약 고갈' };
/** 지금 놓인 면의 카운터 이미지: 전투 모드 방향이면 앞면, 이동 모드 방향이면 뒷면 (5.2) */
const faceImage = (u: Unit) => (u.orientation === 'move' && u.faces.combat && u.images?.[1] ? u.images[1] : u.images?.[0]);

let map: MapData;
let ctx: Ctx;
let view: MapView;
let game: GameState;
const history: GameState[] = [];
let selHex: HexId | null = null;
const sel = new Set<string>();      // 지상 유닛
const selAir = new Set<string>();   // 항공기
const selShip = new Set<string>();  // 함선
let showZoc = false;
/** 지도 표시 켜고 끄기 (지도 표시 메뉴, 이 브라우저에 기억 — ocs.view) */
type ViewShow = NonNullable<MapView['state']['show']>;
let viewShow: ViewShow = {};
try { viewShow = JSON.parse(localStorage.getItem('ocs.view') ?? '{}') as ViewShow; } catch { /* 저장소 없음 */ }
/** 카운터 위 상태 표시 양 (보기 옵션, 이 브라우저에 기억) */
let chipLevel: 'all' | 'key' | 'none' = 'all';
try { const v = localStorage.getItem('ocs.chips'); if (v === 'key' || v === 'none') chipLevel = v; } catch { /* 저장소 없음 */ }
let showSupply = false;
/** 21.10a 이번 포격에 쓸 보급 캐시 수 (포격 창) */
let shellsN = 0;
/** 21.10a Shells와 함께 쏠 포격력 (null = 전부) */
let shellStr: number | null = null;
/** 여러 개 고르기 (휴대폰처럼 Ctrl·Shift가 없을 때): 켜면 클릭 = Ctrl+클릭 */
let multiMode = false;
/** 마지막 누르기가 손가락·펜인지 (휴대폰·태블릿): 스택을 누르면 펼친 칸이 열리고, 칸에서는 누를 때마다 넣고 빼기 */
let lastPointer = (() => { try { return matchMedia('(hover: none) and (pointer: coarse)').matches ? 'touch' : 'mouse'; } catch { return 'mouse'; } })();
const touchUI = (): boolean => lastPointer !== 'mouse';
/** 전장의 안개 (4.9): off | on | curtain(차례가 바뀌면 화면 가림) */
let fogMode = 'curtain';
try { fogMode = localStorage.getItem('ocs.fog') ?? 'curtain'; } catch { /* 저장소 없음 */ }
let lastViewer: Side | null = null;
/** 지금 화면을 보는 진영 (핫시트: 행동하는 진영, 없으면 페이즈측·첫 플레이어). 안개 끔이면 null */
/** 전투 처리 중 결정을 내리는 진영 (방어측 보급·AR·손실은 방어측) */
const pendingSide = (): Side | null => {
  if (game?.pendingIntercept) return game.pendingIntercept.stage === 'abort' ? game.pendingIntercept.side : otherSide(game.pendingIntercept.side); // 14.5 요격 결정은 방어측, 14.3d 임무기 이탈은 임무측
  if (game?.titleWait) return game.titleWait.side; // 타이틀 규칙의 결정 대기
  const p = game?.pending;
  if (!p || p.stage === 'done') return null;
  return p.stage === 'defSupply' || p.stage === 'defender' ? otherSide(p.attackerSide) : p.attackerSide;
};
/** 핫시트 차례 가림을 미루는 동안(앞 플레이어가 결과 알림을 보는 중) 화면은 앞 플레이어 시점으로 둔다 */
let viewerHold: Side | null = null;
const naturalViewer = (): Side | null => {
  if (replay) return null; // 리플레이: 양쪽 모두 보임
  if (net) return mySide() ?? null; // 온라인: 늘 내 진영 시점 (관전은 전체)
  return fogMode === 'off' ? null : pendingSide() ?? acting() ?? phasingSide(game.pos) ?? game.pos.firstPlayer;
};
const viewerSide = (): Side | null => (viewerHold && !net && !replay && fogMode === 'curtain' ? viewerHold : naturalViewer());

// ---------------- 온라인 (P2P) ----------------

/** 온라인 방. 없으면 핫시트 */
let net: { role: 'host'; room: HostRoom } | { role: 'guest'; room: GuestRoom } | null = null;
/** 상태 번호 (온라인: 참가자 명령이 어느 상태를 보고 만든 것인지 확인) */
let ver = 0;
/** 되돌리기 기록마다: 누가 한 행동인지, 그 전 주사위 시드 (주사위를 굴린 행동은 온라인에서 되돌릴 수 없음) */
const histBy: Array<{ by: Actor; seed: number }> = [];
/** 참가자: 방장에게 명령을 보내고 답을 기다리는 중 */
let netWaiting = false;
/** 내 진영: 핫시트 = undefined, 관전 = null */
const mySide = (): Side | null | undefined => {
  if (!net) return undefined;
  if (net.role === 'host') return net.room.side;
  const st = net.room.seat;
  return st && st !== 'watch' ? st : null;
};

/** 전투: 고른 AR 유닛 (9.6), 손실 순서 (9.11a) */
let atkAr: string | null = null;
/** 오버런 선언의 AR 유닛 (9.6) */
let ovAr: string | null = null;
/** AR 유닛 고르기 (9.6) — 공격측이 먼저 밝히고 방어측이 고름. 유닛이 하나면 그 유닛 (표시만) */
function arPickHtml(units: Unit[], cur: Unit | undefined, kind: 'a' | 'o' | 'd', editable: boolean, head: string): string {
  const one = units.length === 1;
  return `<div class="afstep"><div class="aflbl">${head}</div><div class="btns" style="justify-content:center;flex-wrap:wrap">`
    + units.map((u) => (editable && !one
      ? `<button class="${u === cur ? 'primary' : ''}" data-act="arpick:${kind}:${u.id}" title="이 유닛의 AR로 기습·전투 DRM을 정함">${u === cur ? '✓ ' : ''}${esc(u.name)} · AR ${effectiveAR(u)}</button>`
      : `<span class="chip ${u === cur ? 'ok' : ''}">${esc(u.name)} · AR ${effectiveAR(u)}${one ? ' (유닛 하나 — 이 유닛)' : ''}</span>`)).join('')
    + `</div><div class="afnote">AR 유닛은 전투에 참여하는 유닛 하나. 손실이 나면 이 유닛이 그쪽 첫 스텝을 잃음 (9.6, 9.11c)${editable && !one ? ' · 기본은 가장 높은 AR' : ''}</div></div>`;
}
let defAr: string | null = null;
/** 방어측이 고른 방어 지형 (9.4b, null = 가장 유리한 것을 자동으로) */
let defTer: string | null = null;
let lossOrder: string[] = [];
let lossFor = '';
let tgCache: { key: string; v: Map<HexId, AttackTarget> } | null = null;
let btCache: { key: string; v: Map<HexId, BarrageTarget> } | null = null;
/** 지금 포병·함포로 쏠 수 있는 적 헥스 (포격 단계, 행동 진영) */
function barrageTargets(): Map<HexId, BarrageTarget> {
  const st = currentStep(game.pos), side = actingSide(game.pos);
  if (!st.id.endsWith('barrage') || !side || game.pending) return new Map();
  const key = `${history.length}|${game.log.length}|${game.pos.turn}.${game.pos.playerTurn}.${game.pos.stepIndex}`;
  if (btCache?.key !== key) btCache = { key, v: barrageTargetHexes(game, side, ctx.rules) };
  return btCache.v;
}
/** 지금 공격할 수 있는 적 헥스 (전투 단계, 행동 진영) */
function combatTargets(): Map<HexId, AttackTarget> {
  const st = currentStep(game.pos), side = actingSide(game.pos);
  if ((st.id !== 'cb.combat' && st.id !== 'ex.combat') || !side || game.pending) return new Map();
  const key = `${history.length}|${game.log.length}|${game.pos.turn}.${game.pos.playerTurn}.${game.pos.stepIndex}`;
  if (tgCache?.key !== key) tgCache = { key, v: attackTargets(game, ctx, side) };
  return tgCache.v;
}
/** 이동 단계: 고른 스택이 지금 오버런할 수 있는 이웃 적 헥스 (엔진으로 미리 해 봄 — MP·모드·연료·지형 8.1 조건 모두) */
let ovTgCache: { key: string; v: Set<HexId> } | null = null;
/** 8.1: 오버런은 공격 가능 유닛만 — 고른 스택에서 HQ·포병 등은 빼고 (다 빠지면 그대로 두어 엔진이 이유를 알려 줌) */
function ovIds(ids: string[]): string[] {
  const ok = ids.filter((id) => { const u = game.units.find((x) => x.id === id); return !!u && isCombatUnit(u) && !!face(u).attackCapable; });
  return ok.length ? ok : ids;
}

function overrunTargets(): Set<HexId> {
  if (!step().groundMove || game.pending || !sel.size) return new Set();
  const us = selUnits(); const h = us[0]?.hex;
  if (!h || !map.hex(h) || us.some((u) => u.hex !== h || u.side !== acting())) return new Set();
  const key = `${history.length}|${game.log.length}|${[...sel].join(',')}`;
  if (ovTgCache?.key === key) return ovTgCache.v;
  const out = new Set<HexId>();
  for (const n of map.neighbors(h)) {
    if (!combatUnitsAt(game, n, otherSide(us[0]!.side)).length) continue;
    try { applyCommand(ctx, game, cmd('overrun', ovIds([...sel]), n, true, undefined)); out.add(n); } catch (e) { if (!(e instanceof RuleError)) throw e; }
  }
  ovTgCache = { key, v: out };
  return out;
}
/** 확인 대기 중인 알림 (화면 위 가운데 창, 하나씩) */
const noticeQ: Notice[] = [];

/** 상태에 쌓인 알림을 꺼내 대기열로. 엔진 알림이 없는데 이번 행동에 굴림이 있었으면 그 줄들을 알림으로 */
function takeNotices(next: GameState, prevLogLen: number | null): void {
  // 지상 전투의 굴림·결과는 전투 창이 보여 주므로 알림으로 겹쳐 띄우지 않음 (리플레이는 전투 창이 없어 그대로)
  const own = (next.notices ?? []).filter((n) => replay || !(n.tone === 'roll' && /^(전투|오버런) — /.test(n.title)));
  next.notices = [];
  noticeQ.push(...own);
  if (own.length || prevLogLen === null || next.pending) return;
  if (!replay && game?.pending && next.lastCombat?.id === game.pending.id) return; // 방금 끝난 전투: 전투 창에 결과
  { const mi = next.lastMission; if (!replay && mi && (mi.logFrom >= prevLogLen || (game?.lastMission?.logFrom === mi.logFrom && !game.lastMission.done))) return; } // 항공 임무: 임무 창이 끝까지 보여 줌
  { const b = next.lastBarrage; if (!replay && b && b.fire !== 'air' && b.id >= prevLogLen) return; } // 포병·함포 포격: 포격 창이 과정과 결과를 보여 줌
  // ALT 상륙 (18.5f): 상륙 대기는 진행 탭이, 묶음·굴림·결과는 ALT 창이 보여 줌
  if (!replay && (next.altRun || (next.lastAlt && next.lastAlt.id >= prevLogLen) || (next.altQueue?.length ?? 0) > (game?.altQueue?.length ?? 0))) return;
  const fv = replay ? null : viewerSide();
  const fresh = next.log.slice(prevLogLen).filter((l, j) => { const o = next.logPriv?.[prevLogLen + j]; return !(fv && o && o !== fv); }).filter((l) => /굴림|주사위|ALT|성공|실패|격추|명중|대공|손실|전멸|공수|제거|스텝 감소|✖/.test(l)); // 손실 뒤에는 어느 유닛이 잃었는지까지
  if (fresh.length) noticeQ.push({ title: '결과', lines: fresh.length > 14 ? [...fresh.slice(0, 14), `… 외 ${fresh.length - 14}건 (기록 참고)`] : fresh, tone: 'roll' });
}

/** 4.9a: 소유 진영이 정해진 알림(owner)은 안개를 켜고 상대가 볼 때 공개 줄만 */
function noticeLines(n: Notice, fv: Side | null): string[] {
  const ls = n.owner && fv && fv !== n.owner && n.publicLines ? n.publicLines : n.lines;
  return ls.filter((l) => { const o = splitOwn(l); return !(o.side && fv && o.side !== fv); }); // 4.9: 상대 전용 줄은 뺌
}
/** 지금 보고 있는 알림의 단계 (steps가 있으면 0..n-1, n = 요약) */
let noticeStep = 0;
/** 주사위 굴리기 애니메이션을 이미 한 단계 (다시 그릴 때 또 굴리지 않게) */
let rolledKey = '';
/** 단계 보기를 시작하기 전 화면 (끝나면 돌아감) */
let savedCam: { scale: number; ox: number; oy: number } | null = null;
const SEV_COLOR = ['rgba(95,224,140,1)', 'rgba(255,222,59,1)', 'rgba(255,150,60,1)', 'rgba(240,80,70,1)'];
const PIPS: Record<number, number[]> = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const dieHTML = (n: number, cls = '') => `<span class="die ${cls}" data-v="${n}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i class="${PIPS[n]?.includes(i) ? 'on' : ''}"></i>`).join('')}</span>`;

/** 강조한 헥스를 놓을 지도 위 자리 (비율). 알림 팝업·전투 처리 창 등 지도 위 창에 가리지 않는 곳 중
 * 알림 아래 영역의 가운데에 가장 가까운 점 */
function focusPoint(): { x: number; y: number } {
  const m = $('map').getBoundingClientRect();
  if (!m.width || !m.height) return { x: 0.5, y: 0.64 };
  const pad = 46; // 강조 고리 반지름 정도
  const obstacles = ['notice', 'rollGate', 'pending', 'zoombar'].map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e && getComputedStyle(e).display !== 'none')
    .map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height)
    .map((r) => ({ l: r.left - m.left - pad, t: r.top - m.top - pad, r: r.right - m.left + pad, b: r.bottom - m.top + pad }));
  const tops = ['notice', 'rollGate'].map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e && !e.hidden && getComputedStyle(e).display !== 'none').map((e) => e.getBoundingClientRect().bottom);
  const top = Math.max(0, (tops.length ? Math.max(...tops) : m.top) - m.top), prefX = m.width / 2, prefY = Math.min(m.height * 0.9, top + (m.height - top) / 2);
  let best: [number, number] | null = null, bestD = Infinity;
  for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
    const x = (m.width * i) / 12, y = (m.height * j) / 12;
    if (obstacles.some((o) => x > o.l && x < o.r && y > o.t && y < o.b)) continue;
    const d = Math.hypot(x - prefX, (y - prefY) * 1.2);
    if (d < bestD) { bestD = d; best = [x, y]; }
  }
  const [x, y] = best ?? [prefX, prefY];
  return { x: x / m.width, y: y / m.height };
}

/** 굴림 대상 유닛의 카운터 (공수 강하·ALT·충성도 …). 안개(4.9a)로 이름을 가리는 적 지상 유닛은 그리지 않음. 제거되면 결과가 나온 뒤 흐리게 ✕ */
function stepCounters(st: { unitIds?: string[] }, fv: Side | null, fresh: boolean, mini = false): string {
  const us = (st.unitIds ?? []).map((id) => game.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && !(fv && u.side !== fv));
  if (!us.length) return '';
  const MAX = mini ? 4 : 8;
  const cells = us.slice(0, MAX).map((u) => {
    const f = faceImage(u);
    return `<span class="scnt${u.dead ? ' dead' : ''}${u.dead && fresh ? ' pend' : ''}" title="${esc(u.name)}${u.dead ? ' — 제거' : ''}">${f ? `<img src="${esc(counterUrl(f))}" alt="">` : `<b>${esc(u.name)}</b>`}</span>`;
  }).join('');
  return `<div class="scnts${mini ? ' mini' : ''}">${cells}${us.length > MAX ? `<span class="muted">외 ${us.length - MAX}</span>` : ''}</div>`;
}

function renderNotice(): void {
  const el = $('notice');
  if (game.notices?.length) takeNotices(game, null);
  const n = noticeQ[0];
  if (!n) {
    el.style.display = 'none';
    // 굴리기 전·굴린 결과를 보는 동안: 굴림 대상 헥스를 강조 (굴리기 창을 열 때 그리로 이동 — syncGateCamera)
    const rh = gate?.hexes?.length ? gate.hexes : rollShow?.hexes?.length ? rollShow.hexes : null;
    view.setFocus(rh ? { hex: rh[0]!, color: 'rgba(255,222,59,1)', more: rh.slice(1) } : gotoFocus ? { hex: gotoFocus, color: 'rgba(255,222,59,1)' } : null);
    if (savedCam && !rh) { view.flyCamera(savedCam); savedCam = null; }
    return;
  }
  el.className = n.tone ?? 'info';
  el.style.display = 'block';
  const icon = n.tone === 'roll' ? '🎲' : n.tone === 'warn' ? '⚠' : 'ℹ';
  // 전장의 안개 (4.9a): 알림 글에서도 상대 지상 유닛 이름·스텝 수는 가림 (기록과 같은 규칙, 시나리오 소개는 그대로)
  const fv = replay ? null : viewerSide();
  const fz = (t: string) => locText(fogLogLine(t, fv)); // 제목의 "N턴"도 타이틀 날짜로 (locText)
  const steps = n.steps ?? [];
  // 단계별 보기: 그 헥스로 이동하며 주사위 → 결과
  if (steps.length && noticeStep < steps.length) {
    const st = steps[noticeStep]!;
    const sev = Math.max(0, Math.min(3, st.severity ?? 0));
    const key = `${noticeQ.length}:${n.title}:${noticeStep}`;
    const fresh = rolledKey !== key;
    el.innerHTML = `<div class="nt">${icon} ${esc(fz(n.title))}<span class="cnt">${noticeStep + 1} / ${steps.length}</span></div>`
      + `<div class="sp">${esc(fz(st.place))}</div>`
      // 카운터·주사위·결과를 한 줄에 (팝업을 낮게 해서 지도 강조가 가리지 않게)
      + `<div class="srow">${stepCounters(st, fv, fresh)}<div class="sdice">${st.dice.length ? '' : '<span class="muted">굴림 없음 (정해진 값)</span>'}${st.dice.map((d) => dieHTML(d, fresh ? 'rolling' : '')).join('')}${st.dice.length > 1 ? `<span class="sum ${fresh ? 'hide' : ''}">= ${st.dice.reduce((a, b) => a + b, 0)}</span>` : ''}</div>`
      + `<div class="sreveal ${fresh ? 'hide' : ''}"><div class="sres sev${sev}">${esc(fz(st.result))}</div>${st.mod ? `<div class="smod">${esc(fz(st.mod))}</div>` : ''}</div></div>`
      + (st.detail ? `<div class="sreveal sdet ${fresh ? 'hide' : ''}">${esc(fz(st.detail))}</div>` : '')
      + `<div class="dots">${steps.map((s2, i) => `<i class="${i < noticeStep ? `done sev${Math.min(3, s2.severity ?? 0)}` : i === noticeStep ? 'cur' : ''}"></i>`).join('')}</div>`
      + `<div class="nf"><button data-notice="skip" title="Esc">결과 한꺼번에 보기</button><button class="primary" data-notice="next">${noticeStep + 1 < steps.length ? '다음 ▶' : '요약 보기'} (Enter)</button></div>${noticeQ.length > 1 ? `<span class="cnt">이 뒤 알림 ${noticeQ.length - 1}개</span>` : ''}`;
    if (fresh && noticeStep === 0 && steps.some((x) => x.hex)) savedCam ??= view.getCamera(); // 굴리기 전에 옮겼으면 그 전 화면으로 돌아감
    if (st.hex) { if (fresh) { const f = focusPoint(); view.flyTo(st.hex, 0.5, f.y, 650, f.x); } view.setFocus({ hex: st.hex, color: SEV_COLOR[sev]! }); } else view.setFocus(null);
    if (fresh) {
      rolledKey = key;
      const dice = [...el.querySelectorAll<HTMLElement>('.die.rolling')];
      const t0 = performance.now();
      const spin = () => {
        if (rolledKey !== key) return;
        if (!dice.length) { el.querySelectorAll('.hide').forEach((x) => x.classList.remove('hide')); return; }
        if (!el.contains(dice[0]!)) return;
        if (performance.now() - t0 < 650) {
          for (const d of dice) { const v = 1 + Math.floor(Math.random() * 6); d.innerHTML = dieHTML(v).replace(/^<span[^>]*>|<\/span>$/g, ''); }
          setTimeout(spin, 70); return;
        }
        dice.forEach((d, i) => { d.outerHTML = dieHTML(st.dice[i]!, 'landed'); });
        el.querySelectorAll('.hide').forEach((x) => x.classList.remove('hide'));
        el.querySelectorAll('.scnt.pend').forEach((x) => x.classList.remove('pend'));
      };
      spin();
    }
    return;
  }
  view.setFocus(null);
  if (savedCam) { view.flyCamera(savedCam); savedCam = null; } // 단계 보기 전 화면으로
  // 요약 (단계가 있었으면 표로)
  const body = steps.length
    ? `<table class="ntab">${steps.map((s2) => `<tr><td>${stepCounters(s2, fv, false, true)}${esc(fz(s2.place))}</td><td class="dd">${s2.dice.length ? s2.dice.map((d) => dieHTML(d, 'mini')).join('') : '<span class="muted">—</span>'}</td><td><span class="chip sev${Math.min(3, s2.severity ?? 0)}">${esc(fz(s2.result))}</span></td></tr>`).join('')}</table>`
      + noticeLines(n, fv).filter((l) => !steps.some((s2) => l.includes(s2.place.split(' ')[0]!))).slice(0, 3).map((l) => `<div class="nl muted">${esc(fz(l))}</div>`).join('')
    : n.intro ? introCard(n) : noticeLinesHtml(noticeLines(n, fv).map(fz));
  el.innerHTML = `<div class="nt">${icon} ${esc(fz(n.title))}${steps.length ? '<span class="cnt">요약</span>' : ''}</div>${body}`
    // 버튼 두 개로 몇 번 눌러야 하는지 바로 보이게: 남은 알림 수는 버튼 글에 (따로 'N개 남음' 줄 없이)
    + `<div class="nf">${noticeQ.length > 1 ? `<button data-notice="all" title="Esc — 남은 알림을 한꺼번에 닫음">모두 확인 (${noticeQ.length}개)</button>` : ''}<button class="primary" data-notice="one">${noticeQ.length > 1 ? '확인 · 다음 알림 ▶' : '확인'} (Enter)</button></div>`;
}

/** 시나리오 소개 카드: 기간·첫 플레이어·배치 순서 칩, 승리 조건(규칙 번호 칩), 할 일 */
function introCard(n: Notice): string {
  const sc = game.scenario;
  if (!sc) return n.lines.map((l) => `<div class="nl">${rich(l)}</div>`).join('');
  const order = (sc.setupOrder ?? ['axis', 'allied']).map((x) => `<span class="schip ${x}">${SIDE_KO[x]}</span>`).join('<span class="muted">→</span>');
  const special = sc.special.slice(0, 4);
  return `<div class="ichips"><span class="ichip">${turnKo(sc.startTurn)} ~ ${turnKo(game.lastTurn)}</span><span class="ichip">첫 플레이어 <span class="schip ${sc.firstPlayer}">${SIDE_KO[sc.firstPlayer]}</span></span>${game.setupPhase ? `<span class="ichip">배치 ${order}</span>` : ''}</div>`
    + `<div class="isec">승리 조건</div><ul class="ilist">${sc.victory.map((v) => `<li>${rich(v)}</li>`).join('')}</ul>`
    + (special.length ? `<div class="isec">특별 규칙</div><ul class="ilist">${special.map((v) => `<li>${rich(v)}</li>`).join('')}${sc.special.length > 4 ? `<li class="muted">… 왼쪽 '시나리오' 칸에 ${sc.special.length - 4}개 더</li>` : ''}</ul>` : '')
    + (game.setupPhase ? `<div class="inext">▶ 먼저 <b>게임 전 배치</b>: ${order} 순서로 ${game.aircraft.some((a) => a.setup) ? '배치 창에서 배치 대기 항공기를 기지에 놓고, ' : ''}지상 유닛의 시작 모드(예비 등)를 정합니다</div>` : '');
}

/** Enter: 다음 단계 → 요약 → 다음 알림. skip: 요약으로. all: 모두 닫기 */
/** 차례 가림: 누구 차례인지와, 차례가 바뀐 이유(그 진영의 결정 대기)를 함께 */
let curtainWaiting: Side | null = null;
function showCurtain(vs: Side): void {
  curtainWaiting = null; viewerHold = null;
  $('curtainTitle').textContent = `${SIDE_KO[vs]} 플레이어 차례입니다`;
  const why = game.titleWait?.side === vs ? game.titleWait.text
    : game.pendingIntercept?.stage === 'abort' && game.pendingIntercept.side === vs ? '항공 임무: 임무기를 뺄지 결정 (14.3d)'
    : game.pendingIntercept && game.pendingIntercept.stage !== 'abort' && otherSide(game.pendingIntercept.side) === vs ? '항공 임무: 요격할지, 어느 전투기로 할지 결정 (14.5)'
    : game.airCombat ? '공중전: 맞설 기체 고르기 (14.3e)'
    : game.pending && game.pending.stage !== 'done' ? '지상 전투 처리 (9.0)' : '';
  $('curtainWhy').textContent = why;
  $('curtainWhy').hidden = !why;
  $('curtain').hidden = false;
}

function dismissNotice(how: 'one' | 'next' | 'skip' | 'all' = 'next'): void {
  const n = noticeQ[0];
  if (!n) return;
  const steps = n.steps?.length ?? 0;
  if (how === 'all') { noticeQ.length = 0; noticeStep = 0; }
  else if (how === 'skip') noticeStep = steps;
  else if (how === 'next' && noticeStep < steps) noticeStep++;
  else { noticeQ.shift(); noticeStep = 0; }
  renderNotice();
  if (!noticeQ.length && curtainWaiting) { const w = curtainWaiting; viewerHold = null; if (naturalViewer() === w) { showCurtain(w); lastViewer = w; } else curtainWaiting = null; render(); }
  else if (!noticeQ.length) render(); // 결과를 다 확인했으면 기다리던 다음 절차 창(전투·공중전 등)을 띄움
}
/** 고른 오프맵 박스·기지 ('box:Tunisia', 'off:Malta') */
let selBox: string | null = null;
let pick: { label: string; targets: Set<HexId>; onPick: (h: HexId) => void; notes?: Map<HexId, string>; fold?: boolean } | null = null;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error(`${src} 읽기 실패`)); i.src = src; });
}

/** 없어졌거나 지도에서 빠진 것은 선택에서 뺀다 (행동 뒤·되돌리기 뒤). 남겨 두면 패널이 없는 배·유닛을 읽다 멈춤 */
function pruneSelection(): void {
  for (const id of [...sel]) { const u = game.units.find((x) => x.id === id); if (!u || u.dead || !u.hex) sel.delete(id); }
  for (const id of [...selAir]) { const a = game.aircraft.find((x) => x.id === id); if (!a || a.dead) selAir.delete(id); }
  for (const id of [...selShip]) { const x = game.ships.find((q) => q.id === id); if (!x || x.dead || !x.hex) selShip.delete(id); }
}

function commit(next: GameState, by: Actor = 'either', c?: Command): void {
  $('flash').classList.remove('show');
  if (c && record) record.cmds.push({ c, by, at: Date.now() });
  history.push(game); histBy.push({ by, seed: game.rng.seed });
  if (history.length > 300) { history.shift(); histBy.shift(); }
  const notices = [...(next.notices ?? [])];
  takeNotices(next, game.log.length);
  game = next; ver++;
  pruneSelection();
  render();
  autosave();
  if (net?.role === 'host') net.room.broadcast(ver, game, notices);
}

/** 행동 하나 = 명령 하나. 온라인이면 차례를 확인하고, 참가자는 방장에게 보냄 */
function run(c: Command): boolean {
  if (replay) { flash('리플레이 중에는 조작할 수 없습니다 — 메뉴에서 게임을 열어 주세요'); return false; }
  const me = mySide();
  if (me === null) { flash('관전 중에는 조작할 수 없습니다'); return false; }
  if (me !== undefined && !mayIssue(game, c, me)) { const a = actorOf(game, c); flash(`지금은 ${a === 'either' ? '상대' : SIDE_KO[a]} 차례입니다`); return false; }
  if (gate) { flash('먼저 주사위를 굴려 주세요'); return false; }
  if (net?.role === 'guest') {
    if (!net.room.connected) { flash('방장과 연결이 끊겨 있습니다'); return false; }
    net.room.send({ k: 'cmd', base: ver, cmd: c }); netWaiting = true; renderNet();
    return true;
  }
  const err = execute(c, me ?? undefined);
  if (err) { flash(err); render(); return false; }
  return true;
}

/** 명령 실행 (핫시트·방장). 주사위를 쓰는 행동이고 직접 굴리기면 바로 하지 않고 굴림 대기를 연다. 실패하면 이유 */
function execute(c: Command, issuer: Side | undefined): string | null {
  if (gate) return '먼저 주사위를 굴려야 합니다';
  const by = actorOf(game, c);
  try {
    if (net || manualDice) {
      const rc = rollCheck(ctx, game, c, issuer);
      if (rc.rolls) {
        // 굴림 이름: 돌려 본 모든 경우에 나오는 것만 (결과에 따라 생기는 굴림은 굴린 뒤 결과 알림에서)
        const whys = (rc.runs ?? [rc.lines]).map((ls) => gateWhy(c, ls));
        // 노획(9.14)·LST 복귀(3.2c C)는 앞 굴림의 결과에 따라서만 생김 — 굴리기 전에는 이름도 보이지 않게
        const why = whys[0]!.filter((w) => whys.every((x) => x.includes(w)) && !/노획 굴림|LST 복귀/.test(w));
        openGate(c, rc.rollers, issuer, why, c.t === 'rollSurprise' ? 2 : rc.dice, rc.after, rc.groups); return null;
      }
    }
    commit(applyCommand(ctx, game, c), by, c);
    return null;
  } catch (e) {
    if (e instanceof RuleError) return e.message;
    throw e;
  }
}

// ---------------- 기보·채팅·리플레이 ----------------

/** 기보: 이 판의 시작 상태 + 실행한 명령 (핫시트·방장. 참가자는 없음) */
let record: GameRecord | null = null;
/** 채팅 (온라인) */
let chat: ChatMsg[] = [];
let chatUnread = 0;
/** 리플레이 보기: 기보를 처음부터 다시 실행해 idx번째 명령 뒤 상태를 보여 줌 (조작 불가) */
let replay: { rec: GameRecord; idx: number; marks: Map<number, GameState>; timer: number; name: string } | null = null;

const sideOrWatchKo = (x: Side | 'watch') => (x === 'watch' ? '관전' : SIDE_KO[x]);

function addChat(m: ChatMsg): void {
  chat.push(m); if (chat.length > CHAT_MAX) chat.splice(0, chat.length - CHAT_MAX);
  if (logTab !== 'chat' || $('logdock').classList.contains('collapsed')) {
    chatUnread++;
    flashInfo(`💬 ${sideOrWatchKo(m.from)}: ${m.text}`);
  }
  renderLog(); autosave();
}

function sendChat(): void {
  const inp = $('chatIn') as HTMLInputElement;
  const text = inp.value.trim().slice(0, CHAT_LEN);
  if (!text || !net) return;
  inp.value = '';
  if (net.role === 'guest') { if (!net.room.connected) { flash('방장과 연결이 끊겨 있습니다'); return; } net.room.send({ k: 'chat', text }); return; }
  const m: ChatMsg = { from: net.room.side, text, at: Date.now() };
  addChat(m); net.room.broadcastChat(m);
}

/** 기록(게임 로그 + 채팅)을 글 파일로 */
function exportLog(): void {
  if (!game) return;
  const txt = logText({ title: title.name, scenario: scenarioName(), log: game.log.map(locText), chat, sideKo: sideOrWatchKo, moves: record?.cmds.length });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + txt], { type: 'text/plain;charset=utf-8' }));
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
  a.download = `ocs-${title.id}-기록-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.txt`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const MOVE_KO: Partial<Record<Command['t'], string>> = {
  next: '다음 단계', moveUnits: '이동', endMove: '이동 끝', changeMode: '모드 바꾸기', modeBatch: '모드 바꾸기', releaseReserve: '예비 해제',
  assignSetupBase: '배치', autoAssignSetup: '자동 배치', finishSetupSide: '배치 완료', setStartActive: '시작 활성', autoStartActive: '시작 활성 자동', confirmStartActive: '시작 활성 확정',
  placeFromBox: '박스에서 배치', boxToMap: '박스 → 지도', mapToBox: '지도 → 박스', defSupply: '방어 보급', attackerChoice: '공격측 결과', defenderChoice: '방어측 결과', advance: '전진',
  rail: '철도 수송', sea: '해상 수송', loadTruck: '트럭 적재', unloadTruck: '트럭 하역', fuelHq: '사령부 연료', fuelFormation: '포메이션 연료', chooseFirst: '선공 선택',
  eliminateUnit: '유닛 제거', breakdown: '분견대', moveShip: '함선 이동', loadLC: '상륙정 적재', toggleSupplySkip: '보급 제외', toggleForage: 'Forage', toggleSupplyPrefer: '저장소 ★',
};
function moveLabel(c: Command): string {
  if (c.t === 'rolled' || c.t === 'rolledEach') { const inner = c.a[1] as Command; return `${moveLabel(inner)} 🎲`; }
  const a = c.a as unknown[];
  const hex = c.t === 'moveUnits' ? a[1] : typeof a[1] === 'string' && /^\d/.test(a[1]) ? a[1] : c.t === 'mission' ? (a[0] as { target?: string })?.target : undefined;
  return `${MOVE_KO[c.t] ?? CMD_KO[c.t] ?? c.t}${hex ? ` → ${hex}` : ''}`;
}

/** 리플레이 i번째 명령 뒤 상태 (10수마다 저장해 두고 그 사이는 다시 실행) */
function replayState(i: number): GameState {
  const r = replay!;
  let k = i; while (k > 0 && !r.marks.has(k)) k--;
  let s = cloneState(r.marks.get(k) ?? r.rec.start);
  for (let j = k; j < i; j++) {
    // 옛 기록: 손실 고르기(10.0a·12.8b) 명령이 없던 때는 그 자리에서 자동으로 뗐음 — 같게 재현
    if (s.pendingLoss && r.rec.cmds[j]!.c.t !== 'chooseLoss') { s = cloneState(s); autoResolveLosses(s); }
    if (s.pendingDisplace && r.rec.cmds[j]!.c.t !== 'chooseDisplace') { s = cloneState(s); autoDisplace(s); } // 9.14c 옛 기록: 가장 가까운 곳
    s = applyCommand(ctx, s, r.rec.cmds[j]!.c);
    if ((j + 1) % 10 === 0 && !r.marks.has(j + 1)) r.marks.set(j + 1, cloneState(s));
  }
  return s;
}

function replayGo(i: number): void {
  const r = replay; if (!r) return;
  const n = r.rec.cmds.length;
  const to = Math.max(0, Math.min(n, i));
  if (to === r.idx && game) { renderReplay(); return; }
  const prevLen = game ? game.log.length : 0;
  let s: GameState;
  try { s = replayState(to); } catch (e) {
    clearInterval(r.timer); r.timer = 0;
    flash(`기보를 재현하지 못했습니다 (${to}수째): ${String((e as Error)?.message ?? e)} — 다른 버전에서 만든 기보일 수 있습니다`);
    renderReplay(); return;
  }
  const forwardOne = to === r.idx + 1;
  noticeQ.length = 0; noticeStep = 0;
  if (forwardOne) takeNotices(s, prevLen); else s.notices = [];
  game = s; r.idx = to; ver++;
  pruneSelection(); render();
  if (to >= n && r.timer) { clearInterval(r.timer); r.timer = 0; renderReplay(); }
}

function renderReplay(): void {
  const el = document.getElementById('replayBar'); if (!el) return;
  const r = replay;
  document.body.classList.toggle('replaying', !!r);
  if (!r) { el.hidden = true; return; }
  el.hidden = false;
  const n = r.rec.cmds.length;
  const cur = r.idx > 0 ? r.rec.cmds[r.idx - 1]! : null;
  const who = cur ? (cur.by === 'either' ? '' : `${SIDE_KO[cur.by]} · `) : '';
  el.innerHTML = `<b>리플레이</b> <span class="rpname">${esc(r.name)}</span>`
    + `<button data-rp="first" title="처음 (Home)">⏮</button><button data-rp="prev" title="한 수 뒤로 (←)">◀</button>`
    + `<span class="rpcount">${r.idx} / ${n}</span>`
    + `<button data-rp="next" title="한 수 앞으로 (→)">▶</button><button data-rp="last" title="끝 (End)">⏭</button>`
    + `<button data-rp="play" class="${r.timer ? 'on' : ''}" title="자동 재생 (Space)">${r.timer ? '⏸ 멈춤' : '▶ 자동'}</button>`
    + `<input type="range" min="0" max="${n}" value="${r.idx}" data-rp="seek" aria-label="위치">`
    + `<span class="rpmove">${cur ? esc(who + moveLabel(cur.c)) : '시작 상태'}</span>`
    + (r.rec.app !== APP_VERSION ? `<span class="rpwarn" title="기보를 만든 버전과 지금 버전이 다르면 재현이 어긋날 수 있습니다">v${esc(r.rec.app)} 기보</span>` : '')
    + `<button data-rp="menu">메뉴</button>`;
}

function onReplayButton(k: string, v?: string): void {
  const r = replay; if (!r) return;
  if (k === 'menu') { if (r.timer) { clearInterval(r.timer); r.timer = 0; } menu.show('home'); renderReplay(); return; }
  if (k === 'play') {
    if (r.timer) { clearInterval(r.timer); r.timer = 0; }
    else { if (r.idx >= r.rec.cmds.length) replayGo(0); r.timer = window.setInterval(() => { noticeQ.length = 0; replayGo(replay!.idx + 1); }, 900); }
    renderReplay(); return;
  }
  const n = r.rec.cmds.length;
  replayGo(k === 'first' ? 0 : k === 'prev' ? r.idx - 1 : k === 'next' ? r.idx + 1 : k === 'last' ? n : k === 'seek' ? Number(v) : r.idx);
}

/** 저장 파일의 기보로 리플레이 시작 */
async function startReplay(f: SaveFile): Promise<void> {
  if (!f.record?.cmds) throw new Error('이 저장에는 기보가 없습니다');
  const t = titleById(f.titleId);
  if (!t) throw new Error(`이 앱에 없는 타이틀의 저장입니다: ${f.titleName ?? f.titleId}`);
  await ensureTitle(t);
  bindCtx(ctx);
  leaveOnline();
  const rec = f.record;
  enterGame(cloneState(rec.start), { mode: f.mode ?? 'hotseat', optionals: f.optionals ?? [] }, { record: null, chat: f.chat ?? [] });
  replay = { rec, idx: 0, marks: new Map(), timer: 0, name: `${f.titleName} · ${f.scenarioName}` };
  noticeQ.length = 0; game.notices = [];
  render();
}

// ---------------- 주사위 직접 굴리기 ----------------

/** 굴림 대기: 이 행동은 주사위를 쓰므로 굴릴 진영이 버튼을 눌러야 실행된다 */
let gate: (GateView & { cmd: Command; salts: number[];
  /** 하나씩 굴리기 (핫시트·직접 굴리기에서 굴림이 여럿일 때): 주사위 순서별 값(누를 때 정함), 지금까지 굴린 줄, 줄 수 */
  each?: { salts: Array<number | null>; shown: EachItem[]; n: number; phase: 'ready' | 'result' | 'summary' } }) | null = null;
/** 핫시트에서 직접 굴리기 (온라인은 늘 켬) */
let manualDice = true;
try { manualDice = localStorage.getItem('ocs.manualDice') !== '0'; } catch { /* 저장소 없음 */ }
const randSalt = (): number => { try { return crypto.getRandomValues(new Uint32Array(1))[0]! | 0; } catch { return (Math.random() * 2 ** 32) | 0; } };

const CMD_KO: Partial<Record<Command['t'], string>> = {
  airPick: '공중전 굴림', airAuto: '공중전 굴림', chooseReturn: '귀환 기지', attack: '전투', overrun: '오버런', beach: '해안 강습', artillery: '포격', naval: '함포 포격', mission: '항공 임무', chooseIntercept: '요격 결정', chooseBaseDefense: '공중전 준비', chooseMissionAbort: '임무기 이탈',
  rebuild: '재건', rebuildAir: '항공 재건', consolidate: '부대 통합', consolidateAir: '항공기 통합', swapFormation: '편제 교환', planDrop: '공수 강하 계획', changeDropPlan: '공수 계획 변경', refit: '항공 정비', ferry: '페리', land: '상륙', queueLand: '상륙 대기', startAlt: 'ALT 묶음 확정', rollAlt: 'ALT 상륙 굴림 (18.5f)', strikeFlak: '대공 사격 굴림 (14.4)', strikeRoll: '항공 포격 굴림', strikeDrop: '공수 성공 굴림 (14.10d)', breakout: '포위 탈출',
  resolvePendingLanding: '상륙', resolvePendingDrop: '공수 강하', resolveAllPending: '상륙·강하', hexAction: '특수 행동', titleCmd: '특수 행동',
  finishSetupSide: '배치 완료', setStartActive: '활성 항공 정하기',
  defSupply: '방어 보급', attackerChoice: '공격측 결과', defenderChoice: '방어측 결과', advance: '전진',
  moveUnits: '이동', rollSurprise: '기습 굴림', rollCombat: '전투 굴림', resultStep: '결과 적용',
};
function gateLabel(c: Command, after?: string, groups?: GateView['groups']): string {
  // '다음 단계': 떠나는 단계가 아니라 들어갈 단계와, 거기서 굴리는 것의 이름
  if (c.t === 'next') {
    // 굴림마다 대상이 있는 묶음의 제목만 (없으면 굴림 알림 제목 모두) — 받은 것·할 일 알림 제목은 빼게
    const withItems = (groups ?? []).filter((g) => g.items.length);
    const what = [...new Set((withItems.length ? withItems : groups ?? []).map((g) => g.title))].join(' · ');
    return `${locText(after ?? describeStep(game))}${what ? ` — ${what}` : ''}`;
  }
  if (c.t === 'titleCmd') {
    // 타이틀 명령: 할 일 패널의 그 버튼 이름 (예: 'ALT 상륙 9곳 판정')
    const id = (c.a as unknown[])[0];
    const b = (ctx.rules.titleTodos?.(game, ctx) ?? []).flatMap((x) => [...x.buttons, ...(x.more?.buttons ?? [])]).find((x) => x.cmd === id);
    if (b) return b.label.replace(/\s*▶.*$/, '').replace(/\s*—\s*⚠.*$/, '');
  }
  const a = c.a as unknown[];
  const inCombat = ['defSupply', 'rollSurprise', 'rollCombat', 'resultStep', 'attackerChoice', 'defenderChoice', 'advance'].includes(c.t) && game.pending;
  const hex = inCombat ? game.pending!.defenderHex : typeof a[1] === 'string' && /^\d/.test(a[1]) ? a[1] : c.t === 'mission' ? (a[0] as { target?: string })?.target : undefined;
  return `${CMD_KO[c.t] ?? '행동'}${inCombat && game.pending!.overrun ? ' (오버런)' : ''}${hex ? ` → ${hex}` : ''}`;
}

const gateView = (): GateView | null => (gate ? { label: gate.label, rollers: gate.rollers, pressed: gate.pressed, issuer: gate.issuer, rolling: gate.rolling, hexes: gate.hexes, why: gate.why, dice: gate.dice, groups: gate.groups, ...(gate.each ? { each: { shown: gate.each.shown, n: gate.each.n, phase: gate.each.phase } } : {}) } : null);
/** 방장: 지금 굴림 창을 참가자에게 */
const bcastGate = (): void => { if (net?.role === 'host') net.room.broadcastGate(gateView()); };
/** 받은 굴림 창 (참가자): 하나씩 굴리기 상태도 그대로 — 진행은 방장이 */
const gateFromView = (g: GateView | null): typeof gate => { if (!g) return null; const { each, ...rest } = g; return { ...rest, cmd: cmd('next'), salts: [], ...(each ? { each: { ...each, salts: [] as Array<number | null> } } : {}) }; };
/** 하나씩 굴리기에서 이 진영이 버튼을 누를 수 있는가 (핫시트는 누구나, 온라인은 굴리는 쪽) */
const eachMine = (g: { rollers: Array<Side | 'either'> }, side: Side | undefined): boolean => !net || side === undefined || g.rollers.includes('either') || g.rollers.includes(side);

/** 굴림 대상 헥스: 타이틀 버튼이 알려 준 것, 아니면 명령 인자 속 헥스 번호 (임무 목표 포함) */
function gateHexes(c: Command): string[] {
  const a = c.a as unknown[];
  if (c.t === 'titleCmd') {
    const b = (ctx.rules.titleTodos?.(game, ctx) ?? []).flatMap((x) => [...x.buttons, ...(x.more?.buttons ?? [])]).find((x) => x.cmd === a[0]);
    if (b?.hexes?.length) return b.hexes;
  }
  const out = new Set<string>();
  const add = (v: unknown) => { if (typeof v === 'string' && !v.startsWith('off:') && map.hex(v)) out.add(v); };
  if (['defSupply', 'rollSurprise', 'rollCombat', 'resultStep', 'attackerChoice', 'defenderChoice', 'advance'].includes(c.t) && game.pending) add(game.pending.defenderHex); // 진행 중인 전투의 방어 헥스
  for (const v of a) {
    add(v);
    if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === 'object') add((v as { target?: unknown }).target);
  }
  return [...out];
}
/** 굴리기 창이 열리면 대상 헥스로 지도를 옮김 (같은 굴림에 한 번) */
let gateFlown = '';
function syncGateCamera(): void {
  const hx = gate?.hexes;
  const key = gate && hx?.length ? `${gate.label}|${hx.join(',')}` : '';
  if (!key) { gateFlown = ''; return; }
  if (key === gateFlown || noticeQ.length) return;
  gateFlown = key;
  savedCam ??= view.getCamera();
  const f = focusPoint();
  view.flyToHexes(hx!, 0.5, f.y, 650, f.x);
}
const canRoll = (g: GateView, side: Side | undefined): boolean =>
  side === undefined ? !g.rolling : !g.rolling && !g.pressed.includes(side) && (g.rollers.includes(side) || (g.rollers.includes('either') && !g.pressed.length));
const allRolled = (g: GateView): boolean => g.rollers.every((r) => (r === 'either' ? g.pressed.length > 0 : g.pressed.includes(r)));

/** 무엇을 굴리는지 (미리 해 본 기록에서 — 결과·숫자는 빼고 굴림 이름만). 모르는 굴림은 명령 종류로 */
function gateWhy(c: Command, lines: string[]): string[] {
  const out: string[] = [];
  const add = (t: string) => { if (!out.includes(t)) out.push(t); };
  const RULES: Array<[RegExp, string | ((m: RegExpMatchArray) => string)]> = [
    [/충성도 검사 \(2\.6b\) ([^:]+):/, (m) => `해안 방어 충성도 검사 (2.6b) — ${m[1]} (1–4 항복)`],
    [/첫 플레이어 결정/, '첫 플레이어 결정 (2.3)'],
    [/날씨 굴림/, '날씨 굴림'],
    [/보충 굴림/, '보충 굴림'],
    [/지상 지원 폭격 굴림/, '지상 지원 폭격 횟수 굴림'],
    [/활성 .*항공 유닛 굴림/, '활성 항공 유닛 수 굴림'],
    [/요격: /, '요격 (14.5)'],
    [/대공 사격 굴림/, '대공 사격 (14.4)'],
    [/공중전: /, '공중전 (14.3)'],
    [/산개/, '공수 산개 (3.3e)'],
    [/공수 (성공|실패)/, '공수 강하 성공 굴림 (14.10d)'],
    [/보급 공수/, '보급 공수 성공 굴림 (14.10d)'],
    [/ALT/, 'ALT 상륙 굴림 (18.5)'],
    [/포격력|포격표|포격 →|함포 사격/, '포격 판정 (10.0)'],
    [/\(3\.2c C\)/, 'LST 복귀 굴림 (3.2c C)'],
    [/기습/, '기습 판정 (9.8)'],
    [/전투 굴림/, '전투 굴림 (9.9)'],
    [/노획/, '노획 굴림 (9.14)'],
    [/손실 판정/, '보급 부족 손실 판정 (12.8)'],
    [/탈출/, '포위 탈출 굴림 (12.8e)'],
    [/항구 피해/, '항구 피해 굴림'],
  ];
  for (const l of lines) for (const [re, f] of RULES) { const m = l.match(re); if (m) add(typeof f === 'string' ? f : f(m)); }
  if (c.t === 'rollSurprise') return ['기습 판정 (9.8) — 기습이면 열 이동 주사위 1개 더'];
  if (c.t === 'rollCombat') return [`전투 굴림 (9.9) — ${game.pending?.calc?.colLabel ?? ''} 열`];
  if (!out.length) {
    if (c.t === 'attack' || c.t === 'overrun' || c.t === 'defSupply' || c.t === 'beach') add('기습 판정·전투 굴림 (9.8·9.9)');
    else if (c.t === 'artillery' || c.t === 'naval') add('포격 판정 (10.0)');
  }
  return out.length > 4 ? [...out.slice(0, 4), `외 ${out.length - 4}가지`] : out;
}

function openGate(c: Command, rollers: Actor[], issuer: Side | undefined, why: string[] = [], dice = 2, after?: string, groups?: GateView['groups']): void {
  rollShow = null;
  // 굴림이 둘 이상이면 하나씩: 한 줄 굴리고 결과를 본 뒤 다음 줄 — 온라인은 굴리는 쪽이 한 진영일 때 (방장이 진행하고 상태를 참가자에게)
  const nItems = (groups ?? []).reduce((a, g) => a + g.items.length, 0);
  const each = nItems > 1 && (!net || rollers.length === 1) ? { salts: [] as Array<number | null>, shown: [] as EachItem[], n: nItems, phase: 'ready' as const } : undefined;
  gate = { cmd: c, salts: [], label: gateLabel(c, after, groups), rollers, pressed: [], issuer: issuer ?? null, hexes: gateHexes(c), why, dice, ...(groups?.length ? { groups } : {}), ...(each ? { each } : {}) };
  if (each) eachFocus(); // 하나씩: 지도는 첫 굴림의 헥스로
  if (net?.role === 'host') net.room.broadcastGate(gateView());
  render();
}

/** 하나씩 굴리기: 다음 줄의 주사위만 지금 정하고 그 줄의 결과를 보여 줌. 다 굴렸으면 행동을 마침 */
function eachPress(salt?: number): void {
  const g = gate; if (!g?.each || g.rolling) return;
  const e = g.each;
  try {
    const p0 = eachPreview(ctx, game, g.cmd, e.salts);
    const k = e.shown.length;
    const it = p0.items[k];
    if (!it) { eachFinish(); return; }
    for (const i of it.idx) e.salts[i] = salt !== undefined ? mixSeed(salt, i) : randSalt(); // 이 줄의 주사위는 지금 누른 순간에 정함 (온라인: 누른 사람이 보낸 값)
    const p1 = eachPreview(ctx, game, g.cmd, e.salts);
    e.n = p1.items.length;
    g.rolling = true; bcastGate(); render();
    setTimeout(() => { if (gate !== g) return; g.rolling = false; e.shown = p1.items.slice(0, k + 1); e.phase = 'result'; bcastGate(); render(); }, 550);
  } catch (err) { if (!(err instanceof RuleError)) throw err; flash(err.message); }
}
/** 하나씩 굴리기의 굴림 줄들 (굴리기 전 미리보기의 묶음 — 결과 없이 대상만) */
const eachRows = (g: NonNullable<typeof gate>) => (g.groups ?? []).flatMap((x) => x.items.map((it) => ({ title: x.title, place: it.place, n: it.n })));
const placeHex = (place: string): string | null => { const m = /^(\d+\.\d+)/.exec(place); return m && map.hex(m[1]!) ? m[1]! : null; };
/** 지금 굴릴 줄의 헥스로 지도를 옮겨 강조 (굴림 창의 대상 헥스를 그 하나로 — syncGateCamera가 옮김) */
function eachFocus(): void {
  const g = gate; if (!g?.each) return;
  const r = eachRows(g)[g.each.shown.length];
  const h = r ? placeHex(r.place) : null;
  if (h) g.hexes = [h];
}
/** 하나씩 굴리기의 버튼: 굴리기 → (결과) 다음 ▶ → 굴리기 … → 요약 ▶ → 확인(적용) */
function eachGo(salt?: number): void {
  const g = gate; if (!g?.each || g.rolling) return;
  const e = g.each;
  if (e.phase === 'ready') { eachPress(salt); return; }
  if (e.phase === 'result') {
    if (e.shown.length < e.n) { e.phase = 'ready'; eachFocus(); bcastGate(); render(); return; }
    e.phase = 'summary'; g.hexes = [...new Set(e.shown.map((x) => x.hex ?? placeHex(x.place)).filter((x): x is string => !!x))]; bcastGate(); render(); return;
  }
  eachFinish();
}

/** 다 굴린 뒤: 결과에 딸린 굴림(LST 복귀 등)의 주사위도 지금 정하고 행동을 적용. 이미 한 줄씩 본 굴림 알림은 다시 띄우지 않음 */
function eachFinish(): void {
  const g = gate; if (!g?.each) return;
  const e = g.each;
  const total = eachPreview(ctx, game, g.cmd, e.salts).total;
  for (let i = 0; i < total; i++) if (e.salts[i] == null) e.salts[i] = randSalt();
  const c2 = cmd('rolledEach', e.salts, g.cmd);
  gate = null;
  if (net?.role === 'host') net.room.broadcastGate(null);
  const after = afterGate; afterGate = null;
  const seen = new Set(e.shown.map((x) => x.title));
  try {
    const next = applyCommand(ctx, game, c2);
    after?.();
    commit(next, actorOf(game, c2), c2);
    for (let i = noticeQ.length - 1; i >= 0; i--) { const n = noticeQ[i]!; if (n.tone === 'roll' && !n.followUp && seen.has(n.title)) noticeQ.splice(i, 1); }
    render();
  } catch (err) { if (!(err instanceof RuleError)) throw err; flash(err.message); render(); }
}

/** 굴림 버튼 (side: 누른 진영, 핫시트는 undefined = 아무나 한 번) */
function pressRoll(side: Side | undefined, salt: number): string | null {
  const g = gate;
  if (!g) return '굴릴 주사위가 없습니다';
  if (!canRoll(g, side)) return g.rolling ? null : '지금은 상대가 굴릴 차례입니다';
  g.salts.push(salt);
  if (side) g.pressed.push(side);
  if (side !== undefined && !allRolled(g)) { if (net?.role === 'host') net.room.broadcastGate(gateView()); render(); return null; }
  g.rolling = true;
  if (net?.role === 'host') net.room.broadcastGate(gateView());
  render();
  setTimeout(resolveGate, 650); // 잠깐 흔드는 모습
  return null;
}

/** 굴림 대기 중인 명령이 실제로 적용된 뒤 할 화면 정리 (예: 공격 선언 지우기). 취소·실패하면 버림 */
let afterGate: (() => void) | null = null;
function resolveGate(): void {
  const g = gate; if (!g) return;
  gate = null;
  const after = afterGate; afterGate = null;
  const salt = g.salts.reduce((a, b) => mixSeed(a, b), 0x5eed);
  const c2 = cmd('rolled', salt, g.cmd);
  try {
    const next = applyCommand(ctx, game, c2);
    // 굴린 눈을 확인할 때까지 보여 줌 (휙 지나가지 않게) — 단계별 주사위 알림이나 전투·공중전·포격 창이 이미 눈을 보여 주면 그쪽에 맡김
    const shown = (next.notices ?? []).some((n) => n.tone === 'roll' && n.steps?.length)
      || !!next.airCombat || (!!next.lastAirCombat && next.lastAirCombat !== game.lastAirCombat)
      || (!!next.pending?.calc && (next.pending.id !== game.pending?.id || next.pending.stage !== game.pending?.stage)) || (!!next.lastCombat && next.lastCombat !== game.lastCombat)
      || (!!next.lastBarrage && next.lastBarrage.id !== game.lastBarrage?.id && next.lastBarrage.fire !== 'air');
    if (next.lastRolls?.length && !shown) rollShow = { label: g.label, dice: next.lastRolls, hexes: g.hexes };
    after?.();
    commit(next, actorOf(game, c2), c2);
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    flash(e.message); render();
  }
  if (net?.role === 'host') net.room.broadcastGate(null);
}

/** 굴리기 전 취소: 행동을 낸 사람만, 아직 아무도 굴리지 않았을 때 */
function cancelGate(side: Side | undefined): string | null {
  const g = gate; if (!g) return null;
  if (g.rolling || g.pressed.length || g.each?.shown.length) return '이미 굴리기 시작해서 취소할 수 없습니다';
  if (side !== undefined && g.issuer && g.issuer !== side) return '행동을 낸 쪽만 취소할 수 있습니다';
  gate = null; afterGate = null;
  if (net?.role === 'host') net.room.broadcastGate(null);
  render();
  return null;
}

/** 내 화면의 굴림 버튼·취소 */
function onRollButton(what: 'go' | 'cancel' | 'ok'): void {
  if (what === 'ok') { closeRollShow(); return; }
  if (!gate) return;
  const me = mySide();
  if (me === null) return;
  if (net?.role === 'guest') {
    if (what === 'go' && gate.each) { if (eachMine(gate, me)) net.room.send({ k: 'roll', salt: randSalt() }); return; } // 하나씩 굴리기: 방장이 진행
    if (what === 'go') { if (!canRoll(gate, me)) return; gate.rolling = !gate.rollers.some((r) => r !== me && r !== 'either' && !gate!.pressed.includes(r)); net.room.send({ k: 'roll', salt: randSalt() }); if (me) gate.pressed.push(me); }
    else net.room.send({ k: 'rollcancel' });
    renderGate(); return;
  }
  if (what === 'go' && gate.each) { if (eachMine(gate, me)) eachGo(); return; }
  const err = what === 'go' ? pressRoll(me, randSalt()) : cancelGate(me);
  if (err) flash(err);
}

/** 방금 굴린 주사위 (직접 굴리기): 확인할 때까지 실제 눈을 보여 줌 */
let rollShow: { label: string; dice: number[]; hexes?: string[] } | null = null;
function closeRollShow(): void { rollShow = null; renderGate(); }

/** 굴림 카드 자리: 알림 카드(#notice)가 뜨는 곳 (지도 위 가운데, CSS) — 굴린 뒤 결과 알림이 같은 자리에 이어서 뜬다.
 *  전투·공중전 창이 열렸거나 알림이 이미 떠 있으면 그것을 가리지 않게 아래쪽 */
function placeGate(el: HTMLElement): void {
  const fight = !($('cbfight').hidden && $('airfight').hidden);
  const low = fight || noticeQ.length > 0;
  el.classList.toggle('low', low); // 아니면 CSS가 #notice와 같은 자리·폭 (같은 부모 안 absolute)
}

/** 굴리는 중: 빈 주사위가 흔들리며 아무 눈이나 보여 줌 (실제 눈은 결과 알림에서) */
let gateSpin = 0;
function spinGateDice(el: HTMLElement): void {
  window.clearInterval(gateSpin);
  const dice = [...el.querySelectorAll<HTMLElement>('.die.rolling')];
  if (!dice.length) return;
  gateSpin = window.setInterval(() => {
    if (!gate?.rolling || !el.contains(dice[0]!)) { window.clearInterval(gateSpin); return; }
    for (const d of dice) d.innerHTML = dieHTML(1 + Math.floor(Math.random() * 6)).replace(/^<span[^>]*>|<\/span>$/g, '');
  }, 70);
}

function renderGate(): void {
  const el = document.getElementById('rollGate'); if (!el) return;
  const g = gate;
  requestAnimationFrame(syncGateCamera); // 창 자리가 잡힌 뒤 피해서 이동
  if (!g && rollShow) {
    document.body.classList.remove('gating');
    el.hidden = false; placeGate(el);
    const d = rollShow.dice;
    el.innerHTML = `<div class="nt">🎲 ${esc(rollShow.label)}<span class="cnt">결과</span></div>`
      + `<div class="sdice">${d.length <= 6 ? d.map((v) => dieHTML(v, 'landed')).join('') : ''}${d.length === 2 ? `<span class="sum">= ${d[0]! + d[1]!}</span>` : d.length > 6 ? `<span class="sp">주사위 ${d.length}개: ${d.join(' · ')} — 판정은 기록에서</span>` : ''}</div>`
      + `<div class="nf"><button class="primary" data-roll="ok">확인 (Enter)</button></div>`;
    return;
  }
  // 굴리기를 기다리는 동안 전투·공중전 창과 결정 패널의 결정 버튼을 흐리게 잠금 (명령은 run()이 어차피 막음 — 눌리는 것처럼 보이지 않게)
  document.body.classList.toggle('gating', !!g);
  if (!g) { el.hidden = true; el.innerHTML = ''; window.clearInterval(gateSpin); return; }
  el.hidden = false; placeGate(el);
  const me = mySide();
  const mine = me === undefined ? !g.rolling : me !== null && canRoll(g, me);
  const who = (r: Side | 'either') => (r === 'either' ? '아무나' : SIDE_KO[r]);
  const both = g.rollers.length > 1;
  const status = both ? g.rollers.map((r) => `${who(r)} ${r !== 'either' && g.pressed.includes(r) ? '✓' : '…'}`).join(' · ') : '';
  const waitFor = g.rollers.filter((r) => r === 'either' ? !g.pressed.length : !g.pressed.includes(r)).map(who).join('·');
  const canCancel = !g.rolling && !g.pressed.length && (me === undefined || (me !== null && (!g.issuer || g.issuer === me)));
  // 핫시트(me === undefined)는 한 번 누르면 굴릴 쪽 모두의 주사위를 함께 굴린다 — 온라인에서만 양쪽이 각자 누름
  const sub = me === undefined
    ? (both ? '양쪽(연합·추축) 굴림 — 한 번 누르면 함께 굴립니다' : `굴리는 쪽: ${g.rollers.map(who).join('·')}`)
    : both ? `${status} — 양쪽 모두 굴려야 진행됩니다` : '';
  // 실제로 굴리는 주사위 수만큼 (1개짜리 굴림은 1개). 많으면 6개까지 그리고 개수를 적음
  const nd = Math.max(1, g.dice ?? 2);
  const fv = replay ? null : viewerSide();
  const blank = (n: number) => Array.from({ length: n }, () => dieHTML(0, g.rolling ? 'rolling' : 'blank')).join('');
  // 굴림 묶음이 있으면 굴림마다 '무엇 — 주사위'로 (많으면 앞의 8개와 개수)
  const grp = (g.groups ?? []).filter((x) => x.items.length);
  const dice = grp.length
    ? grp.map((x) => `<div class="ggrp"><div class="ggt">${esc(x.title)}</div>${x.items.slice(0, 8).map((it) => `<div class="ggi"><span class="ggp">${esc(fogLogLine(it.place, fv))}</span><span class="ggd">${blank(Math.max(1, it.n))}</span></div>`).join('')}${x.items.length > 8 ? `<div class="muted">… 외 ${x.items.length - 8}번</div>` : ''}</div>`).join('')
    : blank(Math.min(nd, 6)) + (nd > 6 ? `<span class="rgw">주사위 ${nd}개 — 결과는 한 곳씩 보여 줍니다</span>` : '');
  if (g.each) {
    // 하나씩 (목록 없음): 지금 굴림 하나 — 굴리기 전(대상·빈 주사위) → 굴린 뒤(눈·결과) → 다음 ▶ … → 요약 (안 1: 결과별 숫자 타일 + 문제만 목록)
    const e = g.each, k = e.shown.length;
    const rows = eachRows(g);
    const sev = (v?: number) => (v === undefined ? '' : v >= 3 ? 'bad' : v >= 1 ? 'warn' : 'ok');
    const head = (r: string) => r.split(' — ')[0]!.trim();
    let body = '', btn2 = '', cnt = `${Math.min(k, e.n)} / ${e.n}`;
    if (e.phase === 'summary') {
      const groupsBy = new Map<string, { n: number; sev?: number }>();
      for (const x of e.shown) { const h = head(x.result); const o = groupsBy.get(h) ?? { n: 0, sev: x.severity }; o.n++; groupsBy.set(h, o); }
      const tiles = [...groupsBy].sort((a, b) => (a[1].sev ?? 0) - (b[1].sev ?? 0)).map(([h, o]) => `<div class="etile ${sev(o.sev)}"><b>${o.n}</b><i>${esc(h)}</i></div>`).join('');
      const bad = e.shown.filter((x) => (x.severity ?? 0) >= 1);
      const list = bad.length ? `<div class="elist">${bad.map((x) => `<div><span class="etag ${sev(x.severity)}">${esc(head(x.result))}</span><span>${esc(fogLogLine(x.place, fv))}${x.result.includes(' — ') ? ` — ${esc(x.result.split(' — ').slice(1).join(' — '))}` : ''}</span></div>`).join('')}</div>` : '<div class="muted">문제 없이 모두 끝났습니다</div>';
      body = `<div class="etiles">${tiles}</div>${list}`;
      btn2 = '확인 (Enter)'; cnt = `${e.n}번`;
    } else if (e.phase === 'result' && e.shown[k - 1]) {
      const last = e.shown[k - 1]!;
      body = `<div class="ggt">${esc(last.title)}</div><div class="eplace">${esc(fogLogLine(last.place, fv))}</div><div class="sdice">${last.dice.map((v) => dieHTML(v, 'landed')).join('')}${last.dice.length === 2 ? `<span class="sum">= ${last.dice[0]! + last.dice[1]!}</span>` : ''}</div>`
        + `<div class="eres ${sev(last.severity)}">${esc(last.result)}</div>${last.mod ? `<div class="muted">${esc(last.mod)}</div>` : ''}${last.detail ? `<div class="muted">${esc(last.detail)}</div>` : ''}`;
      const nx = rows[k];
      btn2 = k < e.n ? `다음 ▶ ${esc(nx ? placeHex(nx.place) ?? '' : '')} (Enter)` : '요약 ▶ (Enter)';
    } else {
      const r = rows[k];
      cnt = `${k + 1} / ${e.n}`;
      body = r ? `<div class="ggt">${esc(r.title)}</div><div class="eplace">${esc(fogLogLine(r.place, fv))}</div><div class="sdice">${blank(Math.max(1, r.n)).replace(/blank/g, g.rolling ? 'rolling' : 'blank')}${g.rolling ? '' : '<span class="rgw">아직 굴리지 않음</span>'}</div>` : '';
      btn2 = g.rolling ? '' : '🎲 주사위 굴리기 (Enter)';
      if (!g.rolling && !eachMine(g, mySide() ?? undefined)) { btn2 = ''; body += `<div class="muted">${g.rollers.filter((r) => r !== 'either').map((r) => SIDE_KO[r as Side]).join('·')} 플레이어가 굴리는 중…</div>`; }
    }
    const title = e.phase === 'summary' ? `${g.label} — 요약` : g.label;
    el.innerHTML = `<div class="nt">🎲 ${esc(title)}<span class="cnt">${cnt}</span></div>`
      + `<div class="eachcard">${body}</div>`
      + `<div class="nf">${!k && e.phase === 'ready' && !g.rolling ? '<button data-roll="cancel">취소</button>' : ''}${btn2 ? `<button class="primary" data-roll="go">${btn2}</button>` : ''}</div>`;
    if (g.rolling) spinGateDice(el);
    return;
  }
  const why = (g.why ?? []).map((w) => fogLogLine(w, fv)); // 안개(4.9a): 상대 지상 유닛 이름은 가림
  el.innerHTML = `<div class="nt">🎲 ${esc(g.label)}<span class="cnt">주사위 굴림</span></div>`
    + (why.length ? `<div class="sp">굴리는 것: ${why.map((w) => `<b>${esc(w)}</b>`).join(' · ')}</div>` : '')
    + (sub ? `<div class="muted">${esc(sub)}</div>` : '')
    + `<div class="sdice${grp.length ? ' gg' : ''}">${dice}${g.rolling ? '<span class="rgw">굴리는 중…</span>' : !mine ? `<span class="rgw">${esc(waitFor)} 플레이어가 굴리기를 기다리는 중…</span>` : ''}</div>`
    + `<div class="nf">${canCancel ? '<button data-roll="cancel">취소</button>' : ''}${mine && !g.rolling ? '<button class="primary" data-roll="go">주사위 굴리기 (Enter)</button>' : ''}</div>`;
  if (g.rolling) spinGateDice(el);
}

/** 되돌리기: 핫시트는 그대로. 온라인은 자기 행동이고 그 뒤 주사위를 굴리지 않았을 때만 */
function undoBlock(side: Side | undefined): string | null {
  if (!history.length) return '되돌릴 행동이 없습니다';
  if (side === undefined) return null;
  const h = histBy[histBy.length - 1]!;
  if (h.by !== side && h.by !== 'either') return '상대가 한 행동은 되돌릴 수 없습니다';
  if (h.seed !== game.rng.seed) return '주사위를 굴린 행동은 되돌릴 수 없습니다';
  return null;
}
function undoNow(): void {
  const p = history.pop(); histBy.pop();
  if (!p) return;
  record?.cmds.pop();
  game = p; ver++; pick = null; pruneSelection(); render(); autosave();
  if (net?.role === 'host') net.room.broadcast(ver, game, [], true);
}
function onUndo(): void {
  if (replay) { replayGo(replay.idx - 1); return; }
  if (gate) { onRollButton('cancel'); return; }
  if (net?.role === 'guest') { if (mySide() === null) return; net.room.send({ k: 'undo', base: ver }); netWaiting = true; renderNet(); return; }
  const why = undoBlock(mySide() ?? undefined);
  if (why) { flash(why); return; }
  undoNow();
}

/** 머리말의 온라인 상태 */
function renderNet(): void {
  const el = document.getElementById('netStatus'); if (!el) return;
  const fogSel = document.getElementById('fogMode') as HTMLSelectElement | null;
  if (fogSel) { fogSel.disabled = !!net; fogSel.title = net ? '온라인: 늘 내 진영 시점 (안개 켬)' : ''; }
  const mdBox = document.getElementById('manualDice') as HTMLInputElement | null;
  if (mdBox) { mdBox.disabled = !!net; if (net) mdBox.checked = true; else mdBox.checked = manualDice; }
  if (!net || !game) { el.hidden = true; return; }
  el.hidden = false;
  const me = mySide();
  const a = airCombatWaiting(game)?.side ?? pendingSide() ?? acting();
  const turn = me === null ? '관전' : !a ? '' : a === me ? '내 차례' : '상대 차례';
  const seats: SeatInfo[] = net.role === 'host' ? net.room.seats() : net.room.seatList;
  const opp = seats.find((x) => !x.host && x.seat !== 'watch');
  const link = net.role === 'guest' ? (net.room.connected ? '연결됨' : '연결 끊김') : opp?.connected ? '상대 연결됨' : '상대 없음';
  const watch = seats.filter((x) => x.seat === 'watch').length;
  el.className = `netst ${turn === '내 차례' ? 'mine' : ''} ${link.includes('끊김') || link.includes('없음') ? 'off' : ''}`;
  el.innerHTML = `<b>온라인</b> ${me === null ? '관전' : `나: ${SIDE_KO[me!]}`}${turn && me !== null ? ` · ${turn}` : ''} · ${link}${watch ? ` · 관전 ${watch}` : ''}${netWaiting ? ' · <i>처리 중…</i>' : ''}`;
  el.title = net.role === 'host' ? '방장 (이 브라우저에 판이 저장됨). 메뉴 → 온라인 방에서 초대·연결' : '참가자 (판은 방장 브라우저에 저장됨)';
}

/** 안내용 짧은 표시 (규칙 툴팁을 휴대폰에서 누를 때) */
function flashInfo(msg: string): void {
  const el = $('flash'); el.textContent = msg; el.classList.add('show', 'info');
  clearTimeout((flash as any).t); (flash as any).t = setTimeout(() => el.classList.remove('show', 'info'), 3500);
}

function flash(msg: string): void {
  const el = $('flash'); el.textContent = msg; el.classList.add('show');
  clearTimeout((flash as any).t); (flash as any).t = setTimeout(() => el.classList.remove('show'), 3500);
}

const unitsAt = (hex: HexId) => game.units.filter((u) => u.hex === hex && onMap(u));
const U = (id: string) => game.units.find((u) => u.id === id)!;
const selUnits = () => [...sel].map(U).filter(Boolean);
const step = () => currentStep(game.pos);
/** 지금 행동하는 진영 — 게임 전 배치 중이면 배치하는 진영 (시나리오 배치 순서) */
const acting = () => (game.setupPhase ? setupSide(game) : actingSide(game.pos));

/** 철도 도착 헥스 후보: 출발지에서 적 유닛·ZOC 없이 철도로 이어진 하차 가능 헥스 (13.3c·e) */
function railTargets(from: HexId, side: Side): HexId[] {
  const net = railNetwork(game, ctx, side, [from], false);
  const src = railCargoNet(game, ctx, side); // 13.3c: 보급원까지 철도로 이어진 하차 가능 헥스만
  return [...net.detrainable].filter((h) => h !== from && src.detrainable.has(h));
}
const RAIL_PICK = '철도 도착 헥스 — 경로가 전부 복선이면 수송량 1/2, 항공 저지 구역을 지나면 2배 (13.3a)';

/** 이 임무로 갈 수 있는 목표 (항속 안 + 임무 종류별 목표 조건). 후보가 많지 않으면 엔진으로 미리 해 봐서 안 되는 곳은 뺌 */
function missionTargets(type: MissionType, ids: string[]): string[] {
  const side = acting(); if (!side) return [];
  const planes = ids.map((id) => game.aircraft.find((a) => a.id === id)).filter((a): a is Aircraft => !!a && !!a.base);
  if (!planes.length) return [];
  const en = otherSide(side);
  const mult = type === 'transfer' ? 2 : 1; // 14.11: 기지 이동은 항속 두 배
  const reach = (h: string) => planes.every((a) => airDistance(ctx, a.base!, h) <= a.range * mult);
  const onMapHexes = () => [...map.hexes.keys()];
  const ownBoxes = (ctx.rules.offMapBases?.[side] ?? []).map((b) => `off:${b}`);
  const enemyUnitHexes = () => [...new Set(game.units.filter((u) => u.side === en && !u.dead && u.hex && map.hex(u.hex) && isCombatUnit(u)).map((u) => u.hex!))];
  let cand: string[];
  switch (type) {
    case 'barrage': case 'hipshoot': cand = enemyUnitHexes(); break;
    case 'facility': cand = [...new Set([...game.airbases.filter((b) => b.side === en).map((b) => b.hex), ...onMapHexes().filter((h) => (map.hex(h)!.features.port || map.hex(h)!.features.ports) && (game.ports[h]?.owner ? game.ports[h]!.owner === en : game.control[h] === en))])]; break;
    case 'antiship': cand = [...new Set(game.ships.filter((x) => x.side === en && !x.dead && x.hex && map.hex(x.hex)).map((x) => x.hex!))]; break;
    case 'sweep': cand = [...new Set(game.aircraft.filter((a) => a.side === en && !a.dead && a.base && map.hex(a.base)).map((a) => a.base!))]; break;
    case 'transport': cand = [...game.airbases.filter((b) => b.side === side).map((b) => b.hex), ...ownBoxes]; break;
    case 'transfer': cand = [...new Set([...game.airbases.filter((b) => b.side === side).map((b) => b.hex), ...game.ships.filter((x) => x.side === side && !x.dead && x.hex && x.kind === 'carrier').map((x) => x.hex!), ...ownBoxes])]; break;
    default: cand = onMapHexes().filter((h) => map.isLand(h)); // 항공 저지·공수 강하: 육지 헥스
  }
  cand = cand.filter((h) => !planes.some((a) => a.base === h && type === 'transfer') && reach(h));
  // 짐이 정해지지 않은 수송·공수, 후보가 너무 많은 것은 항속만 — 나머지는 확정할 때 엔진이 다시 검사
  if (type === 'transport' || type === 'drop' || cand.length > 80) return cand;
  return cand.filter((h) => {
    const o: Parameters<typeof Actions.mission>[2] = { type, aircraftIds: ids, target: h };
    if (type === 'facility') o.facility = game.airbases.some((b) => b.hex === h && b.side === en) ? 'airbase' : 'port';
    if (type === 'antiship') o.shipId = game.ships.find((x) => x.hex === h && x.side === en && !x.dead)?.id;
    try { applyCommand(ctx, game, cmd('mission', o)); return true; } catch (e) { if (e instanceof RuleError) return false; throw e; }
  });
}

/** 고른 목표로 임무 (시설 종류·대함 목표·수송 짐은 여기서 묻기) */
async function flyMissionTo(type: MissionType, ids: string[], tgt: string): Promise<void> {
  const side = acting(); if (!side) return;
  const o: Parameters<typeof Actions.mission>[2] = { type, aircraftIds: ids, target: tgt };
  if (type === 'facility') {
    const hasAb = game.airbases.some((b) => b.hex === tgt && b.side !== side), hasPort = !!(map.hex(tgt)?.features.port || map.hex(tgt)?.features.ports);
    const f = hasAb && hasPort ? await dialog({ title: `시설 포격/폭격 목표 — ${tgt}`, choices: [['항구', 'port'], ['항공 기지', 'airbase']] }) : hasAb ? 'airbase' : 'port';
    if (!f) { render(); return; }
    o.facility = f as 'port' | 'airbase';
  }
  if (type === 'antiship') {
    const ships = game.ships.filter((s2) => s2.hex === tgt && s2.side !== side && !s2.dead);
    const sid = ships.length > 1 ? await dialog({ title: `대함 목표 — ${tgt}`, choices: ships.map((x): [string, string] => [x.name, x.id]) }) : ships[0]?.id;
    if (!sid) { flash('목표 함선 없음'); render(); return; }
    o.shipId = sid;
  }
  if (type === 'transport' || type === 'drop') {
    const base = game.aircraft.find((p) => p.id === ids[0])?.base;
    const t = tgt.startsWith('off:') ? 0 : await askTokens('수송할 보급 (유닛은 체크된 지상 유닛)', base ? groundTokens(base, side) : null, 0); if (t === null) { render(); return; }
    o.cargoTokens = t; o.cargoUnitIds = selUnits().filter((u) => u.hex === base || (base && u.hex === ctx.rules.airBaseBox?.[base])).map((u) => u.id);
    // 14.10e: 글라이더를 끄는 수송기(+Gldr)가 있으면 글라이더 착륙 (+1). 글라이더 유닛·공수 표시가 없는 유닛은 글라이더로만, 공수 유닛만이면 고름
    const tow = ids.some((id) => { const a = game.aircraft.find((p) => p.id === id); return !!a && towsGlider(a); });
    const cargo = o.cargoUnitIds.map((id) => U(id)!).filter(Boolean);
    if (type === 'drop' && tow && cargo.length) {
      if (cargo.some(gliderOnly)) o.glider = true;
      else {
        const v = await dialog({ title: '공수 강하 방법 (14.10d·e)', text: '글라이더를 끄는 수송기가 임무에 있습니다.', choices: [['글라이더 착륙 (성공 굴림 +1)', 'g'], ['낙하산 강하', 'p']] });
        if (!v) { render(); return; }
        o.glider = v === 'g';
      }
    }
  }
  // 21.12a XYZ: Y(목표 기지)에서 다시 실어 Z 기지로 — Y에서 실을 유닛은 Y에 있는 고른 지상 유닛(Ctrl+클릭)
  if (type === 'transport' && coreOn(game, '21.12a') && !tgt.startsWith('off:')) {
    const planes = ids.map((id) => game.aircraft.find((p) => p.id === id)).filter((a): a is Aircraft => !!a);
    const zs = [...game.airbases.filter((b) => b.side === side && b.hex !== tgt).map((b) => b.hex), ...(ctx.rules.offMapBases?.[side] ?? []).map((b) => `off:${b}`)]
      .filter((z) => z.startsWith('off:') || planes.every((a) => airDistance(ctx, tgt as HexId, z as HexId) <= a.range));
    if (zs.length) {
      const z = await dialog({ title: `XYZ 수송? (21.12a) — Y = ${tgt}`, text: `Y에서 다시 싣고 Z 기지에 내린 뒤 비활성. Y에서 실을 유닛은 지금 고른 지상 유닛 중 ${tgt}에 있는 것`, choices: [['아니오 — 보통 수송 (Y에 내리고 귀환)', 'none'], ...zs.map((z): [string, string] => [`Z = ${z.startsWith('off:') ? placeName(z) : z}`, z])] });
      if (z === null) { render(); return; }
      if (z !== 'none') {
        const back = selUnits().filter((u) => u.hex === tgt && u.side === side).map((u) => u.id);
        const bt = await askTokens(`Y(${tgt})에서 실을 보급`, groundTokens(tgt, side), 0); if (bt === null) { render(); return; }
        o.xyz = { z, cargoUnitIds: back, cargoTokens: bt };
      }
    }
  }
  selHex = tgt.startsWith('off:') ? selHex : tgt;
  // 점검 목록 A2·A3·A4: 항공 포격·시설·항공 저지·대함·힙 샷·공수는 진행 탭에서 한 단계씩 (대공 → 포격 / 짐 하나씩)
  if (['barrage', 'facility', 'trainbusting', 'antiship', 'hipshoot', 'drop'].includes(type)) { o.stepwise = true; strikeShown = 0; }
  if (run(cmd('mission', o))) selAir.clear();
  render();
}

/** 글라이더로만 내리는 유닛 (14.10a·e): 공수 표시가 없거나, 카운터가 글라이더 유닛('Gldr') */
function gliderOnly(u: Unit): boolean {
  return !u.para || /(^|\s)Gldr(\s|$)/.test(u.name);
}

/** 9.13b: 공격 헥스가 셋 이상이거나 두 곳이 서로 붙어 있지 않으면 돌파 결과(e)가 나와도 돌파 마커가 붙지 않음 — 선언 전에 알림 */
function exploitNote(chosen: Unit[]): string {
  if (step().id !== 'cb.combat') return '';
  const hexes = [...new Set(chosen.map((u) => u.hex).filter(Boolean) as HexId[])];
  if (hexes.length <= 1 || (hexes.length === 2 && hexDistance(hexes[0]!, hexes[1]!) === 1)) return '';
  return `<div class="afnote" style="color:#ffb06b">⚠ 이 공격은 돌파 결과(e)가 나와도 돌파 마커가 붙지 않음 — 공격 헥스 ${hexes.length}곳${hexes.length === 2 ? '이 서로 붙어 있지 않음' : ''} (서로 붙은 두 헥스 이하에서만, 9.13b)</div>`;
}
/** 후퇴 도착지 중 적 ZOC를 지나야 하는 곳: '적 ZOC n곳 — DG, 이미 DG면 스텝 손실 (9.12e)' (지도 위 마우스·고르기 안내에) */
function retreatNotes(opts: Array<{ dest: HexId; zocEntries: number }>): Map<HexId, string> {
  return new Map(opts.filter((o) => o.zocEntries > 0).map((o) => [o.dest, `적 ZOC ${o.zocEntries}곳 지남 — DG, 이미 DG면 1스텝 손실 (9.12e)`]));
}
function startPick(label: string, targets: Iterable<HexId>, onPick: (h: HexId) => void, notes?: Map<HexId, string>, fold = false): void {
  pick = { label, targets: new Set(targets), onPick, notes, fold };
  render();
}

// ---------------- 클릭 ----------------

const NO_MODS: ClickMods = { ctrl: false, shift: false, right: false };
/** 끌기 시작: 그 카운터가 아직 고른 것이 아니면 그것만 고름 (이미 여러 개 골랐고 그중 하나면 그대로 함께) */
function dragPickStart(id: string): void {
  if (id.startsWith('air:')) { const a = id.slice(4); if (!selAir.has(a)) onAirClick(a, NO_MODS); }
  else if (id.startsWith('ship:')) { const x = id.slice(5); if (!selShip.has(x)) onShipClick(x, NO_MODS); }
  else if (!sel.has(id)) onCounterClick(id, NO_MODS);
}
/** 놓기: 박스·오프맵 기지면 그곳, 아니면 헥스를 누른 것과 같음 */
function dragDrop(_id: string, hex: HexId | null, place: string | null): void {
  if (place) onPlaceClick(place, NO_MODS);
  else if (hex) onHexClick(hex, NO_MODS);
  render();
}

/** 화면 칸(대기 칸 그림·헥스 칸 목록·펼친 스택)의 카운터를 지도로 끌어다 놓기 */
let htmlDrag: { id: string; sx: number; sy: number; moved: boolean; ghost: HTMLImageElement | null; fromWin?: boolean } | null = null;
let suppressPickClick = false;
function setupHtmlDrag(): void {
  const idOf = (pk: HTMLElement) => { const [k, id] = [pk.dataset.pick!.slice(0, 1), pk.dataset.pick!.slice(2)]; return k === 'a' ? `air:${id}` : k === 's' ? `ship:${id}` : id; };
  // 그림의 브라우저 기본 끌기(드래그 이미지)는 끔 — 우리 끌기만
  document.addEventListener('dragstart', (e) => { if ((e.target as HTMLElement).closest?.('[data-pick]')) e.preventDefault(); });
  document.addEventListener('pointerdown', (e) => {
    const pk = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
    if (!pk || e.button !== 0 || e.pointerType === 'touch') return; // 휴대폰은 지금처럼 고르고 누르기
    htmlDrag = { id: idOf(pk), sx: e.clientX, sy: e.clientY, moved: false, ghost: null, fromWin: !!pk.closest('#setupwin') };
  });
  document.addEventListener('pointermove', (e) => {
    const d = htmlDrag; if (!d) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < 8) return;
      d.moved = true;
      dragPickStart(d.id); render();
      // 배치 창에서 끌면 끄는 동안 창을 숨겨 지도 전체를 놓을 곳으로 (놓으면 다시 보임)
      if (d.fromWin) document.getElementById('setupwin')!.style.visibility = 'hidden';
      const g = document.createElement('img');
      g.src = counterUrl(view.ghostImage(d.id) ?? '');
      g.style.cssText = 'position:fixed;width:52px;height:52px;pointer-events:none;opacity:.85;z-index:60;border-radius:3px;box-shadow:0 4px 12px rgba(0,0,0,.5)';
      document.body.appendChild(g); d.ghost = g;
    }
    if (d.ghost) { d.ghost.style.left = `${e.clientX - 26}px`; d.ghost.style.top = `${e.clientY - 26}px`; }
  });
  document.addEventListener('pointerup', (e) => {
    const d = htmlDrag; htmlDrag = null;
    if (!d || !d.moved) return;
    d.ghost?.remove();
    suppressPickClick = true; setTimeout(() => { suppressPickClick = false; }, 0);
    const el = document.elementFromPoint(e.clientX, e.clientY); // 창이 숨은 채로 — 창 자리 아래의 지도에도 놓을 수 있게
    if (d.fromWin) document.getElementById('setupwin')!.style.visibility = '';
    if (el && el.id === 'map') dragDrop(d.id, view.hexAt(e.clientX, e.clientY), view.placeAtClient(e.clientX, e.clientY));
  });
}

function onHexClick(hex: HexId, m: ClickMods = { ctrl: false, shift: false, right: false }): void {
  if (retClick(hex)) return;
  // 9.14c 이탈 위치 고르기: 강조된 헥스를 누르면 그리로
  if (game.pendingDisplace && !replay && game.pendingDisplace.targets.includes(hex)) { run(cmd('chooseDisplace', hex)); render(); return; }
  // 13.6 받은 보급 놓기: 강조된 헥스를 누르면 고른 양(기본 남은 것 전부)을 그리로
  { const it = boxUnitPicked() ? undefined : supplyPlaceItem(); if (it && it.hexes.includes(hex)) { run(cmd('placeArrivedSupply', it.id, hex, spPlaceAmt && spPlaceAmt < it.tokens ? spPlaceAmt : undefined)); spPlaceAmt = 0; render(); return; } }
  if (pick) {
    const p = pick; pick = null;
    if (p.targets.has(hex)) p.onPick(hex); else { flash('취소'); render(); }
    return;
  }
  const st = step();
  // 포격 단계: 목표 헥스 먼저 (사거리 안 포병·함선을 모두 골라 둠 — 항공 임무를 고르는 중이면 그대로)
  const bt = !selAir.size ? barrageTargets().get(hex) : undefined;
  if (bt) {
    const aIds = new Set(bt.arts.map((u) => u.id)), sIds = new Set(bt.ships.map((x) => x.id));
    const preA = [...sel].filter((id) => aIds.has(id)), preS = [...selShip].filter((id) => sIds.has(id));
    if (selHex !== hex || !(preA.length + preS.length)) {
      sel.clear(); selShip.clear();
      const keep = preA.length + preS.length > 0;
      // 1.8a: 한 포격에는 같은 진영만 — 기본은 포격력이 가장 큰 진영
      const fo = (n?: string) => ctx.rules.factionOf?.(n) ?? '';
      const pw = new Map<string, number>();
      for (const u of bt.arts) pw.set(`a${fo(u.nationality)}`, (pw.get(`a${fo(u.nationality)}`) ?? 0) + (face(u).barrage ?? 0));
      for (const x of bt.ships) pw.set(`s${fo(x.nationality)}`, (pw.get(`s${fo(x.nationality)}`) ?? 0) + x.barrage);
      const bestA = [...pw].filter(([k]) => k[0] === 'a').sort((a, b) => b[1] - a[1])[0]?.[0].slice(1);
      const bestS = [...pw].filter(([k]) => k[0] === 's').sort((a, b) => b[1] - a[1])[0]?.[0].slice(1);
      for (const id of keep ? preA : bt.arts.filter((u) => fo(u.nationality) === bestA).map((u) => u.id)) sel.add(id);
      for (const id of keep ? preS : bt.ships.filter((x) => fo(x.nationality) === bestS).map((x) => x.id)) selShip.add(id);
    }
    selHex = hex; selBox = null;
    render(); return;
  }
  // 전투 단계: 목표 헥스 먼저 (공격할 수 있는 유닛을 모두 골라 둠 — 미리 고른 유닛이 있으면 그것만)
  const tg = combatTargets().get(hex);
  if (tg) {
    const ids = new Set(tg.eligible.map((u) => u.id));
    const pre = [...sel].filter((id) => ids.has(id));
    if (selHex !== hex || !pre.length) { sel.clear(); for (const id of (pre.length ? pre : [...ids])) sel.add(id); atkAr = null; }
    selShip.clear(); selAir.clear();
    selHex = hex; selBox = null;
    render(); return;
  }
  // 시작 배치: 고른 항공기를 이 헥스의 기지에
  const setupAir = [...selAir].filter((id) => game.aircraft.find((a) => a.id === id)?.setup);
  if (setupAir.length) {
    if (run(cmd('assignSetupBase', setupAir, hex))) selAir.clear();
    render(); return;
  }
  // 게임 전 배치: 배치표 범위 안으로 옮기기 (GameRules.setupMove — 'N헥스 안에 펼치기')
  const smT = setupMoveSel();
  if (smT && smT.has(hex) && selUnits()[0]?.hex !== hex) {
    const ids = [...sel];
    if (run(cmd('setupMove', ids, hex))) { selHex = hex; selBox = null; }
    render(); return;
  }
  // 오프맵 박스에 있는 유닛·함선 → 지도 (타이틀 규칙에 맞는 경우만: 예 Sicily II 섬 도착 2.1b, 이탈리아 끝 1.2d, NRP 1.5b)
  const boxU = selUnits().filter((u) => u.hex?.startsWith('box:'));
  const boxS = [...selShip].filter((id) => game.ships.find((x) => x.id === id)?.hex?.startsWith('box:'));
  if (boxU.length || boxS.length) {
    if (run(cmd('boxToMap', boxU.map((u) => u.id), boxS, hex))) { sel.clear(); selShip.clear(); selBox = null; selHex = hex; }
    else selHex = hex; // 놓을 수 없는 헥스: 고른 채로 그 헥스를 골라 둠 — '수동 배치 (규칙 무시)'가 이 헥스로
    render(); return;
  }
  const units = selUnits();
  // 이동·오버런 (선택한 유닛 묶음 그대로: 한 유닛, 일부, 스택 전체 — 6.1f)
  if (st.groundMove && units.length && units[0]!.hex !== hex) {
    const reach = reachFor(ctx, game, [...sel]);
    if (reach.has(hex)) {
      const from = units[0]!.hex, ids = [...sel];
      void confirmFuel(ids).then((ok) => {
        if (ok && run(cmd('moveUnits', ids, hex))) { selHex = hex; if (view.state.expandedHex === from) view.state.expandedHex = null; }
        render();
      });
      return;
    }
    if (combatUnitsAt(game, hex, otherSide(units[0]!.side)).length && hexDistance(units[0]!.hex!, hex) === 1) {
      // 오버런 선언: 전투 창에서 보급원을 고르고 확정 (8.0)
      ovDecl = { ids: ovIds([...sel]), hex }; cbFoldKey = null; ovAr = null;
      render();
      return;
    }
    if (m.right) { flash('선택한 유닛이 갈 수 없는 헥스'); return; }
  }
  // 함선 이동: 고른 함선(같은 헥스, 여러 척이면 함께 — 6.1f)
  const ships = [...selShip].map((id) => game.ships.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x && !x.dead && !!x.hex && !x.hex.startsWith('box:'));
  const ship = ships[0];
  if (st.groundMove && ship && ships.every((x) => x.hex === ship.hex) && ship.hex !== hex && ship.side === acting() && (!map.isLand(hex) || (ships.every((x) => x.kind === 'landingCraft') && map.hex(hex)?.coastal))) {
    if (run(ships.length > 1 ? cmd('moveShips', ships.map((x) => x.id), hex) : cmd('moveShip', ship.id, hex))) { selHex = hex; render(); return; }
  }
  const keepSelection = st.id.includes('combat') || st.id.includes('barrage') || st.id === 'reinforcement';
  selHex = hex; selBox = null;
  if (view.state.expandedHex && view.state.expandedHex !== hex) view.state.expandedHex = null;
  if (!keepSelection && !m.ctrl) { sel.clear(); selShip.clear(); }
  render();
}

/** 지도에서 카운터 클릭: 그냥 = 그 유닛만, Ctrl = 추가/빼기, Shift = 그 헥스 아군 전체 */
/** 혼자 골라 둔 카운터를 그냥 다시 누르면 선택 해제 — 더블클릭(스택 펼치기)의 두 번째 클릭은 빼려고 방금 고른 것은 0.4초 동안 그대로 둠 */
let lastPickAt = 0;
function reclickClears(set: Set<string>, id: string, m: ClickMods): boolean {
  if (m.ctrl || m.shift || set.size !== 1 || !set.has(id) || performance.now() - lastPickAt < 400) return false;
  set.clear(); render(); return true;
}
function onCounterClick(id: string, m: ClickMods): void {
  if (multiMode && !m.shift) m = { ...m, ctrl: true };
  const u = U(id);
  if (!u?.hex) return;
  if (retClick(u.hex)) return;
  const side = acting();
  // 적 카운터나 대상 고르기 중이면 헥스 클릭으로 처리 (공격·오버런 대상 등)
  // 전투 후 전진 (9.12g): 지도에서 전진할 유닛을 넣고 빼기
  if (game.pending?.stage === 'advance' && game.pending.suppliedAttackers.includes(id)) {
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    render(); return;
  }
  const vsu = viewerSide();
  if (vsu && u.side !== vsu && !map.hex(u.hex)) { flash('적 박스 속 유닛은 볼 수 없습니다 (전장의 안개 4.9a)'); return; }
  if (pick || (side && u.side !== side)) { onHexClick(u.hex, m); return; }
  const btg = selHex ? barrageTargets().get(selHex) : undefined;
  if (btg && btg.arts.some((x) => x.id === id) && !m.shift) {
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    render(); return;
  }
  const tgt = selHex ? combatTargets().get(selHex) : undefined;
  if (tgt && tgt.eligible.some((x) => x.id === id) && !m.shift) {
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    render(); return;
  }
  const inBoxNow = u.hex.startsWith('box:');
  const stack = (inBoxNow ? game.units.filter((x) => x.hex === u.hex && !x.dead && x.arrivesTurn === undefined) : unitsAt(u.hex)).filter((x) => x.side === u.side);
  if (m.shift) {
    if (!m.ctrl) sel.clear();
    for (const x of stack) sel.add(x.id);
  } else if (m.ctrl) {
    if (sel.has(id)) sel.delete(id); else sel.add(id);
  } else {
    if (!selAir.size && !selShip.size && reclickClears(sel, id, m)) return;
    sel.clear(); sel.add(id); lastPickAt = performance.now();
  }
  selShip.clear();
  // 14.9: 고른 항공기의 기지에 있는 유닛을 누르면 항공기는 그대로 두고 짐으로 더함 (항공기 → 유닛 순서로도 고를 수 있게)
  const atBase = [...selAir].some((aid) => { const b = game.aircraft.find((x) => x.id === aid)?.base; return !!b && (b === u.hex || ctx.rules.airBaseBox?.[b] === u.hex); });
  if (!atBase) selAir.clear();
  else if (!m.ctrl && !m.shift) { sel.clear(); sel.add(id); }
  if (inBoxNow) { selBox = u.hex; selHex = null; } else { selHex = u.hex; selBox = null; }
  render();
}

/** 지도·박스·트레이의 항공기 클릭: 그냥 = 그것만, Ctrl = 추가/빼기, Shift = 같은 곳 전체 */
function onAirClick(id: string, m: ClickMods): void {
  if (multiMode && !m.shift) m = { ...m, ctrl: true };
  const a = game.aircraft.find((x) => x.id === id); if (!a) return;
  if (a.base && retClick(a.base)) return;
  const vsa = viewerSide();
  if (vsa && a.side !== vsa) {
    // 4.9a: 적 기지에서는 맨 위 활성기 하나만 보이고, 오프맵·대기 칸은 아무것도 안 보인다 — 선택(상세 보기)은 막고, 지도 위면 그 헥스를 목표로
    if (a.base && map.hex(a.base)) { onHexClick(a.base, m); return; }
    flash('적 항공기는 볼 수 없습니다 (전장의 안개 4.9a)');
    return;
  }
  if (m.shift) { if (!m.ctrl) selAir.clear(); for (const x of game.aircraft) if (!x.dead && x.side === a.side && (a.setup ? x.setup === a.setup : x.base === a.base)) selAir.add(x.id); }
  else if (m.ctrl) { if (selAir.has(id)) selAir.delete(id); else selAir.add(id); }
  else { if (!sel.size && !selShip.size && reclickClears(selAir, id, m)) return; selAir.clear(); selAir.add(id); lastPickAt = performance.now(); }
  if (!m.ctrl) { sel.clear(); selShip.clear(); }
  if (a.base?.startsWith('off:')) { selBox = a.base; selHex = null; } else if (a.base) { selHex = a.base; selBox = null; }
  render();
}

function onShipClick(id: string, m: ClickMods): void {
  if (multiMode && !m.shift) m = { ...m, ctrl: true };
  const sh = game.ships.find((x) => x.id === id); if (!sh?.hex) return;
  const btg = selHex ? barrageTargets().get(selHex) : undefined;
  if (btg && btg.ships.some((x) => x.id === id) && !m.shift) {
    if (selShip.has(id)) selShip.delete(id); else selShip.add(id);
    render(); return;
  }
  // 적 함선 = 그 헥스 대상 (대함 공격 등)
  if (acting() && sh.side !== acting() && !sh.hex.startsWith('box:')) { onHexClick(sh.hex, m); return; }
  if (m.ctrl) { if (selShip.has(id)) selShip.delete(id); else selShip.add(id); }
  else { if (!sel.size && !selAir.size && reclickClears(selShip, id, m)) return; selShip.clear(); selShip.add(id); sel.clear(); selAir.clear(); lastPickAt = performance.now(); }
  if (sh.hex.startsWith('box:')) { selBox = sh.hex; selHex = null; } else { selHex = sh.hex; selBox = null; }
  render();
}

/** 박스·트레이·오프맵 비행장의 빈 곳 클릭 */
function onPlaceClick(place: string, m: ClickMods): void {
  if (retClick(place)) return; // 귀환 기지 고르기: 오프맵 기지 칸을 누르면 그 기지로 (14.1c)
  if (game.pendingDisplace && !replay && game.pendingDisplace.targets.includes(place)) { run(cmd('chooseDisplace', place)); render(); return; } // 9.14f: 오프맵 기지 칸
  if (pick) { const p = pick; pick = null; if (p.targets.has(place as HexId)) p.onPick(place as HexId); else { flash('취소'); render(); } return; }
  const setupAir = [...selAir].filter((id) => game.aircraft.find((a) => a.id === id)?.setup);
  if (setupAir.length && place.startsWith('off:')) {
    if (run(cmd('assignSetupBase', setupAir, place))) selAir.clear();
    render(); return;
  }
  // 지도 → 박스 (타이틀 규칙: 예 Sicily II 이탈리아 끝 1.2d, Floating Forces 1.5b)
  const onMapSel = selUnits().filter((u) => onMap(u));
  const shipsSel = [...selShip].filter((id) => !game.ships.find((x) => x.id === id)?.hex?.startsWith('box:'));
  if ((onMapSel.length || shipsSel.length) && ctx.rules.boxes?.entryBoxes.includes(place)) {
    if (run(cmd('mapToBox', onMapSel.map((u) => u.id), shipsSel, place))) { sel.clear(); selShip.clear(); selBox = place; selHex = null; }
    render(); return;
  }
  selBox = place; selHex = null;
  // 항공기를 고른 채 오프맵 항공 기지 박스를 누르면 기지 이동 목표로 (고른 항공기는 그대로)
  const flying = [...selAir].some((id) => { const a = game.aircraft.find((q) => q.id === id); return a && !a.dead && a.base !== place; });
  if (place.startsWith('off:') && flying && !m.ctrl) { selShip.clear(); render(); return; } // 고른 지상 유닛은 항공 수송 짐으로 남김
  if (!m.ctrl) { sel.clear(); selShip.clear(); selAir.clear(); }
  render();
}

/** 펼친 스택 칸 (지도 아래쪽): 지도 위에 띄우지 않아 이웃 헥스를 가리지 않음. 카운터를 누르면 고르고 접힘 (Ctrl·여러 개 고르기면 그대로) */
/** 이 항구(또는 LST 항구)가 그 진영의 보급원인지, 아니면 왜 아닌지 (19.0e·4.5a F·18.4f E·타이틀 규칙) */
function portSourceWhy(hex: HexId, side: Side, lst = false): string {
  if (ctx.rules.supplySources(game, map, side).includes(hex)) return '<b>예</b>';
  if (!lst && ctx.rules.portCapacityT(map, hex, game.ports[hex]?.hits ?? 0) < 4) return '아님 — 용량 1 SP 미만 (19.0e)';
  if (enemyZoc(game, map, side).has(hex) && !negatedHexes(game, side).has(hex)) return '아님 — 적 ZOC (그 헥스에 아군 전투 유닛이 있으면 무효화, 4.5a F)';
  if (lst) return '아님 — 전환한 페이즈에는 작동 안 함 (18.4f E)';
  return '아님 — 게임 규칙 (예: 쓸 수 있는 항구 범위·시나리오)';
}

/** 포격 손실 고르기 (10.0a): 목표 쪽 플레이어가 손실 수만큼 유닛을 누름 (같은 유닛 여러 번 가능) */
let lossQ: string[] = [];
let lossQKey = '';
function renderLossPick(): void {
  const el = document.getElementById('lossPick'); if (!el) return;
  // 9.14c 수송 포인트 이탈: 소유자가 갈 헥스를 고름 (지도에서 강조된 헥스를 누르거나 아래 버튼)
  const pd = game.pendingDisplace;
  if (pd && !replay) {
    el.hidden = false;
    const me0 = mySide();
    const mine0 = me0 === undefined || me0 === pd.side;
    const kind = pd.kind ?? 'transport';
    const names = kind === 'aircraft' ? (pd.aircraftIds ?? []).map((id) => game.aircraft.find((a) => a.id === id)?.name).filter(Boolean).join(', ') : pd.unitIds.map((id) => game.units.find((u) => u.id === id)?.name).filter(Boolean).join(', ');
    const H = { transport: { ic: '🚚', t: '수송 포인트 이탈', r: '9.14c', n: '아군 전투 유닛이 있는 헥스 (적 유닛·ZOC·지형과 상관없음)' }, extender: { ic: '🚚', t: '확장기지 붕괴', r: '9.14d', n: '그 확장기지의 특별 보급 범위 안에서 지금 일반 보급이 닿는 헥스 — 거기서 수송 포인트로' }, aircraft: { ic: '✈', t: '항공 기지를 잃은 항공기 이탈', r: '9.14f', n: '도착하면 비활성' } }[kind];
    const more = pd ? (game.pendingDisplaceNext?.length ?? 0) : 0;
    const dist = (h: string) => (kind === 'aircraft' ? airDistance(ctx, h, pd.from) : hexDistance(pd.from, h));
    el.innerHTML = `<div class="lt">${H.ic} ${hexLink(pd.from)} ${H.t} — ${SIDE_KO[pd.side]}이 갈 곳을 고름 (${H.r})${more ? ` <span class="muted">· 다음 ${more}건 더</span>` : ''}</div>`
      + `<div class="muted">${esc(names)} · ${esc(pd.why)}. ${H.n}${kind === 'aircraft' ? '' : '. 지도에서 노란 헥스를 눌러도 됩니다'}</div>`
      + (mine0 ? `<div class="btns" style="justify-content:center;flex-wrap:wrap">${pd.targets.map((h) => btn(`${h.startsWith('off:') ? esc(placeName(h)) : h} (${dist(h)}헥스)`, `disp:${h}`)).join('')}</div>` : `<div class="muted">${SIDE_KO[pd.side]} 플레이어가 고르는 중…</div>`);
    return;
  }
  const pl = game.pendingLoss;
  if (!pl || replay) { el.hidden = true; el.innerHTML = ''; lossQ = []; return; }
  const key = `${pl.hex}|${pl.side}|${pl.n}|${game.log.length}`;
  if (key !== lossQKey) { lossQKey = key; lossQ = []; }
  el.hidden = false;
  const me = mySide();
  const mine = me === undefined || me === pl.side;
  const us = game.units.filter((u) => u.hex === pl.hex && u.side === pl.side && !u.dead && isCombatUnit(u) && (!pl.unitIds || pl.unitIds.includes(u.id)));
  const count = (id: string) => lossQ.filter((x) => x === id).length;
  const kind = pl.kind ?? 'barrage';
  const K = { barrage: { ic: '💥', name: '포격', rule: '10.0a', note: '포격 손실은 AR 유닛 먼저·고르게 나누기 규칙이 없음, 9.11c' }, attrition: { ic: '⚠', name: '보급 부족', rule: '12.8b', note: '보급 부족 유닛 중에서 — AR 높은 유닛부터일 필요 없음, 12.8b' }, retreat: { ic: '↩', name: '후퇴 중 적 ZOC', rule: '9.12e', note: '적 ZOC에 들어가기 전에 이미 DG였던 후퇴 유닛 중에서, 9.11c 분배 없음' } }[kind];
  const more = game.pendingLossNext?.length ?? 0;
  el.innerHTML = `<div class="lt">${K.ic} ${hexLink(pl.hex)} ${K.name} 손실 ${pl.n}스텝${kind === 'barrage' ? ` (${esc(pl.why)})` : ''} — ${SIDE_KO[pl.side]}이 고름 (${K.rule})${more ? ` <span class="muted">· 다음 ${more}곳 더</span>` : ''}</div>`
    + (mine
      ? `<div class="muted">스텝을 잃을 유닛을 ${pl.n}번 누르세요. 같은 유닛을 여러 번 눌러도 됩니다 (${K.note})</div>`
        + `<div class="lus">${us.map((u) => { const k = count(u.id), left = stepsLeft(u) - k; return `<button class="lu" data-act="lossq:${u.id}" ${left <= 0 || lossQ.length >= pl.n ? 'disabled' : ''} title="${esc(u.name)}">${thumb(faceImage(u), '')}<span>${esc(u.name)}</span><span class="muted">남은 스텝 ${stepsLeft(u)}${k ? ` → <span class="k">${left}</span>` : ''}</span></button>`; }).join('')}</div>`
        + `<div class="nf">${lossQ.length ? btn('다시 고르기', 'lossq:reset') : ''}${lossQ.length === pl.n ? btn(`손실 ${pl.n}스텝 확정`, 'lossq:go') : `<button disabled>${lossQ.length} / ${pl.n}</button>`}</div>`
      : `<div class="muted">${SIDE_KO[pl.side]} 플레이어가 잃을 유닛을 고르는 중…</div>`);
}

/** 펼친 스택 칸에서 길게 눌러 메뉴를 열었음 (뒤따르는 탭을 무시) */
let dockLongFired = false;
function renderStackDock(): void {
  const el = document.getElementById('stackDock'); if (!el) return;
  const hex = view.state.expandedHex;
  const items = hex ? view.expandedItems() : [];
  if (!hex || !items.length) { el.hidden = true; el.innerHTML = ''; delete el.dataset.key; return; }
  el.hidden = false;
  const kind = view.state.expandedKind ?? 'ground';
  const unit = kind === 'air' ? '기' : kind === 'ship' ? '척' : '유닛';
  const pre = kind === 'air' ? 'a' : kind === 'ship' ? 's' : 'u';
  const key = `${hex}|${kind}|${touchUI() ? 't' : 'm'}|${items.map((it) => it.id + (it.group ?? '')).join(',')}`;
  if (el.dataset.key !== key) {
    // 묶음(항모)별로 나눔
    const groups: Array<{ name?: string; list: typeof items }> = [];
    for (const it of items) { const last = groups[groups.length - 1]; if (last && last.name === it.group) last.list.push(it); else groups.push({ name: it.group, list: [it] }); }
    el.innerHTML = (touchUI()
      ? `<div class="sdh touch"><b>${hexLink(hex)} · ${items.length}${unit}</b><span class="sdn"></span><span class="muted">누르면 넣고 빼기 · 길게 = 모드</span><span class="sdb"><button data-act="dockall">모두</button><button data-act="docknone">해제</button><button class="primary" data-act="expand:${hex}" title="접기 (Esc)">✓ 완료</button></span></div>`
      : `<div class="sdh"><b>${hexLink(hex)} · ${items.length}${unit}</b><span class="sdn"></span><span class="muted">누르면 고르고 접힘 · Ctrl = 여러 개 · 오른쪽 클릭(길게) = 모드</span><button data-act="expand:${hex}" title="접기 (Esc)">✕</button></div>`)
      + `<div class="sdrow">${groups.map((gp) => `<div class="sdg">${gp.name ? `<div class="sdgl">${esc(gp.name)}</div>` : ''}<div class="sdgi">${gp.list.map((it) => `<canvas data-pick="${pre}:${esc(it.id)}" title="${esc(it.name)}"></canvas>`).join('')}</div></div>`).join('')}</div>`;
    el.dataset.key = key;
  }
  paintStackDock();
  requestAnimationFrame(liftStackDock);
}
/** 배치·증원 창이 지도 아래쪽을 덮고 있으면 펼친 칸을 그 창 바로 위로 (창에 가려 고를 수 없던 것) */
function liftStackDock(): void {
  const el = document.getElementById('stackDock'); if (!el || el.hidden) return;
  const sw = document.getElementById('setupwin'), main = el.parentElement;
  if (!sw || sw.hidden || !main) { el.style.bottom = ''; return; }
  const r = sw.getBoundingClientRect(), mr = main.getBoundingClientRect();
  // 배치 창이 작업 패널(진행 탭)에 있으면 지도와 겹치지 않음 — 가로로도 지도 위에 걸칠 때만 올림, 지도 칸 밖으로는 안 나가게
  const over = r.height > 0 && r.top < mr.bottom && r.bottom > mr.top && r.left < mr.right && r.right > mr.left;
  const want = over ? Math.max(12, mr.bottom - r.top + 6) : 0;
  el.style.bottom = want ? `${Math.min(want, Math.max(12, mr.height - el.offsetHeight - 8))}px` : '';
}
function paintStackDock(): void {
  const el = document.getElementById('stackDock'); if (!el || el.hidden) return;
  const kind = view.state.expandedKind ?? 'ground';
  const set = dockSet(kind);
  let n = 0;
  for (const cv of el.querySelectorAll<HTMLCanvasElement>('canvas[data-pick]')) {
    const id = cv.dataset.pick!.slice(2), on = set.has(id);
    view.paintCounter(cv, kind, id);
    cv.classList.toggle('on', on); if (on) n++;
  }
  const sn = el.querySelector('.sdn'); if (sn) sn.textContent = n ? `${n}개 고름` : '';
}
/** 펼친 칸 종류의 선택 집합 */
function dockSet(kind: 'ground' | 'air' | 'ship'): Set<string> { return kind === 'air' ? selAir : kind === 'ship' ? selShip : sel; }

/** 손가락으로 지도의 아군 스택(2개 이상)을 눌러 골랐으면 펼친 칸을 열어 둠 — 거기서 누를 때마다 넣고 빼기 (두 번 탭·☑ 없이) */
function autoDock(hex: string | undefined, kind: 'ground' | 'air' | 'ship', side: Side): void {
  if (!touchUI() || !hex || !map.hex(hex) || multiMode || pick || replay || game.pending) return;
  if (view.state.expandedHex === hex && (view.state.expandedKind ?? 'ground') === kind) return;
  const n = kind === 'air' ? game.aircraft.filter((a) => !a.dead && a.base === hex && a.arrivesTurn === undefined && a.side === side).length
    : kind === 'ship' ? game.ships.filter((sh) => !sh.dead && sh.hex === hex && sh.arrivesTurn === undefined && sh.side === side).length
    : unitsAt(hex).filter((u) => u.side === side).length;
  if (n < 2) return;
  view.state.expandedHex = hex; view.state.expandedKind = kind;
  render();
}

function onStackDblClick(hex: HexId, kind: 'ground' | 'air' | 'ship' = 'ground', hitId?: string): void {
  const vs = viewerSide();
  if (!map.hex(hex)) return; // 박스·트레이에서는 펼치지 않음
  void hitId;
  const sides = kind === 'air' ? game.aircraft.filter((a) => !a.dead && a.base === hex && a.arrivesTurn === undefined).map((a) => a.side)
    : kind === 'ship' ? game.ships.filter((sh) => !sh.dead && sh.hex === hex && sh.arrivesTurn === undefined).map((sh) => sh.side)
    : unitsAt(hex).map((u) => u.side);
  // 4.9a: 적 지상 스택·적 기지의 항공기는 맨 위만 보임 (함선은 지금처럼 모두 보임)
  if (vs && kind !== 'ship' && sides.some((sd) => sd !== vs)) { flash(kind === 'air' ? '적 기지의 항공기는 볼 수 없습니다 (전장의 안개 4.9a)' : '적 스택 속은 볼 수 없습니다 (전장의 안개 4.9a)'); return; }
  const same = view.state.expandedHex === hex && (view.state.expandedKind ?? 'ground') === kind;
  view.state.expandedHex = same || sides.length < 2 ? null : hex;
  view.state.expandedKind = kind;
  selHex = hex;
  render();
}

/** 지도 트랙 칸을 클릭했을 때 조정할 진영: 지금 행동하는 진영, 없으면 페이즈측, 없으면 선공 */
function trackSide(): Side { return acting() ?? phasingSide(game.pos) ?? game.pos.firstPlayer; }

/** 지도 보조표 위 툴팁: 항구 용량, 그 턴의 도착 예정, 오프맵 기지 정비 */
function boxTip(b: BoxHit): string {
  if (b.kind === 'port') {
    const cur = game.ports[b.hex]?.hits ?? 0;
    const cap = ctx.rules.portCapacityT(map, b.hex, b.hits);
    return `${b.name} (${b.hex}) 피해 ${b.hits} → 용량 ${fmtTokens(cap)}` + (cur === b.hits ? ' · 현재' : ' · 클릭하거나 카운터를 끌어 옮기면 수동 조정');
  }
  if (b.kind === 'turn') {
    const parts: string[] = [];
    for (const side of ['allied', 'axis'] as Side[]) {
      const u = game.units.filter((x) => x.side === side && x.arrivesTurn === b.turn).length;
      const a = game.aircraft.filter((x) => x.side === side && x.arrivesTurn === b.turn).length;
      const sh = game.ships.filter((x) => x.side === side && x.arrivesTurn === b.turn).length;
      const sp = game.supplyArrivals.filter((x) => x.side === side && x.turn === b.turn).reduce((t, x) => t + x.tokens, 0);
      const list = [u && `유닛 ${u}`, a && `항공 ${a}`, sh && `함선 ${sh}`, sp && `보급 ${fmtTokens(sp)}`].filter(Boolean);
      if (list.length) parts.push(`${SIDE_KO[side]}: ${list.join(', ')}`);
    }
    return `${turnKo(b.turn)}${b.turn === game.pos.turn ? ' (현재)' : ''} · ${parts.length ? parts.join(' / ') : '도착 예정 없음'}`;
  }
  if (b.kind === 'gs') {
    const cur = (['allied', 'axis'] as Side[]).map((sd) => `${SIDE_KO[sd]} ${game.gsAvail?.[sd] ?? '제한 없음'}`).join(' · ');
    return `지상 지원 폭격 남은 횟수 (1.9a) · ${cur} · 적 전투 유닛을 노리는 항공 폭격·힙 샷 1회마다 1칸 내려감 · 항공 저지·함선·항구·항공 기지 폭격은 제한 없음 · 칸 클릭 = ${SIDE_KO[trackSide()]} 횟수 설정`;
  }
  if (b.kind === 'ship') {
    const cur = (['allied', 'axis'] as Side[]).map((sd) => `${SIDE_KO[sd]} ${fmtTokens(Math.max(0, seaCapOf(ctx, game, sd) * 4 - game.seaCapUsed[sd] * 4))} / ${seaCapOf(ctx, game, sd)} SP`).join(' · ');
    return `남은 해상 수송량 (연합 3.2a 8 SP, 추축 2.2a 4 SP, 자기 이동 페이즈마다 다시 채움) · ${cur} · 칸 클릭 = ${SIDE_KO[trackSide()]} 수동 조정`;
  }
  const lim = ctx.rules.offMapRefitLimit?.[b.base];
  const planes = game.aircraft.filter((a) => !a.dead && a.base === `off:${b.base}` && a.arrivesTurn === undefined);
  return `${b.base} 오프맵 기지 · 활성 ${planes.filter((a) => a.active).length} / 비활성 ${planes.filter((a) => !a.active).length}` +
    (lim !== undefined ? ` · 정비 한도 페이즈당 ${lim}기 (이번 ${game.offMapRefitUsed?.[b.base] ?? 0}기)` : '') + ' · 스택·활성 한도 없음 (1.4b)';
}

// ---------------- 카운터 오른쪽 클릭 메뉴 ----------------

interface MenuItem { label: string; act?: string; current?: boolean; disabled?: string }

/** AR 유닛 후보 (9.6): 21.3을 켠 판에서 사단·독립 유닛이 함께 공격하면 사단 유닛만 */
function arPool<T extends Unit>(list: T[]): T[] {
  if (!coreOn(game, '21.3')) return list;
  const div = list.filter((u) => isDivisional(u));
  return div.length ? div : list;
}
/** 이 유닛이 지금 바꿀 수 있는 모드 (5.3, 5.4, 5.7c, 5.8a, 13.2d) */
/** 모드 버튼 (휴대폰에서 길게 누르기 대신): 고른 유닛 전부에 한 번에. 키 = 'combat:', 'move:strat', 'release' 등 */
const MODE_SHORT: Record<string, string> = { 'combat:': '전투', 'move:': '이동', 'combat:reserve': '예비 (전투면)', 'move:reserve': '예비 (이동면)', 'move:strat': '전략 이동', release: '예비 해제' };
function modeKey(act: string): string { return act.startsWith('release:') ? 'release' : act.split(':').slice(2).join(':'); }
function modeButtons(us: Unit[]): string {
  if (!us.length) return '';
  const agg = new Map<string, { label: string; can: number; cur: number; why?: string }>();
  let note: string | undefined;
  for (const u of us) {
    const m = modeMenu(u);
    if (!m.items.length && m.note) note = m.note;
    for (const it of m.items) {
      if (!it.act) continue;
      const k = modeKey(it.act);
      const a = agg.get(k) ?? { label: MODE_SHORT[k] ?? it.label, can: 0, cur: 0 };
      if (it.current) a.cur++; else if (it.disabled) a.why = it.disabled; else a.can++;
      agg.set(k, a);
    }
  }
  if (!agg.size) return us.length === 1 && note ? `<div class="muted modenote">모드: ${esc(note)}</div>` : '';
  const n = us.length;
  const btns = [...agg].map(([k, a]) => {
    if (a.cur === n || (a.cur && !a.can)) return `<button class="cur" disabled>✓ ${esc(a.label)}${a.cur < n ? ` (${a.cur})` : ''}</button>`;
    if (!a.can) return `<button disabled title="${esc(a.why ?? '')}">${esc(a.label)}</button>`;
    return btn(`${a.label}${n > 1 ? ` (${a.can})` : ''}`, `modeall:${k}`, a.why ? `일부 불가: ${a.why}` : n > 1 ? `고른 ${n}유닛 중 ${a.can}유닛에 적용` : '');
  }).join('');
  return `<div class="modebar"><span class="muted">모드${n > 1 ? ` (${n}유닛)` : ''}:</span>${btns}</div>`;
}

function modeMenu(u: Unit): { items: MenuItem[]; note?: string } {
  const st = step();
  const items: MenuItem[] = [];
  if (u.side !== acting()) return { items, note: '지금 행동하는 진영의 유닛이 아님' };
  const curMode = u.mode;
  if (st.groundMove === 'reaction' || st.groundMove === 'exploitation' || st.id === 're.barrage' || st.id === 'ex.barrage') {
    if (curMode === 'reserve') items.push({ label: '예비 모드 해제 (5.7b)', act: `release:${u.id}` });
    return { items, note: items.length ? undefined : '반응·돌파 페이즈에는 예비 모드 해제만 가능 (5.4)' };
  }
  // 게임 전 배치: 배치하는 진영은 시작 모드를 아무 자발적 모드로 (예비 마커·적 ZOC 제한은 그대로)
  const setupNow = !!game.setupPhase && game.setupPhase.idx < game.setupPhase.order.length;
  if (setupNow && !onMap(u)) return { items, note: '지도 위 유닛만' };
  if (!setupNow && st.groundMove !== 'movement') return { items, note: '모드 변경은 이동 페이즈의 이동 단계에서만 (5.4)' };
  // 18.5c·h: ALT로 막 상륙해 아직 상륙 후 이동을 시작하지 않았으면 전투·이동 모드만 고를 수 있음
  const landed = u.landedMp !== undefined && u.mpSpent === u.landedMp && !u.moved;
  if (!setupNow && !landed && (u.moved || u.mpSpent > 0)) return { items, note: '움직이기 시작한 뒤에는 모드를 바꿀 수 없음 (5.4)' };
  if (landed && curMode !== 'dg') {
    if (u.faces.combat) items.push({ label: '전투 모드', act: `mode:${u.id}:combat:`, current: u.orientation === 'combat' });
    items.push({ label: '이동 모드', act: `mode:${u.id}:move:`, current: u.orientation === 'move' });
    return { items, note: '상륙 직후: 전투·이동 모드만 고를 수 있음 (18.5c). 남은 이동력은 고른 모드 MA의 1/2 (18.5h)' };
  }
  if (curMode === 'exploit') return { items, note: '돌파 모드는 정리 페이즈에 제거될 때까지 유지 (5.4)' };
  const isTransport = u.kind === 'transport' || u.kind === 'extender';
  if (isTransport && !u.organic) return { items, note: '수송 유닛은 항상 이동 모드 (13.2d)' };
  const hasCombat = !!u.faces.combat && !isTransport;
  if (curMode === 'dg') {
    if (hasCombat) items.push({ label: '전투 모드면으로 뒤집기', act: `mode:${u.id}:combat:`, current: u.orientation === 'combat' });
    items.push({ label: '이동 모드면으로 뒤집기', act: `mode:${u.id}:move:`, current: u.orientation === 'move' });
    return { items, note: '혼란 모드: 면 방향만 바꿀 수 있음 (5.4). 정리 페이즈에 해제' };
  }
  const inZoc = enemyZoc(game, map, u.side).has(u.hex!);
  const noMarker = (reserveMarkersFree(game, u.side) ?? 1) <= 0 && !game.units.some((x) => x.side === u.side && x.hex === u.hex && x.mode === 'reserve');
  const zocWhy = (r: string) => (inZoc ? `적 ZOC 안 (${r})` : r === '5.7c' && noMarker ? '남은 예비 마커 없음 (5.7)' : undefined);
  if (hasCombat) items.push({ label: '전투 모드', act: `mode:${u.id}:combat:`, current: curMode === null && u.orientation === 'combat' });
  if (!isTransport) items.push({ label: '이동 모드', act: `mode:${u.id}:move:`, current: curMode === null && u.orientation === 'move' });
  if (hasCombat) items.push({ label: '예비 모드 (전투 모드면)', act: `mode:${u.id}:combat:reserve`, current: curMode === 'reserve' && u.orientation === 'combat', disabled: zocWhy('5.7c') });
  items.push({ label: isTransport ? '예비 모드 (전용 트럭)' : '예비 모드 (이동 모드면)', act: `mode:${u.id}:move:reserve`, current: curMode === 'reserve' && u.orientation === 'move', disabled: zocWhy('5.7c') });
  if (!isTransport) items.push({ label: '전략 이동 모드', act: `mode:${u.id}:move:strat`, current: curMode === 'strat', disabled: ctx.rules.noStratMode?.includes(u.side) ? '이 진영은 사용 불가 (2.5)' : zocWhy('5.8a') });
  if (isTransport && curMode === 'reserve') items.unshift({ label: '예비 모드 해제 → 이동 모드', act: `mode:${u.id}:move:` });
  return { items };
}

/**
 * 패널 크기 드래그: 왼쪽·오른쪽 패널 폭(--leftw·--rightw)과 기록 칸 높이(--logh).
 * 손잡이를 두 번 누르면 기본값. 크기는 이 브라우저에만 기억 (ocs.layout)
 */
function setupResizers(onLogDrag: () => void): void {
  const app = $('app');
  const LIM = { left: [180, 600], right: [320, 640], log: [80, 0] } as const; // 작업 패널(오른쪽)은 판정 카드가 들어가므로 320px 이상
  const apply = (k: 'left' | 'right' | 'log', v: number | null) => {
    const prop = k === 'left' ? '--leftw' : k === 'right' ? '--rightw' : '--logh';
    if (v === null) app.style.removeProperty(prop); else app.style.setProperty(prop, `${Math.round(v)}px`);
  };
  const clamp = (k: 'left' | 'right' | 'log', v: number) => Math.max(LIM[k][0], Math.min(k === 'log' ? window.innerHeight * 0.75 : LIM[k][1], v));
  let saved: Partial<Record<'left' | 'right' | 'log', number>> = {};
  try { saved = JSON.parse(localStorage.getItem('ocs.layout') ?? '{}') ?? {}; } catch { saved = {}; }
  for (const k of ['left', 'right', 'log'] as const) if (typeof saved[k] === 'number') apply(k, clamp(k, saved[k]!));
  const save = () => { try { localStorage.setItem('ocs.layout', JSON.stringify(saved)); } catch { /* 저장소 없음 */ } };
  for (const h of document.querySelectorAll<HTMLElement>('.rsz')) {
    const k = h.dataset.rsz as 'left' | 'right' | 'log';
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const target = k === 'left' ? $('left') : k === 'right' ? $('right') : $('logdock');
      const start = k === 'log' ? target.getBoundingClientRect().height : target.getBoundingClientRect().width;
      const x0 = e.clientX, y0 = e.clientY;
      if (k === 'log') onLogDrag();
      h.classList.add('drag'); document.body.classList.add('resizing', k === 'log' ? 'row' : 'col');
      const move = (ev: PointerEvent) => {
        const d = k === 'left' ? ev.clientX - x0 : k === 'right' ? x0 - ev.clientX : y0 - ev.clientY;
        const v = clamp(k, start + d);
        apply(k, v); saved[k] = v;
      };
      const up = () => {
        h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
        h.classList.remove('drag'); document.body.classList.remove('resizing', 'row', 'col');
        save();
      };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    });
    h.addEventListener('dblclick', () => { apply(k, null); delete saved[k]; save(); });
  }
}

function setMulti(on: boolean): void {
  multiMode = on;
  const b = $('zmulti'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
  flash(on ? '여러 개 고르기 켜짐: 카운터를 누를 때마다 넣고 빼기' : '여러 개 고르기 꺼짐');
  render();
}

function closeMenu(): void {
  const el = document.getElementById('ctxmenu');
  if (el) el.style.display = 'none';
}

function onCounterMenu(id: string, clientX: number, clientY: number): void {
  const u = U(id);
  if (!u?.hex) return;
  const side = acting();
  // 적 카운터 = 그 헥스 대상 행동, 선택 유닛이 갈 수 있는 아군 헥스 = 이동 (오른쪽 클릭 이동은 그대로)
  if (side && u.side !== side) { onHexClick(u.hex, { ctrl: false, shift: false, right: true }); return; }
  const units = selUnits();
  if (step().groundMove && units.length && units[0]!.hex !== u.hex && reachFor(ctx, game, [...sel]).has(u.hex)) {
    onHexClick(u.hex, { ctrl: false, shift: false, right: true }); return;
  }
  if (!sel.has(id)) { sel.clear(); sel.add(id); selHex = u.hex; render(); }
  const { items, note } = modeMenu(u);
  const extra: MenuItem[] = [];
  if (game.activeIds.includes(u.id)) extra.push({ label: '이 유닛 이동 끝', act: 'endmove' });
  if (step().id === 'mv.breakout' && u.side === acting()) extra.push({ label: '탈출 시도 (12.8e)', act: `breakout:${u.id}` });
  // 18.4e: DUKW는 이동 페이즈에 해안 헥스에서 상륙정으로 바꿀 수 있다
  if (isDukw(u) && u.side === acting()) {
    const why = step().id !== 'mv.move' ? '이동 단계에만' : !map.hex(u.hex)?.coastal ? '해안 헥스에서만' : effectiveMA(u, 'movement') - u.mpSpent <= 0 ? '남은 이동력 없음' : '';
    extra.push({ label: '바다로 — 상륙정으로 (18.4e, 남은 MA ÷3)', act: `dukwsea:${u.id}`, disabled: why || undefined });
  }
  if (unitsAt(u.hex).length > 1) extra.push({ label: view.state.expandedHex === u.hex ? '스택 접기' : '스택 펼치기', act: `expand:${u.hex}` });
  const row = (it: MenuItem) => it.act && !it.disabled && !it.current
    ? `<button data-act="${esc(it.act)}">${esc(it.label)}</button>`
    : `<div class="mi ${it.current ? 'cur' : 'dis'}">${it.current ? '✓ ' : ''}${esc(it.label)}${it.disabled ? ` <span>— ${esc(it.disabled)}</span>` : ''}</div>`;
  const el = document.getElementById('ctxmenu')!;
  const faceTxt = u.faces.combat && u.kind !== 'transport' ? ` · ${u.orientation === 'combat' ? '전투 모드면' : '이동 모드면'}` : '';
  el.innerHTML = `<div class="mh">${thumb(faceImage(u), 'mthumb')}<div><b>${esc(u.name)}</b><div class="muted">${MODE_KO[modeName(u)] ?? modeName(u)}${faceTxt}</div></div></div>`
    + (items.length ? `<div class="sec">모드 변경</div>${items.map(row).join('')}` : '')
    + (note ? `<div class="note">${esc(note)}</div>` : '')
    + (extra.length ? `<div class="sep"></div>${extra.map(row).join('')}` : '');
  el.style.display = 'block';
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(4, Math.min(clientX, innerWidth - r.width - 8)) + 'px';
  el.style.top = Math.max(4, Math.min(clientY, innerHeight - r.height - 8)) + 'px';
}

// ---------------- 렌더 ----------------

function renderTop(): void {
  const st = step();
  const side = acting();
  if (game.setupPhase) {
    const ph = game.setupPhase, sd = setupSide(game)!;
    $('step').innerHTML = `게임 전 배치 · ${ph.idx < ph.order.length ? `${SIDE_KO[sd]} 차례` : '추축 활성 항공 유닛 고르기'} ${ruleTip(['Sicily II 6.0'])} <span class="side ${sd}">행동: ${SIDE_KO[sd]}</span>`;
    ($('undo') as HTMLButtonElement).disabled = history.length === 0;
    return;
  }
  ($('next') as HTMLButtonElement).disabled = !!game.over;
  ($('next') as HTMLButtonElement).title = game.over ? '게임이 끝났습니다' : 'N';
  if (game.over) {
    // 끝난 뒤에는 다음 턴의 단계 이름 대신 종료와 판정
    const v = ctx.rules.victory?.evaluate(game, ctx);
    $('step').innerHTML = `<span class="todo">게임 종료</span> — ${esc(v?.verdict ?? '승리 조건으로 판정')} <span class="muted">(${Math.min(game.pos.turn, game.lastTurn)}턴까지 · 판정 내역은 머리줄의 시나리오 단추)</span>`;
    ($('undo') as HTMLButtonElement).disabled = history.length === 0;
    return;
  }
  $('step').innerHTML = `${esc(locText(describeStep(game)))} ${ruleTip(st.rule.split(/,\s*/))}` +
    (side ? ` <span class="side ${side}">행동: ${SIDE_KO[side]}</span>` : '') +
    ` <span class="rule">날씨 ${esc(game.weather)}</span>` +
    stepHint(st.id) +
    (game.over ? ' <span class="todo">게임 종료</span>' : '') + phaseBar();
  ($('undo') as HTMLButtonElement).disabled = history.length === 0;
}

/** 자동으로 처리되거나 왼쪽 패널에서 하는 단계의 짧은 안내 (예전에는 '처리할 것이 없거나…'라는 같은 문구) */
function stepHint(id: string): string {
  const hint = (t: string) => ` <span class="rule">· ${esc(t)}</span>`;
  const ph = phasingSide(game.pos);
  switch (id) {
    case 'weather': return hint(ctx.rules.weatherHint ?? '날씨는 자동 굴림 — 결과는 기록에');
    case 'firstPlayer': return hint('굴림에서 이긴 쪽이 진행 탭에서 먼저 할 진영을 고름');
    case 'refit': {
      const n = ph ? game.aircraft.filter((a) => a.side === ph && !a.dead && !a.active && a.base && a.arrivesTurn === undefined).length : 0;
      return hint(n ? `비활성 항공기 ${n}기 — 진행 탭에서 기지별 '정비' (15.1)` : '정비할 비활성 항공기 없음 — 다음 단계로');
    }
    case 'mv.breakout': {
      const n = ph ? game.units.filter((u) => u.side === ph && onMap(u) && !u.dead && u.outOfSupply).length : 0;
      return hint(n ? `보급 부족 유닛 ${n}개 — 유닛 메뉴의 '탈출 시도' (12.8e)` : '보급 부족 유닛 없음 — 다음 단계로');
    }
    default: return '';
  }
}

/** 단계 진행 막대: 이번 플레이어 턴의 페이즈들, 지난 것·지금·남은 것 (지금 페이즈는 단계 n/m) */
function phaseBar(): string {
  const p = game.pos, list = p.playerTurn === 0 ? PRE_TURN : PLAYER_TURN;
  const phases: Array<{ name: string; from: number; to: number; segs: string[] }> = [];
  list.forEach((s, i) => {
    const last = phases[phases.length - 1];
    if (last && last.name === s.phaseKo) { last.to = i; last.segs.push(s.segmentKo ?? s.phaseKo); }
    else phases.push({ name: s.phaseKo, from: i, to: i, segs: [s.segmentKo ?? s.phaseKo] });
  });
  const ph = phasingSide(p);
  const who = p.playerTurn === 0 ? '턴 준비' : `${turnKo(p.turn)} ${p.playerTurn === 1 ? '첫' : '둘째'} 플레이어 (${ph ? SIDE_KO[ph] : ''})`;
  const chips = phases.map((f) => {
    const cls = p.stepIndex > f.to ? 'done' : p.stepIndex >= f.from ? 'cur' : 'todo';
    const short = f.name.replace(/ ?(페이즈|순서)$/, '').replace('항공 유닛 정비', '정비');
    const seg = cls === 'cur' && f.segs.length > 1 ? ` ${p.stepIndex - f.from + 1}/${f.segs.length}` : '';
    return `<span class="ph ${cls}" title="${esc(f.name + ': ' + f.segs.join(' → '))}">${esc(short)}${seg}</span>`;
  }).join('<span class="phsep">›</span>');
  return `<div class="phasebar" aria-label="단계 진행"><span class="phwho">${esc(who)}</span>${chips}</div>`;
}

/**
 * 글 한 줄을 읽기 쉽게: 규칙 번호는 작은 칩, 헥스 번호는 누르면 지도로 가는 링크, 굴림 숫자는 주사위 칩,
 * 줄 머리의 유닛 이름은 진영 색, '→ 결과'는 굵게. 입력은 일반 글(여기서 이스케이프)
 */
function rich(text: string): string {
  text = locText(text);
  // 엔진 기록 속 내부 이름 (box:Tunisia, off:Malta, setup:…) → 화면 이름
  let h = esc(text.replace(/\b(?:box|off|setup|pland|pdrop):[A-Za-z0-9][A-Za-z0-9 .:_-]*[A-Za-z0-9]/g, (m) => placeName(m).replace(/ \([^)]*\)$/, '')));
  // 규칙 번호는 본문에서 빼고 작은 ⓘ 툴팁으로 (마우스를 올리거나 누르면 '규칙 1.10a — 항구 피해')
  // 규칙 번호 = 소수점 아래 한 자리, 또는 글자가 붙은 것. 소수점 아래 두 자리이고 글자가 없으면 헥스 번호 (5.15)
  // 수량(MP 1.5, 1.5 SP, 0.5 RE, ×1.5 …)은 규칙 번호가 아님 — 앞뒤에 단위가 붙으면 빼서 숫자가 그대로 보이게
  const RULE = /(?<!(?:MP|MA|SP|RE|AR|DRM|x|×|[+\-−=\/]) ?)(?<![\d.])(?:(?:Sicily II|OCS|규칙서) )?\d{1,2}\.(?:\d[a-z]?|\d{2}[a-z])(?: [A-Ha-h](?![가-힣A-Za-z]))?(?![\d])(?! ?(?:SP|RE|MP|T\b|포인트|헥스|배|기\b|턴))/g;
  // 줄 머리의 규칙 번호도 같은 기준 (소수점 아래 두 자리이고 글자가 없으면 헥스 번호 — '31.25 …'는 헥스)
  h = h.replace(/^(\d{1,2}\.(?:\d[a-z]?|\d{2}[a-z]))\s/, (_m, r: string) => `${ruleTip([r])} `);
  h = h.replace(/\(([^()]{0,60})\)/g, (m, inner: string) => {
    const refs = inner.match(RULE);
    if (!refs) return m;
    const rest = inner.replace(RULE, '').replace(/^[\s,·]+|[\s,·]+$/g, '').replace(/\s*[,·]\s*[,·]\s*/g, ', ');
    return rest ? `(${rest}${ruleTip(refs)})` : ruleTip(refs);
  });
  // 헥스 번호 (31.25, 9.13, 여러 지도 게임은 — 지도에 없는 번호(CB의 규칙 1.13 등)는 링크 안 함 — 'GB E2.23'·'EatG B10.10'처럼 지도 이름이 붙음 — 지도에 있는 헥스만) — 규칙 번호(1.10a, 18.5)와 겹치지 않게: 소수점 뒤 두 자리, 뒤에 글자·숫자 없음
  // 태그 안(ⓘ 툴팁의 title·data-tip 속성 등)은 건드리지 않고 글자 부분만
  h = h.split(/(<[^>]*>)/).map((part) => (part.startsWith('<') ? part : part.replace(/(^|[\s(·,:→])((?:[A-Za-z]{2,5} [A-Z])?\d{1,2}\.\d{2})(?![\d.a-z])/g, (m, pre: string, id: string) => (ctx?.map.hex(id) ? `${pre}<a href="#" class="hexref" data-goto="${id}">${id}</a>` : m)))).join('');
  // 굴림 숫자
  h = h.replace(/(굴림|주사위) (\d{1,2})(?=[\s+\-−=,)→]|$)/g, '$1 <b class="dnum">$2</b>');
  // 줄 머리의 유닛 이름 (진영 색)
  h = h.replace(/^(\s*(?:✖\s*)?)((?:US|CW|Fr|Can) [^:→(]{1,40}?)(?=:| 제거| 공수| 산개| 연료| →)/, '$1<span class="uname allied">$2</span>')
       .replace(/^(\s*(?:✖\s*)?)((?:It|Ge) [^:→(]{1,40}?)(?=:| 제거| 공수| 산개| 연료| →)/, '$1<span class="uname axis">$2</span>');
  // 마지막 '→' 뒤 결과 굵게
  const k = h.lastIndexOf('→');
  if (k >= 0 && k < h.length - 1 && !h.slice(k).includes('<a') ) h = h.slice(0, k + 1) + ' <b class="rres">' + h.slice(k + 1).trim() + '</b>';
  return h;
}

// ---------------- 기록 (지도 아래 띠, 분류 탭) ----------------

const LOG_CATS: Array<[string, string, RegExp | null]> = [
  ['all', '전체', null],
  ['combat', '전투', /공격|전투|오버런|기습|후퇴|전진|손실 L|옵션|해안 강습|방어측|공격측|항복|충성도/],
  ['fire', '포격·항공·함선', /포격|폭격|항공|요격|공중전|대공|함포|함선|수송기|공수|활성|정비|LST|상륙정/],
  ['move', '이동', /\(\d+헥스|이동|모드|상륙|ALT|페리|철도|돌파/],
  ['supply', '보급', /보급|SP|연료|탄약|저장소|해상 수송|\dT\b|손실 판정/],
  ['reinf', '증원·배치', /증원|재건|보충|도착|배치|교환|철수/],
];
let logTab = 'all';
try { logTab = localStorage.getItem('ocs.logTab') ?? 'all'; } catch { /* 저장소 없음 */ }

/** 전장의 안개 (4.9a): 기록에서 상대 지상 유닛의 이름·스텝 수를 가림 (항공기는 4.9d로 공개). 보는 진영이 바뀔 때만 다시 만듦 */
let fogNameCache: { key: string; re: RegExp | null } = { key: '', re: null };
function fogLogLine(l: string, vs: Side | null): string {
  // 4.9: 한 진영 전용 줄(§side§) — 안개로 상대가 보면 뺌(빈 줄), 아니면 표시만 뗌
  { const o = splitOwn(l); if (o.side) { if (vs && o.side !== vs) return ''; l = o.text; } }
  l = l.replace(/^(시나리오: .*?) — [^—]*\.vsav\s*$/, '$1'); // 시나리오를 만든 VASSAL 저장 파일 이름은 화면에 안 보임
  if (!vs) return l;
  const key = `${vs}|${game.units.length}|${game.scenarioId ?? ''}`;
  if (fogNameCache.key !== key) {
    const names = [...new Set(game.units.filter((u) => u.side !== vs).map((u) => u.name))].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
    fogNameCache = { key, re: names.length ? new RegExp(names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null };
  }
  const re = fogNameCache.re;
  if (!re) return l;
  re.lastIndex = 0;
  if (!re.test(l)) return l;
  re.lastIndex = 0;
  return l.replace(re, '적 유닛').replace(/\s*\(\d+\/\d+\)/g, '');
}

function renderLog(): void {
  const logEl = $('log');
  const chatOn = !!net || chat.length > 0;
  if (logTab === 'chat' && !chatOn) logTab = 'all';
  const chatBtn = chatOn ? `<button data-logtab="chat" class="${logTab === 'chat' ? 'on' : ''}">💬 채팅${chatUnread && logTab !== 'chat' ? `<b class="unread">${chatUnread}</b>` : ''}</button>` : '';
  ($('chatbar') as HTMLElement).hidden = logTab !== 'chat' || !net;
  if (logTab === 'chat') {
    chatUnread = 0;
    const atB = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 30;
    $('logtabs').innerHTML = LOG_CATS.map(([k, label]) => `<button data-logtab="${k}">${label}</button>`).join('') + chatBtn;
    const me = mySide();
    logEl.innerHTML = chat.map((m) => `<div class="cmsg ${m.from === me ? 'me' : ''}"><span class="cwho ${m.from}">${esc(sideOrWatchKo(m.from))}</span> ${esc(m.text)} <span class="ctime">${new Date(m.at).toTimeString().slice(0, 5)}</span></div>`).join('')
      || `<div class="muted">${net ? '아직 메시지가 없습니다. 아래 칸에 써서 Enter' : '채팅 기록'}</div>`;
    if (atB || logEl.dataset.n !== 'chat') logEl.scrollTop = logEl.scrollHeight;
    logEl.dataset.n = 'chat';
    return;
  }
  const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 30;
  const lines = game.log.slice(-400);
  const base = game.log.length - lines.length;
  const fogVs = replay ? null : viewerSide();
  // 4.9: 상대 진영의 비공개 행동(배치·이동·모드·수송 등)이 남긴 줄 — 요약 한 줄로만
  const hiddenOwner = (i: number): Side | null => { const o = game.logPriv?.[base + i]; return fogVs && o && o !== fogVs ? o : null; };
  // 분류별 개수 (단계 구분선·상대 비공개 줄 제외)
  const counts: Record<string, number> = {};
  lines.forEach((l, i) => { if (!l.startsWith('→') && !hiddenOwner(i)) for (const [k, , re] of LOG_CATS) if (!re || re.test(l)) counts[k] = (counts[k] ?? 0) + 1; });
  $('logtabs').innerHTML = LOG_CATS.map(([k, label]) => `<button data-logtab="${k}" class="${logTab === k ? 'on' : ''}">${label}<b>${counts[k] ?? 0}</b></button>`).join('') + chatBtn;
  const re = LOG_CATS.find(([k]) => k === logTab)?.[2] ?? null;
  // 분류 탭에서는 해당 줄이 있는 단계의 구분선만 남김
  const out: string[] = [];
  let pendingHead: string | null = null;
  let lastHid: { side: Side; cat: string; n: number; at: number } | null = null;
  const hidCat = (l: string) => (/배치/.test(l) ? '배치' : /모드/.test(l) ? '모드 변경' : /철도|해상|페리|상륙정|트럭|DUKW|적재|하역/.test(l) ? '수송' : /정비|재건|기지 이동|귀환|공수 강하 계획/.test(l) ? '항공·재건' : /→/.test(l) ? '이동' : '행동');
  for (const [i, l] of lines.entries()) {
    const ho = l.startsWith('→') ? null : hiddenOwner(i);
    if (ho) {
      if (re && !re.test(l)) continue;
      if (pendingHead) { out.push(pendingHead); pendingHead = null; }
      const cat = hidCat(l);
      if (lastHid && lastHid.side === ho && lastHid.cat === cat) lastHid.n++;
      else { lastHid = { side: ho, cat, n: 1, at: out.length }; out.push(''); }
      out[lastHid.at] = `<div class="lline lhid" title="전장의 안개 (4.9): 상대 진영의 자세한 행동은 비공개">${SIDE_KO[ho]} ${cat}${lastHid.n > 1 ? ` ${lastHid.n}건` : ''} — 비공개</div>`;
      continue;
    }
    lastHid = null; // 공개 줄·단계 구분선이 끼면 요약을 새로
    if (l.startsWith('→')) {
      const sd = /연합 턴/.test(l) ? 'allied' : /추축 턴/.test(l) ? 'axis' : '';
      const head = `<div class="lstep ${sd}">${esc(locText(l.slice(1).trim()))}</div>`;
      pendingHead = head; // 내용이 있는 단계의 구분선만 (마지막 = 지금 단계는 아래에서 남김)
      continue;
    }
    if (re && !re.test(l)) continue;
    if (pendingHead) { out.push(pendingHead); pendingHead = null; }
    const sub = /^\s/.test(l);
    const cls = l.includes('✖') ? 'lkill' : /굴림|판정/.test(l) ? 'lroll' : '';
    const shown = fogLogLine(l.trim(), fogVs);
    out.push(`<div class="lline ${cls} ${sub ? 'lsub' : ''}" title="${esc(shown)}">${rich(shown)}</div>`);
  }
  if (pendingHead && !re) out.push(pendingHead);
  logEl.innerHTML = out.join('') || '<div class="muted">이 분류의 기록이 아직 없습니다</div>';
  if (atBottom || !logEl.dataset.n) logEl.scrollTop = logEl.scrollHeight;
  logEl.dataset.n = String(game.log.length);
}

/** 규칙 번호 툴팁 아이콘 */
function ruleTip(refs: string[]): string {
  const t = refs.map((r) => ruleTitle(r.replace(/^규칙서 /, ''), ctx?.rules.ruleNames)).join('\n');
  return `<i class="rtip" tabindex="0" title="${esc(t)}" data-tip="${esc(t)}">i</i>`;
}

function btn(label: string, data: string, title = ''): string {
  return `<button data-act="${esc(data)}" title="${esc(title)}">${esc(label)}</button>`;
}

/** 단계별 행동 패널 */
/** 지금 보이는 스택 초과 헥스 (4.8a) — 증원 페이즈는 검사 안 함, 안개면 내 진영만 */
function overList(): Array<{ hex: HexId; side: Side; re: number }> {
  if (!game || game.setupPhase || step().id === 'reinforcement') return [];
  const vs = viewerSide();
  return overstacked(game).filter((o) => !vs || o.side === vs);
}

function renderActions(): void {
  const st = step();
  const side = acting();
  const ph = phasingSide(game.pos);
  const parts: string[] = [];
  const ov = overList();
  if (ov.length) parts.push(`<div class="bad">⚠ 스택 초과 (4.8a, 10 RE): ${ov.map((o) => `${hexLink(o.hex)} ${SIDE_KO[o.side]} ${+o.re.toFixed(2)} RE`).join(' · ')} ${ctx.rules.stackingEnforced ? ' — 다음 단계로 가기 전에 그 헥스를 눌러 유닛을 골라 제거하거나 옮기세요 (유닛 칸의 「제거」). 넘은 채로는 다음 단계로 가지 않음' : ' — 단계·페이즈가 끝날 때 10 RE를 넘으면 소유자가 유닛을 골라 제거 (유닛 칸의 「제거」). 이동 중에는 잠시 넘어도 됨'}</div>`);
  { const aq = altQueueHtml(); if (aq) parts.push(aq); }
  if (pick) parts.push(`<div class="pick">▶ ${esc(pick.label)} — 초록 헥스를 클릭 (다른 곳 클릭 = 취소)</div>`
    + (pick.notes?.size ? `<div class="bad">${[...pick.notes].map(([h, t]) => `${hexLink(h)} ${esc(t)}`).join(' · ')}</div>` : ''));
  // 타이틀의 순서 안내 (TitleTodo.steps): 맨 위에 번호 목록
  for (const td of ctx.rules.titleTodos?.(game, ctx) ?? []) if (td.steps && !(td.side && (net ? mySide() !== td.side : !!viewerSide() && viewerSide() !== td.side))) { const ni = td.steps.findIndex((x) => x.state === 'now'); const nw = ni >= 0 ? td.steps[ni]! : null;
    // 순서 목록은 접어 두고 지금 줄만 (눌러 펼침)
    parts.push(`<details class="roadmap"><summary><span class="muted">${esc(td.text)}${nw ? ` · ${ni + 1}/${td.steps.length}` : ''} ▸</span>${nw ? ` <span class="rmn">${esc(nw.text)}</span>` : ''}</summary><ol>${td.steps.map((x) => `<li class="${x.state}">${esc(x.text)}${x.opt ? ' <span class="muted">(선택)</span>' : ''}${x.state === 'done' ? ' ✓' : ''}</li>`).join('')}</ol>${td.note ? `<div class="muted">${esc(td.note)}</div>` : ''}</details>`); }
  const sn = spNeed();
  if (sn) {
    const have = sn.direct + sn.viaHq;
    parts.push(`<div class="${have >= sn.need ? 'muted' : 'warnln'}">${esc(sn.what)}: 필요 ${fmtTokens(sn.need)} · 쓸 수 있는 SP 직접 ${fmtTokens(sn.direct)}, 사령부 경유 ${fmtTokens(sn.viaHq)}${have < sn.need ? ' — 모자람' : ''}</div>`
      + `<div class="muted">지도의 초록 고리 = 직접 보급, 노랑 고리 = 사령부 경유(점선 = 거쳐 가는 사령부). 고리 안 SP를 클릭하면 ★ 그 저장소부터 씀 (다시 클릭 = 해제)</div>`);
  }
  const ssd = game.setupPhase && game.setupPhase.idx < game.setupPhase.order.length ? setupSide(game) : null;
  const pend = setupPending(game).filter((a) => !ssd || game.setupGroups?.[a.setup!]?.side === ssd);
  // 게임 전 배치는 진행 탭의 배치 창(#setupwin)에서 — 여기는 가리키는 한 줄만
  if (ssd) parts.push(`<div class="pick">▶ 게임 전 배치 — ${SIDE_KO[ssd]} 차례: 배치 창에서 놓고 '배치 완료'${setupFold ? ` ${btn('배치 창 펼치기', 'setupfold')}` : ''}</div>`);
  { const sp = supplyPlaceHtml(); if (sp) parts.push(sp); } // 13.6 받은 보급 놓기
  // 활성 추축 항공 정하기는 배치 창에서 (카운터를 눌러 활성·비활성) — 여기는 가리키는 한 줄
  if (game.airActivation && !game.airActivation.done) parts.push(`<div class="pick">▶ 활성 추축 항공 유닛 정하기 (시나리오 특별 규칙): 배치 창에서 카운터를 눌러 활성·비활성, 다 정하면 '확정'${setupFold ? ` ${btn('배치 창 펼치기', 'setupfold')}` : ''}</div>`);
  // 타이틀 전용 할 일 (GameRules.titleTodos — 예: Sicily II 3.3d 공수 BG 교환)
  // 4.9a: 한 진영 전용 할 일은 안개를 켜면(또는 온라인에서) 상대에게 내용 없이 '결정 대기'만 — 안내 글에 상대 유닛·박스 내용이 들어 있음
  const todoHidden = (side?: Side) => !!side && (net ? mySide() !== side : !!viewerSide() && viewerSide() !== side);
  (ctx.rules.titleTodos?.(game, ctx) ?? []).forEach((td, i) => td.steps ? undefined : todoHidden(td.side) ? parts.push(`<div class="muted">${SIDE_KO[td.side!]} 플레이어의 결정을 기다리는 중 (내용은 비공개, 4.9a)</div>`) : parts.push(`<div class="pick">${esc(td.text)}</div>`
    + (td.side && (net ? mySide() !== td.side : fogMode === 'curtain' && viewerSide() !== td.side) ? `<div class="muted">${SIDE_KO[td.side]} 플레이어의 결정을 기다리는 중</div>` : (td.buttons.some((b) => b.aircraft) ? `<div class="aircards">${td.buttons.filter((b) => b.aircraft).map((b) => interceptCard(b.aircraft!, `ttodo:${i}:${td.buttons.indexOf(b)}`, td.intercept?.target)).join('')}</div>` : '')
      + `<div class="btns">${td.buttons.map((b, j) => (b.aircraft ? '' : btn(b.label, `ttodo:${i}:${j}`, b.title ?? ''))).join('')}</div>`
    + (td.more ? `<details class="pendlist"><summary class="muted">${esc(td.more.label)}</summary><div class="btns">${td.more.buttons.map((b, j) => btn(b.label, `ttodo:${i}:m${j}`, b.title ?? '')).join('')}</div></details>` : '')
    + (td.note ? `<details class="todonote"><summary class="muted">설명</summary><div class="muted">${esc(td.note)}</div></details>` : ''))));
  if (st.id === 'firstPlayer') {
    const r = game.firstPlayerRolls, fp = game.pos.firstPlayer;
    if (!r) parts.push(`<div>첫 플레이어: <b>${SIDE_KO[fp]}</b> — 이번 턴은 정해져 있음 (시나리오·타이틀 규칙)</div><div class="muted">'다음 단계 ▶'</div>`);
    else {
      const win: Side = r.axis > r.allied ? 'axis' : 'allied';
      parts.push(`<div>첫 플레이어 굴림 (2.3): 추축 ${r.axis} · ${SIDE_KO.allied} ${r.allied} → <b>${SIDE_KO[win]}</b> 승</div>`
        + (net && mySide() !== win
          ? `<div class="muted">${SIDE_KO[win]} 플레이어가 먼저·나중을 고르는 중 — 지금 ${SIDE_KO[fp]} 먼저</div>`
          : `<div class="pick">▶ ${SIDE_KO[win]}: 먼저 할지 나중에 할지 고르기 — 지금 ${SIDE_KO[fp]} 먼저</div><div class="btns">${btn(`${SIDE_KO[win]} 먼저`, `first:${win}`)}${btn(`${SIDE_KO[otherSide(win)]} 먼저`, `first:${otherSide(win)}`)}</div>`));
    }
  }
  if (st.id === 'refit' && side) {
    const bases = new Map<string, Aircraft[]>();
    for (const a of game.aircraft) if (a.side === side && !a.dead && !a.active && a.base && a.arrivesTurn === undefined) (bases.get(a.base) ?? bases.set(a.base, []).get(a.base)!).push(a);
    if (!bases.size) parts.push('<div class="muted">정비할 비활성 항공기 없음</div>');
    for (const [b, list] of bases) {
      // 18.2b: 항모 탑재기 — 항모 이름, 정비 한도(전부, 손상 2기), 보급 없음
      const cvs = [...new Set(list.map((a) => cvOf(a)).filter(Boolean))].map((id) => game.ships.find((x) => x.id === id)!).filter(Boolean);
      const cvLim = (cv: GameState['ships'][number]) => ctx.rules.carrierRefitLimit?.(cv) ?? (cv.damaged ? 2 : Infinity);
      // 기지 이름(지도면 지명 + 헥스 링크)과 그 기지의 비활성기를 카운터 그림으로 — 이름만 늘어놓으면 무슨 유닛이 어디 있는지 알 수 없음
      const nm = isOffMap(b) ? '' : map.hex(b)?.features.names?.[0];
      const label = cvs.length ? `항모 ${cvs.map((cv) => `${esc(cv.name)}${cvLim(cv) !== Infinity ? ` (${cv.damaged ? '손상 — ' : ''}정비 ${cvLim(cv)}기까지)` : ''}`).join(', ')} · ${hexLink(b)}` : isOffMap(b) ? esc(placeName(b)) : `${nm ? `${esc(nm)} ` : ''}${hexLink(b)}`;
      // 이번 페이즈에 이 기지에서 더 정비할 수 있는 수 / 고른 수 — 그림을 누를 때마다 넣고 빼기
      const lim = cvs.length ? null : refitRoom(b, side);
      const k = list.filter((a) => selAir.has(a.id)).length;
      const thumbs = list.map((a) => `<img src="${esc(counterUrl(a.images?.[a.stepsLost ? 1 : 0] ?? ''))}" class="inact${selAir.has(a.id) ? ' sel' : ''}" data-act="refitpick:${a.id}" title="${esc(`${a.name} (비활성) — 누르면 정비할 것으로 넣고 빼기`)}">`).join('');
      const cnt = lim ? ` <span class="chip ${k ? 'ok' : ''}" title="${esc(lim.why)}">${k}/${lim.n}${lim.n === Infinity ? '' : '기'}</span>` : '';
      const label2 = k ? `고른 ${k}기 정비` : lim && lim.n < list.length ? `앞에서 ${lim.n}기 정비` : '정비';
      parts.push(`<div class="sgrp refitb"><div class="sgl"><b>${label}</b> · 비활성 ${list.length}기${cnt} ${lim && lim.n <= 0 ? `<span class="muted">${esc(lim.why)}</span>` : btn(label2, `refit:${b}`, cvs.length ? '18.2b: 항모는 실린 기체 전부(손상이면 2기), 보급 없음' : '')}</div><div class="strip">${thumbs}</div></div>`);
      // 15.1B: 지도 위 기지의 정비 1T — 추천 저장소를 보여 주고, 바꾸려면 보급원 표
      if (!cvs.length && !isOffMap(b) && !ctx.rules.freeRefit?.(game, ctx, side, b, list)) {
        const acc = accessibleDumps(game, ctx, side, b, null);
        const rows = new Map<string, SupRow>();
        for (const a of acc) {
          const r = rows.get(a.dump.id) ?? rows.set(a.dump.id, { id: a.dump.id, hex: dumpHex(game, a.dump) ?? '?', tokens: a.dump.unlimited ? 999 : a.dump.tokens, direct: false, via: [] }).get(a.dump.id)!;
          if (!a.via) r.direct = true; else { const hx = U(a.via)?.hex; if (hx && !r.via.includes(hx)) r.via.push(hx); }
        }
        const ord = payOrder(acc).map((d) => d.id);
        const rec = [...rows.values()].filter((r) => r.tokens >= 1).sort((x, y) => ord.indexOf(x.id) - ord.indexOf(y.id))[0]; // 엔진과 같은 순서 (★ → 작은 저장소)
        if (!rec) parts.push('<div class="bad" style="margin-left:1em">정비 1T를 받을 저장소 없음 (15.1B)</div>');
        else if (refitSupBase === b) parts.push(supplyTable(`R|${b}`, [...rows.values()].sort((x, y) => x.tokens - y.tokens), { [rec.id]: 1 }, 1, true, `정비 보급원 — ${b} (15.1B: 1T)`, [b], side).html);
        else parts.push(`<div class="muted" style="margin-left:1em">보급 1T: ${hexLink(rec.hex)} 저장소 (${rec.direct ? '직접' : `사령부 ${rec.via.join(', ')}`}, 추천) ${btn('보급원 바꾸기', `refitsup:${b}`)}</div>`);
      }
    }
    // 공수 강하 계획 (14.10b·c): 공수 표시 유닛을 고르면 계획, 이미 있는 계획은 지연·취소
    const plans = game.dropPlans.filter((p) => U(p.unitId)?.side === side && p.turn >= game.pos.turn);
    // 14.10a 예외: 글라이더를 끄는 수송기(+Gldr)가 있으면 항공 수송 가능한 전투 유닛(Leg MA 10 이하)도 글라이더 착륙 계획
    const towAvail = game.aircraft.some((a) => a.side === side && !a.dead && a.arrivesTurn === undefined && towsGlider(a));
    const gliderOk = (u: Unit) => towAvail && isCombatUnit(u) && u.faces.move.mobility === 'leg' && u.faces.move.ma <= 10;
    const paraSel = selUnits().filter((u) => u.side === side && (u.para || gliderOk(u)) && !u.dead && !game.dropPlans.some((p) => p.unitId === u.id));
    if (ctx.rules.airDrop?.noPlanning?.includes(side)) parts.push('<div class="muted">공수 강하 계획: 이 게임에서는 이 진영의 계획을 생략합니다 (게임 규칙) — 이동 페이즈에 바로 공수</div>');
    else if (plans.length || paraSel.length || game.units.some((u) => u.side === side && u.para && !u.dead)) {
      parts.push(`<div><b>공수 강하 계획</b> <span class="muted">(14.10b: 2턴 이상 앞서, 전투 유닛 공수는 이동 페이즈에만)</span></div>`
        + plans.map((p) => `<div class="uline">${uThumb(U(p.unitId)!)}<span>→ ${hexLink(p.hex)} · ${turnKo(p.turn)}</span> ${btn('지연', `dplan:${p.unitId}:delay`, '14.10c: 같은 강하를 다음 턴으로')}${btn('취소', `dplan:${p.unitId}:cancel`, '14.10c: 계획이 없어짐 (다시 하려면 처음부터 2턴 앞서)')}</div>`).join('')
        + (paraSel.length ? paraSel.map((u) => `<div class="uline">${uThumb(u)}<span class="muted">${u.hex ? hexLink(u.hex) : ''}${!u.para ? ' · 글라이더' : ''}</span> ${btn('강하 계획', `dplanNew:${u.id}`)}</div>`).join('') : `<div class="muted">공수 표시 유닛${towAvail ? '이나 글라이더로 내릴 전투 유닛(Leg MA 10 이하, 14.10a·e)' : ''}을 고르면 계획을 세울 수 있습니다</div>`));
    }
  }
  if (st.id === 'reinforcement' && ph) {
    const p = game.repls[ph];
    // 증원 박스에서 기다리는 것·앞으로 올 것: 턴별·도착 위치는 증원표에서
    if (game.units.some((u) => u.side === ph && !u.dead && u.arrivesTurn !== undefined)) parts.push(`<div class="btns">${btn('📅 증원표 보기 (턴별·도착 위치)', 'chart:reinf')}</div>`);
    // 받은 것만 (0은 빼고) — 아무것도 없으면 '없음'
    const line = (q: typeof p) => [['Pax', q.pax], ['Eq', q.eq], ['선택(Pax/Eq)', q.choice], ['Air', q.air], ['Air 남은 스텝', q.airStep ?? 0]].filter(([, n]) => n).map(([k, n]) => `${k} <b>${n}</b>`).join(' · ') || '<span class="muted">없음</span>';
    const anyRepl = (q: typeof p) => !!(q.pax || q.eq || q.choice || q.air || q.airStep);
    const counters = ctx.rules.replCounters !== false && ph === acting();
    // 13.5·21.7: 받은 Pax·Eq는 카운터로 놓은 뒤 그 헥스에서 재건에 씀
    const replRow = (q: typeof p, g?: string) => {
      const head = `<div>받은 보충${g ? ` (${esc(g)})` : ''}: ${line(q)}</div>`;
      if (!counters || !(q.pax || q.eq || q.choice)) return head;
      const hexes = replEntryHexes(game, ctx, ph, g);
      if (!hexes.length) return head + `<div class="bad">보충을 놓을 곳 없음 — 이 타이틀의 증원 진입점${ctx.rules.revisedRebuilds ? ` 또는 일반 보급을 받는 아군 사령부${g ? `(${esc(g)})` : ''} (21.7)` : ''}이 없음 (13.5)</div>`;
      const gk = g ? `:${g}` : '';
      return head + `<div class="btns">${q.pax || q.choice ? btn(`Pax 놓기${q.choice && !q.pax ? ' (선택분)' : ''}`, `replput:pax${gk}`, `놓을 수 있는 곳 ${hexes.length}곳 중 고름 (13.5)`) : ''}${q.eq || q.choice ? btn(`Eq 놓기${q.choice && !q.eq ? ' (선택분)' : ''}`, `replput:eq${gk}`, `놓을 수 있는 곳 ${hexes.length}곳 중 고름 (13.5)`) : ''}</div>`;
    };
    if (ctx.rules.replGroupOf) {
      const rows = ctx.rules.replGroups[ph].map((g) => [g, game.replsGroup?.[g] ?? { pax: 0, eq: 0, air: 0, choice: 0 }] as const);
      parts.push(rows.some(([, q]) => anyRepl(q))
        ? rows.filter(([, q]) => anyRepl(q)).map(([g, q]) => replRow(q, g)).join('') + '<div class="muted">보충은 받은 진영의 유닛만 재건 (Sicily II 1.7a)</div>'
        : '<div>받은 보충: <span class="muted">없음</span></div>');
    }
    else parts.push(replRow(p));
    // 쓰지 않은 보충은 이 페이즈가 끝나면 사라지는 타이틀: 남았으면 넘기기 전에 알림
    if (ctx.rules.replsExpireEndOfPhase && ph === acting()) {
      const pools = [p, ...(ctx.rules.replGroupOf ? ctx.rules.replGroups[ph].map((g) => game.replsGroup?.[g]).filter(Boolean) : [])] as (typeof p)[];
      const n = pools.reduce((a, q) => a + q.pax + q.eq + q.choice + q.air, 0);
      if (n) parts.push(`<div class="bad">⚠ 쓰지 않은 보충 ${n}개는 '다음 단계'로 넘기면 사라짐 (저장 불가) — 아래 '재건'으로 먼저 쓰세요${!counters ? ' (보충 카운터 없이 바로 재건)' : ''}</div>`);
    }
    if (counters) parts.push(`<div class="muted">재건 (13.5a): 보충 카운터(Pax·Eq)를 전투 모드 사령부 2헥스 안으로 옮긴 뒤 그 헥스를 고르고 '재건' — 죽은 유닛은 그 헥스에 다시 놓이고, 감소 유닛은 그 헥스에 있어야 함${ctx.rules.replsExpireEndOfPhase ? '. 쓰지 않은 보충은 이 페이즈가 끝나면 사라짐' : ''}</div>`);
    const dead = game.units.filter((u) => u.side === ph && u.dead && !u.noRebuild);
    const reduced = selHex ? unitsAt(selHex).filter((u) => u.side === ph && u.stepsLost > 0) : [];
    const here = counters && selHex ? replCountersAt(game, ph, selHex) : null;
    if (dead.length || reduced.length) parts.push(`<div class="muted">재건 위치 = 선택 헥스 ${selHex ?? '(없음)'}${here ? ` · 이 헥스의 보충 카운터 Pax ${here.pax.length}·Eq ${here.eq.length}` : ''}</div><div class="btns">${[...dead, ...reduced].map((u) => btn(`재건: ${u.name}`, `rebuild:${u.id}`)).join('')}</div>`);
    // 13.9 (1) 부대 통합: 고른 헥스의 같은 카운터 다단계 유닛 — 손실 많은 쪽을 없애고 적은 쪽에 더함
    if (selHex) {
      const list = unitsAt(selHex).filter((u) => u.side === ph);
      const pairs: string[] = [];
      for (const k of list) for (const o of list) {
        if (k === o || consolidateIssue(game, k, o)) continue;
        if (k.stepsLost > o.stepsLost || (k.stepsLost === o.stepsLost && k.id > o.id)) continue; // 손실 적은 쪽을 남김, 쌍마다 한 번
        pairs.push(btn(`통합: ${o.name} → ${k.name}`, `consol:${k.id}:${o.id}`, `13.9: ${o.name}(남은 ${o.steps - o.stepsLost}스텝)을 없애고 ${k.name}(손실 ${k.stepsLost})에 더함. 없앤 유닛은 죽은 유닛 더미로`));
      }
      if (pairs.length) parts.push(`<div class="muted">부대 통합 (13.9): 같은 헥스의 같은 카운터 다단계 유닛 (탄약 부족·고갈·DG 아님)</div><div class="btns">${pairs.join('')}</div>`);
      // 13.9 (2)·(3): 이 헥스 유닛을 다른 편제의 죽은 같은 유닛과 맞바꾸기
      const deadF = game.units.filter((u) => u.side === ph && u.dead && u.formation);
      const swaps: string[] = [];
      for (const l of list) for (const d of deadF) if (!formationSwapIssue(game, l, d)) swaps.push(btn(`편제 교환: ${l.name} → ${d.name}`, `fswap:${l.id}:${d.id}`, `13.9 (${l.formation ? '2' : '3'}): 죽은 유닛 더미의 ${d.name}(${d.formation})이 이 자리·모드·손실을 이어받고, ${l.name}은 죽은 유닛 더미로`));
      if (swaps.length) parts.push(`<div class="muted">편제 교환 (13.9 2·3): 다른 편제의 죽은 같은 카운터와 맞바꿔 망가진 편제를 채움</div><div class="btns">${swaps.join('')}</div>`);
    }
    const deadAir = game.aircraft.filter((a) => a.side === ph && (a.dead || a.stepsLost > 0) && !ctx.rules.airRebuildBlocked?.(game, a));
    // Air 보충은 진영 풀 또는 타이틀의 진영 묶음 풀(예: Sicily II 1.7a 미군·영연방)에 — 어느 쪽이든 남았으면 버튼 (13.5f: Air 1 = 2스텝)
    const airLeft = [p, ...(ctx.rules.replGroupOf ? ctx.rules.replGroups[ph].map((g) => game.replsGroup?.[g]).filter(Boolean) : [])].some((q) => q && (q.air || q.airStep));
    if (deadAir.length && airLeft) parts.push(`<div class="btns">${deadAir.map((a) => btn(`항공 재건: ${a.name}`, `rebuildAir:${a.id}`)).join('')}</div>`);
  }
  const plan = game.supplyPlan;
  if (st.id === 'supply' && plan) {
    // 유닛마다 SP를 낼 저장소 (12.0): 추천(엔진이 자동으로 낼 순서: ★ → 가까운 것 → 작은 것)이 맨 위, 바꾸면 그 저장소부터
    const srcSel = (u: Unit) => {
      const acc = accessibleDumps(game, ctx, plan.side, u.hex!, u);
      const ord = payOrder(acc).map((d) => d.id); // 엔진이 자동으로 낼 순서 그대로
      const ds = [...new Map(acc.map((a) => [a.dump.id, a])).values()].sort((a, b) => ord.indexOf(a.dump.id) - ord.indexOf(b.dump.id));
      if (ds.length < 2) return ds[0] ? `<span class="muted"> · ${esc(dumpHex(game, ds[0].dump) ?? '')} 저장소</span>` : '';
      const cur = plan.src?.[u.id] ?? '';
      return ` <select data-ssrc="${u.id}" title="SP를 먼저 낼 저장소 (12.0)">${ds.map((a, i) => `<option value="${i === 0 ? '' : a.dump.id}" ${(i === 0 ? !cur || cur === a.dump.id : cur === a.dump.id) ? 'selected' : ''}>${esc(dumpHex(game, a.dump) ?? '?')} ${a.dump.unlimited ? '무제한' : fmtTokens(a.dump.tokens)}${a.via ? ' (사령부)' : ''}${i === 0 ? ' — 추천' : ''}</option>`).join('')}</select>`;
    };
    const row = (it: { id: string; cost: string }) => { const u = U(it.id); return `<label class="uhead"><input type="checkbox" data-act="skip:${it.id}" ${plan.skip.includes(it.id) ? '' : 'checked'}> <span class="uname ${u.side}">${esc(u.name)}</span> <span class="muted">${esc(u.hex ?? '')} · ${esc(it.cost)}</span></label>${srcSel(u)}`; };
    // 고를 것이 없으면 '고르세요' 대신 바로 다음 단계 (한 줄에 한 정보 — 체크 규칙 설명은 고를 것이 있을 때만)
    // 21.10b Forage: 보급이 막 끊긴 사령부 — 보급 캐시 하나로 던지기 범위 안 전투 유닛 일반 보급
    if (plan.forageCand?.length) parts.push(`<div><b>🎯 Forage</b> (21.10b, 보급 캐시 ${game.caches?.[plan.side] ?? 0}개 — 보급이 끊긴 첫 턴의 사령부, 던지기 범위 안 전투 유닛 일반 보급)</div>${plan.forageCand.map((id) => { const h = U(id); return `<label class="uhead"><input type="checkbox" data-act="forage:${id}" ${plan.forage?.includes(id) ? 'checked' : ''}> <span class="uname ${h.side}">${esc(h.name)}</span> <span class="muted">${esc(h.hex ?? '')} · 캐시 1개</span></label>`; }).join('')}`);
    if (!plan.refill.length && !plan.feed.length) parts.push(`<div>${SIDE_KO[plan.side]} 보급 페이즈: SP를 쓸 유닛 없음 (탄약 재비축·SP로 일반 보급 대상 없음) — '다음 단계 ▶'를 누르면 일반 보급 확인·손실 판정을 처리합니다</div>`);
    else parts.push(`<div class="pick">▶ ${SIDE_KO[plan.side]} 보급 페이즈: SP를 쓸 유닛을 고르세요 — '다음 단계 ▶'를 누르면 처리</div><div class="muted">일반 보급은 체크를 풀면 SP를 쓰지 않음 · 탄약 재비축은 의무라 체크를 풀면 순서만 뒤로 (12.10e A — SP가 남으면 결국 씀, 모자란 SP는 버려짐 C)</div>`
      + (plan.refill.length ? `<div><b>탄약 재비축</b> (12.10e, 탄약 부족 2T·고갈 4T, 다단계는 RE배)</div>${plan.refill.map(row).join('')}` : '<div class="muted">탄약 재비축할 수 있는 유닛 없음</div>')
      + (plan.feed.length ? `<div><b>SP로 일반 보급</b> (12.6c, 일반 보급 범위 밖 유닛)</div>${plan.feed.map(row).join('')}` : '<div class="muted">SP로 일반 보급할 유닛 없음 — 범위 밖 유닛은 손실 판정 (12.8)</div>'));
  }
  if (st.id === 'supply') parts.push('<div class="muted">처리 순서: 탄약 재비축(12.10e) → 일반 보급 확인(12.6, 안 되면 SP로 일반 보급 12.6c) → 보급 부족 유닛 손실 판정(12.8). 결과는 알림 창과 카운터의 \'보급부족\' 표시. 헤더의 \'보급 범위\'로 범위를 볼 수 있음</div>');
  // 이동 단계: 고른 것이 없으면 무엇을 하는지 먼저 (보급 들여오기 안내 등 다른 줄이 있어도)
  if (canMoveAny() && phasingSide(game.pos) === side && !sel.size && !selAir.size && !selShip.size && !parts.some((x) => x.includes('class="pick"'))) parts.push(`<div class="pick">▶ 움직일 유닛을 고르세요 (갈 수 있는 헥스가 파랗게) — 다 움직였으면 '다음 단계 ▶'</div>`);
  // 보급 들여오기 안내: 이 진영에 보급 박스가 있을 때만 (없는 판 — 예: GBII 7.1 — 에서는 빈 괄호 줄을 숨김). 해상 수송량이 0이면 그 말은 뺌
  if (st.id === 'mv.move' && phasingSide(game.pos) === acting()) {
    const boxes = Object.entries(ctx.rules.supplyBoxes ?? {}).filter(([p, sd]) => sd === acting() && p.startsWith('box:')).map(([p]) => p.slice(4));
    const seaLeft = Math.max(0, seaCapOf(ctx, game, acting()!) * 4 - game.seaCapUsed[acting()!] * 4);
    if (boxes.length) parts.push(`<div class="muted">보급 들여오기: 박스(${esc(boxes.join(', '))})를 클릭 → ${seaLeft > 0 ? `'해상 수송' (남은 수송량 ${fmtTokens(seaLeft)}), 또는 ` : ''}오프맵 기지의 수송기로 항공 수송</div>`);
  }
  // 전투
  if ((st.id === 'cb.combat' || st.id === 'ex.combat') && side && !game.pending) {
    const tg = combatTargets();
    const t = selHex ? tg.get(selHex) : undefined;
    if (t) parts.push(cbFoldKey === `D|${t.hex}` ? attackPanel(t) : `<div><b>목표 ${t.hex}</b> — 전투 창에서 공격할 유닛을 고르세요</div>`);
    else if (selHex && combatUnitsAt(game, selHex, otherSide(side)).length) {
      const adj = game.units.filter((u) => u.side === side && onMap(u) && isCombatUnit(u) && u.hex && hexDistance(u.hex, selHex!) === 1);
      const why = game.attackedHexes.includes(selHex) ? '이번 단계에 이미 공격받은 헥스 (9.1c)' : adj.length ? '인접한 아군이 모두 공격할 수 없음' : '인접한 아군 전투 유닛이 없음';
      parts.push(`<div><b>${selHex}</b>: 공격할 수 없음 — ${why}</div>` + (game.attackedHexes.includes(selHex) ? '' : adj.map((u) => whyRow(u, attackerIssue(game, ctx, u, selHex!) ?? '')).join('')));
    }
    // 9.0·9.14: 적 전투 유닛이 없는 헥스는 공격 대상이 아님 — 적 비전투 유닛·시설만 있으면 이동해 들어가는 특수 전투(9.14) 안내
    else if (selHex && map.isLand(selHex) && !coreOn(game, '21.8') && game.units.some((u) => u.side === side && onMap(u) && isCombatUnit(u) && u.hex && hexDistance(u.hex, selHex!) === 1)) {
      const nc = enemyNonCombatAt(game, map, selHex, side);
      parts.push(`<div><b>${selHex}</b>: 공격할 수 없음 — 적 전투 유닛이 없는 헥스 (9.0)</div>`
        + `<div class="muted">${nc ? '적 비전투 유닛·저장소·시설이 있음: 이동·전진으로 들어가면 특수 전투로 노획하거나 쫓아냄 (9.14).' : '빈 헥스: 이동이나 전투 후 전진으로 들어가면 됨. 적 비전투 유닛·시설이 있는 헥스는 들어갈 때 특수 전투 (9.14).'}</div>`);
    }
    // 21.8 Attacking Empties (선택 규칙): 적 전투 유닛이 없는 인접 헥스를 고르면 빈 헥스 공격 버튼
    if (!t && selHex && coreOn(game, '21.8') && map.isLand(selHex) && !combatUnitsAt(game, selHex, otherSide(side)).length && !game.attackedHexes.includes(selHex)) {
      const ex = st.id === 'ex.combat';
      const adj = game.units.filter((u) => u.side === side && onMap(u) && u.hex && hexDistance(u.hex, selHex!) === 1 && canAttack(u) && !u.attacked && (!ex || u.released || u.mode === 'exploit'));
      const picked = selUnits().filter((u) => adj.includes(u));
      const use = picked.length ? picked : adj;
      if (use.length) {
        const cost = use.filter((u) => u.droppedTurn !== game.pos.turn).reduce((a, u) => a + Math.max(1, stepsLeft(u)), 0);
        parts.push(`<div><b>${selHex}</b>: 적 전투 유닛 없음 — 빈 헥스 공격 (21.8)</div><div class="strip">${use.map(uThumb).join('')}</div><div class="muted">${picked.length ? '' : ' (인접한 공격 가능 유닛 전부 — 일부만 하려면 유닛을 골라 체크)'} · 공격 보급 ${fmtTokens(cost)} (스텝당 1T${cost < use.reduce((a, u) => a + Math.max(1, stepsLeft(u)), 0) ? ', 이번 턴 공수 강하 유닛은 없음 21.8c' : ''}) · 굴림·돌파 없이 그 헥스로 전진</div><div class="btns">${btn(`빈 헥스 공격 → ${selHex}`, `atkEmpty:${use.map((u) => u.id).join(',')}`)}</div>`);
      }
    }
    if (!t && !tg.size) parts.push(`<div class="muted">공격할 수 있는 적 헥스 없음${game.attackedHexes.length ? ` (이번 단계에 공격받은 헥스 ${game.attackedHexes.length}곳은 회색, 9.1c)` : ''} — '다음 단계 ▶'</div>`);
    else if (!t) parts.push(`<div class="pick">▶ 빨간 테두리 = 공격할 수 있는 적 헥스 ${tg.size}곳. 클릭하면 공격할 수 있는 유닛이 모두 골라지고, 빼고 싶은 유닛은 체크를 풀면 됩니다${game.attackedHexes.length ? ` · 회색 = 이번 단계에 공격받은 헥스 ${game.attackedHexes.length}곳 (9.1c)` : ''}</div>`);
  }
  // 포격
  if (st.id.endsWith('barrage') && side) {
    const bts = barrageTargets();
    const bt = selHex && !selAir.size ? bts.get(selHex) : undefined;
    if (bt) parts.push(`<div><b>포격 목표 ${bt.hex}</b> — 가운데 포격 창의 ① 준비에서 쏠 포병·보급원을 정하세요</div><div class="btns">${btn('목표 취소', 'atkcancel')}</div>`);
    else if (!selAir.size) {
      if (selHex && combatUnitsAt(game, selHex, otherSide(side)).length) {
        const why = game.barragedHexes.includes(selHex) ? '이번 페이즈에 이미 포격받은 헥스 (10.0e A)' : '사거리 안에 쏠 수 있는 포병·함선 없음';
        const near = game.units.filter((u) => u.side === side && onMap(u) && (face(u).barrage ?? 0) > 0 && hexDistance(u.hex!, selHex!) <= (u.range ?? 0) + 2);
        parts.push(`<div><b>${selHex}</b>: 포격할 수 없음 — ${why}</div>` + near.map((u) => whyRow(u, artilleryIssue(game, u, selHex!, ctx.rules) ?? '')).join(''));
      }
      if (!bts.size) parts.push(`<div class="muted">포병·함포로 쏠 수 있는 적 헥스 없음${game.barragedHexes.length ? ' (이미 포격받은 헥스 제외, 10.0e A)' : ''} — 항공 임무는 항공기를 먼저 고르세요. 할 것이 없으면 '다음 단계 ▶'</div>`);
      else parts.push(`<div class="pick">▶ 빨간 테두리 = 포병·함포로 쏠 수 있는 적 헥스 ${bts.size}곳. 클릭하면 사거리 안 포병·함선이 모두 골라집니다${game.barragedHexes.length ? ` · 회색 = 이번 페이즈에 포격받은 헥스 (10.0e A)` : ''}. 항공 임무는 항공기를 먼저 고르세요</div>`);
    }
  }
  // 항공 임무
  if (selAir.size && side && !game.setupPhase) { // 게임 전 배치 중 고른 항공기는 놓을 기지를 고르는 것 — 임무 버튼은 띄우지 않음
    const opts: Array<[MissionType, string]> = st.id.endsWith('barrage')
      ? [['barrage', '포격/폭격'], ['facility', '시설 포격/폭격'], ['trainbusting', '항공 저지'], ['antiship', '대함 포격/폭격']]
      : [['sweep', '전투기 초계'], ['hipshoot', '힙 샷'], ['transport', '항공 수송'], ['drop', '공수 강하'], ['transfer', '기지 이동']];
    if (selAir.size === 2) {
      const [a, b] = [...selAir].map((id) => game.aircraft.find((x) => x.id === id)!);
      if (a && b && !consolidateAirIssue(a, b)) parts.push(`<div class="btns">${btn(`항공기 통합: ${a.name} + ${b.name} → 완편 1기`, `consolAir:${a.id}:${b.id}`, '13.9 (4): 같은 종류·수치·상태의 감소한 항공기 둘이 같은 기지에 있으면 어느 페이즈든 완편 하나로 (다른 하나는 죽은 유닛 더미로)')}</div>`);
    }
    // 날씨(14.1f)·타이틀 제한(예: Case Blue 3.4b)으로 안 되는 임무는 버튼을 미리 끄고 이유를 보여 줌
    const tgt0 = null; // 목표는 임무를 고른 뒤 지도에서
    const whys = new Map<string, string>();
    const airBtns = opts.map(([k, l]) => {
      const why = missionPrecheck(game, ctx, k, [...selAir], tgt0);
      if (!why) return btn(l, `air:${k}`);
      whys.set(why, [whys.get(why), l].filter(Boolean).join('·'));
      return `<button disabled title="${esc(why)}">${esc(l)}</button>`;
    }).join('');
    const airWhy = [...whys].map(([w, ls]) => `<div class="muted">${esc(ls)}: ${esc(w)}</div>`).join('');
    parts.push(`<div>항공 임무 (${selAir.size}기) — 임무를 고르면 지도에 갈 수 있는 목표가 강조되고, 그중 하나를 누르면 됩니다</div><div class="btns">${airBtns}</div>${airWhy}`);
    // 14.9 항공 수송·공수: 수송 용량과 지금 실을 짐 (기지의 유닛을 Ctrl+클릭으로 더하고 뺌 — 항공기 선택은 그대로)
    const planes = [...selAir].map((id) => game.aircraft.find((x) => x.id === id)!).filter(Boolean);
    if (!st.id.endsWith('barrage') && planes.some(isTransportPlane)) {
      const base = planes[0]!.base;
      const cargo = selUnits().filter((u) => base && (u.hex === base || u.hex === ctx.rules.airBaseBox?.[base]));
      const cap = transportCapT(planes, { type: 'transport' } as Parameters<typeof transportCapT>[1]);
      const load = cargoLoadT(game, { type: 'transport', cargoUnitIds: cargo.map((u) => u.id), cargoTokens: 0 } as Parameters<typeof cargoLoadT>[1]);
      parts.push(`<div class="supbox"><div class="suph"><b>✈ 수송 (14.9)</b> — 용량 <b>${fmtTokens(cap)}</b>${load ? ` · 유닛 <b class="${load > cap ? 'bad' : ''}">${fmtTokens(load)}</b>` : ''}</div>`
        + (cargo.length ? cargo.map((u) => `<div class="sprow on">${thumb(faceImage(u), '')} ${esc(u.name)} <span class="muted">${fmtTokens(transportEquivalent(u) * 4)}</span></div>`).join('') : `<div class="muted">실을 유닛 없음 — 기지 ${base ? (base.startsWith('off:') ? esc(base.slice(4)) : hexLink(base)) : ''}의 유닛을 Ctrl+클릭(휴대폰은 펼친 칸)으로 더하세요</div>`)
        + `<div class="afnote">보급(SP)은 목표를 고른 뒤 정합니다. 반 거리 임무면 용량 2배 (14.9e C)</div></div>`);
    }
  }
  // 함선 선택
  if (selShip.size === 1) {
    const sh = game.ships.find((x) => x.id === [...selShip][0])!;
    if (sh.dukwUnitId) parts.push(`<div class="muted">상륙정으로 움직이는 DUKW (18.4e) · 바다 이동 ${+(8 - sh.mpSpent).toFixed(2)}헥스 남음 · 용량 ${sh.capacity ?? 1}${sh.cargoTokens ? ` · 보급 ${fmtTokens(sh.cargoTokens)}` : ''}${sh.cargoUnits?.length ? ` · 유닛 ${sh.cargoUnits.map((id) => esc(U(id)?.name ?? id)).join(', ')}` : ''}</div><div class="btns">${btn('뭍으로 — 수송 포인트로 (선택 헥스, ALT)', 'dukwland', '18.4e A: 해안 육지 헥스에서 ALT 굴림. 실패·혼합이면 DUKW와 실린 보급을 잃음. 성공이면 남은 이동 x3로 계속. 실린 유닛이 있으면 먼저 상륙')}${btn('선택 헥스 유닛 적재 (항구)', 'lcload', '18.4c·18.4e B: 항구에서, 이동 모드·Leg MA 10 이하 전투 유닛과 SP')}${sh.cargoUnits?.length ? btn('상륙 대기 (선택 헥스 — ALT는 이동이 끝난 뒤)', 'land', '18.5f: 짐을 그 해안에 상륙 대기로 — 상륙정 이동이 모두 끝나면 진행 탭의 ALT 굴리기로 헥스마다 굴림') : ''}</div>`);
    else if (sh.kind === 'landingCraft' && !sh.portDeployed) parts.push(lcInfo(sh) + `<div class="btns">${btn('선택 헥스 유닛 적재', 'lcload')}${btn('상륙 대기 (선택 헥스 — ALT는 이동이 끝난 뒤)', 'land', '18.5f: 짐을 그 해안에 상륙 대기로 — 상륙정 이동이 모두 끝나면 진행 탭의 ALT 굴리기로 헥스마다 굴림')}${(sh.cargoUnits?.length || sh.cargoTokens) ? btn('항구 하역 (선택 헥스, ALT 없음)', 'portunload', '18.5g: 아군 항구의 남은 용량으로 짐을 내림 — 수송 포인트·SP도 (18.5e). 내린 유닛은 이 페이즈에 더 움직이지 않음') : ''}${/LST/.test(sh.name) && sh.hex && map.isLand(sh.hex) ? btn('LST 항구로 전환 (ALT)', `lstport:${sh.id}`, '18.4f: 1 SP 항구 = 보급원. 실린 짐도 같은 굴림으로 내림') : ''}</div>`);
    if (sh.portDeployed && sh.hex) parts.push(`<div class="muted">LST 항구 (1 SP, 18.4f D) · 보급원: ${portSourceWhy(sh.hex, sh.side, true)}</div>`);
    // 해안 강습 (18.6): 전투 단계, 실린 유닛이 있고, 같은·인접 해안 헥스에 적 전투 유닛
    if (st.id === 'cb.combat' && sh.kind === 'landingCraft' && !sh.portDeployed && sh.hex && sh.side === side && sh.cargoUnits?.length) {
      const cleared = (h: HexId) => !!game.barrageClearedHexes?.includes(h) && !combatUnitsAt(game, h, otherSide(side)).length; // 18.6a H
      const tg = [sh.hex, ...map.neighbors(sh.hex)].filter((h) => map.isLand(h) && map.hex(h)?.coastal && (combatUnitsAt(game, h, otherSide(side)).length || cleared(h)) && !game.attackedHexes.includes(h));
      const re = sh.cargoUnits.map(U).reduce((a, u) => a + Math.min(3, u.re ?? 1), 0);
      parts.push(tg.length
        ? `<div>해안 강습 (18.6): 실린 유닛 ${sh.cargoUnits.length} (${re} RE, 3 RE 이하·전투 모드) · 전투 보급은 상륙정 SP에서만 · 공격측 옵션은 모두 손실 · 몰아내지 못하면 유닛·상륙정 전멸</div><div class="btns">${tg.map((h) => cleared(h) ? btn(`해안 강습 → ${h} (포격으로 방어 유닛 없음: ALT)`, `beachalt:${sh.id}:${h}`, '18.6a H: 상륙 후 이동 없음') : btn(`해안 강습 → ${h}`, `beach:${sh.id}:${h}`)).join('')}</div>`
        : '<div class="muted">해안 강습: 같은·인접 해안 헥스에 적 전투 유닛이 없음</div>');
    }
    if (st.groundMove) parts.push('<div class="muted">함선 이동: 바다 헥스 클릭</div>');
  }
  if (st.id === 'cleanup') parts.push('<div class="muted">정리 페이즈 자동 처리됨</div>');
  if (!parts.length) {
    // 할 일이 따로 없을 때: 무엇을 하면 되는지 먼저 한 줄, 조작법은 접어서 한 줄에 하나씩
    const mv = canMoveAny();
    // 전투·공중전·손실 고르기 등 진행 중인 절차가 있으면 '할 일 없음'이 아니라 그 창에서
    const busy = (game.pending && game.pending.stage !== 'done') ? '전투' : game.airCombat ? '공중전' : (game.pendingLoss || game.pendingDisplace) ? '손실·이탈 고르기' : game.pendingReturn ? '귀환 기지 고르기' : game.pendingIntercept ? '요격 고르기' : '';
    const head = busy ? `▶ ${busy} 진행 중 — 진행 탭에서 결정하세요`
      : mv
      ? `▶ 움직일 유닛을 고르세요 (갈 수 있는 헥스가 파랗게) — 다 움직였으면 '다음 단계 ▶'`
      : st.groundMove ? `이 단계에 움직일 수 있는 유닛이 없습니다 — '다음 단계 ▶'` : `이 단계에서 할 일이 없습니다 — '다음 단계 ▶'`;
    const keys = ['카운터 클릭 = 선택', 'Ctrl+클릭 = 추가/빼기', 'Shift+클릭 = 스택(박스) 전체', '더블클릭 = 스택 펼치기', '파란 헥스 클릭(또는 오른쪽 클릭) = 이동', '오른쪽 클릭 = 모드', 'Esc = 선택 해제'];
    parts.push(`<div class="${mv || busy ? 'pick' : 'muted'}">${head}</div><details class="todonote"><summary class="muted">조작법</summary><ul class="howto">${keys.map((k) => `<li>${k}</li>`).join('')}</ul></details>`);
  }
  $('actions').innerHTML = parts.join('');
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const CAT_KO: Record<string, string> = { open: '개방', close: '경장해', vclose: '중장해', xclose: '대장해' };

/** 목표 헥스를 고른 뒤의 공격 패널: 출발 헥스별 유닛 체크, AR 유닛, 승산·보급 미리보기 */
function attackPanel(t: AttackTarget): string {
  const chosen = t.eligible.filter((u) => sel.has(u.id));
  const ar = arPool(chosen).find((u) => u.id === atkAr) ?? [...arPool(chosen)].sort((a, b) => effectiveAR(b) - effectiveAR(a))[0];
  const byHex = new Map<HexId, Unit[]>();
  for (const u of t.eligible) (byHex.get(u.hex!) ?? byHex.set(u.hex!, []).get(u.hex!)!).push(u);
  const fogged = !!viewerSide();
  const top = visibleTop(combatUnitsAt(game, t.hex, otherSide(t.eligible[0]!.side))); // 4.9a: 맨 위 유닛은 늘 보임
  const rows = [...byHex].map(([h, list]) => `<div class="muted">${h}에서</div>` + list.map((u) => {
    const f = face(u);
    return `<div class="uhead atkrow"><label><input type="checkbox" data-sel="${u.id}" ${sel.has(u.id) ? 'checked' : ''}> ${thumb(faceImage(u))} <span class="uname ${u.side}">${esc(u.name)}</span></label> <span class="muted">공격 ${f.strength} · AR ${effectiveAR(u)} · ${stepsLeft(u)}스텝${u.internal !== 'ok' ? ` · ${u.internal === 'low' ? '탄약 부족' : '탄약 고갈'}` : ''}</span>`
      + (sel.has(u.id) ? ` <label class="arpick" title="AR 유닛 (9.6): 이 유닛의 AR로 기습·판정 DRM을 정하고, 첫 스텝 손실을 이 유닛이 입음 (9.11c)"><input type="radio" name="atkar" data-atkar="${u.id}" ${u === ar ? 'checked' : ''}> AR</label>` : '')
      + '</div>';
  }).join('')).join('');
  const blocked = t.blocked.length ? `<details><summary class="muted">인접했지만 공격할 수 없는 유닛 ${t.blocked.length}</summary>${t.blocked.map((b) => whyRow(b.unit, b.why)).join('')}</details>` : '';
  let pv = '';
  if (chosen.length) {
    try {
      const p = previewAttack(game, ctx, chosen.map((u) => u.id), t.hex);
      const need = attackSupplyNeed(game, ctx, chosen);
      const sup = `공격 보급 ${fmtTokens(need.tokens)} (스텝당 1T, 12.4)${need.internal.length ? ` · 보급이 모자라 내부 비축 사용: ${esc(need.internal.join(', '))}` : ''}${exploitNote(chosen)}`;
      // 4.9b: 방어측 전투력·AR·승산은 판정 때만 (최종 합) — 선언 때는 내 쪽 표시 전투력과 공개 정보(지형·진지·보이는 맨 위 유닛)만
      const raw = chosen.reduce((x, u) => x + face(u).strength, 0);
      pv = `<div>공격 유닛 표시 전투력 합 <b>${raw}</b> · 방어 헥스 지형 ${CAT_KO[p.cat]}${p.hedgehog ? ` · 진지 ${p.hedgehog}` : ''}${top ? ` · 보이는 방어 유닛 ${esc(top.name)}` : ''}</div><div class="muted">지형·대전차 효과를 넣은 최종 전투력과 방어측 전투력·AR·승산은 판정 때 공개 (4.9b)</div><div>${sup}</div><div class="btns">${btn('전투 결과표 열기', `chart:crt:${raw}::${p.cat}::${p.hedgehog}`, '방어 전투력은 알 수 없음')}</div>`;
    } catch (e) { pv = `<div class="bad">${esc((e as Error).message)}</div>`; }
  }
  return `<div><b>목표 ${t.hex}</b> — 공격할 유닛 (출발 헥스 ${byHex.size}곳)</div>${rows}${blocked}${pv}`
    + `<div class="btns">${chosen.length ? btn(`${t.hex} 공격 (${chosen.length}유닛)`, 'attack', '공격 보급을 낸 뒤 방어측이 보급을 낼지 정합니다 (9.5)') : ''}${chosen.length < t.eligible.length ? btn('전부 선택', 'atkall') : ''}${btn('목표 취소', 'atkcancel')}</div>`;
}

/** 포격 목표를 고른 뒤의 패널: 사거리 안 포병·함선 체크, 포격력·비용·관측자 */
function barragePanel(t: BarrageTarget, side: Side): string {
  const arts = t.arts.filter((u) => sel.has(u.id)), ships = t.ships.filter((x) => selShip.has(x.id));
  const fo = (n?: string) => ctx.rules.factionOf?.(n) ?? '';
  const mixA = new Set(arts.map((u) => fo(u.nationality))).size > 1, mixS = new Set(ships.map((x) => fo(x.nationality))).size > 1;
  const FKO: Record<string, string> = { American: '미군', Commonwealth: '영연방', German: '독일', Italian: '이탈리아' };
  const fl = (n?: string) => ` [${FKO[fo(n)] ?? fo(n)}]`;
  const row = (checked: boolean, data: string, img: string | null | undefined, name: string, info: string) =>
    `<div class="uhead atkrow"><label><input type="checkbox" ${data} ${checked ? 'checked' : ''}> ${thumb(img)} <span class="uname ${side}">${esc(name)}</span></label> <span class="muted">${esc(info)}</span></div>`;
  const aRows = t.arts.map((u) => row(sel.has(u.id), `data-sel="${u.id}"`, faceImage(u), u.name + (ctx.rules.factionOf ? fl(u.nationality) : ''), `포격 ${face(u).barrage}${u.mode === 'dg' ? ' (DG ½)' : ''} · 사거리 ${u.range} · 거리 ${hexDistance(u.hex!, t.hex)}`)).join('');
  const sRows = t.ships.map((x) => row(selShip.has(x.id), `data-selship="${x.id}"`, x.images?.[x.damaged ? 1 : 0], x.name + (ctx.rules.factionOf ? fl(x.nationality) : ''), `포격 ${x.damaged ? x.barrageDamaged : x.barrage} · 사거리 ${x.range}`)).join('');
  const fixedB = arts.length ? ctx.rules.barrageColumn?.(game, { side, firers: arts, hex: t.hex, target: 'units' }) ?? null : null; // 타이틀의 칸 고정 (예: 도라 1.12h)
  const aStr = fixedB ? fixedB.strength : arts.reduce((a, u) => a + (face(u).barrage ?? 0) / (u.mode === 'dg' ? 2 : 1), 0);
  const sStr = ships.reduce((a, x) => a + (x.damaged ? x.barrageDamaged : x.barrage), 0);
  // 1.8a (Sicily II): 관측자는 쏘는 쪽과 같은 진영 — 고른 포병(없으면 함선)의 진영으로 본다
  const shooter = arts[0]?.nationality ?? ships[0]?.nationality;
  const why = noSpotterReason(game, map, t.hex, side, ctx.rules.factionOf && shooter ? { of: ctx.rules.factionOf, is: ctx.rules.factionOf(shooter) } : undefined);
  const spot = !why;
  const fog = !!viewerSide();
  const top = fog ? visibleTop(combatUnitsAt(game, t.hex, otherSide(side))) : null;
  const enemyShips = game.ships.filter((x) => x.hex === t.hex && x.side !== side && !x.dead);
  // 10.0c: 같은 헥스의 적 항구·항공 기지도 목표로 (시설 포격표 — 열 이동·관측 없음)
  const facs: Array<['units' | 'port' | 'airbase', string]> = [['units', '유닛 (포격표)']];
  if (map.hex(t.hex)?.features.port) facs.push(['port', '항구 (시설 포격표)']);
  { const ab = airbaseAt(game, t.hex); if (ab && ab.side !== side) facs.push(['airbase', '항공 기지 (시설 포격표)']); }
  if (!facs.some((f) => f[0] === brTarget)) brTarget = 'units';
  const tgtRow = facs.length > 1 ? `<div class="btns" style="align-items:center"><span class="muted">목표:</span>${facs.map(([k, l]) => `<button data-act="brtgt:${k}" class="${brTarget === k ? 'primary' : ''}">${l}</button>`).join('')}</div>` : '';
  if (!combatUnitsAt(game, t.hex, otherSide(side)).length) return `<div><b>대함 사격 목표 ${t.hex}</b> · 적 함선만 있음 — 관측자·열 이동 없이 포격력(목표의 방호로 나눔)으로 굴림 (18.3c)</div>`
    + (sRows ? `<div class="muted">함선</div>${sRows}` : '')
    + (ships.length ? `<div>함포 포격력 <b>${sStr}</b> (보급 필요 없음)</div><div class="btns">${enemyShips.map((x) => btn(`대함: ${x.name} ▶`, `brship:${x.id}`, '포격력(방호로 나눔) → 굴림 → 결과 (18.3c)')).join('')}</div>` : '')
    + `<div class="btns">${btn('목표 취소', 'atkcancel')}</div>`;
  return `<div><b>포격 목표 ${t.hex}</b>${top ? ` · 보이는 유닛 ${esc(top.name)}` : ''} · ${brTarget === 'units' ? `관측자 ${spot ? '있음' : `<span class="bad">없음</span> — 열 왼쪽 3 (${esc(why!)})`}` : '시설 포격은 열 이동·관측자 없음 (10.0c)'}</div>${tgtRow}`
    + (aRows ? `<div class="muted">포병 (같은 진영만 한 번에, 1.8a)</div>${aRows}` : '')
    + (arts.length ? (() => {
      // 10.1b 보급원 표: 모두가 직접 닿는 저장소 하나, 또는 사령부 하나를 거친 저장소들. 유닛 포격만 (시설 포격은 비용이 달라 자동)
      // 21.10a Shells: 보급 캐시 마커 하나당 2T (사령부가 모든 포병에게 던질 수 있을 때)
      const have = coreOn(game, '21.10') && brTarget === 'units' ? game.caches?.[side] ?? 0 : 0;
      const shq = have ? hqThrowingTo(game, map, side, arts.map((u) => u.hex!)) : null;
      if (!shq || shellsN > have) shellsN = shq ? Math.min(shellsN, have) : 0;
      if (!shellsN || shellStr === null || shellStr >= aStr || shellStr < 1) shellStr = null;
      const fireStr = shellStr ?? aStr;
      const full = brTarget === 'units' ? barrageCost(fireStr) : facilityCost(fireStr);
      const freeB = brTarget === 'units' ? ctx.rules.freeBarrage?.(game, side, arts, t.hex) ?? null : null; // 타이틀 면제 (예: Sicily II 1.2d The Toe)
      if (freeB) shellsN = 0;
      const cost = freeB ? 0 : Math.max(0, full - 2 * shellsN);
      const shellRow = have && !freeB ? `<div class="btns" style="align-items:center">${shq ? `🎯 보급 캐시 (Shells, 21.10a) ${btn('−', 'shells:-')}<b>${shellsN}</b>${btn('+', 'shells:+')}<span class="muted">가진 ${have}개 · 1개당 2T · ${esc(shq)}가 던짐</span>${shellsN ? `<label class="muted">쏠 포격력 <input type="number" data-shellstr min="1" max="${aStr}" value="${fireStr}" style="width:5em"> / ${aStr} (일부만 가능)</label>` : ''}` : `<span class="muted">🎯 보급 캐시 ${have}개 — 모든 포병에게 보급을 던질 아군 사령부가 없어 못 씀 (21.10a)</span>`}</div>` : '';
      const src = barrageSupplySources(game, ctx, arts);
      const rows = new Map<string, SupRow>();
      for (const d of src.direct) rows.set(d.id, { id: d.id, hex: dumpHex(game, d) ?? '?', tokens: d.unlimited ? 999 : d.tokens, direct: true, via: [] });
      for (const h of src.hqs) for (const d of h.dumps) {
        const r = rows.get(d.id) ?? rows.set(d.id, { id: d.id, hex: dumpHex(game, d) ?? '?', tokens: d.unlimited ? 999 : d.tokens, direct: false, via: [] }).get(d.id)!;
        const hx = U(h.hq)?.hex; if (hx && !r.via.includes(hx)) r.via.push(hx);
      }
      const def = cost > 0 ? defaultBarragePlan(game, ctx, arts, cost) : {};
      const tb0 = supplyTable(`B|${t.hex}|${arts.map((u) => u.id).join(',')}`, [...rows.values()].sort((a, b) => a.tokens - b.tokens), def ?? {}, cost, true, '포격 보급원 (저장소 하나에서 직접, 또는 사령부 하나를 거쳐 — 10.1b)', arts.map((u) => u.hex!), side);
      const tb = cost > 0 ? tb0 : { html: '', ok: true };
      return `<div>포병 포격력 <b>${aStr}</b>${fireStr !== aStr ? ` 중 <b>${fireStr}</b>만` : ''} · 보급 ${fmtTokens(cost)}${shellsN ? ` (원래 ${fmtTokens(full)} − 캐시 ${shellsN}개)` : ''}${freeB ? ` — 보급 없이 (${esc(freeB.why)})` : ''}${def ? '' : ' · <span class="bad">한 저장소·사령부에서 낼 수 없음</span>'}</div>${shellRow}${tb.html}`
        + `<div class="btns">${tb.ok ? btn(`${fmtTokens(cost)} 내고 포격 시작 ▶`, 'brstep:1', '포격력 → 열 이동을 본 뒤 굴림 단계에서 주사위를 굴림') : '<button disabled title="보급원에서 낼 양의 합을 맞추세요">포격: 보급 합을 맞추세요</button>'}</div>`;
    })() : '')
    + (mixA || mixS ? '<div class="bad">진영이 섞여 있음 — 한 포격에는 같은 진영만 (Sicily II 1.8a). 한쪽 체크를 푸세요</div>' : '')
    + (sRows ? `<div class="muted">함선 (지상 목표는 게임 턴당 1번, 18.3a B)</div>${sRows}` : '')
    + (ships.length ? `<div>함포 포격력 <b>${sStr}</b> (보급 필요 없음)</div><div class="btns">${combatUnitsAt(game, t.hex, otherSide(side)).length ? btn(`${t.hex} 함포 사격 시작 ▶ (${ships.length})`, 'brstep:1:nav', '포격력 → 열 이동을 본 뒤 굴림 단계에서 주사위를 굴림') : ''}${enemyShips.map((x) => btn(`대함: ${x.name} ▶`, `brship:${x.id}`, '포격력(방호로 나눔) → 굴림 → 결과 (18.3c)')).join('')}</div>` : '')
    + `<div class="btns">${btn('목표 취소', 'atkcancel')}</div>`;
}

/** 손실 순서 (9.11a·c): AR 유닛이 먼저, 나머지는 소유자가 ▲로 바꿈 */
function lossOrderHtml(ids: string[], arId: string, n: number): string {
  const key = `${game.pending?.id}|${ids.join(',')}`;
  if (lossFor !== key) { lossFor = key; lossOrder = ids.filter((id) => id !== arId); }
  if (n < 2 || !lossOrder.length) return ''; // 한 스텝이면 AR 유닛이 입으므로 순서가 의미 없음
  const ar = U(arId);
  const list = lossOrder.map((id, i) => `<span class="lossitem">${i + 2}. ${esc(U(id).name)}${i > 0 ? `<button data-act="lossup:${id}" title="앞으로">▲</button>` : ''}</span>`).join(' ');
  return `<div class="muted">손실 순서 (9.11c: AR 유닛이 첫 스텝, 모두 한 스텝씩 잃은 뒤 두 번째): 1. ${ar ? esc(ar.name) : '-'} (AR) ${list}</div>`;
}

/** 항공 기지 카드: 레벨 효과 (15.0b, 15.2) + 이번 페이즈 사용량 + 있는 항공기 */
function airbaseInfo(ab: NonNullable<ReturnType<typeof airbaseAt>>): string {
  const L = ab.level, strip = !!ab.strip;
  const perLevel = (featureOn(game, ctx.rules, 'slowRefit') ? ctx.rules.refitPerLevel?.(ab.side) : undefined) ?? 2;
  const refitMax = strip ? 1 : L * perLevel, stackMax = strip ? 4 : 4 + L, unloadMax = strip ? 2 : 2 * L;
  const vs = viewerSide();
  const planes = game.aircraft.filter((a) => a.base === ab.hex && !a.dead && a.arrivesTurn === undefined);
  const act = planes.filter((a) => a.active).length;
  const img = strip ? '' : `<img src="${esc(counterUrl(`Airbase_${ab.side}_${Math.min(3, Math.max(1, L))}.png`))}" alt="">`;
  const own = !vs || vs === ab.side;
  const kv: Array<[string, string]> = [
    ['정비', `${refitMax}기/페이즈 · 1T${ab.refitted ? ' · <b>이번 페이즈 정비함</b>' : ''}`],
    ['활성 한도', `${stackMax}기${own ? ` · 지금 <b>${act}</b>` : ''}`],
    ['하역', `${unloadMax}T/이동 단계${ab.unloadedT ? ` · 사용 ${ab.unloadedT}T` : ''}`],
    ['대공', strip ? '없음' : `+${L}`],
  ];
  if (own) kv.push(['항공기', planes.length ? `${planes.length}기 · 활성 ${act}` : '없음']);
  return `<div class="hxcard">${img || '<span class="hxic">✈</span>'}<div><div class="hxtitle">${strip ? '비행장' : '항공 기지'} <span class="sub">${SIDE_KO[ab.side]}${strip ? '' : ` · 레벨 ${L}`}</span> ${ruleTip(strip ? ['15.2'] : ['15.0b', '15.1'])}</div>`
    + `<div class="hxkv">${kv.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('')}</div></div></div>`;
}

/** 진영(1.8) 한국어 이름 — 타이틀에 진영이 있을 때만 (예: Sicily II 미군·영연방) */
function factionKo(n?: string): string {
  const f = ctx.rules.factionOf?.(n);
  return f ? ({ American: '미군', Commonwealth: '영연방', German: '독일', Italian: '이탈리아' } as Record<string, string>)[f] ?? f : '';
}

/** 상륙정 용량·짐, 나누기·합치기 버튼 (18.4a, 18.4d) */
function lcInfo(sh: GameState['ships'][number]): string {
  const cap = sh.capacity ?? 0, used = lcLoad(game, sh);
  const mine = sh.side === acting();
  const others = mine && splittableLC(sh) ? game.ships.filter((x) => x !== sh && x.hex === sh.hex && x.side === sh.side && splittableLC(x)) : [];
  const units = (sh.cargoUnits ?? []).map((id) => esc(U(id)?.name ?? id));
  return `<div class="muted">${esc(sh.name)}${factionKo(sh.nationality) ? ` (${factionKo(sh.nationality)} 몫)` : ''} · 용량 ${cap}포인트 · 짐 ${+used.toFixed(2)}${units.length ? ` (${units.join(', ')})` : ''}${sh.cargoTokens ? ` · 보급 ${fmtTokens(sh.cargoTokens)}` : ''}</div>`
    + (mine && splittableLC(sh) && (cap >= 2 || others.length) ? `<div class="btns">${cap >= 2 ? btn('상륙정 나누기', `lcsplit:${sh.id}`, '18.4d: 빈 상륙정을 떼어 냄') : ''}${others.length ? btn(`같은 헥스 상륙정 ${others.length + 1}개 합치기`, `lcmerge:${sh.id}`, '18.4d: 포인트와 짐을 하나로') : ''}</div>` : '');
}

function hexInfo(hex: HexId): string {
  const h = map.hex(hex)!;
  const t = map.terrain;
  const terr = h.terrains.map((k) => t.hexTerrain[k]?.nameKo ?? k).join(', ');
  const f = h.features;
  // 머리: 헥스 번호 배지 + 지명, 그 아래 지형·정착지·통제 칩
  const chips = [
    ...h.terrains.map((k) => `<span class="hxchip">${esc(t.hexTerrain[k]?.nameKo ?? k)}</span>`),
    ...(f.settlement ? [`<span class="hxchip ${f.settlement === 'city' ? 'city' : 'village'}">${f.settlement === 'city' ? '도시' : '마을'}</span>`] : []),
    ...(game.control[hex] ? [`<span class="hxchip side-${game.control[hex]}" title="철도·헥스 통제 (13.3h)">${SIDE_KO[game.control[hex]!]} 통제</span>`] : []),
    ...(f.flak ? [`<span class="hxchip flak" title="지도에 인쇄된 대공 (14.4)">대공 +${f.flak}</span>`] : []),
  ];
  void terr;
  const rows: string[] = [`<div class="hxhead"><span class="hxid">${hex}</span>${f.names ? `<span class="hxname">${esc(f.names.join(', '))}</span>` : ''}</div>`, `<div class="hxchips">${chips.join('')}</div>`];
  const card = (icon: string, title: string, sub: string, kv: Array<[string, string]>, tip = '') =>
    `<div class="hxcard">${icon}<div><div class="hxtitle">${title}${sub ? ` <span class="sub">${sub}</span>` : ''} ${tip}</div>${kv.length ? `<div class="hxkv">${kv.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('')}</div>` : ''}</div></div>`;
  const ports = f.ports ?? (f.port ? [f.port] : []);
  for (const p of ports) {
    const ps = game.ports[hex];
    const kv: Array<[string, string]> = [['용량', `${esc(p.capacity)}`]];
    if (ps) kv.push(['피해', ps.hits ? `<b>${ps.hits}</b>` : '0']);
    if (ps?.owner) kv.push(['보급원', portSourceWhy(hex, ps.owner)]);
    rows.push(card('<span class="hxic">⚓</span>', `항구${p.name ? ' ' + esc(p.name) : ''}`, ps ? (ps.owner ? SIDE_KO[ps.owner] : '중립') : '', kv, ruleTip(['19.0'])));
  }
  // 보급 범위를 켜 두었으면: 이 헥스가 일반 보급을 받는지, 어디서 (지도는 초록 한 가지 색이라 여기서 나눠 보여 줌)
  if (showSupply) {
    const sd: Side = acting() ?? phasingSide(game.pos) ?? 'allied';
    const c = coverage(sd);
    const via = c.hqs.filter((x) => x.area.has(hex)).map((x) => x.hq.name);
    const how = c.sources.has(hex) ? '보급원 헥스' : c.draw.has(hex) ? '보급원에서 직접' : via.length ? `사령부 경유: ${via.map(esc).join(', ')}` : '';
    rows.push(card('<span class="hxic">⛽</span>', `${SIDE_KO[sd]} 일반 보급`, how ? '<span class="ok">받음</span>' : '<span class="bad">받지 못함</span>', how ? [['어디서', how]] : [], ruleTip(['12.6'])));
  }
  const ab = airbaseAt(game, hex); if (ab) rows.push(airbaseInfo(ab));
  const hog = hedgehogAt(game, hex); if (hog) rows.push(card(`<img src="${esc(counterUrl(`Hedgehog_${Math.min(4, Math.max(1, hog.level))}.png`))}" alt="">`, '진지', `${SIDE_KO[hog.side]} · 레벨 ${hog.level}`, [['방어 굴림', `−${hog.level}`], ['기습', '−1'], ['대전차', '중대전차']], ruleTip(['16.0d', '16.0e'])));
  const vsd = viewerSide();
  const dumps = game.dumps.filter((d) => dumpHex(game, d) === hex && d.tokens > 0 && !(vsd && d.side !== vsd && (d.onUnitId || unitsAt(hex).some((u) => u.side === d.side))));
  if (dumps.length) {
    // 땅 위 보급은 진영마다 한 줄(합계) — 시나리오의 1SP·5SP 카운터 둘이 따로 보이던 것. 실린 보급은 트럭마다
    const kv: Array<[string, string]> = [];
    for (const sd of ['axis', 'allied'] as Side[]) {
      const ground = dumps.filter((d) => d.side === sd && !d.onUnitId);
      if (ground.length) kv.push(vsd && sd !== vsd ? [SIDE_KO[sd], `있음 — 양은 비공개 ${ruleTip(['4.9a'])}`] : [SIDE_KO[sd], `<b>${fmtTokens(ground.reduce((a, d) => a + d.tokens, 0))}</b>`]);
      for (const d of dumps.filter((x) => x.side === sd && x.onUnitId)) kv.push([SIDE_KO[sd], `<b>${fmtTokens(d.tokens)}</b> · ${esc(game.units.find((u) => u.id === d.onUnitId)?.name ?? d.onUnitId!)}에 적재`]);
    }
    rows.push(card('<span class="hxic">▣</span>', '보급', '', kv, ruleTip(['12.1'])));
  }
  const sides: string[] = [];
  for (const n of h.neighbors) {
    const s = map.side(hex, n); if (!s) continue;
    const k = [s.road && '<span class="hxs road">도로</span>', s.track && '<span class="hxs track">소로</span>', s.railroad && `<span class="hxs rail${s.multiTrack ? ' multi' : ''}">${s.multiTrack ? '복선 철도' : '철도'}</span>`,
      s.river && `<span class="hxs river">${s.river === 'major' ? '대하천' : s.river === 'volga' ? '볼가급 하천' : '소하천'}</span>`, s.lakeSide && '<span class="hxs lake">호수</span>', s.seaBlocked && '<span class="hxs block">바다 막힘</span>'].filter(Boolean).join('');
    if (k) sides.push(`<div class="hxside"><span>→ ${n}</span>${k}</div>`);
  }
  if (sides.length) rows.push(`<details class="hxsides" open><summary>헥스변 ${sides.length}곳</summary>${sides.join('')}</details>`);
  if (h.review?.length) rows.push(`<div class="review">검수: ${esc(h.review.join(', '))}</div>`);
  // 게임 전용 헥스 행동 (Case Blue: Tree Bark Soup·Sausage)
  const acts = ctx.rules.hexActions?.(game, map, hex) ?? [];
  if (acts.length) rows.push(`<div class="btns">${acts.map((a) => `<button data-hexact="${esc(a.id)}" data-hex="${esc(hex)}" ${a.disabled ? 'disabled' : ''} title="${esc(a.disabled ?? a.title ?? '')}">${esc(a.label)}</button>`).join('')}</div>${acts.filter((a) => a.disabled).map((a) => `<div class="muted">${esc(a.label)}: ${esc(a.disabled!)}</div>`).join('')}`);
  return rows.join('');
}

/** ZOC 있음/없음과 이유 (4.5: 공격 가능·전투 모드·보급 부족 아님만 ZOC, 돌파 모드는 예외로 있음) — 혼란·이동 모드는 ZOC가 없음을 카드에서 바로 알게 */
function zocChip(u: Unit, chip: (t: string, cls?: string, tip?: string) => string): string {
  if (!isCombatUnit(u) || !u.hex || !map.hex(u.hex)) return '';
  if (hasZoc(u)) return chip('ZOC 있음', '', '주위 6헥스의 적 트럭 이동·보급로·철도 등을 막음 (4.5a). 그 헥스에 적 전투 유닛이 있으면 무효화 (4.5b)');
  const why = !face(u).attackCapable ? '공격 불가 유닛' : u.outOfSupply ? '보급 부족' : u.mode === 'dg' ? '혼란(DG) 모드' : u.mode === 'reserve' ? '예비 모드' : u.mode === 'strat' ? '전략 이동 모드' : u.orientation !== 'combat' ? '이동 모드' : '';
  return chip(`ZOC 없음${why ? ` · ${why}` : ''}`, 'muted', 'ZOC는 공격 가능한 전투 모드 유닛만 가짐 (돌파 모드 포함), 보급 부족이면 없음 (4.5). 혼란(DG)은 따로인 모드라 ZOC가 없음 (5.10)');
}

function unitCard(u: Unit): string {
  const mc = moveContext(game);
  const f = face(u);
  const ma = mc ? effectiveMA(u, mc.phase) : f.ma;
  const cm = canMove(game, u);
  const mine = u.side === acting();
  const fogU = !!viewerSide() && u.side !== viewerSide(); // 4.9a: 적의 스텝 손실·내부 비축은 모른다
  const kindKo = u.kind === 'hq' ? '사령부' : u.kind === 'artillery' ? '포병' : u.kind === 'transport' ? '수송 유닛' : u.kind === 'extender' ? '확장기지' : CLASS_KO[u.combatClass];
  const sub = [SIDE_KO[u.side], kindKo, u.formation ? esc(u.formation) : '', u.hex?.startsWith('box:') ? esc(u.hex.slice(4)) : ''].filter(Boolean).join(' · ');
  // 수치 칸: 큰 숫자 + 작은 이름
  const tile = (v: string, k: string, tip = '', cls = '') => `<div class="ust ${cls}" ${tip ? `title="${esc(tip)}"` : ''}><b>${v}</b><span>${k}</span></div>`;
  const faceKo = !u.faces.combat ? '단면' : u.orientation === 'combat' ? '전투 모드면' : '이동 모드면';
  const tiles = [
    tile(f.attackCapable ? String(f.strength) : `(${f.strength})`, '전투력', f.attackCapable ? '' : '괄호 = 공격 불가, 방어만 (4.4)'),
    tile(String(f.ma), `이동력 · ${MOB_KO[f.mobility] ?? f.mobility}`),
    tile(String(u.ar), 'AR', '부대 등급 (9.6)'),
    tile(String(u.re), 'RE', '쌓기 단위 (4.8)'),
    u.steps > 1 ? tile(fogU ? '?' : `${stepsLeft(u)}/${u.steps}`, '스텝', fogU ? '적 스텝 손실은 비공개 (4.9a)' : '', !fogU && stepsLeft(u) < u.steps ? 'hurt' : '') : '',
    f.barrage ? tile(String(f.barrage), `포격 · 사거리 ${u.range}`) : '',
    f.throwRange ? tile(String(f.throwRange), '보급 범위') : '',
  ].join('');
  // 상태 칩
  const chip = (t: string, cls = '', tip = '') => `<span class="uchip ${cls}" ${tip ? `title="${esc(tip)}"` : ''}>${t}</span>`;
  const chips = [
    chip(esc(MODE_KO[modeName(u)] ?? modeName(u)), u.mode === 'dg' ? 'bad' : u.mode ? 'mode' : ''),
    u.outOfSupply ? chip('보급 부족', 'bad', fogU ? '적의 보이는 맨 위 유닛이 보급 부족인지는 알 수 있음 (4.9a)' : '') : '', // 4.9a: 안개여도 공개
    fogU ? '' : zocChip(u, chip), // 안개(4.9a): 상대 보급 상태가 드러나지 않게
    u.mode === 'exploit' && u.exploitAr !== undefined ? chip(`돌파 최소 AR ${u.exploitAr}`, 'mode') : '',
    u.released && !fogU ? chip('예비 해제됨', 'mode', '이번 반응·돌파 페이즈에 이동·전투·포격할 수 있음 (5.7b, 7.0a, 11.0a)') : '',
    u.coastal && !fogU ? (u.loyalty ? chip('충성도 통과') : chip('충성도 미검사', 'warn', '첫 전투 때 주사위 1–4면 항복 (2.6b)')) : '',
    u.internal !== 'ok' && !fogU ? chip(esc(INTERNAL_KO[u.internal] ?? u.internal), 'warn') : '',
    (u.fuel !== 'none' || u.hqFuelMarker) && !fogU ? chip('연료 냄', '', '이번 턴 연료를 받음 (12.5)') : '',
    fogU ? chip(`스텝·탄약 비공개 ${ruleTip(['4.9a'])}`, 'muted') : '',
  ].join('');
  const out = [
    `<label class="uhead"><input type="checkbox" data-sel="${u.id}" ${sel.has(u.id) ? 'checked' : ''}>${thumb(faceImage(u), 'uthumb')}<span class="utitle"><span class="uname ${u.side}">${esc(u.name)}</span><span class="usub">${sub}</span></span></label>`,
    `<div class="ustats" title="${faceKo} 수치">${tiles}</div>`,
    `<div class="uchips"><span class="uface">${faceKo}</span>${chips}</div>`,
  ];
  // 이번 페이즈 이동력 막대
  if (mc && !fogU && Number.isFinite(u.mpSpent) && (u.mpSpent > 0 || (mine && cm.ok))) {
    const left = Math.max(0, ma - u.mpSpent);
    const pct = ma > 0 ? Math.min(100, (u.mpSpent / ma) * 100) : 100;
    out.push(`<div class="ump"><div class="umpbar"><i style="width:${pct.toFixed(0)}%"></i></div><span>이동력 <b>${+left.toFixed(2)}</b> 남음 <span class="muted">/ ${+ma.toFixed(2)}${u.moved ? ' · 이동 끝' : ''}</span></span></div>`);
  }
  if (!fogU) {
    // 이번 페이즈에 한 일 — 수송 수단 제한(4.7d) 같은 이유를 미리 알 수 있게
    const did = [
      u.landedMp !== undefined ? chip('상륙함', 'warn', '이번 페이즈에 상륙정으로 들어옴 — 철도·해상·항공 수송 불가 (4.7d)') : '',
      u.transportUsed ? chip(({ rail: '철도로 옮김', sea: '해상 수송으로 옮김', ferry: '페리로 옮김', air: '항공 수송으로 옮김' } as const)[u.transportUsed], '', '이번 페이즈에 다른 수송 수단은 쓸 수 없음 (4.7d)') : '',
      u.zocHalt ? chip('적 ZOC에서 정지', 'warn', '트럭 이동은 적 ZOC에 들어가면 멈춤 — 이 페이즈에는 오버런만 (4.5a A)') : '',
      u.moved ? chip('이동 끝', '', '다른 유닛이 움직이기 시작했거나 이동을 마침 (6.1g)') : '',
      u.attacked ? chip('공격함') : '', u.fired ? chip('포격함') : '', u.constructed ? chip('공사함') : '',
    ].filter(Boolean);
    if (did.length) out.push(`<div class="uchips"><span class="uface">이번 페이즈</span>${did.join('')}</div>`);
  }
  if (mc && !cm.ok && mine) out.push(`<div class="uwhy">${esc(cm.reason ?? '')}</div>`);
  // 남은 MP가 있는데 갈 칸이 없으면 이유: 최소 1헥스(6.1c)는 이번 페이즈에 아직 MP를 쓰지 않은 유닛만
  if (mc && cm.ok && mine && !fogU && !u.moved && u.hex && u.mpSpent > 0 && u.mpSpent !== u.landedMp && Number.isFinite(u.mpSpent) && ma - u.mpSpent > 0) {
    const r = reachable(game, map, [u], mc.phase, moveForbidden(ctx, game, [u]));
    if (![...r.keys()].some((h) => h !== u.hex)) out.push(`<div class="uwhy">남은 MP ${+(ma - u.mpSpent).toFixed(2)}로는 들어갈 수 있는 이웃 칸이 없음 — 최소 1헥스 이동(6.1c)은 이번 페이즈에(상륙했으면 상륙 뒤에) 아직 움직이지 않은 유닛이 그 1헥스만 움직일 때만</div>`);
  }
  return out.join('');
}

function airCard(a: Aircraft): string {
  const af = airFace(a);
  return `<label class="uhead"><input type="checkbox" data-selair="${a.id}" ${selAir.has(a.id) ? 'checked' : ''}>${thumb(a.images?.[a.stepsLost ? 1 : 0])} <span class="uname ${a.side}">${esc(a.name)}</span></label>
    <div>${a.airType} · 공중전 ${af.airCombatParen ? `(${af.airCombat})` : af.airCombat} · 포격 ${af.barrage}${af.capacityT ? ` · 수송 ${af.capacityT}T` : ''} · 항속 ${a.range} · ${a.active ? '활성' : '비활성'}${a.stepsLost ? ' · 손상' : ''}${a.flown ? ' · 임무 완료' : ''}${a.carrierId ? ` · 항모 ${esc(game.ships.find((x) => x.id === a.carrierId)?.name ?? '')} 탑재 (18.2)` : ''}</div>`;
}

const placeName = (p: string): string => {
  const named = ctx.rules.placeNames?.[p]; if (named) return named;
  if (p.startsWith('off:')) return `${p.slice(4)} 오프맵 항공 기지`;
  if (p.startsWith('box:')) return p.slice(4);
  if (p.startsWith('setup:')) { const g = game.setupGroups?.[p.slice(6)]; return g ? `배치 대기 — ${SIDE_KO[g.side]}: ${g.label}` : '배치 대기 항공기'; }
  const tray = ctx.rules.titleTrays?.(game, viewerSide() ?? null).find((x) => x.place === p);
  if (tray) return tray.title;
  return p;
};
/** 오른쪽 위 제목: 오프맵 박스·기지·대기 칸 */
const placeKind = (p: string) => (p.startsWith('off:') ? '오프맵 항공 기지' : p.startsWith('setup:') || ctx.rules.titleTrays?.(game, null).some((x) => x.place === p) ? '대기 칸' : '오프맵 박스');

/** 오른쪽 위: 헥스 또는 박스 정보 */
function renderPlace(): void {
  const el = $('hex');
  if (selHex && !map.hex(selHex)) { if (selHex.startsWith('box:') || selHex.startsWith('off:')) selBox = selHex; selHex = null; }
  if (selBox) {
    $('hexTitle').textContent = placeKind(selBox);
    const units = game.units.filter((u) => u.hex === selBox && !u.dead && u.arrivesTurn === undefined);
    const ships = game.ships.filter((x) => x.hex === selBox && !x.dead);
    const air = game.aircraft.filter((a) => (a.base === selBox || (selBox!.startsWith('setup:') && a.setup === selBox!.slice(6))) && !a.dead && a.arrivesTurn === undefined);
    const sp0 = game.dumps.filter((d) => d.hex === selBox && !d.onUnitId);
    // 4.9a: 안개를 켜면 박스 속 적은 있다는 것만
    const bvs = viewerSide(), mineOnly = <T extends { side: Side }>(l: T[]) => (bvs ? l.filter((x) => x.side === bvs) : l);
    const enemyThere = !!bvs && [...units, ...ships, ...air, ...sp0.filter((d) => !d.unlimited)].some((x) => x.side !== bvs);
    const sp = sp0.filter((d) => d.unlimited || !bvs || d.side === bvs);
    el.innerHTML = `<div class="hid">${esc(placeName(selBox))}</div>`
      + `<div class="muted">${esc(ctx.rules.placeHelp?.[selBox] ?? (selBox.startsWith('off:') ? '오프맵 항공 기지: 쌓기·활성 한도 없음, 정비 한도는 지도 표시 (1.4b). 보급 무제한 (1.4)' : ''))}</div>`
      + `<div>${bvs ? `${SIDE_KO[bvs]} ` : ''}유닛 ${mineOnly(units).length} · 함선 ${mineOnly(ships).length} · 항공기 ${mineOnly(air).length}${sp.length ? ` · 보급 ${sp.some((d) => d.unlimited) ? '무제한' : fmtTokens(sp.reduce((a, d) => a + d.tokens, 0))}` : ''}</div>`
      + (enemyThere ? `<div class="muted">적 유닛·보급 있음 — 내용은 비공개 ${ruleTip(['4.9a'])}</div>` : '')
      // 증원 박스: 몇 턴에 어디로 들어오는지는 증원표에서
      + (game.units.some((u) => u.hex === selBox && u.arrivesTurn !== undefined) ? `<div class="btns">${btn('📅 증원표 보기 (턴별·도착 위치)', 'chart:reinf')}</div>` : '');
    return;
  }
  $('hexTitle').textContent = '헥스';
  el.innerHTML = selHex ? hexInfo(selHex) : '<div class="muted">지도에서 헥스나 박스를 누르세요.</div><details><summary>조작법</summary><div class="help">카운터 누르기 = 선택<br>Ctrl+누르기 (휴대폰: 스택을 누르면 아래에 펼친 칸이 열림 — 거기서 누를 때마다 넣고 빼기, ✓ 완료) = 넣고 빼기<br>Shift+누르기 (휴대폰: "이 칸 아군 모두") = 스택 전체<br>더블클릭 (휴대폰: 두 번 탭) = 스택 펼치기<br>오른쪽 클릭 (휴대폰: 길게 누르기) = 모드 메뉴<br>파란 헥스 누르기 = 이동 · Esc = 선택 해제 · N = 다음 단계 · Ctrl+Z = 되돌리기</div></details>';
}

/** 오른쪽 가운데: 그 헥스·박스의 유닛 띠 + 선택한 유닛 상세 (스크롤 없이 최대 3개 상세) */
function renderUnits(): void {
  const place = selBox ?? selHex;
  let ground = place ? game.units.filter((u) => u.hex === place && !u.dead && u.arrivesTurn === undefined) : [];
  let air = place ? game.aircraft.filter((a) => a.base === place && !a.dead && a.arrivesTurn === undefined) : [];
  // 4.9a: 적 스택은 보이는 맨 위 유닛 하나, 맨 위 활성 항공기 하나만 (박스는 아무것도)
  const vs = viewerSide();
  let fogHidden = 0;
  if (vs) {
    const eg = ground.filter((u) => u.side !== vs), ea = air.filter((a) => a.side !== vs);
    const inBox = !!place && (place.startsWith('box:') || place.startsWith('off:'));
    const tg = inBox ? null : visibleTop(eg), ta = inBox ? null : visibleTopAir(ea);
    fogHidden = eg.length + ea.length - (tg ? 1 : 0) - (ta ? 1 : 0);
    ground = [...ground.filter((u) => u.side === vs), ...(tg ? [tg] : [])];
    air = [...air.filter((a) => a.side === vs), ...(ta ? [ta] : [])];
  }
  const ships = place ? game.ships.filter((x) => x.hex === place && !x.dead && x.arrivesTurn === undefined) : [];
  // 다른 곳에서 고른 것도 상세에 보여 줌
  const vsc = viewerSide();
  const pickedU = selUnits().filter((u) => !vsc || u.side === vsc || !!(u.hex && map.hex(u.hex)));
  const pickedA = [...selAir].map((id) => game.aircraft.find((a) => a.id === id)!).filter((a) => a && (!vsc || a.side === vsc));
  const pickedS = [...selShip].map((id) => game.ships.find((x) => x.id === id)!).filter(Boolean);
  // 종류별로 나눠 보여 줌: 지상 전투 유닛 · 수송 · 함선 · 항공기 (진영이 섞이면 진영별로)
  const uImg = (u: Unit) => `<img src="${esc(counterUrl(faceImage(u) ?? ''))}" class="${sel.has(u.id) ? 'sel' : ''}" data-pick="u:${u.id}" title="${esc(u.name)}">`;
  const sImg = (x: GameState['ships'][number]) => `<img src="${esc(counterUrl(x.images?.[x.damaged ? 1 : 0] ?? ''))}" class="${selShip.has(x.id) ? 'sel' : ''}" data-pick="s:${x.id}" title="${esc(x.name + (x.kind === 'landingCraft' && factionKo(x.nationality) ? ` (${factionKo(x.nationality)} 몫, 용량 ${x.capacity ?? 0})` : ''))}">`;
  const aImg = (a: Aircraft) => `<img src="${esc(counterUrl(a.images?.[a.stepsLost ? 1 : 0] ?? ''))}" class="${selAir.has(a.id) ? 'sel' : ''}${a.active ? '' : ' inact'}" data-pick="a:${a.id}" title="${esc(a.name + (a.active ? '' : ' (비활성)') + (a.carrierId ? ` · 항모 ${game.ships.find((x) => x.id === a.carrierId)?.name ?? ''}` : ''))}">`;
  const sides = [...new Set<Side>([...ground.map((u) => u.side), ...air.map((a) => a.side), ...ships.map((x) => x.side)])];
  const groups: Array<{ label: string; imgs: string[] }> = [];
  for (const sd of sides) {
    const tag = sides.length > 1 ? `${SIDE_KO[sd]} ` : '';
    const g = ground.filter((u) => u.side === sd);
    const combat = g.filter((u) => isCombatUnit(u)), trans = g.filter((u) => !isCombatUnit(u));
    const sh = ships.filter((x) => x.side === sd);
    // 항모마다 별개 기지 (18.2): 항모별로 모아서, 툴팁에 항모 이름
    const ac = air.filter((a) => a.side === sd).sort((x, y) => (x.carrierId ?? '').localeCompare(y.carrierId ?? '') || Number(y.active) - Number(x.active));
    if (combat.length) groups.push({ label: `${tag}지상 유닛`, imgs: combat.map(uImg) });
    if (trans.length) groups.push({ label: `${tag}수송·확장기지`, imgs: trans.map(uImg) });
    if (sh.length) groups.push({ label: `${tag}함선`, imgs: sh.map(sImg) });
    if (ac.length) { const act = ac.filter((a) => a.active).length; groups.push({ label: `${tag}항공기${act < ac.length ? ` (활성 ${act} · 비활성 ${ac.length - act})` : ''}`, imgs: ac.map(aImg) }); }
  }
  const strip = groups.flatMap((g) => g.imgs);
  const stripHtml = groups.length > 1
    ? groups.map((g) => `<div class="sgrp"><div class="sgl">${esc(g.label)} <b>${g.imgs.length}</b></div><div class="strip">${g.imgs.join('')}</div></div>`).join('')
    : strip.length ? `<div class="strip">${strip.join('')}</div>` : '';
  const cards: string[] = [];
  const MAX = 3;
  for (const u of pickedU.slice(0, MAX)) cards.push(`<div class="unit sel">${unitCard(u)}</div>`);
  for (const a of pickedA.slice(0, Math.max(0, MAX - cards.length))) cards.push(`<div class="unit air sel">${airCard(a)}</div>`);
  for (const x of pickedS.slice(0, Math.max(0, MAX - cards.length))) cards.push(`<div class="unit sel">${shipCard(x)}</div>`);
  const more = pickedU.length + pickedA.length + pickedS.length - cards.length;
  const acts = selectionActions();
  // 휴대폰에서도 여러 개 고를 수 있게: 이 칸 아군 모두 / 해제 / 여러 개 고르기
  const ownSide = acting() ?? ground[0]?.side ?? air[0]?.side;
  const ownHere = ground.filter((u) => u.side === ownSide).length + air.filter((a) => a.side === ownSide).length;
  const anySel = sel.size + selAir.size + selShip.size;
  const selBtns = (ownHere > 1 || anySel)
    ? `<div class="btns selbtns">${ownHere > 1 ? btn(`이 칸 아군 모두 (${ownHere})`, 'selall', 'Shift+클릭과 같음') : ''}${anySel ? btn(`선택 해제 (${anySel})`, 'selnone') : ''}${btn(multiMode ? '☑ 여러 개 고르기 켜짐' : '☐ 여러 개 고르기', 'multi', '켜면 카운터를 누를 때마다 넣고 빼기 (Ctrl+클릭)')}</div>` : '';
  // 행동 버튼은 카드 위에 (휴대폰에서 카드에 밀려 화면 밖으로 나가지 않게)
  { const h = document.querySelector('#selsec > h2'); if (h) h.textContent = touchUI() ? '유닛 (누르기 = 선택, ☑ 켜면 누를 때마다 넣고 빼기)' : '유닛 (클릭 = 선택, Ctrl 또는 ☑ 여러 개 고르기 = 추가)'; }
  $('units').innerHTML = stripHtml + selBtns
    + (acts ? `<div class="btns selacts">${acts}</div>` : '')
    + (cards.length ? cards.join('') : `<div class="muted">${strip.length ? '위 카운터를 클릭해서 고르세요' : '선택 없음'}</div>`)
    + (more > 0 ? `<div class="muted">외 ${more}개 선택됨</div>` : '')
    + (fogHidden > 0 ? `<div class="muted">적 유닛 ${fogHidden}개는 보이지 않음 (전장의 안개 4.9a)</div>` : '');
}

function shipCard(sh: GameState['ships'][number]): string {
  return `<div class="uhead">${thumb(sh.images?.[sh.damaged ? 1 : 0])} <span class="uname ${sh.side}">${esc(sh.name)}</span></div><div>${({ carrier: '항모', ship: '함선', landingCraft: '상륙정' } as Record<string, string>)[sh.kind] ?? sh.kind} · 포격 ${sh.damaged ? sh.barrageDamaged : sh.barrage} 사거리 ${sh.range}${sh.capacity !== undefined ? ` · 용량 ${sh.capacity}` : ''}${sh.dg ? ' · 혼란(DG)' : ''}${sh.damaged ? ' · 손상' : ''}${step().groundMove && sh.side === acting() ? (sh.moveDone ? ' · 이동 끝 (6.1g)' : sh.mpSpent ? ` · 이동 중 (남은 ${shipSpeed(sh) - sh.mpSpent}헥스)` : ` · 속도 ${shipSpeed(sh)}`) : ''}${sh.cargoUnits?.length ? ` · 적재 ${sh.cargoUnits.length}` : ''}</div>`;
}

/** 선택한 것들로 지금 할 수 있는 행동 버튼 */
function selectionActions(): string {
  const st = step(), side = acting();
  const b: string[] = [];
  const us = selUnits().filter((u) => u.side === side);
  const boxUnits = us.filter((u) => u.hex?.startsWith('box:'));
  const mv = st.id === 'mv.move' && side === phasingSide(game.pos);
  const modes = modeButtons(us.filter((u) => onMap(u)));
  if (modes) b.push(modes);
  if (mv && (boxUnits.length || (selBox && ctx.rules.unlimitedSupplyBox?.(game, selBox, side!)))) b.push(btn(boxUnits.length ? `해상 수송: ${boxUnits.length}유닛 → 항구` : '보급 해상 수송 → 항구', 'shipbox', '2.2a/3.2a 해상 수송량, 1.2c 사용 가능 항구'));
  if (mv && us.length && us.every((u) => u.hex && !u.hex.startsWith('box:') && map.hex(u.hex)?.features.port) && us.every((u) => u.hex === us[0]!.hex)) b.push(btn('해상 수송: 항구 → 박스', 'shiptobox', '아군 오프맵 박스로 (1.4a)'));
  // 연료 (12.5c): 고른 유닛 수와 상관없이 — 포메이션 1 SP, 사령부 1 SP. 단일 유닛 1T는 움직일 때 자동
  if (st.groundMove && us.some((u) => onMap(u))) {
    const forms = [...new Set(us.filter((u) => onMap(u) && u.formation && needsFuel(u)).map((u) => u.formation!))];
    for (const f of forms) {
      const done = game.fueledFormations[side!]?.includes(f);
      b.push(done ? `<button disabled title="다음 아군 정리 페이즈까지 연료 있음 (12.5c A) — 공통 보급원에 닿지 않는 유닛은 1T씩">⛽ ${esc(f)} 연료 있음</button>` : btn(`⛽ ${f} 포메이션 연료 1SP`, `fuelform:${f}`, '12.5c A: 포메이션 전체가 이번 페이즈 연료'));
    }
    for (const u of us.filter((x) => x.kind === 'hq' && onMap(x))) b.push(u.hqFuelMarker ? `<button disabled>⛽ ${esc(u.name)} 연료 있음</button>` : btn(`⛽ ${u.name} 사령부 연료 1SP`, `fuelhq:${u.id}`, '12.5c B: 보급 범위 안 독립 유닛 무료'));
    const single = us.filter((u) => onMap(u) && needsFuel(u) && !hasFuel(game, ctx, u));
    if (single.length && !forms.length) b.push(`<span class="muted">연료 없는 유닛은 움직일 때 1T씩 자동 (12.5c C)</span>`);
  }
  // 13.2c: 같은 헥스의 수송 포인트를 둘 이상 고르면 합치기
  if (st.id === 'mv.move' && us.length >= 2 && us.every((u) => u.kind === 'transport' && onMap(u) && u.hex === us[0]!.hex && u.side === acting())) b.push(btn(`수송 포인트 합치기 (${us.reduce((a, u) => a + (u.points ?? 1), 0)}포인트)`, 'tcomb', '13.2c: MP 없이, 같은 종류끼리만 (편제·정규 트럭, 트럭·마차는 따로)'));
  if (us.length === 1) {
    const u = us[0]!;
    if (onMap(u)) {
      if (st.groundMove === 'movement') {
        if (u.kind === 'transport') b.push(btn('적재', `load:${u.id}`), btn('하역', `unload:${u.id}`), ...((u.points ?? 1) > 0.5 && st.id === 'mv.move' ? [btn('나누기', `tsplit:${u.id}`, '13.2c: MP 없이 수송 포인트를 둘로 (실린 짐은 이 카운터에 남음)')] : []), ...(ctx.rules.noExtenders ? [] : [btn('확장기지로 변환', `extender:${u.id}`)]));
        if (u.kind === 'extender') b.push(btn('수송 유닛으로 복귀', `collapse:${u.id}`));
        if (u.orientation === 'move' && u.mode === null) {
          const lb = landedTransportBlock(u); // 4.7d: 상륙정으로 들어온 페이즈엔 다른 수송 불가
          b.push(lb ? `<button disabled title="${esc(lb)}">철도 수송</button><button disabled title="${esc(lb)}">항구 → 항구 해상 수송</button>` : btn('철도 수송', `rail:${u.id}`) + btn('항구 → 항구 해상 수송', `sea:${u.id}`));
        }
        if (u.steps > 1 && u.combatClass === 'other') b.push(btn('분견대 분할', `breakdown:${u.id}`));
      }
      if (st.id === 'mv.move') for (const i of ferryRoutesFor(game, ctx, u)) {
        const fs = ferryStatus(game, ctx, i), r = fs.route, dest = r.from === u.hex ? r : { from: r.to, to: r.from, names: r.names ? [r.names[1]!, r.names[0]!] : undefined };
        b.push(`<button data-act="ferry:${u.id}:${i}" ${fs.blocked || fs.leftT <= 0 ? 'disabled' : ''} title="2.2b 노선당 1 SP, 건넌 뒤 이동 불가${fs.blocked ? ' — ' + esc(fs.blocked) : ''}">⛴ 페리 → ${esc(dest.names?.[1] ?? dest.to)} (${dest.to}, 남은 ${fmtTokens(Math.max(0, fs.leftT))})</button>`);
      }
      if (st.id === 'mv.breakout') b.push(btn('탈출 시도', `breakout:${u.id}`, '12.8e'));
      // 21.1 정찰: 움직이는 단계에 인접 적 헥스마다 버튼
      if (st.groundMove && coreOn(game, '21.1') && isReconUnit(u) && !u.moved) {
        const cost = face(u).ma / 4;
        for (const h of map.neighbors(u.hex!)) if (game.units.some((x) => x.hex === h && !x.dead && x.side !== u.side)) b.push(btn(`🔍 정찰 → ${h}`, `recon:${u.id}:${h}`, `21.1: MP ${cost}·보급 1T — 그 헥스의 총 스텝 수와 대전차(중·경)를 알아냄`));
      }
      if (game.activeIds.includes(u.id)) b.push(btn('이동 끝', 'endmove'));
      b.push(btn('제거', `kill:${u.id}`, '스택 초과 해소용 (4.8a)'));
    } else if (isDukw(u) && u.side === acting() && u.hex && ctx.rules.lcLoadBoxes?.includes(u.hex) && st.id === 'mv.move') {
      // 상륙정 적재 박스(예: Sicily II Floating Forces)의 DUKW는 거기서 상륙정이 되어 함선처럼 지도로 (18.4e)
      b.push(btn('DUKW → 상륙정으로 (박스에서)', `dukwsea:${u.id}`, '18.4e: 상륙정이 되어 짐을 싣고 NRP로 나감'));
    }
  }
  if (boxUnits.length) b.push(btn('수동 배치 (규칙 무시)', 'boxplace', '규칙 확인 없이 선택 헥스에 놓기 — 바로잡기용'));
  return b.join('');
}

/** 승패 글에서 진영 색 */
const verdictSide = (v: string) => (/추축 승/.test(v) ? 'axis' : /연합 승/.test(v) ? 'allied' : 'draw');

function scenarioPanel(): string {
  const sc = game.scenario;
  const first = sc?.startTurn ?? 1, last = game.lastTurn, turn = Math.min(game.pos.turn, last);
  const pct = last > first ? Math.round(((turn - first) / (last - first)) * 100) : 100;
  const rows: string[] = [
    `<div class="sctitle">${esc(game.scenarioTitle ?? game.scenarioId)}</div>`,
    `<div class="turnbar" title="${turnKo(first)} ~ ${turnKo(last)}"><span class="tb-lab">${turnKo(turn)} <span class="muted">/ ${ctx.rules.turnName ? `${last - first + 1}턴 중 ${turn - first + 1}` : last}</span></span><span class="tb-track"><i style="width:${pct}%"></i></span></div>`,
  ];
  if (game.reserveMarkers) rows.push(`<div class="chips"><span class="muted">예비 마커 (5.7)</span><span class="schip axis" title="남은 마커 / 가진 마커">추축 ${reserveMarkersFree(game, 'axis') ?? '-'}${game.reservePool && game.reserveMarkers.axis !== undefined ? `/${game.reserveMarkers.axis}` : ''}</span><span class="schip allied" title="남은 마커 / 가진 마커">${SIDE_KO.allied} ${reserveMarkersFree(game, 'allied') ?? '-'}${game.reservePool && game.reserveMarkers.allied !== undefined ? `/${game.reserveMarkers.allied}` : ''}</span></div>`);
  const v = ctx.rules.victory?.evaluate(game, ctx);
  if (v) {
    const sd = v.winner ?? verdictSide(v.verdict);
    const head = v.vp !== undefined
      ? `<div class="vpboard"><div class="vpnum">${v.vp}<small>VP</small></div><div class="vpright"><span class="verdict ${sd}">${esc(v.verdict.replace(/^합계 \d+ VP → /, '').replace(/ \(5\.2.*$/, ''))}</span>`
        + (v.scale ? `<div class="vpscale" title="${esc(v.scale.title)}">${v.scale.zones.map((z) => `<span class="z ${z.cls}">${esc(z.label)}</span>`).join('')}<i style="left:${Math.max(0, Math.min(100, v.scale.pos))}%"></i></div>` : '') + `</div></div>`
      : `<div><span class="verdict ${sd}">${esc(v.verdict)}</span></div>`;
    rows.push(`<div class="vphead muted">${game.over ? '최종 판정' : '지금 끝나면'}</div>${head}`
      + `<details ${v.vp !== undefined ? '' : 'open'}><summary>점수 내역</summary>${v.lines.map((l) => `<div class="vline">${rich(l)}</div>`).join('')}</details>`);
  }
  if (sc) {
    rows.push(`<details><summary>승리 조건</summary>${sc.victory.map((v) => `<div class="vline">${rich(v)}</div>`).join('')}</details>`);
    rows.push(`<details><summary>특별 규칙 (${sc.special.length})</summary>${sc.special.map((v) => `<div class="vline">${rich(v)}</div>`).join('')}</details>`);
  }
  // 이 판의 선택 규칙 (게임 시작 때 고른 것 — 옛 저장은 규칙서 기본값)
  { const ol = optionalList(title, game.scenarioId);
    if (ol.length) { const on = ol.filter((x) => optionOn(game, ctx.rules, x.id) || (game.optionals ?? session.optionals).includes(x.id));
      // 새 게임 화면처럼 묶음별로 셈 (공용 OCS 21장 · 이 타이틀) — 합계만 내면 새 게임 화면의 '공용 0/15'와 달라 보임
      const cnt = (g: string) => { const xs = ol.filter((x) => (x.group === 'core') === (g === 'core')); return xs.length ? `${g === 'core' ? '공용' : '타이틀'} ${xs.filter((x) => on.includes(x)).length}/${xs.length}` : ''; };
      rows.push(`<details><summary>선택 규칙 (${[cnt('core'), cnt('title')].filter(Boolean).join(' · ')} 켬)</summary>${ol.map((x) => `<div class="vline">${on.includes(x) ? '✓' : '✗'} ${esc(x.text)}${x.group === 'core' ? ' <span class="muted">· 공용</span>' : ''}</div>`).join('')}</details>`); } }
  const notes = game.scenarioNotes ?? [];
  if (notes.length) rows.push(`<details><summary>변환 메모 (${notes.length})</summary>${notes.map((v) => `<div>· ${esc(v)}</div>`).join('')}</details>`);
  return rows.join('');
}

let covCache: { g: GameState; side: Side; cov: SupplyCoverage } | null = null;
function coverage(side: Side): SupplyCoverage {
  if (covCache?.g === game && covCache.side === side) return covCache.cov;
  const cov = supplyCoverage(game, ctx, side, supplySources(side));
  covCache = { g: game, side, cov };
  return cov;
}
/** 보급원만 (요약 칸용) — 보급 범위 전체(사령부 범위 포함)는 큰 지도에서 몇 초 걸리므로 필요할 때만 coverage로 */
let srcCache: { g: GameState; side: Side; src: Set<HexId> } | null = null;
function supplySources(side: Side): Set<HexId> {
  if (srcCache?.g === game && srcCache.side === side) return srcCache.src;
  const src = traceSources(game, ctx, side);
  srcCache = { g: game, side, src };
  return src;
}

/** 오른쪽 아래: 보급 요약 (12.x, Sicily II 2.1a·3.1a·1.4) */
function renderSupply(): void {
  const side: Side = viewerSide() ?? acting() ?? phasingSide(game.pos) ?? 'allied';
  const src = [...supplySources(side)];
  const mapT = game.dumps.filter((d) => d.side === side && !d.unlimited && dumpHex(game, d) && !dumpHex(game, d)!.startsWith('box:') && !dumpHex(game, d)!.startsWith('off:')).reduce((a, d) => a + d.tokens, 0);
  const boxes = Object.entries(ctx.rules.supplyBoxes ?? {}).filter(([p, sd]) => sd === side && p.startsWith('box:')).map(([p]) => p.slice(4));
  const ff = game.dumps.filter((d) => d.side === side && d.hex === 'box:Floating Forces').reduce((a, d) => a + d.tokens, 0);
  const seaLeft = seaCapOf(ctx, game, side) * 4 - game.seaCapUsed[side] * 4;
  const oos = game.units.filter((u) => u.side === side && onMap(u) && isCombatUnit(u) && u.outOfSupply);
  const refs = ctx.rules.supplyPanelRefs; // 타이틀의 규칙 번호 (진영 보급원·철도 없음)
  const rows = [
    `<div class="kv"><b>진영</b><span>${SIDE_KO[side]}${refs?.side ? ` (${refs.side[side]})` : ''}</span>`,
    // 보급원: 이름 있는 곳(도시·항구)을 먼저 이름으로, 나머지는 개수만 — 펼치면 헥스 번호 전부
    (() => {
      if (!src.length) return `<b>보급원</b><span><span class="bad">없음</span></span>`;
      const nm = (h: string) => map.hex(h)?.features.names?.[0];
      const seen = new Set<string>(); const named = src.filter((h) => { const n = nm(h); if (!n || seen.has(n)) return false; seen.add(n); return true; }), rest = src.length - Math.min(named.length, 4);
      const head = named.slice(0, 4).map((h) => `<a href="#" data-goto="${h}">${esc(nm(h)!)}</a>`).join(', ');
      const all = src.map((h) => `<a href="#" data-goto="${h}">${h}</a>`).join(' ');
      return `<b>보급원</b><span>${src.length}곳${head ? ` — ${head}` : ''}${rest > 0 ? `${head ? ' 외' : ''} <details class="srcall"><summary>${head ? `${rest}곳 ` : ''}헥스 번호</summary>${all}</details>` : ''}</span>`;
    })(),
    `<b>지도 위 SP</b><span>${fmtTokens(mapT)}</span>`,
    ...(boxes.length ? [`<b>박스 보급</b><span>${boxes.join(', ')} 무제한${ff ? ` · Floating Forces ${fmtTokens(ff)}` : ''}</span>`] : []),
    `<b>해상 수송</b><span>남음 ${fmtTokens(Math.max(0, seaLeft))} / ${seaCapOf(ctx, game, side)} SP</span>`,
    `<b>철도 수송</b><span>${railCapOf(ctx, game, side)} SP${railCapOf(ctx, game, side) ? '' : refs?.noRail ? ` (${refs.noRail})` : ' — 구역별 수송량 표 미입력, 수동'}</span>`,
    `<b>보급 부족</b><span class="${oos.length ? 'bad' : 'ok'}">${oos.length}유닛</span></div>`,
  ];
  const u = selUnits()[0];
  if (u && onMap(u) && isCombatUnit(u)) {
    const c = coverage(u.side);
    const ok = ctx.rules.alwaysSupplied?.(game, map, u) || inTraceSupply(game, ctx, u, c);
    const acc = accessibleDumps(game, ctx, u.side, u.hex!, u);
    const direct = acc.filter((a) => !a.via), viaHq = acc.filter((a) => a.via);
    const tot = (l: typeof acc) => (l.some((a) => a.dump.unlimited) ? '무제한' : fmtTokens([...new Map(l.map((a) => [a.dump.id, a.dump])).values()].reduce((s2, d) => s2 + d.tokens, 0)));
    rows.push(`<div style="margin-top:4px"><b>${esc(u.name)}</b>: 일반 보급 <span class="${ok ? 'ok' : 'bad'}">${ok ? '받음' : '못 받음'}</span> (12.6) · 쓸 수 있는 SP: 직접 ${tot(direct)}, 사령부 경유 ${tot(viaHq)}</div>`);
  }
  const ri = rangeInfo();
  if (ri) rows.push(`<div style="margin-top:4px">${esc(ri.text)}</div>`);
  $('supply').innerHTML = rows.join('');
}

function renderSide(): void {
  renderPlace();
  renderUnits();
  renderSupply();
  $('scen').innerHTML = scenarioPanel();
  renderLog();
}

// ---------------- 공중전 창 (14.3e) ----------------

/** 닫은 공중전 결과 (같은 결과를 다시 띄우지 않게) */
let airFightClosed = '';
/** 닫은 항공 임무 요약 (임무 식별 = 선언 때 기록 줄 위치), 결정 대기 중에 사용자가 펼친 임무 창 */
let missionClosed = -1;
let missionOpen = -1;
const MISSION_KO: Record<string, string> = { barrage: '포격/폭격', facility: '시설 포격/폭격', trainbusting: '항공 저지', antiship: '대함 포격/폭격', sweep: '전투기 소탕', hipshoot: '힙 샷', transport: '항공 수송', drop: '공수 강하', transfer: '기지 이동' };
/** 항공 임무 단계 띠: 선언 › 요격 › 공중전 › 중단 여부 › 대공·임무 › 귀환 › 끝 */
function missionFlow(cur: number): string {
  const F = ['선언', '요격', '공중전', '중단 여부', '대공·임무 판정', '귀환 기지', '요약'];
  return `<div class="afflow">${F.map((n, i) => `<span class="${i < cur ? 'done' : i === cur ? 'cur' : ''}">${i < cur ? '✓ ' : ''}${n}</span>`).join('<i>›</i>')}</div>`;
}
/** 임무가 진행 중이면 지금 단계 번호 */
function missionStage(): number {
  if (game.airCombat) return 2;
  const pi = game.pendingIntercept;
  if (pi) return pi.stage === 'abort' ? 3 : 1;
  if (game.pendingReturn) return 5;
  return game.lastMission?.done ? 6 : 4;
}
const acKey = (ac: AirCombatState) => `${ac.mission.target}|${ac.kind}|${ac.initIds.join(',')}|${ac.rounds.length}`;

/** 항공 임무 창: 공중전 밖의 단계(요격 결정·중단 여부·대공·귀환)와 끝난 뒤 요약 — 사용자가 닫을 때까지 */
// ---- 단계별 항공 임무 (점검 목록 A2·A3·A4): 대공 → 포격력 → 열 이동 → 굴림 → 결과 / 공수 짐 하나씩 ----
/** 포격 단계에서 지금까지 보인 칸 (0 = 포격력만, 1 = 열 이동까지) */
let strikeShown = 0;
let strikeDropClosed = -1;
/** 단계별로 판정한 임무의 lastMission.logFrom (임무 창 대신 판정 카드·포격 창이 보여 줌) */
const stepwiseMissions = new Set<number>();
const STRIKE_KO: Record<string, string> = { barrage: '항공 포격', hipshoot: '힙 샷', facility: '시설 포격', trainbusting: '항공 저지', antiship: '대함 포격', drop: '공수 강하' };
function renderStrikeCard(el: HTMLElement): void {
  el.hidden = false; el.classList.remove('folded');
  const st = game.airStrike, ld = !st ? game.lastStrikeDrop : null;
  const A = (id: string) => game.aircraft.find((a) => a.id === id);
  const acImg = (a: GameState['aircraft'][number] | undefined, tag: string, cls = '') => { const f = a?.images?.[a.stepsLost && a.images[1] ? 1 : 0]; return `<div class="afc ${a?.dead ? 'dead' : cls}" title="${esc(a?.name ?? '')}">${f ? `<img src="${esc(counterUrl(f))}" alt="">` : `<span>${esc(a?.name ?? '?')}</span>`}<span class="tag">${esc(tag)}</span></div>`; };
  const fk = game.lastMission?.flak;
  const flakCard = fk ? `<div class="afstep"><div class="aflbl">대공 사격 (14.4) — 합계 ${fk.need} 이상이면 명중</div><div class="afdice">${fk.dice.map((d) => dieHTML(d, 'landed')).join('')}<span>+${fk.mod} = <b>${fk.dice[0]! + fk.dice[1]! + fk.mod}</b></span> <span class="chip ${fk.loss ? 'hit' : 'ok'}">${fk.loss ? '명중' : '명중 없음'}</span></div>${fk.loss ? `<div class="afnote">임무 손실표 ${dieHTML(fk.loss.die, 'landed')} → <b>${esc(fk.loss.victim)}</b> ${esc(fk.loss.result)}</div>` : ''}${fk.notes.length ? `<div class="afnote">수정치: ${esc(fk.notes.join(' · '))}</div>` : ''}</div>` : '';
  if (ld) {
    // 공수 끝: 짐마다 결과
    el.innerHTML = `<div class="afh"><b>🪂 공수 강하 → ${hexLink(ld.target)} · 결과</b><span>14.10d</span></div>`
      + `<div class="afzone" style="width:100%">${flakCard}${ld.results.map((r) => `<div class="afround"><span class="chip ${r.ok ? 'ok' : 'hit'}">${r.ok ? '성공' : '실패'}</span><span>${esc(r.name)}${r.hex ? ` → ${hexLink(r.hex)}` : ''}</span>${r.dice ? `<span class="muted">${r.dice.join('+')}${r.need ? ` (필요 ${r.need})` : ''}</span>` : ''}</div>`).join('')}</div>`
      + `<div class="afbtns">${btn('닫기', 'astclose')}</div>`;
    return;
  }
  if (!st) { el.hidden = true; return; }
  const ko = STRIKE_KO[st.opts.type] ?? '항공 임무';
  const planes = st.ids.map(A).filter(Boolean) as GameState['aircraft'];
  const isDrop = st.opts.type === 'drop', unitsTable = st.opts.type === 'barrage' || st.opts.type === 'hipshoot';
  const flakLbl = st.stage !== 'flak' && !fk ? '대공 없음' : '대공'; // 수송·공수가 적 경계 영공 밖이면 대공 사격이 없음 (14.4)
  const steps = isDrop ? ['요격·공중전', flakLbl, `짐 ${st.dropItems?.length ?? 0}개`, '귀환'] : ['요격·공중전', flakLbl, '포격력', ...(unitsTable ? ['열 이동'] : []), '굴림', '결과', '귀환'];
  // 지금 단계: 대공 → (포격력 → 열 이동은 '다음'으로 보임) → 굴림. 마지막 칸까지 보였으면 굴림이 지금 단계
  const lastBox = unitsTable ? 1 : 0;
  const cur = st.stage === 'flak' ? 1 : isDrop ? 2 : 2 + Math.min(strikeShown, lastBox) + (strikeShown >= lastBox ? 1 : 0);
  const flow = `<div class="afflow">${steps.map((n, i) => `<span class="${i < cur ? 'done' : i === cur ? 'cur' : ''}">${i < cur ? '✓ ' : ''}${n}</span>`).join('<i>›</i>')}</div>`;
  const roster = `<div class="afroster">${planes.map((a) => acImg(a, a.stepsLost ? '손상' : `${(a.stepsLost ? a.reduced : a.full).barrage || '—'}`)).join('')}</div>`;
  let body = '', btns = '';
  if (st.stage === 'flak') {
    const pv = flakPreview(game, ctx);
    body = `<div class="afstep"><div class="aflbl">대공 사격 (14.4) — 주사위 2개, 합계 ${pv?.need ?? 11} 이상이면 명중</div><div class="afnote">수정치: ${pv?.notes.length ? esc(pv.notes.join(' · ')) : '없음'} = <b>+${pv?.mod ?? 0}</b></div><div class="afdice">${dieHTML(0, 'idle')}${dieHTML(0, 'idle')}</div><div class="afnote">맞으면 임무 손실표(주사위 1개)로 맞는 기체를 정함 — ${isDrop ? '공수 판정' : '포격'}은 이 결과를 본 뒤에</div></div>`;
    btns = btn('🎲 대공 굴리기', 'astflak');
  } else if (st.stage === 'strike') {
    let pv: NonNullable<GameState['lastBarrage']> | null = null;
    try { const g2 = applyCommand(ctx, cloneState(game), cmd('strikeRoll')); pv = g2.lastBarrage && g2.lastBarrage !== game.lastBarrage ? g2.lastBarrage : null; } catch { pv = null; }
    const boxes = pv ? barrageStepBoxes(pv).filter((x) => x.name === '포격력' || x.name === '열 이동') : [];
    const n = Math.min(strikeShown, boxes.length - 1);
    body = flakCard + (boxes.length ? boxes.slice(0, n + 1).map((x) => x.html).join('') : `<div class="afnote">남은 기체로 ${esc(ko)} — 굴림 단계</div>`)
      + (n >= boxes.length - 1 ? `<div class="afstep"><div class="aflbl">${pv && pv.target !== 'units' && pv.target !== 'ship' ? '시설 포격표 굴림 (주사위 1개)' : '포격표 굴림 (주사위 2개)'}</div><div class="afdice">${dieHTML(0, 'idle')}${pv && pv.target !== 'units' && pv.target !== 'ship' ? '' : dieHTML(0, 'idle')}</div></div>` : '');
    btns = n < boxes.length - 1 ? btn(`다음 ▶ ${boxes[n + 1]!.name}`, `astnext:${n + 1}`) : btn('🎲 포격 굴리기', 'astroll');
  } else {
    const items = st.dropItems ?? [], idx = st.dropIdx ?? 0;
    const nm = (x: string) => (x === 'T' ? '보급 1T' : U(x)?.name ?? x);
    const done = (st.dropResults ?? []).map((r) => `<div class="afround"><span class="chip ${r.ok ? 'ok' : 'hit'}">${r.ok ? '성공' : '실패'}</span><span>${esc(r.name)}${r.hex ? ` → ${hexLink(r.hex)}` : ''}</span>${r.dice ? `<span class="muted">${r.dice.join('+')}${r.need ? ` (필요 ${r.need})` : ''}</span>` : ''}</div>`).join('');
    const nextU = items[idx] && items[idx] !== 'T' ? U(items[idx]!) : undefined;
    body = flakCard + done + `<div class="afstep"><div class="aflbl">짐 ${idx + 1}/${items.length} — 공수 성공 굴림 (14.10d${ctx.rules.airDrop?.scatter?.includes(st.side) && nextU ? ' · 산개 먼저' : ''})</div><div class="afroster">${nextU ? `<div class="afc" title="${esc(nextU.name)}">${faceImage(nextU) ? `<img src="${esc(counterUrl(faceImage(nextU)!))}" alt="">` : esc(nextU.name)}</div>` : '<span class="afbig" style="font-size:16px">보급 1T</span>'}</div><div class="afdice">${dieHTML(0, 'idle')}${dieHTML(0, 'idle')}</div><div class="afnote">남은 짐: ${esc(items.slice(idx + 1).map(nm).join(', ') || '없음')}</div></div>`;
    btns = btn(`🎲 ${nm(items[idx] ?? 'T')} 판정`, 'astdrop');
  }
  el.innerHTML = `<div class="afh"><b>✈ ${esc(ko)} → ${hexLink(st.target)}</b><span>${SIDE_KO[st.side]} · 14.4 · ${isDrop ? '14.10d' : st.opts.type === 'trainbusting' ? '14.8' : '14.7 · 10.0'}</span></div>`
    + flow + `<div class="afside"><h4>임무기 ${planes.length}</h4>${roster}</div>`
    + `<div class="afzone" style="width:100%">${body}</div>`
    + `<div class="afbtns">${btns}</div>`;
}

function renderMissionWindow(el: HTMLElement, m: NonNullable<GameState['lastMission']>): void {
  el.hidden = false;
  const stage = missionStage();
  const tgt = m.target, tName = placeName(tgt);
  const where = map.hex(tgt) ? (tName && tName !== tgt ? `${esc(tName)} (${hexLink(tgt)})` : hexLink(tgt)) : esc(tName);
  const head = `✈ 항공 임무 · ${esc(MISSION_KO[m.type] ?? m.type)} → ${where}`;
  const A = (id: string) => game.aircraft.find((a) => a.id === id);
  const fate = (id: string) => { const a = A(id); return !a || a.dead ? '격추' : a.stepsLost ? '손상' : a.active ? '활성' : '비활성'; };
  // hide: 굴림을 한 단계씩 보여 주는 동안에는 결과(격추·손상)를 미리 드러내지 않음
  const cards = (ids: string[], hide = false) => ids.map((id) => {
    const a = A(id); const f = a ? a.images?.[!hide && a.stepsLost && a.images[1] ? 1 : 0] : null; const t = hide ? '임무 중' : fate(id);
    return `<div class="afc ${t === '격추' ? 'dead' : ''}" title="${esc(a?.name ?? id)}${a?.base ? ` · ${esc(placeName(a.base))}` : ''}">${f ? `<img src="${esc(counterUrl(f))}" alt="">` : `<span>${esc(a?.name ?? id)}</span>`}<span class="tag">${t}</span></div>`;
  }).join('');
  const ac = game.lastAirCombat && game.lastAirCombat.mission.target === m.target ? game.lastAirCombat : null;
  const acLine = ac ? `<div class="afnote">공중전 ${ac.rounds.length}라운드: ${ac.rounds.map((r, i) => `${i + 1}R ${r.losses.map((l) => `${esc(l.name)} ${l.killed ? '격추' : l.hit ? '이탈·손실' : '이탈'}`).join(', ') || '손실 없음'}`).join(' · ') || '교전 없음'}</div>` : '';
  // 대공·임무 판정 (14.4·10.0): 굴림을 한 단계씩 — 사용자가 '다음'을 눌러 확인한 뒤에 귀환 기지·요약으로
  if (stage >= 4) {
    const boxes: Array<{ name: string; html: string }> = [];
    const fk = m.flak;
    if (fk) {
      const sum = fk.dice.reduce((x, y) => x + y, 0), tot = sum + fk.mod, hit = tot >= fk.need;
      boxes.push({ name: '대공 굴림', html: `<div class="afstep"><div class="aflbl">대공 사격 굴림 (주사위 2개, 14.4)</div><div class="afdice">${fk.dice.map((d) => dieHTML(d, 'landed')).join('')}<span>${fk.mod ? ` + ${fk.mod}` : ''} = <b>${tot}</b></span></div>`
        + `<div class="afnote">${fk.notes.length ? esc(fk.notes.join(' · ')) + ' · ' : ''}${fk.need} 이상이면 명중</div></div>` });
      boxes.push({ name: '대공 결과', html: `<div class="afstep"><div class="aflbl">대공 결과</div><div class="afbig">${hit ? '명중' : '빗나감'}</div>${fk.loss ? `<div class="afnote">손실 기체 굴림 ${dieHTML(fk.loss.die, 'landed')} → ${esc(fk.loss.victim)} ${esc(fk.loss.result)}</div>` : ''}</div>` });
    }
    const b = game.lastBarrage;
    if (b && b.fire === 'air' && b.id >= m.logFrom) boxes.push(...barrageStepBoxes(b).map((x) => ({ name: `임무 ${x.name}`, html: x.html })));
    if (boxes.length) {
      const rv = revealBoxes(`ms${m.logFrom}`, boxes);
      if (!rv.done) {
        el.hidden = false; el.classList.remove('folded');
        el.innerHTML = `<div class="afh"><b>${head}</b><span>14.4·10.0</span></div>`
          + missionFlow(4) + `<div class="afstat">대공·임무 판정 — '다음'을 눌러 한 단계씩</div>`
          + `<div class="afroster" style="justify-content:center">${cards(m.aircraftIds, true)}</div>`
          + `<div class="afzone" style="max-width:560px;margin:0 auto;width:100%">${rv.html}</div>`;
        return;
      }
    }
  }
  if (!m.done) {
    // 결정이 창 밖(아래 결정 칸·지도)에 있는 동안은 접힌 막대로 — 지도를 가리지 않게. 펼치면 지금까지의 경과
    const pi = game.pendingIntercept, pr = game.pendingReturn;
    const now = pi?.stage === 'abort' ? '임무측: 남은 임무기로 계속할지 정하는 중 (진행 탭의 결정 칸)' : pi ? '방어측: 요격할지 정하는 중 (진행 탭의 결정 칸·지도의 경계 영공)' : pr ? '돌아갈 기지를 고르는 중 (지도의 초록 기지 또는 진행 탭의 결정 칸)' : '진행 중';
    if (missionOpen !== m.logFrom) {
      el.classList.add('folded');
      el.innerHTML = `<span class="foldt">${head} · ${esc(now)}</span>${btn('경과 보기', 'mopen')}`;
      return;
    }
    el.classList.remove('folded');
    el.innerHTML = `<div class="afh"><b>${head}</b><span>14.2f <button class="foldbtn" data-act="mfold" title="접고 지도에서 고르기">접기 ▾</button></span></div>`
      + missionFlow(stage) + `<div class="afstat">${esc(now)}</div>`
      + `<div class="afroster" style="justify-content:center">${cards(m.aircraftIds)}</div>` + acLine
      + `<div class="afrounds">${game.log.slice(m.logFrom).filter((l) => l.trim()).slice(-12).map((l) => `<div class="afround">${hexLinks(esc(l.trim()))}</div>`).join('')}</div>`;
    return;
  }
  // 끝: 요약 (닫을 때까지)
  el.classList.remove('folded');
  const lines = (m.lines ?? []).map((l) => l.trim()).filter(Boolean);
  const keyLines = lines.filter((l) => /요격|공중전|격추|이탈|대공|명중|DG|손실|포격|노획|파괴|수송|강하|귀환|비활성|취소|결과|→/.test(l));
  const alive = m.aircraftIds.filter((id) => fate(id) !== '격추').length;
  const verdict = lines.some((l) => /임무 취소/.test(l)) ? '임무 취소 — 목표에 닿은 기체 없음' : `임무 기체 ${m.aircraftIds.length}기 중 ${alive}기 귀환`;
  el.innerHTML = `<div class="afh"><b>${head}</b><span>임무 끝</span></div>`
    + missionFlow(6) + `<div class="afstat">${esc(verdict)}</div>`
    + `<div class="afroster" style="justify-content:center">${cards(m.aircraftIds)}</div>` + acLine
    + `<div class="afrounds">${(keyLines.length ? keyLines : lines).slice(0, 24).map((l) => `<div class="afround">${hexLinks(esc(l))}</div>`).join('')}</div>`
    + `<div class="afbtns">${btn('닫기', 'mclose')}</div>`;
}

function renderAirFight(): void {
  const el = document.getElementById('airfight'); if (!el) return;
  if (game.airStrike && game.lastMission) stepwiseMissions.add(game.lastMission.logFrom); // 단계별로 판정한 임무 — 끝난 뒤 임무 창이 대공을 다시 보여 주지 않게
  if (noticeQ.length && !replay) { el.hidden = true; return; } // 굴림 결과 알림을 먼저 확인
  const live = game.airCombat ?? null;
  const lm = !replay && game.lastMission && game.lastMission.logFrom !== missionClosed ? game.lastMission : null;
  const done = !live && game.lastAirCombat && acKey(game.lastAirCombat) !== airFightClosed ? game.lastAirCombat : null;
  // 공중전이 끝나면 먼저 그 결과(마지막 라운드 주사위 포함)를 '다음'을 누를 때까지 보여 주고, 그다음 임무 창이 이어서 — 요약을 닫을 때까지
  if (!live && !done && !replay && (game.airStrike || (game.lastStrikeDrop && game.lastStrikeDrop.logFrom !== strikeDropClosed))) { renderStrikeCard(el); return; }
  if (!live && !done && lm && !stepwiseMissions.has(lm.logFrom)) { renderMissionWindow(el, lm); return; }
  if (!live && !done && lm) { el.hidden = true; el.innerHTML = ''; return; }
  const ac = live ?? done;
  if (!ac || replay) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const me = mySide();
  const w = live ? airCombatWaiting(game) : null;
  const mine = !!w && (me === undefined || me === w.side);
  const can = new Set(mine ? w!.candidates.map((a) => a.id) : []);
  const A = (id: string) => game.aircraft.find((a) => a.id === id);
  const img = (a: GameState['aircraft'][number] | undefined, im?: string | null) => {
    const f = im ?? a?.images?.[a.stepsLost && a.images[1] ? 1 : 0];
    return f ? `<img src="${esc(counterUrl(f))}" alt="">` : `<span>${esc(a?.name ?? '?')}</span>`;
  };
  const card = (id: string) => {
    const a = A(id); if (!a) return '';
    const out = ac.aborted.includes(id);
    const f = airFace(a);
    const cls = a.dead ? 'dead' : out ? 'out' : can.has(id) ? 'can' : (ac.pickAtk === id ? 'up' : '');
    const tag = a.dead ? '격추' : out ? '이탈' : f.airCombatParen ? `(${f.airCombat})` : String(f.airCombat);
    return `<div class="afc ${cls}" ${can.has(id) ? `data-air-pick="${id}" role="button" tabindex="0"` : ''} title="${esc(a.name)} · 공중전 ${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}${a.stepsLost ? ' · 손상' : ''}">${img(a)}<span class="tag">${esc(tag)}</span></div>`;
  };
  const initKo = SIDE_KO[ac.initSide], otherKo = SIDE_KO[otherSide(ac.initSide)];
  const title = ac.kind === 'intercept' ? '요격 공중전' : '기지 공중전';
  const roleKo = (side: Side) => (ac.kind === 'intercept' ? (side === ac.initSide ? '요격측' : '임무측') : (side === ac.initSide ? '임무측' : '기지 방어측'));
  // 가운데 교전 구역: 지금 고른 공격기 대 (고르는 중) — 없으면 방금 라운드
  const last = ac.rounds[ac.rounds.length - 1];
  let zone = '';
  // 직접 굴리기: 고른 기체의 명령은 주사위를 굴릴 때까지 보류 — 그동안에도 고른 기체를 칸에 보여 줌
  const held = live && gate && gate.cmd.t === 'airPick' ? String(gate.cmd.a[0]) : null;
  const heldCard = (a: GameState['aircraft'][number]) => `<div class="afc up" title="${esc(a.name)}">${img(a)}<span class="tag">${esc(airFace(a).airCombatParen ? `(${airFace(a).airCombat})` : String(airFace(a).airCombat))}</span></div>`;
  if (live && !ac.pickAtk && held && A(held)) {
    // 방어측에 맞설 기체가 하나뿐이면 엔진이 자동으로 내보내고 곧바로 굴림 — 그 기체를 칸에 보여 줌 (14.3e B)
    const atk = A(held)!;
    const defSide = otherSide(atk.side);
    const defLeft = [...ac.initIds, ...ac.otherIds].map(A).filter((a): a is NonNullable<typeof a> => !!a && a.side === defSide && !a.dead && a.active && !ac.aborted.includes(a.id));
    const auto = defLeft.length === 1 ? defLeft[0]! : null;
    zone = `<div class="afduel">${heldCard(atk)}<span class="vs">VS</span>${auto ? heldCard(auto) : '<div class="afc empty">?</div>'}</div>`
      + `<div class="afcalc" style="font-size:14px;color:#b8c4d4">${auto ? `${esc(atk.name)} 대 ${esc(auto.name)} — 방어측(${SIDE_KO[defSide]})에 남은 기체가 하나라 자동으로 맞섬 · 주사위를 굴리면 판정` : `${esc(atk.name)}이(가) 먼저 나섬 — 주사위를 굴리면 방어측이 맞설 기체를 고름`}</div>`;
  } else if (live && ac.pickAtk) {
    const heldA = held && held !== ac.pickAtk ? A(held) : undefined;
    zone = heldA
      ? `<div class="afduel">${card(ac.pickAtk)}<span class="vs">VS</span>${heldCard(heldA)}</div><div class="afcalc" style="font-size:14px;color:#b8c4d4">${esc(heldA.name)}이(가) 맞섬 — 주사위를 굴리면 판정</div>`
      : `<div class="afduel">${card(ac.pickAtk)}<span class="vs">VS</span><div class="afc empty">?</div></div><div class="afcalc" style="font-size:14px;color:#b8c4d4">방어측이 맞설 기체를 고르는 중</div>`;
  } else if (last) {
    const lossTxt = last.losses.map((l) => `<span class="chip ${l.hit ? 'hit' : 'ab'}">${esc(l.name)} ${l.killed ? '격추' : l.hit ? '이탈 · 1스텝 손실' : '이탈'}</span>`).join('');
    zone = `<div style="font-size:12px;color:#b8c4d4">${ac.rounds.length}라운드 결과</div>`
      + `<div class="afduel"><div class="afc">${img(A(last.a), last.aImg)}</div><span class="vs">VS</span><div class="afc">${img(A(last.d), last.dImg)}</div></div>`
      + `<div style="display:flex;gap:6px;align-items:center">${last.dice.map((d) => dieHTML(d, 'landed')).join('')}</div>`
      + `<div class="afcalc">${last.dice.reduce((x, y) => x + y, 0)} + ${last.aRating} − ${last.dRating} = ${last.total}</div>`
      + `<div class="afres">${lossTxt}${last.losses.every((l) => !l.hit) ? '<span class="chip ok">손실 없음</span>' : ''}</div>`;
  } else zone = `<div class="afduel"><div class="afc empty">?</div><span class="vs">VS</span><div class="afc empty">?</div></div><div style="font-size:13px;color:#b8c4d4">공격측이 먼저 나설 기체를 고릅니다</div>`;
  const status = live
    ? (w ? `${ac.rounds.length + 1}라운드 · ${SIDE_KO[w.side]}(${roleKo(w.side)}) ${w.role === 'atk' ? '먼저 나설 기체를 고르세요 — 공중전 수치에 괄호가 없는 기체만' : `${esc(w.against?.name ?? '')}에 맞설 기체를 고르세요`}${mine ? '' : ' (상대가 고르는 중…)'}` : '굴리는 중…')
    : (() => {
      const left = (ids: string[]) => ids.filter((id) => { const a = A(id); return a && !a.dead && !ac.aborted.includes(id); }).length;
      const i = left(ac.initIds), o = left(ac.otherIds);
      const who = !i && !o ? '양쪽 모두 빠짐' : !i ? `${otherKo}만 남음` : !o ? `${initKo}만 남음` : '양쪽 모두 남음 (괄호 수치끼리는 싸우지 않음)';
      const tail = ac.kind === 'base' ? (i ? ' — 임무 계속' : ' — 임무 취소') : (left(ac.mission.missionIds) ? ' — 남은 임무기는 대공 사격으로' : ' — 임무 취소');
      return `공중전 끝 — ${ac.rounds.length}라운드 · ${who}${tail}`;
    })();
  const rounds = ac.rounds.map((r, i) => `<div class="afround"><span class="rn">${i + 1}R</span><div class="afc">${img(A(r.a), r.aImg)}</div><span>대</span><div class="afc">${img(A(r.d), r.dImg)}</div>`
    + `<span>${r.dice.join('+')} + ${r.aRating} − ${r.dRating} = <b>${r.total}</b></span>`
    + r.losses.map((l) => `<span class="chip ${l.hit ? 'hit' : 'ab'}">${esc(l.name)} ${l.killed ? '격추' : l.hit ? '이탈·손실' : '이탈'}</span>`).join('') + `</div>`).reverse().join('');
  const autoBtn = live ? (me === undefined ? btn('나머지 모두 자동', 'airauto:both') : me ? btn('내 쪽 나머지 자동', `airauto:${me}`) : '') : '';
  const fk = `${live ? 'L' : 'D'}|${ac.mission.target}|${ac.initIds.join(',')}`;
  el.classList.toggle('folded', airFoldKey === fk);
  if (airFoldKey === fk) { el.innerHTML = `<span class="foldt">✈ ${title} · ${status}</span>${btn('펼치기', 'afold:open')}`; return; }
  const tgt = ac.mission.target, tName = placeName(tgt);
  el.innerHTML = `<div class="afh"><b>✈ ${title} · ${map.hex(tgt) ? (tName && tName !== tgt ? `${esc(tName)} (${hexLink(tgt)})` : hexLink(tgt)) : esc(tName)}</b><span>14.3e · 공격측이 먼저 고르고 방어측이 맞설 기체를 고름 <button class="foldbtn" data-act="afold:close" title="잠시 접어 두고 지도 보기">접기 ▾</button></span></div>`
    + (live && lm && !lm.done ? missionFlow(2) : '')
    + `<div class="afstat">${status}</div>`
    + `<div class="afgrid"><div class="afside left ${ac.initSide}"><h4>${initKo} · ${roleKo(ac.initSide)}</h4><div class="afroster">${ac.initIds.map(card).join('')}</div></div>`
    + `<div class="afzone">${zone}</div>`
    + `<div class="afside right ${otherSide(ac.initSide)}"><h4>${otherKo} · ${roleKo(otherSide(ac.initSide))}</h4><div class="afroster">${ac.otherIds.map(card).join('')}</div></div></div>`
    + (rounds ? `<div class="afrounds">${rounds}</div>` : '')
    + `<div class="afbtns">${autoBtn}${live ? '' : btn(lm ? (lm.done ? '임무 요약 ▶' : '다음 ▶ (임무 계속)') : '닫기', 'airclose')}</div>`;
}

// ---------------- 지상 전투 창 (9.0) ----------------

/** 헥스 번호 링크: 누르면 열린 창을 접고 그 헥스로 날아가 잠깐 강조 */
let gotoFocus: HexId | null = null;
let gotoTimer = 0;
const hexLink = (h: string) => (map.hex(h) ? `<span class="hexgo" role="link" tabindex="0" data-act="hexgo:${esc(h)}" title="지도에서 ${esc(h)} 보기">${esc(h)}</span>` : esc(h));
/** 이미 이스케이프한 글 속 헥스 번호(12.34)를 링크로 — 규칙 번호(9.12e·12.4)는 그대로 */
/** 패널 줄 앞에 놓는 작은 카운터 그림 (누르면 고르기) — 이름만 늘어놓지 않게 */
const uThumb = (u: Unit): string => `<img class="uthumb${sel.has(u.id) ? ' sel' : ''}" src="${esc(counterUrl(faceImage(u) ?? ''))}" data-pick="u:${u.id}" title="${esc(u.name)}">`;
/** '이 유닛은 왜 안 되나' 줄: 카운터 그림 + 있는 헥스 + 까닭 (이름만 늘어놓지 않게) */
const whyRow = (u: Unit, why: string): string => `<div class="uline muted">${uThumb(u)}<span>${u.hex && map.hex(u.hex) ? `${hexLink(u.hex)} — ` : ''}${esc(why)}</span></div>`;
/** 이번 정비 페이즈에 이 기지에서 더 정비할 수 있는 수와 그 까닭 (지도 위: 레벨당 2기 15.1B·활성 한도 14.2a, 오프맵: 타이틀 한도) */
function refitRoom(base: string, side: Side): { n: number; why: string } | null {
  if (isOffMap(base)) {
    const name = base.slice(4), lim = ctx.rules.offMapRefitLimit?.[name];
    if (lim === undefined) return { n: Infinity, why: '오프맵 기지 — 한도 없음' };
    const used = game.offMapRefitUsed?.[name] ?? 0;
    return { n: Math.max(0, lim - used), why: `${name} 페이즈당 ${lim}기 (이미 ${used}기)` };
  }
  const ab = airbaseAt(game, base); if (!ab) return null;
  if (ab.refitted) return { n: 0, why: '이번 페이즈에 이미 정비함 (15.1A)' };
  const perLevel = (featureOn(game, ctx.rules, 'slowRefit') ? ctx.rules.refitPerLevel?.(side) : undefined) ?? 2;
  const max = ab.strip ? 1 : ab.level * perLevel;
  const room = activeAirLimit(game, base) - activeAirAt(game, base);
  return room < max ? { n: Math.max(0, room), why: `활성 한도 ${activeAirLimit(game, base)}기 중 ${activeAirAt(game, base)}기 활성 (14.2a)` } : { n: max, why: ab.strip ? '공중 활주로 1기 (15.1B)' : `레벨 ${ab.level} × ${perLevel}기 (15.1B)` };
}
const hexLinks = (html: string) => html.replace(/(^|[\s(·,:→])(\d{1,2}\.\d{2})(?![\d.a-z])/g, (_m, pre: string, h: string) => pre + hexLink(h));

/** 전투 보급 지정 (12.4: 어느 저장소에서 낼지는 플레이어가). 열쇠(목표·유닛·전투)가 바뀌면 기본값으로 */
let supKey = '';
let supPlan: SupplyPlan | null = null;
let supView: { def: SupplyPlan; max: Record<string, number>; rows: SupRow[]; need: number; to: HexId[]; side: Side | null } | null = null;
/** 이번 그리기에서 보급원 표가 보였나 (보였으면 지도에 보급이 오는 길) */
let supShown = false;
/** 항공 정비 단계에서 보급원 표를 연 기지 */
let refitSupBase: string | null = null;
/** 보급원을 지도에서: 저장소 헥스를 누를 때마다 그 헥스에서 모자란 만큼(다시 누르면 뺌), 다 차면 창으로 돌아감 */
function supMapPick(): void {
  if (!supView) return;
  const v = supView;
  const sum = (p: SupplyPlan) => Object.values(p).reduce((a, n) => a + n, 0);
  const cur = supPlan ?? v.def;
  const t = (n: number) => (n >= 999 ? '무제한' : fmtTokens(n));
  startPick(`보급원 — 저장소 헥스를 누르면 거기서 (지정 ${t(sum(cur))} / 필요 ${t(v.need)}, 다시 누르면 뺌, 다른 곳 = 끝)`, new Set(v.rows.map((r) => r.hex)), (h) => {
    const p: SupplyPlan = { ...(supPlan ?? v.def) };
    const here = v.rows.filter((r) => r.hex === h);
    if (here.some((r) => p[r.id])) for (const r of here) delete p[r.id];
    else {
      let rest = v.need - sum(p);
      for (const r of here) { const take = Math.min(r.tokens, Math.max(0, rest)); if (take > 0) { p[r.id] = take; rest -= take; } }
    }
    supPlan = p;
    if (sum(p) < v.need) supMapPick(); else render();
  }, undefined, true); // 창을 접고 지도에서 (보급이 오는 길이 지도에 그려짐)
}
type SupRow = { id: string; hex: string; tokens: number; direct: boolean; via: string[]; route?: string };
function supplyRows(side: Side, units: Unit[], g: GameState = game): SupRow[] {
  const m = new Map<string, SupRow>();
  for (const u of units) for (const a of accessibleDumps(g, ctx, side, u.hex!, u)) {
    const r = m.get(a.dump.id) ?? m.set(a.dump.id, { id: a.dump.id, hex: dumpHex(g, a.dump) ?? '?', tokens: a.dump.unlimited ? 999 : a.dump.tokens, direct: false, via: [] }).get(a.dump.id)!;
    if (!a.via) {
      r.direct = true;
      // 실제로 지나는 경로 (12.3a: 저장소·인접 헥스에서 5 MP 차량 — 적 ZOC는 무효화된 곳만, 4.5a B)
      if (!r.route && map.hex(r.hex) && map.hex(u.hex!)) { const dp = drawPath(g, ctx, side, r.hex, u.hex!); if (dp) r.route = `${dp.path.join(' › ')} (${dp.mp} MP)`; }
    }
    else { const hq = g.units.find((x) => x.id === a.via); if (hq?.hex && !r.via.includes(hq.hex)) r.via.push(hq.hex); }
  }
  return [...m.values()].sort((a, b) => a.tokens - b.tokens);
}
/** 방어측 기본 지불 = 엔진과 같은 순서 (방어 유닛마다 닿는 저장소에서, ★ → 작은 것부터) */
function defaultDefPlan(side: Side, defs: Unit[], cost: number): SupplyPlan {
  for (const u of defs) {
    const acc = accessibleDumps(game, ctx, side, u.hex!, u);
    const pref = new Set(acc.filter((a) => a.preferred).map((a) => a.dump.id));
    const ds = [...new Map(acc.map((a) => [a.dump.id, a.dump])).values()].sort((a, b) => Number(pref.has(b.id)) - Number(pref.has(a.id)) || a.tokens - b.tokens);
    if (ds.reduce((x, d) => x + (d.unlimited ? 999 : d.tokens), 0) < cost) continue;
    const plan: SupplyPlan = {}; let k = cost;
    for (const d of ds) { const t = Math.min(d.unlimited ? 999 : d.tokens, k); if (t) { plan[d.id] = t; k -= t; } if (!k) break; }
    return plan;
  }
  return {};
}
/** 지금 보급원 표에서 낼 저장소마다 보급이 오는 길: 직접이면 저장소 → 유닛(12.3a 경로), 사령부면 저장소 → HQ → 유닛(12.3b) */
function supRoutes(): Array<{ path: HexId[]; n: number; hq?: boolean; label: string }> {
  const v = supView; if (!v || !v.to.length) return [];
  const plan = supPlan ?? v.def;
  const side = v.side ?? acting() ?? 'allied';
  const out: Array<{ path: HexId[]; n: number; hq?: boolean; label: string }> = [];
  const seen = new Set<string>();
  for (const r of v.rows) {
    if (!plan[r.id] || !map.hex(r.hex) || seen.has(r.hex)) continue;
    seen.add(r.hex);
    if (r.direct) {
      if (v.to.includes(r.hex)) { out.push({ path: [r.hex], n: out.length + 1, label: `${r.hex} 저장소 — 쓰는 유닛과 같은 헥스 (직접)` }); continue; }
      for (const to of v.to) { const dp = map.hex(to) ? drawPath(game, ctx, side, r.hex, to) : null; if (dp && dp.path.length > 1) { out.push({ path: dp.path, n: out.length + 1, label: `${r.hex} 저장소 → ${to} (직접 ${dp.mp} MP, 12.3a)` }); break; } }
    } else if (r.via[0]) {
      const hq = r.via[0];
      const dp = drawPath(game, ctx, side, r.hex, hq);
      out.push({ path: dp && dp.path.length > 1 ? dp.path : [r.hex, hq], n: out.length + 1, label: `${r.hex} 저장소 → ${hq} HQ (12.3b)` });
      for (const to of v.to) if (to !== hq && map.hex(to)) out.push({ path: [hq, to], n: out.length + 1, hq: true, label: `${hq} HQ → ${to} (HQ가 던짐)` });
    }
  }
  return out;
}
/** 같은 헥스·같은 길(직접 경로 / 거치는 사령부)의 저장소 묶음 — 표의 한 줄 */
function groupSupRows(rows: SupRow[]): SupRow[][] {
  const m = new Map<string, SupRow[]>();
  for (const r of rows) { const k = `${r.hex}|${r.direct ? `d|${r.route ?? ''}` : `h|${r.via.join(',')}`}|${r.tokens >= 999 ? 'u' : ''}`; (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
  return [...m.values()];
}
/** 보급원 표: 닿는 저장소마다 헥스(링크)·남은 양·직접/사령부, 낼 양 −/+ */
function supplyTable(key: string, rows: SupRow[], def: SupplyPlan, need: number, editable: boolean, what: string, to: HexId[] = [], side: Side | null = null): { html: string; ok: boolean; plan: SupplyPlan | undefined } {
  if (supKey !== key) { supKey = key; supPlan = null; }
  const plan = supPlan ?? def;
  supView = { def, max: Object.fromEntries(rows.map((r) => [r.id, r.tokens])), rows, need, to: [...new Set(to)], side };
  supShown = need > 0 && rows.length > 0;
  const routes = supShown ? supRoutes() : [];
  const sum = Object.values(plan).reduce((a, n) => a + n, 0);
  const ok = sum === need;
  const t = (n: number) => (n >= 999 ? '무제한' : n ? fmtTokens(n) : '0');
  const html = `<div class="supbox"><div class="suph"><b>${esc(what)}</b> — 지정 <b class="${ok ? '' : 'bad'}">${t(sum)}</b> / 필요 ${t(need)}${editable && rows.length ? ` <button data-act="sup:map" title="창을 접고 지도에서 저장소 헥스를 눌러 고름">🗺 지도에서 고르기</button>` : ''}${editable && supPlan ? ` <button data-act="sup:reset">기본값으로</button>` : ''}</div>`
    // 같은 헥스·같은 길(직접 경로 또는 거치는 사령부)의 저장소는 한 줄로 — 시나리오의 SP 카운터가 저장소 여럿으로 올라와 '28.10 1SP · 직접'이 여러 번 보이던 것. −/+는 묶음 안 저장소에 차례로
    + (rows.length ? groupSupRows(rows).map((g) => {
      const r = g[0]!, ids = g.map((x) => x.id).join(',');
      const tok = g.reduce((a, x) => a + x.tokens, 0), amt = g.reduce((a, x) => a + (plan[x.id] ?? 0), 0);
      return `<div class="sprow ${amt ? 'on' : ''}">${hexLink(r.hex)}<span class="spsrc">${t(tok)} · ${r.direct ? `직접${r.route ? ` <span class="muted" title="적 ZOC는 아군 전투 유닛이 있는 헥스에서만 지나감 (4.5a B·4.5b). 이동·혼란 모드 유닛은 ZOC가 없음 (4.5)">경로 ${hexLinks(esc(r.route))}</span>` : ''}` : `사령부 ${r.via.map(hexLink).join(', ')}`}</span>`
        + `<span class="spamt">${editable ? `<button data-act="sup:-:${ids}" ${amt ? '' : 'disabled'}>−</button>` : ''}<b>${t(amt)}</b>${editable ? `<button data-act="sup:+:${ids}" ${amt < tok ? '' : 'disabled'}>+</button>` : ''}</span></div>`;
    }).join('')
      : '<div class="afnote">닿는 저장소 없음</div>')
    + (routes.length ? `<div class="afnote">지도의 주황 화살표가 보급이 오는 길: ${routes.map((r) => `<b>${r.n}</b> ${esc(r.label)}`).join(' · ')}</div>` : '')
    + `<div class="afnote">기본은 ★ 표시한 저장소 → 작은 저장소부터 (큰 SP를 덜 쪼갬). 헥스 번호를 누르면 지도에서 보여 줍니다</div></div>`;
  return { html, ok, plan: supPlan ?? undefined };
}

/** 닫은 전투 결과 (같은 결과를 다시 띄우지 않게), 접은 단계 */
let cbClosed = -1;
let cbFoldKey: string | null = null;
/** 카운터를 눌러 정한 손실 순서 (AR 다음, 9.11a) */
let lossPicked: string[] = [];
let lossBase: string[] = [];

/** 방금 스텝을 잃은 유닛 (전투 창 카운터에 −1·✕ 표시): 전투 id → 유닛 id → 표시 */
let lossMarks: { id: number; m: Map<string, string> } | null = null;
let lossBefore: Map<string, { lost: number; dead: boolean }> | null = null;
function lossSnap(): void { const p = game.pending; lossBefore = p ? new Map([...p.attackerIds, ...p.defenderIds].map((id) => { const u = U(id); return [id, { lost: u?.stepsLost ?? 0, dead: !!u?.dead }]; })) : null; }
function lossDiff(): void {
  const p = game.pending ?? game.lastCombat; if (!p || !lossBefore) return;
  const m = new Map(lossMarks && lossMarks.id === p.id ? lossMarks.m : []);
  for (const [id, b] of lossBefore) { const u = U(id); if (!u) continue; const d = (u.stepsLost ?? 0) - b.lost; if (u.dead && !b.dead) m.set(id, '✕ 제거'); else if (d > 0) m.set(id, `−${d} 스텝`); }
  lossMarks = { id: p.id, m }; lossBefore = null;
}
const lossMark = (id: string): string | undefined => { const p = game.pending ?? game.lastCombat; return p && lossMarks?.id === p.id ? lossMarks.m.get(id) : undefined; };
/** 손실 순서 준비: 전투·유닛 묶음이 바뀌면 처음부터 */
function ensureLoss(ids: string[], arId: string): void {
  const key = `${game.pending?.id}|${ids.join(',')}`;
  if (lossFor !== key) { lossFor = key; lossOrder = ids.filter((id) => id !== arId); lossBase = [...lossOrder]; lossPicked = []; }
}

/** 오버런 선언 (8.0): 이동 중인 스택으로 적 헥스를 누르면 전투 창에서 보급원을 고르고 확정 */
let ovDecl: { ids: string[]; hex: HexId } | null = null;

/** 전투 창에 띄울 것: 처리 중인 전투, 공격 선언(목표를 고름), 오버런 선언, 방금 끝난 전투 */
type PendingCombat = NonNullable<GameState['pending']>;
function combatFightState(): { mode: 'decl'; t: AttackTarget } | { mode: 'ovr'; ids: string[]; hex: HexId } | { mode: 'live'; p: PendingCombat } | { mode: 'done'; p: PendingCombat } | null {
  if (replay) return null;
  if (game.pending) return { mode: 'live', p: game.pending };
  const st = step();
  if (ovDecl) {
    // 이동 단계가 끝났거나 유닛이 움직였으면 취소
    const us = ovDecl.ids.map(U).filter((u) => u && onMap(u));
    if (!st.groundMove || us.length !== ovDecl.ids.length || us.some((u) => u.hex !== us[0]!.hex || hexDistance(u.hex!, ovDecl!.hex) !== 1) || !combatUnitsAt(game, ovDecl.hex, otherSide(us[0]!.side)).length) ovDecl = null;
    else return { mode: 'ovr', ids: ovDecl.ids, hex: ovDecl.hex };
  }
  if ((st.id === 'cb.combat' || st.id === 'ex.combat') && selHex && !game.pendingIntercept && !game.airCombat) {
    const t = combatTargets().get(selHex);
    if (t) return { mode: 'decl', t };
  }
  const lc = game.lastCombat;
  if (lc && lc.id !== cbClosed && !game.airCombat) return { mode: 'done', p: lc };
  return null;
}

/** 닫은 포격 결과 (같은 결과를 다시 띄우지 않게) */
let brClosed = -1;
/** 포격 판정의 단계별 칸 (10.0a·c): 포격력 → 열 이동 → 굴림 → 결과. 포격 창·항공 임무 창이 한 칸씩 '다음'으로 보여 줌 */
function barrageStepBoxes(b: NonNullable<GameState['lastBarrage']>): Array<{ name: string; html: string }> {
  const unitsTable = b.target === 'units', twoDice = unitsTable || b.target === 'ship';
  const out: Array<{ name: string; html: string }> = [];
  out.push({ name: '포격력', html: `${b.supply ? `<div class="afnote" style="margin-bottom:6px">① 준비 — ${esc(b.supply)}</div>` : ''}<div class="afstep"><div class="aflbl">포격력${b.firers.length ? ` · ${esc(b.firers.join(', '))}` : ''}</div><div class="afcalc">${+b.strength.toFixed(2)} → ${esc(b.startCol)} 열</div></div>` });
  if (unitsTable) out.push({ name: '열 이동', html: `<div class="afstep"><div class="aflbl">열 이동 (지형·관측·밀도·진지 …)</div><div class="afres">${b.shifts.length ? b.shifts.map((x) => `<span class="chip ab">${esc(x)}</span>`).join('') : '<span class="chip ok">이동 없음</span>'}</div><div class="afnote">최종 열 <b>${esc(b.col)}</b>${b.spotted === false ? ` · 관측자 없음${b.spotWhy ? ` — ${esc(b.spotWhy)}` : ''}` : ''}</div></div>` });
  out.push({ name: '굴림', html: `<div class="afstep"><div class="aflbl">${twoDice ? '포격표 굴림 (주사위 2개)' : '시설 포격표 굴림 (주사위 1개)'}</div><div class="afdice">${b.dice.map((d) => dieHTML(d, 'landed')).join('')}<span>= <b>${b.dice.reduce((x, y) => x + y, 0)}</b></span></div></div>` });
  out.push({ name: '결과', html: `<div class="afstep"><div class="aflbl">결과</div><div class="afbig">${esc(unitsTable ? (b.result === '-' ? '효과 없음' : b.result) : b.target === 'ship' ? `${b.result === '-' ? '효과 없음' : b.result} → ${b.effect}` : b.effect)}</div>${b.target === 'ship' ? '<div class="afnote">함선: 숫자 = 그 수만큼 피격(피격마다 DG 결과도), 1/2 = 주사위 4–6 피격·1–3 DG, DG 상태에서 DG = 피격 (18.3d)</div>' : ''}${unitsTable && b.effect !== b.result && !(b.result === '-' && b.effect === '효과 없음') ? `<div class="afnote">${esc(b.effect)}</div>` : ''}</div>` });
  return out;
}
/** 한 단계씩 보여 주는 판정 (사용자가 '다음'을 눌러야 다음 굴림·결과): 판정 key → 지금까지 보인 칸 수 */
const reveal = new Map<string, number>();
const revealN = (key: string) => reveal.get(key) ?? 1;
/** 보인 칸까지 + '다음 ▶' 버튼 (다 보였으면 null을 돌려 부르는 쪽이 끝 버튼을 그림) */
function revealBoxes(key: string, boxes: Array<{ name: string; html: string }>): { html: string; done: boolean; cur: number } {
  const n = Math.min(revealN(key), boxes.length);
  const done = n >= boxes.length;
  return { html: boxes.slice(0, n).map((x) => x.html).join('') + (done ? '' : `<div class="afbtns">${btn(`다음 ▶ ${boxes[n]!.name}`, `rvnext:${key}`)}${btn('모두 보기', `rvall:${key}:${boxes.length}`)}</div>`), done, cur: n };
}

/** 포병·함포 포격 창 (10.0): 포격력 → 열 이동 → 굴림 → 결과를 한 단계씩 ('다음'), 닫을 때까지. 항공 포격은 항공 임무 창이 보여 줌 */
function renderBarrageWindow(el: HTMLElement): boolean {
  const b = game.lastBarrage;
  if (!b || replay || (b.fire === 'air' && !b.stepwise) || b.id === brClosed) return false; // 항공 포격은 단계별로 굴린 것만 (그 밖에는 항공 임무 창)
  el.hidden = false; el.classList.remove('folded');
  const fireKo = b.fire === 'naval' ? '함포 사격' : b.fire === 'air' ? (b.target === 'trainbusting' ? '항공 저지' : '항공 포격') : '포병 포격';
  const tgtKo = b.target === 'units' ? '유닛' : b.target === 'port' ? '항구' : b.target === 'airbase' ? '항공 기지' : b.target === 'ship' ? '함선' : '항공 저지';
  const unitsTable = b.target === 'units';
  const boxes = barrageStepBoxes(b);
  if (brSkip && !reveal.has(`br${b.id}`)) { reveal.set(`br${b.id}`, Math.max(1, boxes.findIndex((x) => x.name === '굴림') + 1)); brSkip = false; }
  const rv = revealBoxes(`br${b.id}`, boxes);
  const flow = ['준비', ...boxes.map((x) => x.name), '요약'];
  const cur = rv.done ? flow.length - 1 : rv.cur; // 0 = 준비(끝남), 보인 칸 다음이 지금
  el.innerHTML = `<div class="afh"><b>💥 ${fireKo} → ${hexLink(b.hex)} · ${tgtKo}</b><span>${unitsTable ? '10.0a' : b.target === 'ship' ? '18.3c·d' : '10.0c'}</span></div>`
    + `<div class="afflow">${flow.map((n, i) => `<span class="${i < cur ? 'done' : i === cur ? 'cur' : ''}">${i < cur ? '✓ ' : ''}${n}</span>`).join('<i>›</i>')}</div>`
    + `<div class="afstat">${rv.done ? `${SIDE_KO[b.side]} ${fireKo} 끝 — ${esc(b.effect)}` : `${SIDE_KO[b.side]} ${fireKo} — '다음'을 눌러 한 단계씩`}</div>`
    + `<div class="afzone" style="max-width:560px;margin:0 auto;width:100%">${rv.html}</div>`
    + (rv.done ? `<div class="afbtns">${btn('닫기', 'brclose')}</div>` : '');
  return true;
}

/** 포격 판정 창 ① 준비: 쏠 포병·함선, 보급원 표(지도 경로), 포격 버튼 — 쏘면 같은 창이 포격력 → 열 → 굴림 → 결과로 이어짐 */
// ---- ALT 상륙 (18.5f): 진행 탭의 상륙 대기 → 묶음 짜기 → 묶음마다 굴림 → 결과 → 요약 ----
/** 묶음 짜기 중인 헥스: 유닛 → 묶음 번호 */
let altPick: { hex: string; asg: Record<string, number>; n: number } | null = null;
/** 지금 헥스에서 결과를 본(확인한) 묶음 수 — 결과 카드 → '다음'을 눌러야 다음 굴림 카드 */
let altAck = 0;
/** 닫은 요약 (lastAlt.id) */
let altClosed = -1;
const ALT_KO = { ok: '성공', mixed: '혼합', fail: '실패' } as const;
const ALT_CLS = { ok: 'ok', mixed: 'ab', fail: 'hit' } as const;
function altQueueHtml(): string {
  const side = acting();
  const q = (game.altQueue ?? []).filter((x) => x.side === side);
  if (!q.length || step().id !== 'mv.move') return '';
  const hexes = [...new Set(q.map((x) => x.hex))];
  const rows = hexes.map((h) => {
    const { lcs, units } = altQueuedCargo(game, h);
    const re = units.reduce((a, u) => a + cargoRE(u), 0);
    return `<li>${hexLink(h)} — ${esc(lcs.map((x) => x.name).join('·'))}, ${+re.toFixed(2)} RE${units.length ? ` <span class="strip" style="display:inline-flex">${units.map(uThumb).join('')}</span>` : ''} ${btn(`🎲 ALT 굴리기 ▶`, `altgo:${h}`, '18.5f: 이 헥스의 짐을 3 RE 묶음으로 짜고 묶음마다 굴림 — 시작하면 이번 페이즈 상륙정 이동은 끝')}</li>`;
  }).join('');
  return `<div class="todo-alt" style="border:1px solid #5d9ad4;border-radius:8px;background:rgba(47,93,138,.18);padding:6px 9px;margin:4px 0"><b>상륙 대기 ${hexes.length}헥스</b> <span class="muted">(18.5f — 상륙정 이동을 다 끝낸 뒤 헥스마다 굴림. 상륙 후 이동은 모든 ALT 뒤)</span><ul style="margin:4px 0 0;padding-left:18px">${rows}</ul></div>`;
}
function altCard(u: Unit, extra = '', act?: string, dead = false): string {
  const f = faceImage(u);
  return `<div class="afc ${dead ? 'dead' : act ? 'can' : ''}" ${act ? `data-act="${act}" role="button" tabindex="0"` : ''} title="${esc(u.name)} · ${+cargoRE(u).toFixed(2)} RE">${f ? `<img src="${esc(counterUrl(f))}" alt="">` : `<span>${esc(u.name)}</span>`}<span class="tag">${esc(extra || `${+cargoRE(u).toFixed(2)} RE`)}</span></div>`;
}
function altTableHtml(fail: number, mixed: number, total?: number): string {
  const hit = total === undefined ? -1 : total <= fail ? 0 : total <= mixed ? 1 : 2;
  const c = (i: number, t: string) => `<span class="chip ${['hit', 'ab', 'ok'][i]}" style="${hit === i ? 'outline:2px solid #ffde3b' : hit >= 0 ? 'opacity:.45' : ''}">${t}</span>`;
  return `<div class="afres">${c(0, `실패 ≤${fail}`)}${c(1, `혼합 ${fail + 1}–${mixed}`)}${c(2, `성공 ${mixed + 1}+`)}</div>`;
}
function altResultHtml(hex: string, side: Side, r: import('./engine/logistics').AltRoll, label: string): string {
  const us = r.unitIds.map((id) => U(id)).filter(Boolean) as Unit[];
  const ln = altLine(game, ctx, hex, side, []);
  const what = r.res === 'fail' ? '짐의 절반(올림)을 무작위로 잃고 (18.5f C), 남은 유닛 DG · 이 묶음 몫의 상륙정 파괴' : r.res === 'mixed' ? '유닛은 모두 상륙하지만 DG · 이 묶음 몫의 상륙정 파괴' : '모두 상륙 — 상륙 후 이동은 MA의 ½ (모든 ALT 뒤, 18.5h)';
  return `<div class="afstep"><div class="aflbl">${esc(label)} — ALT 굴림</div><div class="afdice">${r.dice.map((d) => dieHTML(d, 'landed')).join('')}<span>${r.drm ? `${r.drm > 0 ? '+' : ''}${r.drm} ` : ''}= <b>${r.total}</b></span></div>${altTableHtml(ln.failMax, ln.mixedMax, r.total)}</div>`
    + `<div class="afstep"><div class="aflbl">결과</div><div class="afbig">${ALT_KO[r.res]}</div><div class="afnote">${what}</div><div class="afroster" style="justify-content:center">${us.map((u) => altCard(u, u.dead ? '✕ 제거' : r.res === 'ok' ? '상륙' : 'DG · 상륙', undefined, !!u.dead)).join('')}</div></div>`;
}
function renderAltWindow(el: HTMLElement): boolean {
  if (replay) return false;
  const run0 = game.altRun, last = game.lastAlt;
  const flowHtml = (cur: number) => `<div class="afflow">${['묶음 짜기', '굴림', '결과', '요약'].map((n, i) => `<span class="${i < cur ? 'done' : i === cur ? 'cur' : ''}">${i < cur ? '✓ ' : ''}${n}</span>`).join('<i>›</i>')}</div>`;
  const head = (hex: string, sub: string) => `<div class="afh"><b>🚢 ALT 상륙 → ${hexLink(hex)}</b><span>${esc(sub)} · 18.5f</span></div>`;
  const gname = (i: number) => `묶음 ${String.fromCharCode(65 + i)}`;
  if (run0) {
    const k = run0.rolls.length;
    if (altAck > k) altAck = k;
    el.hidden = false; el.classList.remove('folded');
    const ln = altLine(game, ctx, run0.hex, run0.side, []);
    if (k > altAck) { // 방금 굴린 묶음의 결과
      el.innerHTML = head(run0.hex, `${gname(k - 1)} 결과 · ${k}/${run0.groups.length}`) + flowHtml(2)
        + `<div class="afzone" style="max-width:600px;margin:0 auto;width:100%">${altResultHtml(run0.hex, run0.side, run0.rolls[k - 1]!, gname(k - 1))}</div>`
        + `<div class="afbtns">${btn(`다음 ▶ ${gname(k)}`, `altack:${k}`)}</div>`;
      return true;
    }
    const g = run0.groups[k]!.map((id) => U(id)).filter(Boolean) as Unit[];
    const gl = altLine(game, ctx, run0.hex, run0.side, g);
    el.innerHTML = head(run0.hex, `${gname(k)} · ${k + 1}/${run0.groups.length}`) + flowHtml(1)
      + `<div class="afstat">${gname(k)} 굴림 — 다른 묶음은 이 결과를 본 뒤에 굴립니다</div>`
      + `<div class="afzone" style="max-width:600px;margin:0 auto;width:100%"><div class="afstep"><div class="aflbl">ALT 표 — ${esc(ln.key)} 줄 (헥스의 가장 어려운 지형, 18.5f A)</div>${altTableHtml(ln.failMax, ln.mixedMax)}<div class="afnote">수정치: ${gl.mods.length ? esc(gl.mods.map(([n, v]) => `${n} ${v > 0 ? '+' : ''}${v}`).join(', ')) : '없음'}</div></div>`
      + `<div class="afroster" style="justify-content:center">${g.length ? g.map((u) => altCard(u)).join('') : '<span class="muted">유닛 없음 (보급만)</span>'}</div>`
      + `<div class="afstep"><div class="aflbl">ALT 굴림 (주사위 2개)</div><div class="afdice">${dieHTML(0, 'idle')}${dieHTML(0, 'idle')}</div></div></div>`
      + `<div class="afbtns">${btn('🎲 주사위 굴리기', 'altroll')}</div>`;
    return true;
  }
  if (altPick) {
    const p = altPick;
    const { units } = altQueuedCargo(game, p.hex);
    if (!units.length) { altPick = null; return false; }
    for (const u of units) if (p.asg[u.id] === undefined || p.asg[u.id]! >= p.n) p.asg[u.id] = 0;
    const max = altMaxGroups(units);
    const boxes = Array.from({ length: p.n }, (_, i) => {
      const us = units.filter((u) => p.asg[u.id] === i);
      const re = us.reduce((a, u) => a + cargoRE(u), 0);
      const over = us.length > 1 && re > 3;
      const lc = altQueuedCargo(game, p.hex).lcOf;
      return `<div style="border:1px dashed ${over ? '#ff7a7a' : 'rgba(201,162,39,.55)'};border-radius:10px;padding:6px 8px;margin:4px 0;width:100%"><div style="display:flex;flex-wrap:wrap;gap:0 8px;justify-content:space-between;font-size:13px"><b style="color:#ffde7a;white-space:nowrap">${gname(i)} — ${+re.toFixed(2)} RE</b><span class="${over ? 'bad' : 'muted'}">${over ? '3 RE 넘음' : `수정치: ${esc(altLine(game, ctx, p.hex, units[0]!.side, us).mods.map(([n, v]) => `${n} ${v > 0 ? '+' : ''}${v}`).join(', ') || '없음')}`}</span></div><div class="afroster">${us.map((u) => altCard(u, `${+cargoRE(u).toFixed(2)} RE · ${game.ships.find((x) => x.id === lc[u.id])?.name ?? ''}`, `altmv:${u.id}`)).join('') || '<span class="muted">비었음</span>'}</div></div>`;
    }).join('');
    const tot = units.reduce((a, u) => a + cargoRE(u), 0);
    el.hidden = false; el.classList.remove('folded');
    el.innerHTML = head(p.hex, `묶음 짜기 · ${+tot.toFixed(2)} RE`) + flowHtml(0)
      + `<div class="afstat">${+tot.toFixed(2)} RE → 최소 ${max}묶음 (3 RE까지) — 카운터를 누르면 다음 묶음으로 옮깁니다. 기본은 실은 순서대로</div>`
      + `<div class="afzone" style="max-width:640px;margin:0 auto;width:100%">${boxes}<div class="afnote">묶음마다 실은 상륙정 몫이 함께 갑니다 — 실패·혼합이면 그 묶음 몫의 상륙정이 파괴 (18.5f B·C). 굴림 수는 가장 적게.</div></div>`
      + `<div class="afbtns">${btn('취소', 'altcancel')}${btn('실은 순서로 되돌리기', 'altreset')}${btn('이 묶음으로 굴리기 ▶', 'altstart')}</div>`;
    return true;
  }
  if (last && last.id !== altClosed && last.side === acting()) {
    const k = last.rolls.length;
    el.hidden = false; el.classList.remove('folded');
    if (altAck < k) { // 마지막 묶음의 결과
      const i = k - 1;
      el.innerHTML = head(last.hex, `${gname(i)} 결과 · ${k}/${k}`) + flowHtml(2)
        + `<div class="afzone" style="max-width:600px;margin:0 auto;width:100%">${altResultHtml(last.hex, last.side, last.rolls[i]!, gname(i))}</div>`
        + `<div class="afbtns">${btn('요약 ▶', `altack:${k}`)}</div>`;
      return true;
    }
    const rows = last.rolls.map((r, i) => `<div class="afround"><span class="rn">${String.fromCharCode(65 + i)}</span><span class="chip ${ALT_CLS[r.res]}">${ALT_KO[r.res]} (${r.total})</span><span>${esc(r.units.join(', ') || '짐 없음')}</span>${r.killed.length ? `<span class="bad">✕ ${esc(r.killed.join(', '))}</span>` : ''}</div>`).join('');
    const lcs = last.lcs.map((x) => `${esc(x.name)}: ${x.dead ? '<span class="bad">파괴</span>' : `남음${x.capacity !== undefined ? ` ${x.capacity}포인트` : ''}`}`).join(' · ');
    const left = new Set((game.altQueue ?? []).filter((q) => q.side === last.side).map((q) => q.hex)).size;
    el.innerHTML = head(last.hex, '요약') + flowHtml(3)
      + `<div class="afzone" style="max-width:600px;margin:0 auto;width:100%"><div class="afrounds">${rows}</div><div class="afnote">상륙정 — ${lcs}</div>`
      + `<div class="afnote">${left ? `남은 상륙 대기 ${left}헥스 — 진행 탭에서 이어서 굴리세요. 상륙 후 이동(18.5h)은 모든 ALT가 끝난 뒤 (18.5f D)` : '이번 페이즈 ALT 끝 — 상륙한 유닛은 MA의 ½로 움직일 수 있습니다 (18.5h, 연료 무료)'}</div></div>`
      + `<div class="afbtns">${btn('닫기', `altclose:${last.id}`)}</div>`;
    return true;
  }
  return false;
}

/** 포격 창의 단계: 준비(보급원) 뒤 포격력 → 열 이동을 굴리기 전에 보여 주고, '굴림' 단계에서 주사위 (key가 바뀌면 준비로) */
let brSteps: { key: string; n: number; nav?: boolean } | null = null;
/** 포격 목표 종류 (10.0a 유닛 / 10.0c 항구·항공 기지) */
let brTarget: 'units' | 'port' | 'airbase' = 'units';
/** 다음 포격 결과 창은 굴림 칸부터 (포격력·열 이동은 준비 창에서 이미 봄) */
let brSkip = false;
/** 함포 대함 사격의 목표 함선 (18.3c) — 고르면 같은 단계 창으로 */
let brShip: string | null = null;
function brKey(): string { return `${brShip ?? brTarget}|${selHex}|${[...sel].sort().join(',')}|${[...selShip].sort().join(',')}|${JSON.stringify(supPlan)}|${shellsN}|${shellStr}`; }
/** 쏘기 전에 포격력·열 이동을 미리 (판의 복사본에 명령을 내 보고 굴림 전 값만 씀 — 주사위 값은 버림) */
function brPreview(): NonNullable<GameState['lastBarrage']> | string {
  const bt = selHex ? barrageTargets().get(selHex) : undefined;
  if (!bt) return '목표 없음';
  const ids = bt.arts.filter((u) => sel.has(u.id)).map((u) => u.id);
  const bplan = supPlan && supKey === `B|${selHex}|${ids.join(',')}` ? supPlan : undefined;
  try {
    const g2 = applyCommand(ctx, cloneState(game), brSteps?.nav ? cmd('naval', bt.ships.filter((x) => selShip.has(x.id)).map((x) => x.id), selHex!, brShip ? { shipId: brShip } : brTarget) : cmd('artillery', ids, selHex!, brTarget, bplan, brTarget === 'units' ? shellsN : 0, brTarget === 'units' && shellsN && shellStr !== null ? shellStr : undefined));
    return g2.lastBarrage ?? '포격 결과 없음';
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}
function renderBarragePrep(el: HTMLElement): boolean {
  const st = step(), side = actingSide(game.pos);
  if (replay || !side || !st.id.endsWith('barrage') || selAir.size || game.pending || (net && mySide() !== side)) return false;
  const bt = selHex ? barrageTargets().get(selHex) : undefined;
  if (!bt) return false;
  el.hidden = false; el.classList.remove('folded');
  const shipOnly = !combatUnitsAt(game, bt.hex, otherSide(side)).length;
  const flow = brTarget === 'units' && !shipOnly ? ['준비', '포격력', '열 이동', '굴림', '결과', '요약'] : ['준비', '포격력', '굴림', '결과', '요약'];
  el.innerHTML = `<div class="afh"><b>💥 포격 → ${hexLink(bt.hex)}</b><span>10.0a · 10.1</span></div>`
    + `<div class="afflow">${flow.map((n, i) => `<span class="${i === 0 ? 'cur' : ''}">${i + 1}. ${n}</span>`).join('<i>›</i>')}</div>`
    + `<div class="afstat">${shipOnly ? '① 준비 — 쏠 함선을 체크하고 노릴 적 함선을 고르세요' : '① 준비 — 쏠 유닛을 체크하고 보급원을 확인하세요. 포격 버튼을 누르면 다음 단계로'}</div>`
    + `<div class="afzone brprep" style="max-width:600px;margin:0 auto;width:100%;text-align:left">${barragePanel(bt, side)}</div>`;
  if (brSteps && brSteps.key !== brKey()) brSteps = null;
  if (brSteps) {
    // ② 포격력 → ③ 열 이동 → ④ 굴림 (여기서 주사위)
    const pv = brPreview();
    if (typeof pv === 'string') { brSteps = null; flash(pv); }
    else {
      const all = barrageStepBoxes(pv), gi = all.findIndex((x) => x.name === '굴림');
      const bx = all.slice(0, gi < 0 ? 2 : gi), R = bx.length + 1; // 굴림 단계 번호 (유닛 포격 3, 시설 포격 2)
      const n = Math.min(brSteps.n, R);
      const flow2 = ['준비', ...bx.map((x) => x.name), '굴림', '결과', '요약'];
      const flowSteps = flow2.map((nm, i) => `<span class="${i < n ? 'done' : i === n ? 'cur' : ''}">${i < n ? '✓ ' : ''}${i + 1}. ${nm}</span>`).join('<i>›</i>');
      const shipT = brShip ? game.ships.find((x) => x.id === brShip) : undefined;
      el.innerHTML = `<div class="afh"><b>💥 ${shipT ? `대함 사격 → ${esc(shipT.name)}` : brSteps.nav ? '함포 사격' : '포격'} → ${hexLink(bt.hex)}</b><span>${shipT ? '18.3c·d' : brSteps.nav ? '18.3' : '10.0a · 10.1'}</span></div>`
        + `<div class="afflow">${flowSteps}</div>`
        + `<div class="afstat">${n < R ? "'다음'을 눌러 한 단계씩 — 주사위는 굴림 단계에서" : '굴림 — 주사위를 굴리면 결과가 나옵니다'}</div>`
        + `<div class="afzone" style="max-width:560px;margin:0 auto;width:100%">${bx.slice(0, n).map((x) => x.html).join('')}`
        + (n >= R ? `<div class="afstep"><div class="aflbl">${pv.target !== 'units' && pv.target !== 'ship' ? '시설 포격표 굴림 (주사위 1개)' : '포격표 굴림 (주사위 2개)'}</div><div class="afdice">${dieHTML(0, 'idle')}${pv.target === 'units' || pv.target === 'ship' ? dieHTML(0, 'idle') : ''}</div></div>` : '')
        + `<div class="afbtns">${btn('← 준비로', 'brstep:0')}${n < R ? btn(`다음 ▶ ${flow2[n + 1]}`, `brstep:${n + 1}`) : btn('🎲 주사위 굴리기', brShip ? `nav:ship:${brShip}` : `${brSteps.nav ? 'nav' : 'art'}:${brTarget}`)}</div></div>`;
    }
  }
  return true;
}

function renderCombatFight(): void {
  const el = document.getElementById('cbfight'); if (!el) return;
  // 굴림 결과 알림을 먼저: 확인할 때까지 다음 절차 창을 띄우지 않음 (창이 알림을 가려 결과를 못 보던 것)
  if (noticeQ.length && !replay) { el.hidden = true; return; }
  const cs = combatFightState();
  if (!cs && (renderAltWindow(el) || renderBarrageWindow(el) || renderBarragePrep(el))) return;
  if (!cs) { el.hidden = true; el.innerHTML = ''; el.classList.remove('folded'); return; }
  el.hidden = false;
  const me = mySide();
  const isMine = (side: Side | null) => !!side && (me === undefined || me === side);
  const vs = viewerSide();
  const card = (u: Unit | undefined, o: { cls?: string; act?: string; tag?: string; badge?: string } = {}) => {
    if (!u) return '';
    const im = faceImage(u);
    const cls = u.dead ? 'dead' : o.cls ?? '';
    return `<div class="afc ${cls}" ${o.act && !u.dead ? `data-act="${o.act}" role="button" tabindex="0"` : ''} title="${esc(u.name)} · 공격 ${face(u).strength} · AR ${effectiveAR(u)} · ${stepsLeft(u)}스텝">`
      + (im ? `<img src="${esc(counterUrl(im))}" alt="">` : `<span>${esc(u.name)}</span>`)
      + (o.badge ? `<span class="bdg">${o.badge}</span>` : '') + `<span class="tag">${esc(u.dead ? '제거' : o.tag ?? `${face(u).strength} · AR${effectiveAR(u)}`)}</span></div>`;
  };
  // 전장의 안개 (4.9a·b): 상대 스택 속은 볼 수 없다 — 헥스마다 맨 위 보이는 유닛만, 나머지는 '?' 한 칸 (몇 개인지도 모름).
  // 전투 중 공개되는 것은 AR·대전차 효과·전체 전투력뿐 (판정 칸의 수치)
  const hideSide = (sd: Side) => !!vs && vs !== sd;
  const fogStack = (sd: Side, hexes: HexId[]) => {
    const tops = [...new Set(hexes)].map((h) => visibleTop(game.units.filter((x) => x.hex === h && x.side === sd && onMap(x)))).filter((x): x is Unit => !!x);
    return tops.map((t) => card(t, { tag: '보이는 유닛' })).join('') + `<div class="afc empty" title="전장의 안개 (4.9a): 적 스택 속은 볼 수 없음">?<span class="tag">스택 비공개</span></div>`;
  };
  const side = (cls: string, s: Side, role: string, body: string) => `<div class="afside ${cls} ${s}"><h4>${SIDE_KO[s]} · ${role}</h4><div class="afroster">${body}</div></div>`;
  // 전투 진행 단계 띠: 지금 어디쯤인지 (지난 단계 ✓, 지금 단계 강조)
  const FLOW = ['선언', '방어 보급', '기습', '전투 판정', '공격측 결과', '방어측 결과', '전진', '끝'];
  const flowBar = (cur: number, overrun: boolean) => `<div class="afflow">${FLOW.map((n, i) => `<span class="${i < cur ? 'done' : i === cur ? 'cur' : ''}">${i < cur ? '✓ ' : ''}${i === 6 && overrun ? '필수 전진' : n}</span>`).join('<i>›</i>')}</div>`;
  let flowHtml = '';
  const frame = (title: string, rule: string, status: string, left: string, zone: string, right: string, below: string, btns: string, fk: string) => {
    // 작업 패널 안이라 지도를 가리지 않음 — 지도에서 고르는 중(후퇴 도착지 등)에도 접지 않고 안내 한 줄만
    const folded = cbFoldKey === fk;
    el.classList.toggle('folded', folded);
    if (folded) { el.innerHTML = `<span class="foldt">⚔ ${title} · ${status}</span>${btn('펼치기', 'cbfold:open')}`; return; }
    el.innerHTML = `<div class="afh"><b>⚔ ${title}</b><span>${rule} <button class="foldbtn" data-act="cbfold:close" title="잠시 접어 두고 지도 보기">접기 ▾</button></span></div>`
      + (pick ? `<div class="afstat">🗺 지도에서 고르세요: ${esc(pick.label)} ${btn('취소', 'cbpickcancel')}</div>` : '')
      + flowHtml
      + `<div class="afstat">${status}</div>`
      + `<div class="afgrid">${left}<div class="afzone">${zone}</div>${right}</div>` + below
      + `<div class="afbtns">${btns}</div>`;
  };

  // ── 공격 선언: 목표를 고름 → 카운터를 눌러 공격에 넣고 빼기
  if (cs.mode === 'ovr') {
    flowHtml = flowBar(0, true);
    const us = cs.ids.map(U);
    const aside = us[0]!.side, dside = otherSide(aside);
    const mine = isMine(aside);
    const left = side('left', aside, '오버런 스택', us.map((u) => card(u)).join(''));
    const defs = combatUnitsAt(game, cs.hex, dside);
    const right = side('right', dside, '방어측', hideSide(dside) ? fogStack(dside, [cs.hex]) : defs.map((u) => card(u, { tag: `방어 ${face(u).strength} · AR${effectiveAR(u)}` })).join(''));
    // 연료(12.5b)를 먼저 내므로 그 뒤의 저장소로 보급원 표를 만든다 (모의 상태)
    const sim = JSON.parse(JSON.stringify(game)) as GameState;
    for (const u of us) { try { ensureFuel(sim, ctx, sim.units.find((x) => x.id === u.id)!); } catch { /* 연료 없음 — 확정 때 알림 */ } }
    const simUs = us.map((u) => sim.units.find((x) => x.id === u.id)!);
    const dp = defaultAttackPlan(sim, ctx, simUs);
    const raw = us.reduce((x, u) => x + face(u).strength, 0);
    const ar = arPool(us).find((u) => u.id === ovAr) ?? [...arPool(us)].sort((a, b) => effectiveAR(b) - effectiveAR(a))[0]!;
    const total = us.reduce((x, u) => x + attackCostFn(game, us)(u), 0);
    const zone = `<div class="aflbl">오버런 스택 표시 전투력 합</div><div class="afcalc">${raw} : ?</div>`
      + `<div class="afnote">3 MP를 쓰고 (8.1a) 이동 중 전투 · 기습은 9 이상/6 이하 (오버런)</div>`
      + arPickHtml(arPool(us), ar, 'o', mine, '공격측 AR 유닛 선언 (9.6 — 공격측이 먼저 밝힘)')
      + `<div class="afnote">공격 보급 ${fmtTokens(total)} (${independentsOnly(game, us) ? '독립 유닛만 — 스텝당 2T, 내부 비축 불가, 21.3' : '스텝당 1T, 12.4'})${dp.internal.length ? ` · 닿는 보급이 모자라 내부 비축 사용: ${esc(dp.internal.join(', '))}` : ''}${us.some((u) => needsFuel(u) && !hasFuel(game, ctx, u)) ? ' · 연료(12.5)를 먼저 냄' : ''}</div>`
      + `<div class="afnote">최종 전투력과 방어측 전투력·AR·승산은 판정 때 공개 (4.9b)</div>`;
    let supHtml = '', supOk = true, btns = '';
    if (mine) {
      const st2 = supplyTable(`O|${cs.hex}|${cs.ids.join(',')}`, supplyRows(aside, simUs, sim), dp.plan, dp.need, true, '공격 보급원', simUs.map((u) => u.hex!), aside);
      supHtml = st2.html; supOk = st2.ok;
      // 확정하기 전에 엔진으로 미리 해 봄 — 규칙상 안 되면 이유를 창 안에 (눌러도 아무 일 없는 것처럼 보이지 않게)
      let why = '';
      if (supOk) {
        const key = `O|${cs.hex}|${cs.ids.join(',')}`;
        try { applyCommand(ctx, game, cmd('overrun', cs.ids, cs.hex, true, supPlan && supKey === key ? supPlan : undefined)); }
        catch (e) { if (e instanceof RuleError) why = e.message; else throw e; }
      }
      if (why) supHtml += `<div class="afstat" style="color:#ff9b8f">⚠ 지금은 오버런할 수 없음: ${esc(why)}</div>`;
      btns = btn('취소', 'ovcancel') + (why ? `<button disabled title="${esc(why)}">⚔ 오버런 불가</button>` : supOk ? btn(`⚔ ${cs.hex} 오버런 (3 MP)`, 'ovgo', '연료를 내고 3 MP를 쓴 뒤 방어측이 보급을 낼지 정합니다') : `<button disabled title="보급원에서 낼 양의 합을 맞추세요">⚔ 보급 합을 맞추세요</button>`);
    }
    frame(`오버런 선언 → ${hexLink(cs.hex)}`, '8.0', mine ? '보급원을 확인하고 오버런을 확정하세요' : `${SIDE_KO[aside]} 플레이어가 오버런을 준비하는 중…`, left, zone, right, supHtml, btns, `O|${cs.hex}`);
    return;
  }
  if (cs.mode === 'decl') {
    flowHtml = flowBar(0, false);
    const t = cs.t;
    const aside = t.eligible[0]!.side, dside = otherSide(aside);
    const chosen = t.eligible.filter((u) => sel.has(u.id));
    const ar = arPool(chosen).find((u) => u.id === atkAr) ?? [...arPool(chosen)].sort((a, b) => effectiveAR(b) - effectiveAR(a))[0];
    const mine = isMine(aside);
    const left = side('left', aside, '공격측', t.eligible.map((u) => card(u, { cls: sel.has(u.id) ? 'up' : 'out', act: mine ? `cbsel:${u.id}` : undefined, badge: u === ar ? 'AR' : undefined })).join(''));
    const defs = combatUnitsAt(game, t.hex, dside);
    const fogged = hideSide(dside);
    const right = side('right', dside, '방어측', fogged ? fogStack(dside, [t.hex]) : defs.map((u) => card(u, { tag: `방어 ${face(u).strength} · AR${effectiveAR(u)}` })).join(''));
    let zone = '', btns = '', supHtml = '', supOk = true;
    if (!chosen.length) zone = `<div class="afduel"><div class="afc empty">?</div><span class="vs">VS</span><div class="afc empty">${esc(t.hex)}</div></div><div style="font-size:13px;color:#b8c4d4">공격할 유닛을 누르세요</div>`;
    else {
      try {
        const pv = previewAttack(game, ctx, chosen.map((u) => u.id), t.hex);
        const dp = defaultAttackPlan(game, ctx, chosen);
        const total = chosen.reduce((x, u) => x + attackCostFn(game, chosen)(u), 0);
        const sup = `<div class="afnote">공격 보급 ${fmtTokens(total)} (${independentsOnly(game, chosen) ? '독립 유닛만 — 스텝당 2T, 내부 비축 불가, 21.3' : '스텝당 1T, 12.4'})${dp.internal.length ? ` · 닿는 보급이 모자라 내부 비축 사용: ${esc(dp.internal.join(', '))}` : ''}</div>`;
        if (mine) {
          const st2 = supplyTable(`A|${t.hex}|${chosen.map((u) => u.id).join(',')}`, supplyRows(aside, chosen), dp.plan, dp.need, true, '공격 보급원', chosen.map((u) => u.hex!), aside);
          supHtml = st2.html; supOk = st2.ok;
        }
        // 4.9b: 방어측 전투력·AR·대전차 효과와 승산은 판정 때 서로 '최종 합'만 공개 — 선언 때는 내 쪽 정보와 공개 정보(지형·진지)만
        const raw = chosen.reduce((x, u) => x + face(u).strength, 0);
        zone = `<div class="aflbl">공격 유닛 표시 전투력 합</div><div class="afcalc">${raw} : ?</div>`
          + `<div class="afnote">방어 헥스 지형 ${CAT_KO[pv.cat]} (${esc(pv.defTerrain.label)})${pv.hedgehog ? ` · 진지 ${pv.hedgehog}` : ''}</div>`
          + arPickHtml(arPool(chosen), ar, 'a', mine, '공격측 AR 유닛 선언 (9.6 — 공격측이 먼저 밝힘)')
          + `<div class="afnote">지형·강 헥스변·대전차 효과를 넣은 최종 전투력과 방어측 전투력·AR·승산은 판정 때 공개됩니다 (4.9b)</div>${sup}${exploitNote(chosen)}`;
        btns += btn('전투 결과표', `chart:crt:${raw}::${pv.cat}::${pv.hedgehog}`, '전투 결과표 열기 (방어 전투력은 알 수 없음)');
      } catch (e) { zone = `<div class="bad">${esc((e as Error).message)}</div>`; }
    }
    const fs = ctx.rules.factionOf ? new Set(chosen.map((u) => ctx.rules.factionOf!(u.nationality))) : null;
    if (fs && fs.size > 1) zone = `<div class="bad">진영이 섞여 있음 — 한 공격에는 같은 진영만 (Sicily II 1.8a). 한쪽 유닛을 눌러 빼세요</div>` + zone;
    const blocked = t.blocked.length ? `<details class="afnote"><summary>인접했지만 공격할 수 없는 유닛 ${t.blocked.length}</summary>${t.blocked.map((b) => whyRow(b.unit, b.why)).join('')}</details>` : '';
    if (mine) {
      // AR 유닛은 가운데 'AR 유닛 선언' 칸에서 고름 (9.6)
      if (chosen.length < t.eligible.length) btns += btn('전부 넣기', 'atkall');
      btns += btn('목표 취소', 'atkcancel');
      if (chosen.length) btns += supOk ? btn(`⚔ ${t.hex} 공격 (${chosen.length}유닛)`, 'attack', '공격 보급을 낸 뒤 방어측이 보급을 낼지 정합니다 (9.5)') : `<button disabled title="보급원에서 낼 양의 합을 필요한 양에 맞추세요">⚔ 보급 합을 맞추세요</button>`;
    }
    const status = mine ? `공격할 유닛을 누르세요 — 노란 테두리 = 공격에 넣음, 흐림 = 뺌 (${chosen.length}/${t.eligible.length})` : `${SIDE_KO[aside]} 플레이어가 공격을 준비하는 중…`;
    frame(`공격 선언 → ${hexLink(t.hex)}`, '9.1 · 카운터를 눌러 넣고 빼기', status, left, zone, right, supHtml + blocked, btns, `D|${t.hex}`);
    return;
  }

  const p = cs.p, live = cs.mode === 'live';
  const aside = p.attackerSide, dside = otherSide(aside);
  const actor = live ? pendingSide() : null;
  const mine = live && isMine(actor);
  const kindKo = p.beach ? '해안 강습' : p.overrun ? '오버런' : '전투';
  const r = p.result, c = p.calc;
  flowHtml = flowBar(!live ? 7 : ({ defSupply: 1, surprise: 2, combatRoll: 3, attacker: 4, defender: 5, advance: 6, done: 7 } as Record<string, number>)[p.stage] ?? 2, p.overrun);
  // 결과 적용의 지금 단계 (엔진 p.rs — 아직 시작 전이면 손실이 있으면 '손실', 없으면 '옵션')
  const phaseOf = (st: 'attacker' | 'defender') => (p.rs?.stage === st ? p.rs.phase : (st === 'attacker' ? r.attacker.loss : r.defender.loss) ? 'loss' : 'option');
  // 손실을 정하는 쪽: 그 쪽 카운터를 눌러 순서 (이번 단계에서 잃는 스텝 수만큼)
  let lossSide: 'a' | 'd' | null = null, lossIds: string[] = [], lossN = 0, lossAr = '';
  if (live && mine && p.stage === 'attacker') { const ph = phaseOf('attacker'); lossSide = 'a'; lossIds = p.attackerIds.filter((id) => !U(id).dead); lossN = ph === 'loss' ? r.attacker.loss : ph === 'option' ? r.attacker.option : 0; lossAr = p.arAttacker; }
  if (live && mine && p.stage === 'defender') { const ph = phaseOf('defender'); lossSide = 'd'; lossIds = p.defenderIds.filter((id) => { const u = U(id); return u && !u.dead && u.hex === p.defenderHex; }); lossN = ph === 'loss' ? r.defender.loss : ph === 'option' ? r.defender.option : 0; lossAr = p.arDefender; }
  // 고를 것이 있을 때: 이번 단계 손실 + 이미 앞 단계(L)에서 잃은 스텝이 2 이상 — 첫 스텝은 AR 유닛(9.11c)이 입으므로,
  // L로 AR 유닛이 이미 잃었으면 옵션 손실 한 스텝도 소유자가 고름 (9.11a)
  const priorLoss = lossSide && (lossSide === 'a' ? phaseOf('attacker') : phaseOf('defender')) === 'option' ? (lossSide === 'a' ? r.attacker.loss : r.defender.loss) : 0;
  const ordering = !!lossSide && lossN + priorLoss >= 2 && lossIds.length > 1;
  if (ordering) ensureLoss(lossIds, lossAr);
  const lossBadge = (id: string) => (id === lossAr ? 'AR 먼저' : lossPicked.includes(id) ? '✓ 잃음' : undefined); // 9.11a·c: AR 유닛이 첫 스텝, 그다음은 고른 유닛
  const advancing = live && mine && p.stage === 'advance';
  const atkCard = (id: string) => {
    const u = U(id);
    if (advancing && p.suppliedAttackers.includes(id)) return card(u, { cls: sel.has(id) ? 'up can' : 'can', act: `cbsel:${id}`, badge: sel.has(id) ? '전진' : undefined });
    if (ordering && lossSide === 'a' && lossIds.includes(id)) return card(u, { cls: id === lossAr ? 'up' : 'can', act: id === lossAr ? undefined : `cbloss:${id}`, badge: lossBadge(id) });
    return card(u, { badge: lossMark(id) ?? (id === p.arAttacker && c ? 'AR' : undefined) });
  };
  const dsupPick = live && mine && p.stage === 'defSupply';
  const defsAlive = p.defenderIds.map(U).filter((u) => u && !u.dead);
  const bestD = [...defsAlive].sort((a, b) => effectiveAR(b) - effectiveAR(a))[0];
  const curDar = dsupPick ? (defsAlive.find((u) => u.id === defAr) ?? bestD)?.id : p.arDefender;
  const defCard = (id: string) => {
    const u = U(id);
    if (dsupPick && defsAlive.length > 1) return card(u, { cls: id === curDar ? 'up' : 'can', act: `cbdar:${id}`, badge: id === curDar ? 'AR' : undefined, tag: `방어 ${face(u).strength} · AR${effectiveAR(u)}` });
    if (ordering && lossSide === 'd' && lossIds.includes(id)) return card(u, { cls: id === lossAr ? 'up' : 'can', act: id === lossAr ? undefined : `cbloss:${id}`, badge: lossBadge(id) });
    return card(u, { badge: lossMark(id) ?? (id === p.arDefender && c ? 'AR' : undefined), tag: u && !u.dead && u.hex !== p.defenderHex ? `후퇴 → ${u.hex}` : undefined });
  };
  // 상대 쪽은 맨 위 보이는 유닛만 (판정 뒤에도 — 4.9b는 유닛을 보여 줄 필요가 없다고 함). 후퇴한 유닛은 옮겨 간 헥스의 맨 위
  const where = (ids: string[], fallback: HexId[]) => { const hs = ids.map(U).filter((u) => u && !u.dead && u.hex && !u.hex.startsWith('box:')).map((u) => u.hex!); return hs.length ? hs : fallback; };
  const left = side('left', aside, '공격측', hideSide(aside) ? fogStack(aside, where(p.attackerIds, p.attackHexes)) : p.attackerIds.map(atkCard).join(''));
  // 판정 전 방어측 내용은 공격측에게 가림 (4.9b)
  const right = side('right', dside, '방어측', hideSide(dside) ? fogStack(dside, where(p.defenderIds, [p.defenderHex])) : p.defenderIds.map(defCard).join(''));
  // 기록 줄: 상대 유닛 이름과 스텝 수는 가림 (4.9a — 상대의 스텝 손실은 알 수 없음)
  const oppUnits = vs ? [...p.attackerIds, ...p.defenderIds].map(U).filter((u) => u && u.side !== vs) : [];
  const ownOk = (l: string) => { const o = splitOwn(l); return !(o.side && vs && o.side !== vs); }; // 4.9: 상대 전용 줄(보급 출처·양, 내부 비축)은 뺌
  const redact = (l: string) => {
    l = splitOwn(l).text; // 한 진영 전용 줄은 아래에서 거름 (ownOk)
    if (!oppUnits.length) return l;
    let t = l, hit = false;
    for (const u of [...oppUnits].sort((a, b) => b.name.length - a.name.length)) if (t.includes(u.name)) { t = t.split(u.name).join('적 유닛'); hit = true; }
    return hit ? t.replace(/\s*\(\d+\/\d+\)/g, '') : t;
  };

  // 가운데: 판정 과정
  let zone = '';
  const chipsOf = (x: { loss: number; option: number; exploit?: number; dg?: boolean }, bad: string) => {
    const a = [x.loss ? `<span class="chip ${bad}">손실 ${x.loss}스텝</span>` : '', x.option ? `<span class="chip ab">옵션 ${x.option}</span>` : '', x.exploit ? `<span class="chip ok">돌파 e${x.exploit}</span>` : '', x.dg ? '<span class="chip ab">DG</span>' : ''].join('');
    return a || '<span class="chip ok">없음</span>';
  };
  if (c) {
    const sum = (d: number[]) => d.reduce((x, y) => x + y, 0);
    const sTxt = c.surprise === 'atk' ? `공격측 기습! ${c.shift}열 오른쪽 →` : c.surprise === 'def' ? `← 방어측 기습! ${c.shift}열 왼쪽` : '기습 없음';
    const th = p.overrun ? SURPRISE.overrun : SURPRISE.regular;
    const drmTxt = `${c.drm >= 0 ? '+' : '−'} ${Math.abs(c.drm)}`;
    zone = `<div class="afstep"><div class="aflbl">① 전투비 (9.7)</div><div class="afcalc">${c.att} : ${c.def} → ${esc(c.odds)}</div><div class="afnote">${CAT_KO[c.cat] ?? c.cat} · ${esc(c.terrain)}${c.supplied ? '' : ' · 방어측 보급 없음 (방어력 ½)'}${c.hog ? ` · 진지 ${c.hog}` : ''}</div></div>`
      + `<div class="afstep"><div class="aflbl">② 기습 (9.8) · AR ${c.arA.ar} − ${c.arD.ar} = DRM ${c.drm >= 0 ? '+' : ''}${c.drm}</div>`
      + (c.sDice.length
        ? `<div class="afdice">${c.sDice.map((d) => dieHTML(d, 'landed')).join('')}<span>${sum(c.sDice)} ${drmTxt}${c.hog ? ' − 1' : ''} = <b>${c.sMod}</b></span></div><div class="afres">${c.shift ? `<span class="afdice" title="기습 열 이동 주사위 (9.8)">${dieHTML(c.shift, 'landed')}</span>` : ''}<span class="chip ${c.surprise === 'atk' ? 'ok' : c.surprise === 'def' ? 'hit' : 'ab'}">${sTxt}</span></div><div class="afnote">최종 열 <b>${esc(c.colLabel)}</b>${c.shift ? ` (전투비 열에서 ${c.surprise === 'atk' ? '오른쪽' : '왼쪽'}으로 ${c.shift}열)` : ''}</div>`
        : `<div class="afnote">2d6 ${drmTxt}${c.hog ? ' − 1(진지)' : ''}: <b>${th.attacker} 이상</b> 공격측 기습 (1d6열 오른쪽) · <b>${th.defender} 이하</b> 방어측 기습 (1d6열 왼쪽)${p.overrun ? ' — 오버런' : ''}</div>`)
      + `</div>`
      + (c.sDice.length ? `<div class="afstep"><div class="aflbl">③ 전투 판정 (9.9) · ${esc(c.colLabel)} 열</div>`
        + (c.cDice.length
          ? `<div class="afdice">${c.cDice.map((d) => dieHTML(d, 'landed')).join('')}<span>${sum(c.cDice)} ${drmTxt}${c.hog ? ` − ${c.hog}` : ''} = <b>${c.cMod}</b></span></div><div class="afbig">${esc(r.text)}</div>`
          : `<div class="afnote">2d6 ${drmTxt}${c.hog ? ` − ${c.hog}(진지)` : ''} → ${esc(c.colLabel)} 열에서 결과</div>`)
        + `</div>` : '')
      + (c.cDice.length ? `<div class="afsplit"><div><div class="aflbl">공격측</div><div class="afres">${chipsOf(r.attacker, 'hit')}</div></div><div><div class="aflbl">방어측</div><div class="afres">${chipsOf(r.defender, 'ok')}</div></div></div>` : '');
  } else if (p.stage === 'defSupply' && p.pre) {
    const pre = p.pre, can = pre.defAvailT >= pre.defCost;
    zone = `<div class="aflbl">방어측 보급 결정 (9.5)</div>`
      + (hideSide(dside)
        ? `<div class="afnote">방어측이 보급을 낼지 정하는 중 — 방어측의 보급·유닛은 비공개 (4.9)</div>`
        : `<div class="afcalc">${fmtTokens(pre.defCost)}</div>`
          + `<div class="afnote">방어 RE 1 이하면 1T · 쓸 수 있는 SP ${pre.defAvailT >= 999 ? '무제한' : fmtTokens(pre.defAvailT)}${!can && pre.defInternal.length ? ` · 모자라면 내부 비축 (${esc(pre.defInternal.join(', '))})` : ''}</div>`
          + `<div class="afnote">내지 않으면 방어력이 절반 (9.5 B)</div>`
          + (() => {
            // 9.6: 공격측이 AR을 먼저 밝히고 방어측이 고른다 (4.9b: AR 값은 공개). AR 유닛은 첫 스텝 손실을 입으므로 낮은 AR을 고를 수도 있음
            const atkAr = pre.arAttacker ? effectiveAR(U(pre.arAttacker)) : Math.max(...p.attackerIds.map((i) => effectiveAR(U(i))));
            const cur = defsAlive.find((u) => u.id === curDar);
            const d = cur ? atkAr - effectiveAR(cur) : null;
            return `<div class="afnote">공격측이 밝힌 AR <b>${atkAr}</b> (9.6)${cur ? ` · 방어 AR 유닛 ${esc(cur.name)} AR ${effectiveAR(cur)} → DRM ${d! >= 0 ? '+' : ''}${d}` : ''}</div>`
              + arPickHtml(defsAlive.filter((u) => u.hex === p.defenderHex) as Unit[], cur, 'd', mine, `방어측 AR 유닛 (9.6 — 공격측 AR ${atkAr}을 본 뒤 고름)`);
          })()
          + (() => {
            // 9.4b: 방어 지형 고르기 — 헥스에 지형이 둘 이상일 때. 기본 = 방어측에 가장 유리한 것 (판정 때 자동 계산)
            const ts = defenseTerrainChoices(map, p.defenderHex, game.weather);
            if (ts.length < 2 || !mine) return '';
            const chip = (key: string, label: string) => `<button class="${(defTer ?? 'auto') === key ? 'primary' : ''}" data-act="cbter:${esc(key)}">${esc(label)}</button>`;
            return `<div class="aflbl" style="margin-top:6px">방어 지형 (9.4b)</div><div class="btns" style="justify-content:center">${chip('auto', '가장 유리한 것 (자동)')}${ts.map((t) => chip(t.key, `${t.label} · ${CAT_KO[t.cat] ?? t.cat}`)).join('')}</div>`;
          })())
      + p.summary.filter(ownOk).map((l) => `<div class="afnote">${hexLinks(esc(redact(l)))}</div>`).join('');
  } else zone = p.summary.filter(ownOk).map((l) => `<div class="afnote">${hexLinks(esc(redact(l)))}</div>`).join('');

  // 아래: 결과 적용 기록
  const eff = (p.effects ?? []).filter(Boolean);
  let below = eff.length ? `<div class="afrounds">${eff.map((l) => `<div class="afround">${hexLinks(esc(redact(l)))}</div>`).join('')}</div>` : '';

  let status = '', btns = '', defSupOk = true;
  const wait = (s: Side) => `${SIDE_KO[s]} 플레이어가 고르는 중…`;
  if (!live) {
    const alive = p.attackerIds.map(U).filter((u) => u && !u.dead);
    const outcome = !alive.length ? '공격측 전멸'
      : alive.some((u) => u.hex === p.defenderHex) ? `공격 유닛이 ${p.defenderHex}로 전진${p.overrun ? ' (오버런 필수 전진, 8.0)' : ''}`
      : p.attackerRetreated ? `공격측 후퇴 — 전진 없음${p.overrun ? ', 이번 이동 끝 (8.1f)' : ''}`
      : combatUnitsAt(game, p.defenderHex, dside).length ? `방어측이 ${p.defenderHex} 헥스를 지킴${p.overrun ? ' — 남은 MP로 이어서 이동·오버런 가능' : ''}` : '전진하지 않음';
    status = `${kindKo} 끝 — ${esc(r.text)} · ${esc(outcome)}`;
    btns = btn('닫기', 'cbclose');
  } else if (p.stage === 'defSupply') {
    if (mine && p.pre && p.pre.defAvailT >= p.pre.defCost) {
      const defsHere = defsAlive.filter((u) => u.hex === p.defenderHex) as Unit[];
      const st2 = supplyTable(`D|${p.id}`, supplyRows(dside, defsHere), defaultDefPlan(dside, defsHere, p.pre.defCost), p.pre.defCost, true, '방어 보급원', defsHere.map((u) => u.hex!), dside);
      below = st2.html + below; defSupOk = st2.ok;
    }
    status = mine ? `${SIDE_KO[dside]}: ${defsAlive.length > 1 ? 'AR 유닛을 고르고 (9.6) ' : ''}방어 보급을 낼지 고르세요 (9.5)` : wait(dside);
    if (mine && p.pre) {
      const can = p.pre.defAvailT >= p.pre.defCost;
      btns = btn('보급 안 냄 (방어력 ½)', 'dsup:hold') + (can && !defSupOk ? `<button disabled title="보급원에서 낼 양의 합을 맞추세요">보급 합을 맞추세요</button>` : btn(can ? `보급 ${fmtTokens(p.pre.defCost)} 내고 방어` : p.pre.defInternal.length ? '내부 비축으로 방어' : '보급 없음 — 그대로 진행', 'dsup:pay'));
    }
  } else if (p.stage === 'surprise') {
    status = mine ? `${SIDE_KO[aside]}(공격측): 기습 굴림 (9.8) — 기습이면 열을 옮겨 최종 전투비를 정합니다` : wait(aside);
    if (mine) btns = btn('🎲 기습 굴리기 (9.8)', 'srl', '2d6 + DRM — 기습이면 1d6만큼 열 이동');
  } else if (p.stage === 'combatRoll') {
    status = mine ? `${SIDE_KO[aside]}(공격측): ${c?.surprise ? '기습으로 열이 옮겨졌습니다' : '기습 없음'} — ${esc(c?.colLabel ?? '')} 열에서 전투 굴림 (9.9)` : wait(aside);
    if (mine) btns = btn(`🎲 전투 굴리기 (9.9) · ${c?.colLabel ?? ''} 열`, 'crl');
  } else if (p.stage === 'attacker' || p.stage === 'defender') {
    // 결과 적용: 손실(L) → 옵션 중 손실로 낼 수 → 남은 옵션만큼 후퇴 (9.10·9.11·9.12) — 한 단계씩
    const isA = p.stage === 'attacker';
    const st = isA ? 'attacker' : 'defender';
    const rr = isA ? r.attacker : r.defender;
    const sd = isA ? aside : dside;
    const who = `${SIDE_KO[sd]}(${isA ? '공격측' : '방어측'})`;
    const ph = phaseOf(st);
    const o = rr.option;
    const alive = (isA ? p.attackerIds : p.defenderIds).map(U).filter((u) => u && !u.dead && (isA || u.hex === p.defenderHex));
    const pre = !isA && p.overrun && !p.attackerRetreated ? '<span class="muted">방어측이 헥스를 비우면 오버런 유닛은 모두 자동으로 들어갑니다 (8.0)</span><br>' : '';
    const order = ordering ? ` — ${isA ? '왼쪽' : '오른쪽'} 카운터를 눌러 스텝을 잃을 유닛을 고르세요 (✓ 표시. ${ph === 'option' && rr.loss > 0 ? 'AR 유닛은 L에서 이미 잃음' : 'AR 유닛이 첫 스텝을 잃음'}, 모두 한 스텝씩 잃기 전엔 둘째 스텝 없음 9.11c)` : '';
    const reset = ordering && lossPicked.length ? btn('다시 고르기', 'cblossreset') : '';
    if (ph === 'loss') {
      status = pre + (mine ? `${who}: ① 손실 L${rr.loss} 먼저 적용 (9.10a)${o ? ` — 그다음 옵션 ${o}` : ''}${order}` : wait(sd));
      if (mine) btns = reset + btn(`손실 ${rr.loss}스텝 적용`, 'rsl');
    } else if (ph === 'option' && o > 0 && alive.length) {
      const forced = isA ? !!p.beach : !!p.defenderRule?.optionsAsLosses;
      const ignorable = !isA && (p.attackerRetreated || !p.attackerIds.some((id) => !U(id).dead)) && !p.defenderRule?.optionsAsLosses;
      const tip = isA ? (p.overrun ? '후퇴하면 전진할 수 없고 이번 이동이 끝남 (8.1f, 9.12g B)' : '후퇴하면 전진할 수 없음 (9.12g B)') : '';
      status = pre + (mine ? `${who}: ② 옵션 ${o} — 몇 스텝을 손실로 낼지 고르세요. 나머지는 그만큼 후퇴 (9.10b)${forced ? ` · ${isA ? '해안 강습은 옵션 전부 손실 (18.6a C)' : esc(p.defenderRule!.rule)}` : ''}${ignorable ? ' · 공격측이 후퇴(또는 전멸)해 옵션을 무시할 수 있음 (9.10c)' : ''}${order}` : wait(sd));
      if (mine) {
        const b: string[] = [];
        if (ignorable) b.push(btn('옵션 무시 (9.10c)', 'rsi'));
        for (let k = forced ? o : 0; k <= o; k++) b.push(btn(k === o ? `손실 ${k}스텝 (후퇴 없음)` : `손실 ${k}스텝 → ${o - k}헥스 후퇴`, `rso:${k}`, o - k ? tip : ''));
        btns = reset + b.join('');
      }
    } else if (ph === 'retreat') {
      const n = p.rs?.ret ?? 0;
      const hexes = new Set(alive.map((u) => u!.hex));
      status = pre + (mine ? `${who}: ③ ${n}헥스 후퇴 (9.12) — 도착지를 지도에서 고르거나 자동 경로. 스택을 나눠 유닛마다 다른 곳으로 보낼 수도 있음 (9.12c)` : wait(sd));
      if (mine) btns = (hexes.size === 1 ? btn(`🗺 도착지를 지도에서 (${n}헥스)`, 'rsrpick') : '') + (alive.length > 1 ? btn(hexes.size > 1 ? '유닛마다 도착지 고르기 (9.12c)' : '유닛마다 따로 후퇴 (9.12c)', 'rsrsplit', hexes.size > 1 ? '여러 헥스에서 공격한 유닛을 하나씩 골라 도착지를 정함 — 안 고르면 자동 경로' : '유닛을 하나씩 골라 도착지를 정함 — 같은 곳을 고르면 함께 감') : '') + btn('자동 경로로 후퇴', 'rsr');
    } else {
      status = pre + (mine ? `${who}: ${rr.loss || o || (rr as { dg?: boolean }).dg ? '남은 결과 없음' : '결과 없음'} — 확인` : wait(sd));
      if (mine) btns = btn('확인', 'rsok');
    }
  } else if (p.stage === 'advance') {
    const can = p.suppliedAttackers.map(U).filter((u) => u && !u.dead);
    const n = can.filter((u) => sel.has(u.id)).length;
    status = mine ? `${p.defenderHex} 헥스가 비었습니다 — 전진할 유닛을 누르세요 (9.12g, 지도에서 눌러도 됨)` : wait(aside);
    if (mine) btns = btn('전진 안 함', 'adv:none') + btn('전부 전진', 'adv:all') + (n ? btn(`고른 유닛 전진 (${n})`, 'adv:sel') : '');
  }
  frame(`${kindKo} → ${hexLink(p.defenderHex)}`, p.beach ? '18.6' : p.overrun ? '8.0 · 9.0' : '9.0', status, left, zone, right, below, btns, `${live ? 'L' : 'D'}|${p.id}|${p.stage}`);
}

/** 항공 임무 종류 이름 */
const TYPE_KO_AIR: Record<string, string> = { barrage: '포격/폭격', facility: '시설 포격/폭격', trainbusting: '항공 저지', antiship: '대함 포격/폭격', sweep: '전투기 초계', hipshoot: '힙 샷', transport: '항공 수송', drop: '공수 강하', transfer: '기지 이동' };

/** 결정 패널·공중전 창 접기: 접은 창의 열쇠 (내용이 바뀌면 = 새 결정이면 다시 펼침) */
let pendingFoldKey: string | null = null;
let airFoldKey: string | null = null;

function renderPending(): void {
  const el = $('pending');
  renderPendingInner();
  el.classList.remove('folded');
  if (el.style.display === 'none' || !el.innerHTML) return;
  const head = (el.querySelector('h3')?.textContent ?? '결정 대기').trim();
  if (pendingFoldKey === head) {
    el.classList.add('folded');
    el.innerHTML = `<span class="foldt">▸ ${esc(head)}</span>${btn('펼치기', 'pfold:open')}`;
  } else el.insertAdjacentHTML('afterbegin', `<button class="foldbtn" data-act="pfold:close" title="잠시 접어 두고 지도 보기">접기 ▾</button>`);
}

function renderPendingInner(): void {
  const el = $('pending');
  const pr = game.pendingReturn;
  if (pr) {
    // 14.1c: 임무를 마치거나 이탈한 항공기는 항속 안의 아군 기지 아무 곳으로 — 기본은 원래 기지(안 되면 가장 가까운 곳)
    el.style.display = 'block';
    const mine = !net || mySide() === pr.side;
    retSync();
    const live = pr.ids.map((id) => game.aircraft.find((a) => a.id === id)).filter((a) => a && !a.dead);
    const rows = live.map((a) => {
      const opts = returnOptions(game, ctx, a!, pr.from, pr.maxRange?.[a!.id]);
      const cur = retChoice[a!.id] ?? a!.base;
      const focus = mine && retFocus === a!.id && live.length > 1;
      return `<div class="retrow ${focus ? 'focus' : ''}" ${mine && live.length > 1 ? `data-act="retfocus:${a!.id}" title="눌러서 이 항공기의 기지를 지도에서 고르기"` : ''}>${thumb(a!.images?.[a!.stepsLost && a!.images[1] ? 1 : 0])} <b>${esc(a!.name)}</b> <select data-ret="${a!.id}" ${mine ? '' : 'disabled'}>${opts.map((b) => `<option value="${esc(b)}" ${b === cur ? 'selected' : ''}>${esc(placeName(b))} · ${airDistance(ctx, b, pr.from)}헥스</option>`).join('')}</select></div>`;
    });
    el.innerHTML = `<h3>항공 임무 → ${esc(placeName(pr.from))}: 돌아갈 기지 (14.1c)</h3>`
      + `<div class="muted">임무를 마쳤거나 이탈한 항공기는 항속 안의 아군 기지 아무 곳으로 돌아가 비활성이 됩니다. 기본은 원래 기지(안 되면 가장 가까운 곳)입니다.</div>`
      + (mine ? `<div class="muted">지도: <span style="color:#3cd278">초록</span> = 갈 수 있는 기지·오프맵 기지 칸(누르면 그 기지로), <span style="color:#ffde3b">노랑</span> = 고른 기지, 빨간 점선 = 임무 헥스${live.length > 1 ? ' · 항공기 줄을 눌러 고를 기체를 바꿈' : ''}</div>` : '')
      + rows.join('')
      + (mine ? `<div class="btns">${btn('이대로 귀환', 'ret:go')}</div>` : `<div class="muted">${SIDE_KO[pr.side]} 플레이어가 고르는 중…</div>`);
    return;
  }
  const pi = game.pendingIntercept;
  if (pi?.stage === 'abort' && pi.abort) {
    // 14.3d A·C: 임무측의 자발적 이탈 — 공중전 전에는 일부만(하나는 남아 싸움), 끝난 뒤에는 전부 빼서 임무 중단도 가능
    el.style.display = 'block';
    const before = pi.abort.when === 'before';
    const mine = !net || mySide() === pi.side;
    const rows = pi.candidates.map((id) => game.aircraft.find((a) => a.id === id)).filter((a) => a && !a.dead && a.active).map((a) => airKeepCard(a!, 'data-mkeep', mine));
    const foe = before ? (pi.abort.kind === 'intercept' ? [pi.abort.icptId!] : pi.abort.enemyIds ?? []).map((id) => game.aircraft.find((a) => a.id === id)).filter((a): a is Aircraft => !!a) : [];
    el.innerHTML = `<h3>항공 임무 → ${hexLink(pi.target)}: 임무측(${SIDE_KO[pi.side]}) ${before ? '공중전 준비' : '임무 계속 여부'} (14.3d ${before ? 'A' : 'C'})</h3>`
      + `<div class="airvs">${before ? `<div><div class="muted">맞설 적</div><div class="aircards">${foe.map(airFoeCard).join('')}</div></div><div class="vs">VS</div>` : ''}<div><div class="muted">우리 임무기 (누르면 남김·빠짐)</div><div class="aircards">${rows.join('')}</div></div></div>`
      + `<div class="muted">${before ? '흐리게 바꾼(빠짐) 임무기는 공중전 전에 임무를 그만두고 기지로 돌아가 비활성이 됩니다 (적어도 하나는 남아 싸워야 함).' : '공중전이 끝났습니다. 빠짐으로 바꾼 기체는 임무를 그만두고 기지로 돌아가 비활성이 됩니다 — 대공 사격과 임무를 하지 않음. 모두 빼면 임무 취소.'}</div>`
      + (mine ? `<div class="btns">${btn(before ? '이대로 공중전' : '이대로 임무 계속', 'mabort:go')}${before ? '' : btn('임무 전체 중단', 'mabort:all', '살아남은 임무기를 모두 기지로')}</div>` : `<div class="muted">${SIDE_KO[pi.side]} 플레이어가 고르는 중…</div>`);
    return;
  }
  if (pi?.stage === 'base') {
    // 14.3d A: 공중전 전에 기지의 방어측 활성기 중 일부를 빼서(비활성) 지킬 수 있음 — 적어도 하나는 남아 싸움
    el.style.display = 'block';
    const dside = otherSide(pi.side);
    const ms = pi.missionIds.map((id) => game.aircraft.find((a) => a.id === id)).filter((a) => a && !a.dead);
    const mine = !net || mySide() === dside;
    const rows = pi.candidates.map((id) => game.aircraft.find((a) => a.id === id)).filter((a) => a && !a.dead && a.active).map((a) => airKeepCard(a!, 'data-bkeep', mine));
    el.innerHTML = `<h3>항공 임무 → ${pi.target}: 방어측(${SIDE_KO[dside]}) 공중전 준비 (14.3d)</h3>`
      + `<div class="airvs"><div><div class="muted">들어오는 적</div><div class="aircards">${ms.map((a) => airFoeCard(a!)).join('')}</div></div><div class="vs">VS</div><div><div class="muted">기지의 활성기 (누르면 남김·빠짐)</div><div class="aircards">${rows.join('')}</div></div></div>`
      + `<div class="muted">기지의 활성기가 공중전을 치릅니다. 흐리게 바꾼(빠짐) 항공기는 공중전 전에 빠져서 비활성이 됩니다 (적어도 하나는 남아 싸워야 함).</div>`
      + (mine ? `<div class="btns">${btn('이대로 공중전', 'bdef:go')}</div>` : `<div class="muted">${SIDE_KO[dside]} 플레이어가 고르는 중…</div>`);
    return;
  }
  if (pi) {
    // 14.5: 요격은 방어측 선택 — 경계 영공이 목표에 닿는 활성 전투기 하나로, 또는 요격 안 함
    el.style.display = 'block';
    const dside = otherSide(pi.side);
    const ms = pi.missionIds.map((id) => game.aircraft.find((a) => a.id === id)).filter((a) => a && !a.dead);
    const mine = !net || mySide() === dside;
    const rows = [`<div class="aircards">${pi.candidates.map((id) => game.aircraft.find((a) => a.id === id)).filter((a) => a && !a.dead && a.active).map((a) => interceptCard(a!.id, `icpt:${a!.id}`, pi.target)).join('')}</div>`,
      `<div class="muted">카운터를 누르면 그 전투기로 요격 · 지도: 파란 테두리 = 출격 기지, 옅은 파랑 = 경계 영공(기지에서 10헥스, 14.4c), 빨간 점선 = 임무 목표</div>`];
    el.innerHTML = `<h3>항공 임무 → ${hexLink(pi.target)}: 방어측(${SIDE_KO[dside]}) 요격 결정 (14.5)</h3>`
      + `<div>임무: ${esc(TYPE_KO_AIR[pi.opts.type] ?? pi.opts.type)}</div><div class="aircards">${ms.map((a) => airFoeCard(a!)).join('')}</div>`
      + `<div class="muted">목표가 경계 영공 안이라 활성 전투기 하나로 가로챌 수 있습니다. 요격은 방어측의 선택이고, 한 임무에 한 번만. 진 요격기는 비활성, 이긴 요격기는 활성으로 남습니다. 요격하지 않아도 대공 사격은 그대로입니다.</div>`
      + (mine ? rows.join('') + `<div class="btns">${btn('요격하지 않음', 'icpt:none')}</div>` : `<div class="muted">${SIDE_KO[dside]} 플레이어가 고르는 중…</div>`);
    return;
  }
  const p = game.pending;
  if (!p || !replay) { el.style.display = 'none'; return; } // 전투는 전투 창에서 (리플레이 때만 여기)
  el.style.display = 'block';
  const r = p.result;
  if (p.stage === 'defSupply' && p.pre) {
    const dside = otherSide(p.attackerSide), pre = p.pre;
    const can = pre.defAvailT >= pre.defCost;
    el.innerHTML = `<h3>${p.overrun ? '오버런' : '전투'} → ${p.defenderHex}: 방어측(${SIDE_KO[dside]}) 보급 결정 (9.5)</h3>`
      + p.summary.map((l) => `<div>${esc(splitOwn(l).text)}</div>`).join('')
      + `<div>방어 보급 ${fmtTokens(pre.defCost)} 필요 (방어 RE 1 이하면 1T) · 방어 유닛이 쓸 수 있는 SP ${pre.defAvailT >= 999 ? '무제한' : fmtTokens(pre.defAvailT)}${!can && pre.defInternal.length ? ` · 모자라면 내부 비축 사용 (${esc(pre.defInternal.join(', '))} → 탄약 부족/고갈)` : ''}</div>`
      + (() => {
        const defs = p.defenderIds.map(U).filter((u) => u && !u.dead);
        if (defs.length < 2) return '';
        const best = [...defs].sort((a, b) => effectiveAR(b) - effectiveAR(a))[0]!;
        const cur = defs.find((u) => u.id === defAr) ?? best;
        const atkArU = p.pre?.arAttacker ? U(p.pre.arAttacker) : null;
        return `<div>방어측 AR 유닛 (9.6 — 공격측은 ${atkArU ? `${esc(atkArU.name)} AR ${effectiveAR(atkArU)}` : '최고 AR'}): ${defs.map((u) => `<label class="arpick"><input type="radio" name="defar" data-defar="${u.id}" ${u === cur ? 'checked' : ''}> ${esc(u.name)} (AR ${effectiveAR(u)})</label>`).join(' ')}</div><div class="muted">AR 유닛이 첫 스텝 손실을 입습니다 (9.11c)</div>`;
      })()
      + `<div class="muted">내지 않으면 방어력이 절반이 됩니다 (9.5 B). ${SIDE_KO[dside]} 플레이어가 고르세요.</div>`
      + `<div class="btns">${btn(can ? `보급 ${fmtTokens(pre.defCost)} 내고 방어` : pre.defInternal.length ? '내부 비축으로 방어' : '보급 없음 — 그대로 진행', 'dsup:pay')}${btn('보급 안 냄 (방어력 ½)', 'dsup:hold')}</div>`;
    return;
  }
  const parts = [`<h3>${p.beach ? '해안 강습' : p.overrun ? '오버런' : '전투'} → ${p.defenderHex}</h3>`, ...p.summary.map((l) => `<div>${esc(splitOwn(l).text)}</div>`), `<div class="res">결과: <b>${esc(r.text)}</b></div>`];
  if (p.stage === 'attacker') {
    const o = r.attacker.option;
    parts.push(`<div>공격측(${SIDE_KO[p.attackerSide]}): 손실 L${r.attacker.loss}${o ? `, 옵션 ${o}` : ''}${r.attacker.exploit ? `, e${r.attacker.exploit}${p.exploitEligible ? '' : ' (이번 전투는 해당 없음 9.13b)'}` : ''}</div>`);
    const b: string[] = [];
    if (p.beach) b.push(btn(o ? `옵션 ${o}스텝 모두 손실 (해안 강습 18.6a C)` : '적용', `pa:${o}`));
    else for (let k = o; k >= 0; k--) b.push(btn(o ? `옵션 ${k}스텝 손실 + ${o - k}헥스 후퇴` : '적용', `pa:${k}`));
    const alive = p.attackerIds.filter((id) => !U(id).dead);
    if (r.attacker.loss + o > 0 && alive.length > 1) parts.push(lossOrderHtml(alive, p.arAttacker, r.attacker.loss + o));
    parts.push(`<div class="btns">${b.join('')}</div>`);
  } else if (p.stage === 'defender') {
    const o = r.defender.option;
    const def = p.defenderIds.map((id) => U(id)).filter((u) => u && !u.dead && u.hex === p.defenderHex);
    parts.push(`<div>방어측(${SIDE_KO[otherSide(p.attackerSide)]}): 손실 L${r.defender.loss}${o ? `, 옵션 ${o}` : ''}${r.defender.dg ? ', DG' : ''}${p.attackerRetreated ? ' — 공격측 후퇴로 옵션 무시 가능 (9.10c)' : ''}</div>`);
    const b: string[] = [];
    for (let k = o; k >= 0; k--) b.push(btn(o ? `옵션 ${k}스텝 손실 + ${o - k}헥스 후퇴 (자동 경로)` : '적용', `pd:${k}`));
    if (o) for (let k = o - 1; k >= 0; k--) if (def.length) b.push(btn(`${o - k}헥스 후퇴 — 도착지 직접 선택`, `pdpick:${k}`));
    if (o && p.attackerRetreated) b.push(btn('옵션 그대로 이행', `pdfull`));
    if (r.defender.loss + o > 0 && def.length > 1) parts.push(lossOrderHtml(def.map((u) => u.id), p.arDefender, r.defender.loss + o));
    parts.push(`<div class="btns">${b.join('')}</div>`);
  } else if (p.stage === 'advance') {
    const can = p.suppliedAttackers.map((id) => U(id)).filter((u) => u && !u.dead);
    parts.push(`<div>방어 헥스 ${p.defenderHex}에 아무도 없습니다. 전진할 유닛을 고르세요 (9.12g — 지도에서 클릭해도 됨)</div>`
      + can.map((u) => `<label class="uhead"><input type="checkbox" data-sel="${u.id}" ${sel.has(u.id) ? 'checked' : ''}> ${thumb(faceImage(u))} <span class="uname ${u.side}">${esc(u.name)}</span> <span class="muted">${u.hex}</span></label>`).join('')
      + `<div class="btns">${btn(`고른 유닛 전진 (${can.filter((u) => sel.has(u.id)).length})`, 'adv:sel')}${btn('전부 전진', 'adv:all')}${btn('전진 안 함', 'adv:none')}</div>`);
  }
  el.innerHTML = parts.join('');
}

/** 고른 배치 대기 항공기가 갈 수 있는 기지 */
function setupTargets(): { hexes: Set<HexId> | null; places: Set<string> | null } {
  const groups = new Set([...selAir].map((id) => game.aircraft.find((a) => a.id === id)?.setup).filter(Boolean) as string[]);
  if (!groups.size) return { hexes: null, places: null };
  let ok: string[] | null = null;
  for (const g of groups) { const b = allowedBases(game, ctx, game.setupGroups![g]!); ok = ok ? ok.filter((x) => b.includes(x)) : b; }
  return { hexes: new Set((ok ?? []).filter((x) => !x.startsWith('off:'))), places: new Set((ok ?? []).filter((x) => x.startsWith('off:'))) };
}

/** 게임 전 배치에서 고른 지상 유닛이 배치표 범위 안에서 갈 수 있는 헥스 (GameRules.setupMove). 해당 없으면 null */
function setupMoveSel(): Set<HexId> | null {
  if (!game?.setupPhase || replay || !sel.size || !ctx.rules.setupMove) return null;
  const me = mySide(), sd = setupSide(game);
  if (me !== undefined && me !== sd) return null; // 온라인: 내 배치 차례에만
  return setupMoveTargets(ctx, game, [...sel]);
}
/** 끌 수 있는 지도 위 카운터: 배치 차례 진영의, 배치표 범위가 있는 지상 유닛 */
function canDragSetupUnit(id: string): boolean {
  if (!game?.setupPhase || replay || !ctx.rules.setupMove) return false;
  const u = game.units.find((x) => x.id === id);
  const me = mySide(), sd = setupSide(game);
  return !!u && u.side === sd && (me === undefined || me === sd) && !!setupMoveTargets(ctx, game, [id]);
}

/** 박스 유닛을 고르면 규칙상 놓을 수 있는 헥스 */
function boxTargets(): Set<HexId> | null {
  const us = selUnits().filter((u) => u.hex?.startsWith('box:'));
  const ships = [...selShip].filter((id) => game.ships.find((x) => x.id === id)?.hex?.startsWith('box:'));
  if (!us.length && !ships.length) return null;
  const hx = ctx.rules.boxes?.exitTargets(game, ctx, us.map((u) => u.id), ships);
  return hx ? new Set(hx) : null;
}

/** 사령부 하나를 고르면 그 보급 범위(노랑), 저장소 헥스만 고르면 그 직접 보급 범위(파랑 — 지도 보급 범위의 초록과 헷갈리지 않게) — 12.3 */
let rangeCache: { key: string; info: ReturnType<typeof computeRange>; v: MapView['state']['range'] } | null = null;
function rangeInfo() { rangeOverlay(); return rangeCache!.info; }
function computeRange(): { kind: 'hq' | 'dump'; cells: Set<HexId>; origin: HexId; text: string } | null {
  const us = selUnits();
  if (us.length === 1 && us[0]!.kind === 'hq' && onMap(us[0]!)) {
    const hq = us[0]!, r = hqRange(game, ctx, hq);
    return { kind: 'hq', cells: r.area, origin: hq.hex!, text: `${hq.name} 보급 범위 ${r.area.size}헥스 (노랑) · 사령부 자신: ${r.fed ? `${r.fed}에서 보급받음` : '보급원·저장소에 닿지 않음 — 이 범위로 SP를 나를 수 없음'}${hq.side === 'allied' && ctx.rules.factionOf ? ` · ${ctx.rules.factionOf(hq.nationality) === 'Commonwealth' ? '영연방' : '미군(프랑스 포함)'} 유닛만 보급·재건 (Sicily II 1.8c)` : ''}` };
  }
  if (!us.length && selHex) {
    const side: Side = acting() ?? phasingSide(game.pos) ?? 'allied';
    const here = game.dumps.filter((d) => d.side === side && !d.onUnitId && d.tokens > 0 && dumpHex(game, d) === selHex);
    const other = here.length ? null : game.dumps.filter((d) => !d.onUnitId && d.tokens > 0 && dumpHex(game, d) === selHex)[0];
    let sd = here.length ? side : other?.side;
    // 전장의 안개 (4.9a): 상대 스택 속 저장소는 범위로도 드러내지 않음 — 그 헥스에 상대 유닛이 있으면 SP가 있다는 것부터 비공개
    { const vs = viewerSide(); if (sd && vs && sd !== vs && unitsAt(selHex).some((u) => u.side === sd)) sd = undefined; }
    if (sd) {
      const cells = dumpDrawArea(game, ctx, sd, selHex);
      const t = game.dumps.filter((d) => d.side === sd && !d.onUnitId && dumpHex(game, d) === selHex).reduce((a, d) => a + d.tokens, 0);
      const tv = viewerSide() && viewerSide() !== sd ? '양 비공개' : fmtTokens(t);
      return { kind: 'dump', cells, origin: selHex, text: `${selHex} 저장소(${SIDE_KO[sd]} ${tv})의 직접 보급 범위 ${cells.size}헥스 (파랑) — 이 안의 유닛·사령부가 여기서 SP를 씀 (5 MP 차량 + 인접, 12.3)` };
    }
  }
  return null;
}
function rangeOverlay(): MapView['state']['range'] {
  const key = `${history.length}|${game.log.length}|${[...sel].join(',')}|${selHex}`;
  if (rangeCache?.key === key) return rangeCache.v;
  const r = computeRange();
  const v = r ? { cells: r.cells, origin: r.origin, color: r.kind === 'hq' ? 'rgba(240,200,40,0.22)' : 'rgba(70,140,235,0.24)' } : null;
  rangeCache = { key, info: r, v };
  return v;
}

/** 지금 SP를 써야 하는 행동과, 그 유닛들이 쓸 수 있는 저장소 (사용자 제안: 소모 위치에서 쓸 수 있는 SP 강조) */
let spCache: { key: string; v: ReturnType<typeof computeSpNeed> } | null = null;
function spNeed() {
  const key = `${history.length}|${game.log.length}|${[...sel].join(',')}|${selHex}|${(game.supplyPrefer ?? []).join(',')}`;
  if (spCache?.key !== key) spCache = { key, v: computeSpNeed() };
  return spCache.v;
}
function computeSpNeed(): { what: string; need: number; units: Unit[]; sources: NonNullable<MapView['state']['spSources']>; direct: number; viaHq: number } | null {
  const st = step();
  let side = acting();
  let what = '', need = 0, users: Unit[] = [];
  const pd = game.pending;
  if (pd?.stage === 'defSupply' && pd.pre) {
    // 방어측 보급 결정 (9.5): 방어 유닛이 닿는 저장소 — 방어측 화면에서만 (4.9)
    side = otherSide(pd.attackerSide);
    const vs = viewerSide();
    if (vs && vs !== side) return null;
    users = pd.defenderIds.map(U).filter((u) => u && !u.dead && u.hex === pd.defenderHex);
    need = pd.pre.defCost; what = '방어 보급 (9.5)';
    if (!users.length) return null;
  }
  if (!side) return null;
  const us = users.length ? users : selUnits().filter((u) => u.side === side && onMap(u));
  if (!us.length) return null;
  if (users.length) { /* 위에서 정함 */ } else if ((st.id === 'cb.combat' || st.id === 'ex.combat') && selHex && combatUnitsAt(game, selHex, otherSide(side)).length) {
    users = us; need = us.reduce((a, u) => a + attackCostFn(game, us)(u), 0); what = independentsOnly(game, us) ? '공격 보급 (독립 유닛만 — 스텝당 2T, 21.3)' : `공격 보급 (공격 스텝당 1T, 9.2)`;
  } else if (st.id.endsWith('barrage')) {
    users = us.filter((u) => (face(u).barrage ?? 0) > 0);
    if (!users.length) return null;
    need = barrageCost(users.reduce((a, u) => a + (face(u).barrage ?? 0) / (u.mode === 'dg' ? 2 : 1), 0)); what = '포격 보급 (10.1b: 저장소 하나 또는 사령부 하나에서)';
  } else if (st.groundMove) {
    users = us.filter((u) => needsFuel(u) && !hasFuel(game, ctx, u));
    if (!users.length) return null;
    need = users.length; what = '연료 (12.5, 유닛마다 1T — 사령부·편제 연료는 버튼으로)';
  } else return null;
  const byHex = new Map<HexId, { direct: boolean; hq: Set<HexId>; preferred: boolean; dumps: Set<string> }>();
  for (const u of users) for (const a of accessibleDumps(game, ctx, side, u.hex!, u)) {
    const h = dumpHex(game, a.dump); if (!h || h.startsWith('box:') || h.startsWith('off:')) continue;
    const e = byHex.get(h) ?? byHex.set(h, { direct: false, hq: new Set(), preferred: !!a.preferred, dumps: new Set() }).get(h)!;
    if (!a.via) e.direct = true; else { const hq = game.units.find((x) => x.id === a.via); if (hq?.hex) e.hq.add(hq.hex); }
    e.dumps.add(a.dump.id);
  }
  const tok = (pred: (e: { direct: boolean }) => boolean) => [...byHex.values()].filter(pred).reduce((acc, e) => acc + [...e.dumps].reduce((t, id) => t + (game.dumps.find((d) => d.id === id)?.tokens ?? 0), 0), 0);
  return {
    what, need, units: users, direct: tok((e) => e.direct), viaHq: tok((e) => !e.direct),
    sources: [...byHex].map(([hex, e]) => ({ hex, direct: e.direct, hqHexes: e.direct ? [] : [...e.hq], preferred: e.preferred })),
  };
}

function supplyOverlay(): MapView['state']['supply'] {
  if (!showSupply) return null;
  const side: Side = acting() ?? phasingSide(game.pos) ?? 'allied';
  const c = coverage(side);
  const hq = new Set<HexId>();
  for (const x of c.hqs) for (const h of x.area) hq.add(h);
  return { sources: c.sources, draw: c.draw, hq, side };
}

/**
 * 시나리오의 플레이 구역 → 지도 화면 (밖은 어둡게, 화면용 박스는 구역 옆으로).
 * 규칙 모듈의 playArea 훅, 없으면 양쪽 진영 모두 들어갈 수 없는 헥스(forbiddenHex)를 구역 밖으로 본다.
 * 규칙 모듈이 구역을 늦게 정하는 경우(불러온 판)를 위해 '지도 전체'로 나온 결과는 몇 번 더 다시 계산한다
 */
let areaKey = '', areaTries = 0;
function syncPlayArea(): void {
  if (!game || !view) return;
  const key = `${title.id}|${game.scenarioId ?? ''}`;
  if (key === areaKey && (view.hasArea || areaTries > 20)) return;
  if (key !== areaKey) { areaKey = key; areaTries = 0; }
  areaTries++;
  let inside: ReadonlySet<HexId> | null = ctx.rules.playArea?.(game, map) ?? null;
  const fb = ctx.rules.forbiddenHex;
  if (!inside && !ctx.rules.playArea && fb) {
    const s = new Set<HexId>();
    for (const id of map.hexes.keys()) if (!(fb('axis', id) && fb('allied', id))) s.add(id);
    inside = s.size < map.hexes.size ? s : null;
  }
  view.setPlayArea(key, inside);
}

/** 게임 전 배치 창 (모든 타이틀 공용): 그 진영 차례에 놓아야 할 것을 묶음별로 — 배치 대기 항공기(setupGroups), 타이틀 대기 칸(titleTrays).
 *  카운터는 지도로 끌어다 놓거나 고르고 초록 헥스·기지를 누름. 남은 것이 있으면 '배치 완료'가 꺼지고 이유(setupBlock)가 보임 */
let setupFold = false;
function renderSetupWin(): void {
  const el = document.getElementById('setupwin'); if (!el) return;
  const ph = game?.setupPhase;
  const ssd = ph && ph.idx < ph.order.length && !replay ? setupSide(game) : null;
  const act = !!game?.airActivation && !game.airActivation.done && !replay; // 배치 뒤 활성 추축 항공 정하기 (Sicily II 시나리오)
  const arr = !ssd && !act ? arrivalWaiting() : null;
  // 알림(시나리오 안내 등)을 확인하는 동안은 숨김 — 알림이 이 창 뒤에 깔리지 않게
  if ((!ssd && !act && !arr) || noticeQ.length) { el.hidden = true; return; }
  if (arr) { renderArrivalWin(el, arr); return; }
  if (!ssd) { renderActivationWin(el); return; }
  el.hidden = false;
  placeSetupWin(el);
  const next = ph!.order[ph!.idx + 1];
  const pend = setupPending(game).filter((a) => game.setupGroups?.[a.setup!]?.side === ssd);
  const anyAir = pend.length > 0 || game.aircraft.some((a) => a.setup && game.setupGroups?.[a.setup]?.side === ssd);
  const trays = (ctx.rules.titleTrays?.(game, ssd) ?? []).filter((t) => t.side === ssd && t.unitIds.length);
  const left = pend.length + trays.reduce((a, t) => a + t.unitIds.length, 0);
  const order = ph!.order.map((sd, i) => (i === ph!.idx ? `<b>${SIDE_KO[sd]}</b>` : `<span class="muted">${SIDE_KO[sd]}${i < ph!.idx ? ' ✓' : ''}</span>`)).join(' › ');
  const head = `<div class="swh"><b>게임 전 배치 — ${SIDE_KO[ssd]} 차례</b><span>${order}</span><span class="${left ? '' : 'ok'}">${left ? `놓을 것 ${left}개 남음` : '다 놓음 ✓'}</span><button class="swfold" data-act="setupfold" title="접어서 지도를 넓게 (다시 누르면 펼침)">${setupFold ? '펼치기 ▴' : '접기 ▾'}</button></div>`;
  el.classList.toggle('folded', setupFold);
  if (setupFold) { el.innerHTML = head; return; }
  if (net && mySide() !== ssd) { el.innerHTML = head + `<div class="muted">${SIDE_KO[ssd]} 플레이어가 배치하는 중입니다</div>`; return; }
  const img = (src: string, pick: string, on: boolean, title: string) => `<img src="${esc(counterUrl(src))}" class="${on ? 'sel' : ''}" data-pick="${pick}" title="${esc(title)}">`;
  const groups = new Map<string, Aircraft[]>();
  for (const a of pend) (groups.get(a.setup!) ?? groups.set(a.setup!, []).get(a.setup!)!).push(a);
  const air = !anyAir ? '' : pend.length
    ? [...groups].map(([k, list]) => `<div class="swgrp"><h5>✈ ${esc(game.setupGroups?.[k]?.label ?? k)} <span class="n">${list.length}기</span>${btn('묶음 전체 고르기', `setupsel:${k}`)}</h5><div class="setupstrip">${list.map((a) => img(a.images?.[a.stepsLost ? 1 : 0] ?? '', `a:${a.id}`, selAir.has(a.id), a.name)).join('')}</div></div>`).join('')
      + `<div class="muted">항공기: 지도의 초록 기지(헥스)·초록 테두리 오프맵 기지로 끌어다 놓거나, 고르고 누르기 (Shift+클릭 = 그 묶음 전체)${selAir.size ? ` — <b>${selAir.size}기 고름</b>` : ''}</div>`
    : `<div class="swgrp"><h5>✈ 항공기 <span class="done">모두 놓음 ✓</span></h5></div>`;
  const tch = touchUI();
  const tray = trays.map((t, i) => { const k = t.unitIds.filter((id) => sel.has(id)).length; return `<div class="swgrp"><h5>${esc(t.title)} <span class="n">${t.unitIds.length}개</span>${k ? `<b class="swk">${k}개 고름</b>${btn('풀기', 'selnone')}` : ''}${t.auto ? btn(t.auto.label, `trayauto:${i}`, t.auto.title ?? '') : ''}</h5><div class="setupstrip">${t.unitIds.map((id) => U(id)).filter(Boolean).map((u) => img(faceImage(u) ?? '', `u:${u.id}`, sel.has(u.id), u.name)).join('')}</div><div class="muted">${tch ? '누를 때마다 넣고 빼기 → 초록 헥스를 누르면 고른 것 모두 놓기' : '초록 헥스로 끌어다 놓거나, 고르고 누르기 (Ctrl+클릭 = 여러 개)'}</div></div>`; }).join('');
  const resFree = reserveMarkersFree(game, ssd);
  const modes = `<div class="swgrp"><h5>지상 유닛 시작 모드${resFree !== undefined ? ` <span class="n">남은 예비 마커 ${resFree}</span>` : ''}</h5><div class="muted">${touchUI() ? "지도에서 유닛을 고르고 '모드' 버튼 또는 카운터 길게 누르기" : "지도에서 유닛을 고르고 오른쪽 '모드' 버튼 또는 오른쪽 클릭"} — 적 ZOC 안·진지 헥스에서는 예비 불가 (5.7c·5.7g), 적 ZOC 안에서는 전략 이동 불가 (5.8a)</div></div>`;
  // 배치 완료를 막는 이유 (타이틀의 setupBlock, 남은 항공기) — 누르기 전에 보이게
  let block: string | null = null;
  try { block = ctx.rules.setupBlock?.(game, ssd) ?? null; } catch { block = null; }
  if (!block && pend.length) block = `${SIDE_KO[ssd]} 배치 대기 항공기 ${pend.length}기를 먼저 놓으세요`;
  const doneLabel = `${SIDE_KO[ssd]} 배치 완료 → ${next ? `${SIDE_KO[next]} 차례` : game.scenario?.axisAirActivation ? '활성 항공 굴림' : '게임 시작'}`;
  const foot = `<div class="swfoot">${block ? `<span class="swwhy">⚠ ${esc(block)}</span>` : ''}${pend.length ? btn('남은 항공기 자동 배치', 'autosetup', '오프맵 기지가 허용되면 오프맵, 아니면 기지 순서대로 활성 한도(4 + 기지 레벨, 14.2a)까지 채워 나눠 놓음') : ''}<button class="primary" data-act="setupdone" ${block ? `disabled title="${esc(block)}"` : ''}>${esc(doneLabel)}</button></div>`;
  el.innerHTML = head + `<div class="swgrps">${air}${tray}${modes}</div>` + foot;
}

/** 증원 페이즈: 이 진영의 증원 박스(GameRules.arrivalBoxes)에서 기다리는 증원 — 없으면 null */
function arrivalWaiting(): { side: Side; box: string; units: Unit[] } | null {
  if (!game || replay || game.setupPhase || game.over || step().id !== 'reinforcement') return null;
  const side = phasingSide(game.pos); if (!side) return null;
  const box = ctx.rules.arrivalBoxes?.[side]; if (!box) return null;
  const units = game.units.filter((u) => u.hex === box && !u.dead && u.arrivesTurn === undefined);
  return units.length ? { side, box, units } : null;
}

/** 증원 배치 창: 증원 박스에서 기다리는 증원을 늘어놓고, 지도의 초록 진입 헥스로 끌어다 놓기·고르고 누르기 (지도 옆 큰 박스 대신) */
function renderArrivalWin(el: HTMLElement, a: { side: Side; box: string; units: Unit[] }): void {
  el.hidden = false;
  placeSetupWin(el);
  const head = `<div class="swh"><b>증원 배치 — ${SIDE_KO[a.side]} 증원 페이즈</b><span class="n">놓을 증원 ${a.units.length}개</span>${btn('📅 증원표', 'chart:reinf', '앞으로 몇 턴에 어디로 들어오는지')}<button class="swfold" data-act="setupfold" title="접어서 지도를 넓게 (다시 누르면 펼침)">${setupFold ? '펼치기 ▴' : '접기 ▾'}</button></div>`;
  el.classList.toggle('folded', setupFold);
  if (setupFold) { el.innerHTML = head; return; }
  if (net && mySide() !== a.side) { el.innerHTML = head + `<div class="muted">${SIDE_KO[a.side]} 플레이어가 증원을 놓는 중입니다</div>`; return; }
  const where = ctx.rules.arrivalWhere?.(game, a.box, a.side);
  const picked = a.units.filter((u) => sel.has(u.id)).length;
  const strip = a.units.map((u) => `<img src="${esc(counterUrl(faceImage(u) ?? ''))}" class="${sel.has(u.id) ? 'sel' : ''}" data-pick="u:${u.id}" title="${esc(u.name)}">`).join('');
  el.innerHTML = head
    + `<div class="swgrps"><div class="swgrp"><h5>기다리는 증원 <span class="n">${a.units.length}개</span>${btn('모두 고르기', 'arrsel:all', '고른 유닛을 한 헥스에 함께 놓음 (진입 한도가 있으면 엔진이 거절)')}${picked ? btn('고르기 풀기', 'arrsel:none') : ''}</h5><div class="setupstrip">${strip}</div>`
    + `<div class="muted">지도의 초록 진입 헥스로 끌어다 놓거나, 고르고 초록 헥스 누르기${picked ? ` — <b>${picked}개 고름</b>` : ''}</div>${where ? `<div class="muted">들어올 수 있는 곳: ${esc(where)}</div>` : ''}</div></div>`
    + arrivalFoot(a.side);
}
/** 증원 배치 창 아래 줄: 다음 단계를 막는 이유(타이틀 blockAdvance)와 자동 배치·수동 배치 */
function arrivalFoot(side: Side): string {
  let why: string | null = null;
  try { why = ctx.rules.blockAdvance?.(game, ctx) ?? null; } catch { why = null; }
  const picked = [...sel].filter((id) => U(id)?.hex?.startsWith('box:'));
  const b = [
    picked.length ? btn(`고른 ${picked.length}개 수동 배치 (규칙 무시)`, 'boxplace', '지도에서 헥스를 누른 뒤 — 진입 헥스가 아닌 곳(도착 책자가 헥스를 따로 정한 유닛 등) 바로잡기용') : '',
    ctx.rules.autoArrivals ? btn('남은 증원 자동 배치', 'arrauto', '규칙에 맞는 진입 헥스에 나눠 놓음') : '',
  ].join('');
  return why || b ? `<div class="swfoot">${why ? `<span class="swwhy">⚠ ${esc(why)}</span>` : ''}${b}</div>` : '';
}

/** 배치 창을 지도 칸의 아래쪽 가운데에 붙임 (지도 폭에 맞춰). 지도 칸 크기가 바뀌면(하단 기록 칸 접기·펴기, 패널 폭 조절, 창 크기) 따라 움직임 */
let setupWinObserved = false;
function placeSetupWin(el: HTMLElement): void {
  const m = document.getElementById('map');
  const r = m?.getBoundingClientRect();
  if (r && r.width > 320) { el.style.left = `${r.left + r.width / 2}px`; el.style.width = `${Math.min(r.width - 16, 980)}px`; el.style.bottom = `${Math.max(10, innerHeight - r.bottom + 8)}px`; }
  if (!setupWinObserved && m && typeof ResizeObserver !== 'undefined') {
    setupWinObserved = true;
    const again = () => { const w = document.getElementById('setupwin'); if (w && !w.hidden) placeSetupWin(w); };
    new ResizeObserver(again).observe(m);
    addEventListener('resize', again);
  }
}

/** 배치 창의 두 번째 절차: 활성 추축 항공 유닛 정하기 — 국적마다 굴림 수만큼 활성 (카운터를 누르면 활성↔비활성) */
function renderActivationWin(el: HTMLElement): void {
  el.hidden = false;
  placeSetupWin(el);
  const left = airActivationLeft(game);
  const short = Object.entries(left).filter(([, v]) => v.active !== v.allowed);
  const head = `<div class="swh"><b>활성 추축 항공 유닛 정하기</b><span class="muted">시나리오 특별 규칙 — 국적마다 굴림 수만큼 활성, 나머지 비활성</span><span class="${short.length ? '' : 'ok'}">${short.length ? '' : '다 정함 ✓'}</span><button class="swfold" data-act="setupfold">${setupFold ? '펼치기 ▴' : '접기 ▾'}</button></div>`;
  el.classList.toggle('folded', setupFold);
  if (setupFold) { el.innerHTML = head; return; }
  if (net && mySide() !== 'axis') { el.innerHTML = head + `<div class="muted">추축 플레이어가 정하는 중입니다</div>`; return; }
  const grp = activationNations.map((n) => {
    const v = left[n]; if (!v) return '';
    const list = axisAir(game, n);
    return `<div class="swgrp"><h5>${natKo(n)} — 굴림 ${game.airActivation!.rolls[n] ?? '-'} → 활성 <span class="${v.active === v.allowed ? 'done' : 'n'}">${v.active} / ${v.allowed}</span></h5><div class="setupstrip">${list.map((a) => `<img src="${esc(counterUrl(a.images?.[a.stepsLost ? 1 : 0] ?? ''))}" class="${a.active ? 'sel' : 'inact'}" data-act="actone:${a.id}" title="${esc(`${a.name} · ${placeName(a.base!)} — ${a.active ? '활성 (누르면 비활성)' : '비활성 (누르면 활성)'}`)}">`).join('')}</div></div>`;
  }).join('');
  const why = short.map(([n, v]) => `${natKo(n)} ${v.active < v.allowed ? `${v.allowed - v.active}기 더 활성으로` : `${v.active - v.allowed}기 줄이기`}`).join(' · ');
  el.innerHTML = head + `<div class="swgrps">${grp}<div class="muted">노란 테두리 = 활성, 흐림 = 비활성. 카운터를 누르면 바뀜 (지도의 기지에서 골라 아래 버튼도 됨)</div></div>`
    + `<div class="swfoot">${why ? `<span class="swwhy">⚠ ${esc(why)}</span>` : ''}${btn('자동 선택', 'act:auto', '국적마다 굴림 수만큼 앞에서부터 활성')}<button class="primary" data-act="act:ok" ${why ? `disabled title="${esc(why)}"` : ''}>확정 → 게임 시작</button></div>`;
}

// ---- 작업 패널 (2026-12-02 화면 개편, 같은 날 탭 넷으로): 진행(판정 + 할 일) · 선택(헥스·유닛) · 기록 · 현황(시나리오·보급·죽은 유닛) (+ QA) ----
type WTab = 'go' | 'sel' | 'log' | 'st' | 'qa';
let wtab: WTab = 'go';
/** 판정이 생겨 저절로 진행 탭으로 왔을 때 돌아갈 탭 (사용자가 직접 바꾸면 지움) */
let wtabBack: WTab | null = null;
let judgeWas = false, qaWas = false;
/** 휴대폰 시트를 판정 때문에 저절로 키웠으면 그 전 크기 (끝나면 되돌림) */
let sheetAuto: 'mid' | 'small' | null = null;
let bigWas = false;
function setWTab(t: WTab, auto = false): void {
  if (!auto) wtabBack = null;
  wtab = t;
  document.getElementById('app')?.setAttribute('data-wt', t);
  document.querySelectorAll<HTMLElement>('#wtabs [data-wtab]').forEach((b) => { const on = b.dataset.wtab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  document.querySelectorAll<HTMLElement>('#wbody .wpane').forEach((p) => p.classList.toggle('on', p.dataset.pane === t));
  if (t === 'log') { const lg = document.getElementById('log'); if (lg) lg.scrollTop = lg.scrollHeight; }
  if (t === 'st') renderDeadPile();
  { const pb = document.getElementById('placeBadge'); if (pb && t === 'sel') pb.textContent = ''; }
}

// ---- 죽은 유닛 더미 (Dead Pile): 제거된 지상 유닛·항공기·함선을 진영별로, 최근 것부터 ----
/** 제거 탭을 열어 본 뒤로 새로 죽은 것 (탭 배지·빨간 테두리). null = 아직 기준 없음 (불러온 직후의 더미는 새 것으로 치지 않음) */
let deadSeen: Set<string> | null = null;
let deadGame: GameState | null = null;
function renderDeadPile(): void {
  const el = document.getElementById('deadPile'); if (!el) return;
  type Row = { id: string; name: string; img?: string | null; at?: DeadAt; nr?: string };
  const ground = (sd: Side): Row[] => game.units.filter((u) => u.side === sd && u.dead)
    .map((u) => ({ id: u.id, name: u.name, img: u.images?.[0], at: u.deadAt, nr: u.noRebuild || u.selfLost ? '재건 불가' : undefined }));
  const air = (sd: Side): Row[] => game.aircraft.filter((a) => a.side === sd && a.dead).map((a) => ({ id: a.id, name: a.name, img: a.images?.[0], at: a.deadAt }));
  const sea = (sd: Side): Row[] => game.ships.filter((x) => x.side === sd && x.dead).map((x) => ({ id: x.id, name: x.name, img: x.images?.[0], at: x.deadAt }));
  const all = (['allied', 'axis'] as Side[]).flatMap((sd) => [...ground(sd), ...air(sd), ...sea(sd)]);
  // 새 게임·불러오기면 그때 이미 있던 더미는 본 것으로
  if (deadGame !== null && game !== deadGame && game.pos.turn < (deadGame.pos.turn ?? 0)) deadSeen = null;
  deadGame = game;
  if (!deadSeen) deadSeen = new Set(all.map((r) => r.id));
  const open = wtab === 'st';
  const fresh = new Set(all.filter((r) => !deadSeen!.has(r.id)).map((r) => r.id));
  const badge = document.getElementById('deadBadge'); if (badge) badge.textContent = !open && fresh.size ? String(fresh.size) : '';
  { const ds = document.getElementById('deadSum'); const n = (sd: Side) => ground(sd).length + air(sd).length + sea(sd).length; const t = all.length ? `${SIDE_KO.allied} ${n('allied')} · ${SIDE_KO.axis} ${n('axis')}${fresh.size ? ` · 새로 ${fresh.size}` : ''}` : '없음'; if (ds && ds.textContent !== t) ds.textContent = t; }
  if (!open) return;
  const when = (a?: DeadAt) => (a ? `${turnKo(a.turn)} · ${a.side ? `${SIDE_KO[a.side]} ` : ''}${a.phase.replace(/ 페이즈$| 순서$/, '')}` : '—');
  const ord = (a?: DeadAt) => (a ? a.turn : -1);
  const cards = (rs: Row[]) => rs.sort((p, q) => ord(q.at) - ord(p.at)).map((r) => `<div class="dpc${fresh.has(r.id) ? ' new' : ''}" title="${esc(r.name)} — ${esc(when(r.at))}${r.nr ? ` · ${r.nr}` : ''}"><div class="ci">${r.img ? `<img src="${esc(counterUrl(r.img))}" alt="">` : esc(r.name)}</div><span class="nm">${esc(r.name)}</span><span class="when">${esc(locText(when(r.at)))}</span>${r.nr ? `<span class="nr">${r.nr}</span>` : ''}</div>`).join('');
  const me = viewerSide();
  const sides: Side[] = me === 'axis' ? ['axis', 'allied'] : ['allied', 'axis'];
  const body = sides.map((sd) => {
    const g = ground(sd), a = air(sd), s2 = sea(sd);
    const n = g.length + a.length + s2.length;
    const kinds = ([['지상 유닛', g], ['항공기', a], ['함선', s2]] as Array<[string, Row[]]>).filter(([, rs]) => rs.length);
    return `<div class="dpside"><div class="dph">${SIDE_KO[sd]}${me === sd ? ' (나)' : ''}<span class="muted">${n ? kinds.map(([k, rs]) => `${k} ${rs.length}`).join(' · ') : '없음'}</span></div>`
      + kinds.map(([k, rs]) => `<div class="dpk">${k}</div><div class="dpgrid">${cards(rs)}</div>`).join('') + '</div>';
  }).join('');
  el.innerHTML = all.length ? `<div class="muted" style="font-size:12px;margin-bottom:10px">죽은 유닛 더미 — 최근에 제거된 것부터. 빨간 테두리 = 이 탭을 마지막으로 본 뒤 제거됨</div>${body}` : '<div class="dpempty">아직 제거된 유닛이 없습니다.</div>';
  for (const r of all) deadSeen.add(r.id);
}
/** 진행 탭에 보일 것이 있는가 (전투·공중전·알림·굴림·결정·손실 고르기·배치 창) */
function judgeActive(): boolean {
  const shown = (id: string) => { const e = document.getElementById(id); return !!e && !e.hidden && e.style.display !== 'none' && getComputedStyle(e).display !== 'none' && e.innerHTML.trim() !== ''; };
  return ['cbfight', 'airfight', 'notice', 'rollGate', 'lossPick', 'pending', 'setupwin'].some(shown);
}
/** 렌더 뒤(그리고 창이 따로 바뀔 때) 탭·배지·한 줄 안내를 맞춤 */
function syncWork(): void {
  const on = judgeActive();
  // 휴대폰 시트를 크게 펼칠 판정 (게임 전 배치 창은 빼고 — 배치는 지도를 보며 함)
  const big = on && ['cbfight', 'airfight', 'notice', 'rollGate', 'lossPick', 'pending'].some((id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.style.display !== 'none' && getComputedStyle(e).display !== 'none' && e.innerHTML.trim() !== ''; });
  // 같은 값을 다시 쓰지 않음 — 진행 탭을 지켜보는 MutationObserver가 다시 불러 끝없이 도는 것을 막음
  // 판정(전투·알림·굴림·결정·배치)이 생기면 진행 탭으로, 끝나면 보던 탭으로
  if (on && !judgeWas && wtab !== 'go') { wtabBack = wtab; setWTab('go', true); }
  else if (!on && judgeWas && wtab === 'go' && wtabBack) { const b = wtabBack; wtabBack = null; setWTab(b, true); }
  // 휴대폰: 판정(전투·굴림·알림 카드)이 생기면 아래 시트를 크게 펼치고, 끝나면 원래 높이로 (사용자가 손잡이로 바꾸면 그대로 둠)
  if (big !== bigWas && window.matchMedia('(max-width: 900px)').matches) {
    const app = $('app');
    if (big && !app.classList.contains('sheet-big')) { sheetAuto = app.classList.contains('sheet-small') ? 'small' : 'mid'; app.classList.remove('sheet-small'); app.classList.add('sheet-big'); }
    else if (!big && sheetAuto) { app.classList.remove('sheet-big'); if (sheetAuto === 'small') app.classList.add('sheet-small'); sheetAuto = null; }
  }
  judgeWas = on; bigWas = big;
  // 휴대폰: 판정이 없고 아무것도 안 골랐으면 시트를 낮게 (카드 한 장) — 지도를 넓게
  { const app = $('app'), low = !big && sel.size + selAir.size + selShip.size === 0; if (app.classList.contains('sheet-low') !== low) app.classList.toggle('sheet-low', low); }
  // 카드에 끝내기 버튼이 있는 동안(판정·알림·배치)은 머리줄 '다음 단계'를 흐리게 — 눈은 카드 버튼으로
  { const nx = document.getElementById('next'); if (nx && nx.classList.contains('soft') !== on) nx.classList.toggle('soft', on); }
  // 휴대폰: 지도에서 헥스를 고르는 동안(후퇴·목표·기지 등)은 시트를 낮춰 지도를 넓게
  { const app = $('app'), p = !!pick; if (app.classList.contains('sheet-pick') !== p) app.classList.toggle('sheet-pick', p); }
  const badge = document.getElementById('judgeBadge'); if (badge) badge.textContent = on && wtab !== 'go' ? '!' : '';
  // 판정 중에 고른 유닛(전투에 넣은 유닛 등)은 선택 탭 배지로 세지 않음 — 할 일은 진행 탭
  { const pb = document.getElementById('placeBadge'); if (pb && on && pb.textContent) pb.textContent = ''; }
  // QA 점검 중이면 QA 탭 (처음 켜질 때 그 탭으로)
  const qaOn = !document.getElementById('qaPanel')?.hidden;
  const qb = document.querySelector<HTMLElement>('#wtabs [data-wtab="qa"]'); if (qb) qb.hidden = !qaOn;
  if (qaOn && !qaWas && !on) setWTab('qa', true);
  if (!qaOn && wtab === 'qa') setWTab('go', true);
  qaWas = qaOn;
  // 지금 할 일 한 줄: 진행 탭의 첫 안내(▶) → 없으면 머리줄 단계
  const nt = document.getElementById('nowText');
  if (nt) {
    // 진행 탭의 첫 안내(▶·상륙 대기) → 머리줄 단계 안내(· …) → 단계 이름
    const first = document.querySelector<HTMLElement>('#actions .pick, #actions .todo-alt b');
    const hintEl = [...document.querySelectorAll<HTMLElement>('#step .rule')].find((e) => (e.textContent ?? '').trim().startsWith('·'));
    const stepName = ($('step').firstChild?.textContent ?? '').trim();
    // 판정 중이면 그 판정 — 창 제목 · 지금 단계 (예: '⚔ 전투 → 40.11 — 방어측 결과'), 알림·굴림이면 그 제목
    const vis = (id: string) => { const e = document.getElementById(id); return e && !e.hidden && e.style.display !== 'none' && e.innerHTML.trim() ? e : null; };
    let judgeTxt = '';
    const gate = vis('rollGate'), notice = vis('notice'), win = vis('cbfight') ?? vis('airfight');
    // 제목 줄(.nt)의 글자만 — 오른쪽 작은 칸(.cnt '주사위 굴림'·'1 / 3')은 뺌
    const ntText = (e: HTMLElement) => [...(e.querySelector('.nt')?.childNodes ?? [])].filter((n) => !(n instanceof HTMLElement && n.classList.contains('cnt'))).map((n) => n.textContent ?? '').join('').replace(/^\s*[🎲ℹ⚠]\s*/u, '').trim();
    if (gate) judgeTxt = `🎲 주사위 굴리기 — ${ntText(gate)}`;
    else if (notice) judgeTxt = `결과 확인 — ${ntText(notice)}`;
    else if (win) { const t = (win.querySelector('.afh b')?.textContent ?? win.querySelector('.foldt')?.textContent ?? '').trim(); const c = (win.querySelector('.afflow .cur')?.textContent ?? '').trim(); judgeTxt = c ? `${t} — ${c}` : t; }
    else if (vis('lossPick')) judgeTxt = '잃을 유닛 고르기 — 진행 탭';
    // 결정 칸(요격·귀환 기지·이탈 등)이 떠 있으면 그 결정이 지금 할 일
    { const pd = vis('pending'); const h = pd?.querySelector('h3')?.textContent?.trim(); if (h && !gate && !notice) judgeTxt = h; }
    const firstTxt = (first?.textContent ?? '').replace(/^▶\s*/, '').trim();
    // 지도에서 고르는 중이면 그 안내가 먼저, 그다음 진행 탭의 일, 그다음 진행 탭의 안내
    // 유닛을 골라 두었으면 그 유닛과 다음 동작 (이동 단계면 파란 헥스)
    let selTxt = '';
    { const n = sel.size + selAir.size + selShip.size;
      if (n) {
        const first = sel.size ? U([...sel][0]!)?.name : selAir.size ? game.aircraft.find((a) => a.id === [...selAir][0])?.name : game.ships.find((x) => x.id === [...selShip][0])?.name;
        const who = `${first ?? ''}${n > 1 ? ` 외 ${n - 1}` : ''}`;
        const where = wtab === 'sel' ? '' : ' (버튼은 선택 탭)';
        selTxt = sel.size && step().groundMove && !replay ? `${who} — 파란 헥스를 누르면 그리로${where}` : `${who} 고름${where || ' — 아래 버튼'}`;
      } }
    const txt = (/초록 헥스를 클릭/.test(firstTxt) ? firstTxt : '') || judgeTxt || selTxt || firstTxt || (hintEl?.textContent ?? '').replace(/^\s*·\s*/, '').trim() || stepName;
    if (nt.textContent !== txt) nt.textContent = txt;
    // 진행 탭 맨 위 안내가 '지금 할 일' 줄과 같으면 탭 안의 것은 숨김 (같은 글이 두 번)
    // 진행 탭에서는: 카드(판정·알림·배치)가 떠 있으면 그 아래 같은 일을 말하는 ▶ 줄은 숨김 (지도에서 고르라는 안내는 남김)
    const dup = first?.classList.contains('pick') && ((wtab !== 'go' && txt === firstTxt) || (on && !/헥스를 클릭|헥스를 누르/.test(firstTxt))) ? first : null;
    document.querySelectorAll<HTMLElement>('#actions .pick.nowdup').forEach((e) => { if (e !== dup) e.classList.remove('nowdup'); });
    if (dup && !dup.classList.contains('nowdup')) dup.classList.add('nowdup');
  }
}
/** 지도 아래 한 줄 기록 띠: 최근 기록 한 줄 (단계 구분선 빼고, 안개면 상대 비공개 줄 빼고) */
function renderTicker(): void {
  const el = document.getElementById('ticker'); if (!el) return;
  const fv = replay ? null : viewerSide();
  let line = '';
  for (let i = game.log.length - 1; i >= 0 && i >= game.log.length - 40; i--) {
    const l = game.log[i]!;
    if (l.startsWith('→')) continue;
    const o = game.logPriv?.[i];
    if (fv && o && o !== fv) continue;
    line = fogLogLine(l.trim(), fv); if (line) break;
  }
  el.hidden = !line || !!game.setupPhase;
  if (line) el.innerHTML = `<span class="muted">최근</span><span class="tk">${esc(locText(line))}</span><span class="more">기록 ▸</span>`;
}

function render(): void {
  // 핫시트 차례 가림을 미룰지 먼저 정한다 — 앞 플레이어가 결과 알림을 보는 동안은 화면 전체를 그 시점으로
  { const nv = naturalViewer();
    if (!viewerHold && !net && fogMode === 'curtain' && nv && lastViewer && nv !== lastViewer && !game.over && noticeQ.length) { curtainWaiting = nv; viewerHold = lastViewer; } }
  syncPlayArea();
  { const gr = document.getElementById('vGaugeRow'); if (gr && gr.hidden !== !ctx.rules.railMarks) gr.hidden = !ctx.rules.railMarks; } // 철도 표시가 있는 타이틀만
  const ms = document.getElementById('mtabSel'); if (ms) ms.textContent = sel.size + selAir.size + selShip.size ? String(sel.size + selAir.size + selShip.size) : '';
  { const pb = document.getElementById('placeBadge'); const n = sel.size + selAir.size + selShip.size; if (pb) pb.textContent = n && wtab !== 'sel' ? String(n) : ''; }
  supShown = false;
  // 보급원을 지도에서 고르는 동안: 판정 창들을 접고 한 줄 막대만
  document.body.classList.toggle('supfold', !!pick?.fold);
  { let bar = document.getElementById('supFoldBar');
    if (pick?.fold) {
      if (!bar) { bar = document.createElement('div'); bar.id = 'supFoldBar'; document.querySelector('main')?.appendChild(bar); bar.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-fold="open"]')) { pick = null; render(); } }); }
      bar.innerHTML = `🗺 <b>지도에서 고르기</b> — ${esc(pick.label)} <button data-fold="open">그만</button>`;
      bar.hidden = false;
    } else if (bar) bar.hidden = true; }
  renderTop();
  renderActions();
  renderTools();
  renderSide();
  renderPending();
  renderNotice();
  renderNet();
  renderGate();
  renderAirFight();
  renderCombatFight();
  renderSetupWin();
  renderReplay();
  const st = step();
  view.state = {
    ...view.state,
    game,
    selectedHex: selHex,
    selectedIds: new Set([...sel]),
    reach: st.groundMove && sel.size ? reachFor(ctx, game, [...sel]) : st.groundMove && selShip.size ? shipReachMap() : null,
    zoc: showZoc ? enemyZoc(game, map, acting() ?? 'allied') : null,
    chipLevel,
    show: viewShow,
    targets: pick?.targets ?? (game.pendingDisplace && !replay ? new Set(game.pendingDisplace.targets) : null) ?? (boxUnitPicked() ? null : supplyPlaceTargets()) ?? setupTargets().hexes ?? setupMoveSel() ?? boxTargets(),
    selectedAir: new Set(selAir),
    selectedShips: new Set(selShip),
    targetBoxes: setupTargets().places ?? (pick && [...pick.targets].some((t) => t.startsWith('off:')) ? new Set([...pick.targets].filter((t) => t.startsWith('off:'))) : null), // 임무 목표 고르기: 오프맵 기지 박스도 강조
    supply: supplyOverlay(),
    range: rangeOverlay(),
    spSources: spNeed()?.sources ?? null,
    fogSide: viewerSide(),
    attackTargets: game.pending ? null : st.groundMove ? (overrunTargets().size ? overrunTargets() : null) : step().id.endsWith('barrage') ? (selAir.size ? null : new Set(barrageTargets().keys())) : new Set(combatTargets().keys()),
    attackedHexes: step().id === 'cb.combat' || step().id === 'ex.combat' ? new Set(game.attackedHexes) : step().id.endsWith('barrage') ? new Set(game.barragedHexes) : null,
    combatSpent: step().id === 'cb.combat' || step().id === 'ex.combat',
    fueledIds: fueledUnitIds(),
    titleChips: titleChipMap(),
    mpLeft: mpLeftMap(),
    combatHexes: game.pending ? { target: game.pending.defenderHex, from: game.pending.attackHexes } : null,
    patrol: patrolOverlay(),
    railMarks: ctx.rules.railMarks?.(game, ctx) ?? null, // 예: 궤간 경계 (1.12b)
    retBases: retOverlay(),
    over: overList(),
    supRoute: supShown && !replay ? supRoutes() : null,
  };
  renderStackDock();
  renderLossPick();
  qa?.tick(game);
  renderTicker();
  renderDeadPile();
  syncWork();
  const vs = naturalViewer();
  // 가림을 미루는 중 (앞 플레이어가 결과 알림을 보는 중 — 화면은 앞 플레이어 시점 그대로). 알림을 다 보면 dismissNotice가 가림을 띄운다.
  // 그 사이 차례가 다시 바뀌면 기다릴 진영만 바꾸고, 앞 플레이어에게 돌아오면 가림 없이 그대로
  if (viewerHold) {
    if (net || fogMode !== 'curtain' || !vs || vs === viewerHold || game.over) { viewerHold = null; curtainWaiting = null; lastViewer = vs; }
    else { curtainWaiting = vs; view.draw(); return; }
  } else if (!net && fogMode === 'curtain' && vs && lastViewer && vs !== lastViewer && !game.over) showCurtain(vs);
  lastViewer = vs;
  view.draw();
}

// ---------------- 버튼 처리 ----------------

/** 페이지 안 대화 상자 (브라우저 prompt·confirm 대신 — Artifact 화면에서는 그 창이 뜨지 않음) */
function dialog(o: { title: string; text?: string; input?: number; max?: number; chips?: Array<[string, number]>; choices?: Array<[string, string]>; ok?: string; /** 숫자 입력의 단위·간격 (없으면 보급 토큰 T, 1씩) */ unit?: string; step?: number }): Promise<string | null> {
  return new Promise((done) => {
    const el = $('dialog');
    const choices = o.choices ?? [];
    el.innerHTML = `<div class="dbox" role="dialog" aria-modal="true"><div class="dt">${esc(o.title)}</div>${o.text ? `<div class="dx">${esc(o.text)}</div>` : ''}`
      + (o.input !== undefined ? `<div class="tokpick"><button data-step="-${o.step ?? 1}" aria-label="빼기">−</button><input id="dlgInput" type="number" min="0" step="${o.step ?? 1}" ${o.max !== undefined ? `max="${o.max}"` : ''} value="${o.input}"><button data-step="${o.step ?? 1}" aria-label="더하기">+</button><span id="dlgFmt" class="muted"></span></div>` : '')
      + (o.chips?.length ? `<div class="btns chips">${o.chips.map(([l, v]) => `<button data-chip="${v}">${esc(l)}</button>`).join('')}</div>` : '')
      + `<div class="btns dfoot"><button data-dlg="__cancel">취소 (Esc)</button>${choices.map(([l, v], i) => `<button class="${i === 0 ? 'primary' : ''}" data-dlg="${esc(v)}">${esc(l)}</button>`).join('')}`
      + (choices.length ? '' : `<button class="primary" data-dlg="__ok">${esc(o.ok ?? '확인')} (Enter)</button>`) + '</div></div>';
    el.hidden = false;
    const inp = el.querySelector<HTMLInputElement>('#dlgInput');
    (inp ?? el.querySelector<HTMLButtonElement>('button.primary'))?.focus();
    inp?.select();
    const fmtNow = () => { const f = el.querySelector('#dlgFmt'); if (f && inp) f.textContent = o.unit ? `${Math.max(0, Number(inp.value) || 0)}${o.unit}` : `= ${fmtTokens(Math.max(0, Number(inp.value) || 0))}`; };
    fmtNow(); inp?.addEventListener('input', fmtNow);
    const finish = (v: string | null) => { el.hidden = true; el.innerHTML = ''; window.removeEventListener('keydown', key, true); done(v); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(inp ? inp.value : choices[0]?.[1] ?? '__ok'); }
    };
    window.addEventListener('keydown', key, true);
    el.onclick = (e) => {
      const ch = (e.target as HTMLElement).closest<HTMLElement>('[data-chip],[data-step]');
      if (ch && inp) {
        const cur = Math.max(0, Number(inp.value) || 0);
        let v = ch.dataset.chip !== undefined ? Number(ch.dataset.chip) : cur + Number(ch.dataset.step);
        if (o.max !== undefined) v = Math.min(o.max, v);
        inp.value = String(Math.max(0, v)); fmtNow(); return;
      }
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-dlg]');
      if (!b) return;
      const v = b.dataset.dlg!;
      finish(v === '__cancel' ? null : v === '__ok' ? (inp ? inp.value : '__ok') : v);
    };
  });
}


/** 보급 양 고르기: 1T·1 SP·… 빠른 버튼과 −/+ (숫자 입력은 그대로 가능) */
async function askTokens(title: string, max: number | null, def: number, text?: string): Promise<number | null> {
  const cap = max ?? 400;
  const chips: Array<[string, number]> = [];
  for (const v of [1, 2, 4, 8, 12, 20, 40]) if (v <= cap) chips.push([fmtTokens(v), v]);
  if (max !== null && max > 0 && !chips.some(([, v]) => v === max)) chips.push([`전부 ${fmtTokens(max)}`, max]);
  chips.unshift(['0', 0]);
  const v = await dialog({ title, text: text ?? (max !== null ? `최대 ${fmtTokens(max)} · 1 SP = 4T` : '1 SP = 4T'), input: Math.min(def, cap), max: max ?? undefined, chips });
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(cap, Math.floor(n)) : null;
}

/** 이 헥스의 아군 지상 SP (트럭·상륙정 적재분 제외) */
const groundTokens = (hex: HexId, side: Side) => game.dumps.filter((d) => d.side === side && !d.onUnitId && dumpHex(game, d) === hex).reduce((a, d) => a + (d.unlimited ? 400 : d.tokens), 0);
const carriedTokens = (id: string) => game.dumps.filter((d) => d.onUnitId === id).reduce((a, d) => a + d.tokens, 0);
const truckRoom = (u: Unit) => (u.points ?? 1) * 4 - carriedTokens(u.id);

/** 지도 위 SP 메뉴 (클릭) */
function showSpMenu(id: string, clientX: number, clientY: number): void {
  const side = acting();
  const el = document.getElementById('ctxmenu')!;
  const b = (label: string, act: string, title = '') => `<button data-act="${esc(act)}" title="${esc(title)}">${esc(label)}</button>`;
  let html = '';
  if (id.startsWith('spd:')) {
    const [hex, sd] = id.slice(4).split('|') as [HexId, Side];
    if (sd !== side) { if (side) onHexClick(hex); else flash('지금 행동하는 진영이 없음'); return; } // 적 저장소를 누르면 그 헥스를 누른 것처럼 (이동·노획·공격)
    const tot = groundTokens(hex, sd);
    const trucks = unitsAt(hex).filter((u) => u.side === sd && u.kind === 'transport' && truckRoom(u) > 0);
    // 지도의 SP 표시는 수송 유닛에 실린 SP까지 합친 양 — 나눠서 보여 줌
    const carried = unitsAt(hex).filter((u) => u.side === sd).reduce((a, u) => a + carriedTokens(u.id), 0);
    html = `<div class="mh"><div><b>${hex} 보급 ${fmtTokens(tot + carried)}</b>${carried ? `<div class="muted">지도 위 ${fmtTokens(tot)} · 수송 유닛에 실림 ${fmtTokens(carried)}</div>` : ''}<div class="muted">끌어서 트럭에 놓으면 싣기, 다른 헥스에 놓으면 철도·해상 수송</div></div></div>`
      + (trucks.length ? `<div class="sec">트럭에 싣기 (13.2f)</div>${trucks.map((u) => b(`${u.name} (빈 칸 ${fmtTokens(truckRoom(u))})`, `load:${u.id}`)).join('')}` : '<div class="mi dis">같은 헥스에 빈 트럭 없음</div>')
      + `<div class="sep"></div>${b('철도로 보내기 — 도착 헥스 고르기', `sprail:${hex}`, '13.3')}${map.hex(hex)?.features.port ? b('해상 수송 — 도착 항구 고르기', `spsea:${hex}`, '19.0') : ''}`
      + b((game.supplyPrefer ?? []).includes(hex) ? '★ 먼저 쓰기 해제' : '★ 이 저장소부터 쓰기', `spprefer:${hex}`, '공격·연료 등 SP를 낼 때 이 저장소부터 (6차 3번)');
  } else {
    const u = U(id.slice(4)); if (!u?.hex) return;
    if (u.side !== side) { onHexClick(u.hex); return; } // 적 트럭의 짐 표시를 누르면 그 헥스를 누른 것처럼 (이동해 들어가 노획 9.14c 등)
    html = `<div class="mh"><div><b>${esc(u.name)} 적재 ${fmtTokens(carriedTokens(u.id))}</b><div class="muted">끌어서 트럭이 있는 헥스에 놓아도 내림</div></div></div>`
      + b(`${u.hex}에 내리기 (13.2f)`, `unload:${u.id}`) + (truckRoom(u) > 0 ? b(`더 싣기 (빈 칸 ${fmtTokens(truckRoom(u))})`, `load:${u.id}`) : '');
  }
  el.innerHTML = html;
  el.style.display = 'block';
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(4, Math.min(clientX, innerWidth - r.width - 8)) + 'px';
  el.style.top = Math.max(4, Math.min(clientY, innerHeight - r.height - 8)) + 'px';
}

/** SP 끌어다 놓기 */
async function spDrop(from: string, toId: string | null, toHex: HexId | null, cx = 0, cy = 0): Promise<void> {
  const side = acting();
  if (!side) return;
  if (from.startsWith('spc:')) {
    const tr = U(from.slice(4));
    if (!tr?.hex || tr.side !== side) return;
    if (toHex !== tr.hex) { flash('트럭이 있는 헥스에만 내릴 수 있음 — 트럭을 먼저 옮기세요 (13.2f)'); return; }
    return onAct(`unload:${tr.id}`);
  }
  const [hex, sd] = from.slice(4).split('|') as [HexId, Side];
  if (sd !== side) { flash('적 보급 저장소'); return; }
  // 지도의 SP 표시는 실린 SP까지 합친 양 — 끌어서 옮기는 것은 지도 위 저장소만
  if (groundTokens(hex, sd) <= 0) { flash('이 헥스의 SP는 모두 수송 유닛에 실려 있음 — 트럭을 옮기거나 트럭의 짐을 내리세요 (13.2f)'); return; }
  let tgt = toId ? game.units.find((u) => u.id === toId) : undefined;
  // 같은 헥스 스택 위에 놓으면: 빈 트럭이 하나면 그 트럭, 여럿이면 고르는 메뉴
  if ((!tgt || tgt.kind !== 'transport') && toHex === hex) {
    const trucks = unitsAt(hex).filter((u) => u.side === side && u.kind === 'transport' && truckRoom(u) > 0);
    if (trucks.length === 1) tgt = trucks[0];
    else if (trucks.length > 1) { showSpMenu(from, cx, cy); return; }
    else { flash('같은 헥스에 빈 트럭 없음 (13.2f)'); return; }
  }
  if (tgt) {
    if (tgt.kind !== 'transport' || tgt.side !== side) { flash('트럭(수송 유닛)에 놓아야 실립니다'); return; }
    if (tgt.hex !== hex) { flash('같은 헥스의 트럭에만 실을 수 있음 (13.2f)'); return; }
    return onAct(`load:${tgt.id}`);
  }
  if (!toHex || toHex === hex) return;
  const port = !!map.hex(hex)?.features.port && !!map.hex(toHex)?.features.port;
  const how = port ? await dialog({ title: `${hex} → ${toHex}`, text: '어떻게 보낼까요?', choices: [['철도', 'rail'], ['해상 수송', 'sea']] }) : 'rail';
  if (!how) return;
  const t = await askTokens(`${hex} → ${toHex} ${how === 'rail' ? '철도' : '해상'} 수송할 보급`, groundTokens(hex, side), 4);
  if (!t) return;
  run(cmd(how === 'rail' ? 'rail' : 'sea', [], t, hex, toHex));
}

/**
 * 움직이기 전 연료 (12.5): 연료 없는 유닛이 있으면 방식을 고른다 — 유닛마다 1T(12.5c C) 또는 포메이션 1 SP(12.5c A).
 * SP를 낼 저장소도 보여 준다 (★ 저장소부터, 없으면 가까운 것). 취소하면 움직이지 않음.
 */
async function confirmFuel(ids: string[]): Promise<boolean> {
  const need = ids.map(U).filter((u) => u && needsFuel(u) && !hasFuel(game, ctx, u));
  if (!need.length) return true;
  const src = (u: Unit) => { const a = [...accessibleDumps(game, ctx, u.side, u.hex!, u)].sort((x, y) => Number(!!y.preferred) - Number(!!x.preferred) || x.dump.tokens - y.dump.tokens)[0]; /* payTokens와 같은 순서: ★ → 작은 저장소부터 */ if (!a) return null; const h = dumpHex(game, a.dump); return `${h}${a.via ? ` (${U(a.via)?.name ?? '사령부'} 경유)` : ''}${a.preferred ? ' ★' : ''}`; };
  const where = [...new Set(need.map(src).map((x) => x ?? '없음'))];
  if (where.includes('없음') && where.length === 1) { flash(`연료를 낼 보급 저장소 없음 (12.5a) — ${need.map((u) => u.name).join(', ')} 이동 불가`); return false; }
  const forms = [...new Set(need.filter((u) => u.formation).map((u) => u.formation!))];
  // 모든 유닛이 닿고 남은 양이 충분한 저장소 하나를 골라 낼 수도 (기본 순서와 다른 곳에서)
  const accs = need.map((u) => accessibleDumps(game, ctx, u.side, u.hex!, u));
  const common = [...new Map(accs[0]!.map((a) => [a.dump.id, a.dump])).values()]
    .filter((d) => (d.unlimited || d.tokens >= need.length) && accs.every((l) => l.some((a) => a.dump.id === d.id)))
    .sort((a, b) => (a.unlimited ? 1 : 0) - (b.unlimited ? 1 : 0) || a.tokens - b.tokens);
  const choices: Array<[string, string]> = [[`유닛마다 1T (${fmtTokens(need.length)}) — 기본: ${where.join(', ')}`, 'single'],
    ...(common.length > 1 ? common.slice(0, 4).map((d): [string, string] => [`유닛마다 1T — ${dumpHex(game, d) ?? '?'} 저장소에서 (${d.unlimited ? '무제한' : fmtTokens(d.tokens)})`, `dump:${d.id}`]) : []),
    ...forms.slice(0, 3).map((f): [string, string] => [`${f} 포메이션 1 SP`, `form:${f}`])];
  const v = await dialog({
    title: `연료 없는 유닛 ${need.length}개 — 연료 방식 (12.5)`,
    text: `${need.map((u) => u.name).join(', ')}
기본은 ★ → 작은 저장소부터${common.length > 1 ? '. 다른 저장소 하나에서 모두 내려면 아래에서 고르세요' : ''}${forms.length ? `
포메이션 1 SP면 그 포메이션 전체가 이번 페이즈 연료` : ''}`,
    choices,
  });
  if (!v) return false;
  if (v.startsWith('form:')) return run(cmd('fuelFormation', v.slice(5)));
  if (v.startsWith('dump:')) return run(cmd('fuelUnits', need.map((u) => u.id), v.slice(5)));
  return true; // 유닛마다 1T는 이동할 때 낸다
}

/** 단축키 목록 (? 키) */
async function showShortcuts(): Promise<void> {
  await dialog({ title: '단축키 (?)', ok: '닫기', text: [
    'N — 다음 단계 (알림이 떠 있으면 다음 알림)',
    'Ctrl+Z — 되돌리기',
    'Esc — 선택 해제 · 메뉴 닫기',
    'Enter / Space — 알림 넘기기 · 주사위 굴리기',
    '+ / − / 0 — 확대 · 축소 · 전체 보기',
    'V — 보기·설정 메뉴 (지도 표시 켜고 끄기)',
    'S — 보급 범위 켜고 끄기',
    'C — 차트 (전투 결과표·지형표 …)',
    '? — 이 목록',
    '',
    '지도: 카운터 누르기 = 선택 · Ctrl+누르기 = 넣고 빼기 · Shift+누르기 = 스택 전체',
    '더블클릭 = 스택 펼치기 · 오른쪽 클릭 = 모드 메뉴 · 파란 헥스 누르기 = 이동',
    '리플레이: ← → 한 수 · Home/End 처음/끝 · Space 자동 재생',
  ].join('\n') });
}

async function askYes(title: string, text?: string, ok = '예'): Promise<boolean> {
  return (await dialog({ title, text, ok })) !== null;
}

/** 차트 창 (전투·지형·포격 등). 고른 헥스의 지형을 지형표에서 강조 */
function showCharts(tab?: ChartTab, crt?: CrtPreset): void {
  if (!map) return; // 타이틀을 고르기 전 (지도·지형 데이터가 아직 없음)
  const h = selHex ? map.hex(selHex) : undefined;
  const hexTerrains = h ? [...h.terrains, ...(h.features.settlement ? [h.features.settlement] : [])] : [];
  openCharts({ terrain: map.terrain, ruleTip, tab, crt, hexTerrains, reinforcements: game ? reinforcementChart : undefined, rulesId: ctx?.rules?.id });
}

/** 13.6 받은 보급 놓기: 지금 내가 놓을 첫 묶음 (증원 페이즈, 소유자) */
let spPlaceAmt = 0;
function supplyPlaceItem(): NonNullable<GameState['supplyToPlace']>[number] | undefined {
  if (!game?.supplyToPlace?.length || replay || step().id !== 'reinforcement') return undefined;
  const me = mySide();
  return game.supplyToPlace.find((x) => x.side === phasingSide(game.pos) && (me === undefined || me === x.side));
}
/** 박스(증원 박스 등)의 유닛을 골랐는가 — 그때는 받은 보급 놓기보다 그 유닛을 놓을 곳을 먼저 보이고 받음 */
function boxUnitPicked(): boolean { return selUnits().some((u) => !!u.hex?.startsWith('box:')); }
function supplyPlaceTargets(): Set<string> | null {
  const it = supplyPlaceItem();
  return it ? new Set(supplyPlaceOk(it)) : null;
}
/** 받은 보급을 지금 정한 양만큼 놓을 수 있는 헥스 — 타이틀 한도(GameRules.supplyPlaceProblem, 예: 진입점의 턴당 RE)에 걸리는 곳은 뺌 */
function supplyPlaceOk(it: NonNullable<GameState['supplyToPlace']>[number]): string[] {
  const f = ctx.rules.supplyPlaceProblem; if (!f) return it.hexes;
  const amt = spPlaceAmt && spPlaceAmt < it.tokens ? spPlaceAmt : it.tokens;
  return it.hexes.filter((h) => { try { return !f(game, ctx, it.side, h, amt); } catch { return true; } });
}
/** 진행 탭: 받은 보급 — 얼마를 받았고, 어디에 놓을지 (나눠 놓기) */
function supplyPlaceHtml(): string {
  const list = (game.supplyToPlace ?? []).filter((x) => x.side === phasingSide(game.pos));
  if (!list.length || step().id !== 'reinforcement') return '';
  const it = supplyPlaceItem();
  const tk = (t: number) => (t % 4 === 0 ? `${t / 4} SP` : t > 4 ? `${Math.floor(t / 4)} SP ${t % 4}T` : `${t}T`);
  const amt = it ? (spPlaceAmt && spPlaceAmt < it.tokens ? spPlaceAmt : it.tokens) : 0;
  return `<div class="pick">▶ 받은 보급을 놓을 곳을 고르세요 (13.6) — 지도의 초록 헥스를 누르면 그리로</div>`
    + list.map((x) => `<div class="spbox"><span class="spv">📦 ${esc(tk(x.tokens))}</span> <span class="muted">${esc(x.why)} · 놓을 수 있는 곳 ${x.hexes.length}곳</span></div>`).join('')
    + (it ? `<div class="btns" style="flex-wrap:wrap">${it.tokens > 1 ? `<label class="muted">이번에 놓을 양 <input type="number" min="1" max="${it.tokens}" step="1" value="${amt}" data-spamt="1" style="width:56px"> T (나눠 놓기)</label>` : ''}</div>`
      + (() => { const ok = supplyPlaceOk(it); const cut = it.hexes.length - ok.length; return `<div class="btns" style="flex-wrap:wrap">${ok.slice(0, 16).map((h) => btn(`${h} ← ${tk(amt)}`, `spplace:${it.id}:${h}`)).join('')}${ok.length > 16 ? `<span class="muted">… 외 ${ok.length - 16}곳 (지도에서)</span>` : ''}</div>${cut ? `<div class="muted">${cut}곳은 이 양을 받을 수 없음 (이번 턴 한도) — 양을 줄이면 다시 보임</div>` : ''}`; })() : `<div class="muted">상대 플레이어가 고르는 중…</div>`);
}

/**
 * 알림 본문: 줄 머리 기호로 모양을 나눔 (모든 타이틀 공통)
 *  - 'X → Y' (X가 짧은 이름): 받은 것 — 이름 + 큰 값
 *  - '▶ …': 할 일 (강조 묶음)   - '· …': 바로 윗줄에 딸린 줄 (들여쓰기·작게)
 *  - '※ …': 참고 (맨 아래 접힌 칸)   - 그 밖: 보통 줄
 */
function noticeLinesHtml(lines: string[]): string {
  const out: string[] = [];
  const refs: string[] = [];
  let todo: string[] | null = null;
  const flush = () => { if (todo) { out.push(`<div class="ntodo"><div class="ntodoh">할 일</div>${todo.join('')}</div>`); todo = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    if (/^※\s*/.test(l)) { refs.push(`<div class="nref1">${rich(l.replace(/^※\s*/, ''))}</div>`); continue; }
    if (/^▶\s*/.test(l)) { (todo ??= []).push(`<div class="ntodoi">☐ ${rich(l.replace(/^▶\s*/, ''))}</div>`); continue; }
    if (/^\s*·\s*/.test(l)) { const h = `<div class="nsub">${rich(l.replace(/^\s*·\s*/, ''))}</div>`; if (todo) todo.push(h); else out.push(h); continue; }
    flush();
    const kv = /^([^→:()]{1,20}?)\s*→\s*(.+)$/.exec(l);
    if (kv && !/^\d/.test(kv[1]!)) out.push(`<div class="nkv"><span class="nk">${rich(kv[1]!.trim())}</span><span class="nv">${rich(kv[2]!)}</span></div>`);
    else out.push(`<div class="nl">${rich(l)}</div>`);
  }
  flush();
  if (refs.length) out.push(`<details class="nrefs"><summary>참고 ${refs.length}</summary>${refs.join('')}</details>`);
  return out.join('');
}

/** 증원표 (13.6): 앞으로 도착할 지상 유닛·항공기·함선·SP를 턴별·진영별로 — 카운터와 도착 위치(헥스 링크).
 *  지도 밖 증원 박스로 오는 타이틀은 '이미 도착해 박스에서 기다리는 것'도 맨 위 줄에 */
function reinforcementChart(): string {
  const now = game.pos.turn;
  const WAIT = -1; // '지금 기다림' 줄
  type Row = { turn: number; side: Side; img?: string | null; name: string; where: string };
  const rows: Row[] = [];
  // 지도 밖 증원 박스: 앞으로 올 유닛이 들어가 있는 박스
  const boxes = new Set<string>();
  for (const u of game.units) if (u.arrivesTurn !== undefined && u.hex && !map.hex(u.hex) && u.hex.startsWith('box:')) boxes.add(u.hex);
  const boxWhere = (h: string, side: Side): string => {
    const why = ctx.rules.arrivalWhere?.(game, h, side);
    return `${esc(placeName(h))} 박스 <span class="muted">${esc(why ?? '도착하면 이 박스에서 지도에 놓음')}</span>`;
  };
  const whereOf = (h: string | null | undefined, side: Side, withHq?: boolean): string => (withHq ? '사령부와 함께 (사령부 헥스)' : !h ? '<span class="muted">배치할 때 고름</span>' : map.hex(h) ? hexLink(h) : boxes.has(h) ? boxWhere(h, side) : esc(placeName(h)));
  for (const u of game.units) {
    if (u.dead) continue;
    if (u.arrivesTurn !== undefined) rows.push({ turn: u.arrivesTurn, side: u.side, img: u.images?.[0], name: u.name, where: whereOf(u.hex, u.side, !!u.arriveWithHq) });
    else if (u.hex && boxes.has(u.hex)) rows.push({ turn: WAIT, side: u.side, img: u.images?.[0], name: u.name, where: whereOf(u.hex, u.side) });
  }
  for (const a of game.aircraft) if (a.arrivesTurn !== undefined) rows.push({ turn: a.arrivesTurn, side: a.side, img: a.images?.[0], name: a.name, where: a.base ? whereOf(a.base, a.side) : '아군 항공 기지 아무 곳 (활성)' });
  for (const sh of game.ships) if (sh.arrivesTurn !== undefined) rows.push({ turn: sh.arrivesTurn, side: sh.side, img: sh.images?.[0], name: sh.name, where: whereOf(sh.hex, sh.side) });
  const sp = game.supplyArrivals.filter((x) => x.turn >= now);
  const turns = [...new Set([...rows.map((r) => r.turn), ...sp.map((x) => x.turn)])].sort((a, b) => a - b);
  if (!turns.length) return '<div class="muted">앞으로 예정된 증원이 없습니다 (이미 모두 도착했거나, 이 시나리오에는 도착표 증원이 없음). 보충 굴림(13.5)·타이틀 전용 증원은 여기 나오지 않습니다</div>';
  const sides: Side[] = game.scenario?.firstPlayer === 'allied' ? ['allied', 'axis'] : ['axis', 'allied'];
  const cell = (t: number, sd: Side): string => {
    const rs = rows.filter((r) => r.turn === t && r.side === sd);
    const sps = sp.filter((x) => x.turn === t && x.side === sd);
    if (!rs.length && !sps.length) return '<td class="muted">—</td>';
    // 같은 도착 위치끼리 묶음
    const byWhere = new Map<string, Row[]>();
    for (const r of rs) (byWhere.get(r.where) ?? byWhere.set(r.where, []).get(r.where)!).push(r);
    return `<td>${[...byWhere].map(([w, list]) => `<div class="rfw"><span class="rfwh">→ ${w} · ${list.length}개</span><span class="rfc">${list.map((r) => (r.img ? `<img src="${esc(counterUrl(r.img))}" alt="" title="${esc(r.name)}">` : `<span class="rfn">${esc(r.name)}</span>`)).join('')}</span></div>`).join('')}`
      + sps.map((x) => `<div class="rfw"><span class="rfwh">→ ${whereOf(x.hex, x.side)}</span> <b>보급 ${fmtTokens(x.tokens)}</b></div>`).join('') + '</td>';
  };
  const head = (t: number): string => (t === WAIT ? '지금 기다림<br><span class="muted">도착함 · 아직 안 놓음</span>'
    : `${esc(turnKo(t))}${t === now ? '<br><span class="muted">이번 턴</span>' : t < now ? '<br><span class="muted">늦음</span>' : ''}`);
  return `<div class="muted" style="margin-bottom:6px">증원 (13.6) — 턴 순서대로, 어디로 들어오는지 묶어 보여 줌. 증원 페이즈에 그 자리로 들어옴. 카운터에 마우스를 올리면 이름, 헥스를 누르면 지도에서 보기. 지난 턴의 증원·보충 굴림(13.5)·타이틀 전용 증원은 빠짐</div>`
    + `<div class="chscroll"><table class="ctab rftab"><thead><tr><th>턴</th>${sides.map((sd) => `<th class="${sd}">${SIDE_KO[sd]}</th>`).join('')}</tr></thead><tbody>`
    + turns.map((t) => `<tr class="${t === now || t === WAIT ? 'rfnow' : ''}"><th>${head(t)}</th>${sides.map((sd) => cell(t, sd)).join('')}</tr>`).join('')
    + '</tbody></table></div>';
}

/** 요격기 카드 (14.5): 카운터 그림·공중전 수치·출격 기지(헥스 링크)·목표까지 거리. 누르면 act */
/** 공중전 준비 (14.3d A·C): 남길 기체를 카운터로 — 누르면 켜고 끔 (끈 기체는 흐리게 '빠짐'). attr = data-mkeep·data-bkeep */
function airKeepCard(a: Aircraft, attr: string, mine: boolean): string {
  const f = airFace(a);
  const im = a.images?.[a.stepsLost && a.images[1] ? 1 : 0];
  return `<label class="aircard keep" title="${esc(a.name)} · 공중전 ${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}${a.stepsLost ? ' · 손상' : ''} — 누르면 남김/빠짐">`
    + `<input type="checkbox" ${attr}="${a.id}" checked ${mine ? '' : 'disabled'}>`
    + (im ? `<img src="${esc(counterUrl(im))}" alt="">` : `<span class="nm">${esc(a.name)}</span>`)
    + `<span class="ac">${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}</span><span class="out">빠짐</span><span class="bs">${a.stepsLost ? '손상' : '싸움'}</span></label>`;
}
/** 맞설 적·들어오는 적: 카운터만 (누를 수 없음) */
function airFoeCard(a: Aircraft): string {
  const f = airFace(a);
  const im = a.images?.[a.stepsLost && a.images[1] ? 1 : 0];
  return `<div class="aircard foe" title="${esc(a.name)} · 공중전 ${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}">${im ? `<img src="${esc(counterUrl(im))}" alt="">` : `<span class="nm">${esc(a.name)}</span>`}<span class="ac">${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}</span></div>`;
}

function interceptCard(id: string, act: string, target?: HexId): string {
  const a = game.aircraft.find((x) => x.id === id);
  if (!a) return '';
  const f = airFace(a);
  const im = a.images?.[a.stepsLost && a.images[1] ? 1 : 0];
  const dist = target && a.base ? airDistance(ctx, a.base, target) : null;
  return `<div class="aircard" data-act="${esc(act)}" role="button" tabindex="0" title="${esc(a.name)} · 공중전 ${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}${a.base ? ` · ${placeName(a.base)} 기지` : ''}">`
    + (im ? `<img src="${esc(counterUrl(im))}" alt="">` : `<span class="nm">${esc(a.name)}</span>`)
    + `<span class="ac">${f.airCombatParen ? `(${f.airCombat})` : f.airCombat}</span>`
    + `<span class="bs">${a.base ? (map.hex(a.base) ? hexLink(a.base) : esc(placeName(a.base))) : ''}${dist !== null && Number.isFinite(dist) ? ` · ${dist}헥스` : ''}</span></div>`;
}

/** 타이틀 고유 카운터 칩 (GameRules.unitChips) */
function titleChipMap(): Map<string, { t: string; k: 'act' | 'warn' }[]> | null {
  const f = ctx.rules.unitChips;
  if (!f) return null;
  const out = new Map<string, { t: string; k: 'act' | 'warn' }[]>();
  for (const u of game.units) { if (!onMap(u)) continue; const c = f(game, u); if (c.length) out.set(u.id, c); }
  return out;
}

/** 지도에 '연료' 표시를 붙일 유닛: 연료가 필요한데 이미 있는 유닛(단일 유닛 1T·편제·사령부 방식, 12.5c)과 연료 마커를 놓은 HQ */
/** 지금 이동 단계에서 아직 움직일 수 있는 아군 유닛이 있는가 (이 페이즈의 MA − 쓴 MP > 0) — '움직일 유닛을 고르세요' 안내용 */
function canMoveAny(): boolean {
  const mc = moveContext(game);
  if (!mc || (acting() && acting() !== mc.side)) return false;
  return game.units.some((u) => onMap(u) && u.side === mc.side && !u.moved && !u.hex!.includes(':') && effectiveMA(u, mc.phase) - (Number.isFinite(u.mpSpent) ? u.mpSpent : Infinity) > 0);
}
/** 움직이기 시작했고 아직 이동을 마치지 않은 유닛의 남은 MP (지도 카운터 'MP n') — 안개면 상대 유닛은 지도가 숨김 */
function mpLeftMap(): Map<string, number> | null {
  const mc = moveContext(game);
  if (!mc) return null;
  const out = new Map<string, number>();
  for (const u of game.units) if (onMap(u) && u.side === mc.side && !u.moved && u.mpSpent > 0 && Number.isFinite(u.mpSpent)) out.set(u.id, Math.max(0, effectiveMA(u, mc.phase) - u.mpSpent));
  return out;
}

function fueledUnitIds(): Set<string> {
  const out = new Set<string>();
  for (const u of game.units) {
    if (!onMap(u)) continue;
    if ((u.kind === 'hq' && u.hqFuelMarker) || (needsFuel(u) && hasFuel(game, ctx, u))) out.add(u.id);
  }
  return out;
}

/** 고른 함선 하나가 이번 페이즈에 더 갈 수 있는 헥스 (지상 유닛 이동 범위처럼 지도에 표시) — 자기 차례·이동을 마치지 않은 함선만 */
function shipReachMap(): Map<HexId, ReachNode> | null {
  // 여러 척을 골랐으면 모두 같은 헥스·모두 닿는 헥스만 (가장 느린 함선 기준 — 함께 움직일 수 있는 곳)
  const shs = [...selShip].map((id) => game.ships.find((x) => x.id === id));
  const sh = shs[0];
  if (!sh || shs.some((x) => !x || x.dead || !x.hex || x.hex !== sh.hex || x.side !== acting() || x.moveDone)) return null;
  const reaches = shs.map((x) => shipReach(game, ctx, x!));
  const out = new Map<HexId, ReachNode>();
  for (const [hex, spent] of reaches[0]!) if (hex !== sh.hex && reaches.every((r) => r.has(hex))) out.set(hex, { hex, spent: Math.max(...reaches.map((r) => r.get(hex)!)), prev: null, stop: false });
  return out.size ? out : null;
}

/** 귀환 기지 고르기 (14.1c): 항공기별 고른 기지(화면 선택값)와 지금 지도에서 고르는 항공기 */
let retChoice: Record<string, string> = {};
let retFocus: string | null = null;
let retKey = '';
/** 귀환 대기가 바뀌면 선택값을 처음부터 (기본 = 엔진이 정해 둔 기지) */
function retSync(): void {
  const pr = game.pendingReturn;
  const k = pr ? `${pr.from}|${pr.ids.join(',')}` : '';
  if (k !== retKey) { retKey = k; retChoice = {}; retFocus = null; }
  if (pr && (!retFocus || !pr.ids.includes(retFocus))) retFocus = pr.ids.find((id) => game.aircraft.some((a) => a.id === id && !a.dead)) ?? null;
}
const retMine = (): boolean => !!game.pendingReturn && (!net || mySide() === game.pendingReturn.side) && (!viewerSide() || viewerSide() === game.pendingReturn.side);
/** 지금 고르는 항공기가 갈 수 있는 지도 위 기지 */
function retOverlay(): MapView['state']['retBases'] {
  const pr = game.pendingReturn;
  if (!pr || !retMine()) return null;
  retSync();
  const a = retFocus ? game.aircraft.find((x) => x.id === retFocus) : undefined;
  if (!a) return null;
  // 지도 위 기지와 오프맵 기지 칸 모두 (오프맵은 지도 그림의 기지 칸을 칠함)
  const bases = returnOptions(game, ctx, a, pr.from, pr.maxRange?.[a.id]).map((hex) => ({ hex, dist: airDistance(ctx, hex, pr.from) }));
  return { from: pr.from, bases, chosen: retChoice[a.id] ?? a.base };
}
/** 귀환 기지 고르기 중 지도 클릭: 초록 기지면 지금 기체의 기지로 정하고 true */
function retClick(hex: HexId): boolean {
  const pr = game.pendingReturn;
  if (!pr || !retMine()) return false;
  retSync();
  const a = retFocus ? game.aircraft.find((x) => x.id === retFocus) : undefined;
  if (!a || !returnOptions(game, ctx, a, pr.from, pr.maxRange?.[a.id]).includes(hex)) return false;
  retChoice[a.id] = hex;
  // 다음 기체로 넘어감 (아직 손대지 않은 기체가 있으면)
  const next = pr.ids.find((id) => id !== a.id && !(id in retChoice) && game.aircraft.some((x) => x.id === id && !x.dead));
  if (next) retFocus = next;
  render();
  return true;
}

/** 요격 고르기 중이면 지도에 후보의 경계 영공·출격 기지·목표 (방어측 화면에서만 — 4.9) */
let patrolCache: { key: string; v: MapView['state']['patrol'] } = { key: '', v: null };
function patrolOverlay(): MapView['state']['patrol'] {
  const pi = game.pendingIntercept;
  let target: HexId | null = null, ids: string[] = [], side: Side | null = null;
  if (pi && pi.stage !== 'base' && pi.stage !== 'abort') { target = pi.target; ids = pi.candidates; side = otherSide(pi.side); }
  else for (const td of ctx.rules.titleTodos?.(game, ctx) ?? []) if (td.intercept) { target = td.intercept.target; ids = td.intercept.candidates; side = td.side ?? null; break; }
  if (!target || !ids.length) return null;
  const vs = viewerSide();
  if (vs && side && vs !== side) return null;
  const bases = [...new Set(ids.map((id) => game.aircraft.find((a) => a.id === id)?.base).filter((b): b is string => !!b && !!map.hex(b)))];
  const key = `${target}|${bases.join(',')}`;
  if (patrolCache.key === key) return patrolCache.v;
  const zone = new Set<HexId>();
  for (const h of map.hexes.keys()) if (bases.some((b) => hexDistance(b, h) <= 10)) zone.add(h);
  patrolCache = { key, v: { target, bases, zone } };
  return patrolCache.v;
}

/** 18.2: 이 기체가 실린(또는 다음 명령에서 실릴) 항모 id — 이전 저장처럼 아직 안 묶였으면 엔진과 같은 규칙으로 */
function cvOf(a: Aircraft): string | undefined {
  if (a.carrierId) return a.carrierId;
  if (!a.base || isOffMap(a.base) || airbaseAt(game, a.base)) return undefined;
  return carriersAt(game, a.side, a.base).find((cv) => carrierRoom(game, ctx, cv, [a]))?.id;
}

async function onAct(a: string): Promise<void> {
  const [k, x, y, z] = a.split(':');
  const side = acting() as Side;
  switch (k) {
    case 'first': run(cmd('chooseFirst', x as Side)); break;
    case 'refit': {
      const base = a.slice(6);
      let ids = game.aircraft.filter((p) => p.base === base && !p.active && !p.dead && p.side === side).map((p) => p.id);
      // 고른 항공기가 있으면 그것만 (그림을 눌러 고름)
      { const picked = ids.filter((id) => selAir.has(id)); if (picked.length) ids = picked; }
      // 지도 위 기지는 한도까지만 (15.1B·14.2a)
      if (!isOffMap(base) && !ids.some((id) => cvOf(game.aircraft.find((p) => p.id === id)!))) { const r = refitRoom(base, side); if (r) ids = ids.slice(0, Math.max(0, r.n)); }
      // 오프맵 기지는 페이즈당 정비 한도까지만 (Sicily II 1.4b)
      const lim = isOffMap(base) ? ctx.rules.offMapRefitLimit?.[base.slice(4)] : undefined;
      if (lim !== undefined) ids = ids.slice(0, Math.max(0, lim - (game.offMapRefitUsed?.[base.slice(4)] ?? 0)));
      // 항모 탑재기는 항모별 한도까지 (18.2b), 기지 항공기와 따로
      const onCv = ids.filter((id) => cvOf(game.aircraft.find((p) => p.id === id)!));
      if (onCv.length) {
        const per = new Map<string, number>();
        ids = onCv.filter((id) => {
          const cvId = cvOf(game.aircraft.find((p) => p.id === id)!)!, cv = game.ships.find((x) => x.id === cvId);
          const cap = (cv && (ctx.rules.carrierRefitLimit?.(cv) ?? (cv.damaged ? 2 : Infinity))) ?? 0;
          const n = (per.get(cvId) ?? game.carrierRefitUsed?.[cvId] ?? 0);
          if (n >= cap) return false;
          per.set(cvId, n + 1); return true;
        });
      }
      if (!ids.length) { flash('정비할 항공 유닛이 없거나 정비 한도를 다 씀'); break; }
      const rplan = supPlan && supKey === `R|${base}` ? supPlan : undefined;
      if (run(cmd('refit', base, ids, rplan))) { refitSupBase = null; supPlan = null; for (const id of ids) selAir.delete(id); render(); } // 정비한 항공기는 선택을 풂 (정비하려고 고른 것)
      break;
    }
    case 'refitpick': {
      const pa = game.aircraft.find((p) => p.id === x); if (!pa?.base) break;
      if (selAir.has(pa.id)) selAir.delete(pa.id);
      else {
        // 다른 기지에서 고른 것은 풀고, 이 기지 한도를 넘으면 막음
        for (const id of [...selAir]) if (game.aircraft.find((p) => p.id === id)?.base !== pa.base) selAir.delete(id);
        const r = cvOf(pa) ? null : refitRoom(pa.base, pa.side);
        const k = game.aircraft.filter((p) => p.base === pa.base && selAir.has(p.id)).length;
        if (r && k >= r.n) { flash(`이 기지는 이번 페이즈에 ${r.n}기까지 — ${r.why}`); break; }
        selAir.add(pa.id); sel.clear(); selShip.clear();
      }
      render(); break;
    }
    case 'rebuild': if (selHex) run(cmd('rebuild', x!, selHex!)); else flash('재건할 헥스를 먼저 선택'); break;
    case 'replput': {
      const ph2 = phasingSide(game.pos)!; const kind = x as 'pax' | 'eq'; const g = y;
      const hexes = replEntryHexes(game, ctx, ph2, g);
      if (hexes.length === 1) { if (run(cmd('placeRepl', kind, hexes[0]!, g))) selHex = hexes[0]!; break; }
      startPick(`${kind === 'pax' ? 'Pax' : 'Eq'} 보충을 놓을 곳 (13.5)`, hexes, (h) => { if (run(cmd('placeRepl', kind, h, g))) selHex = h; });
      break;
    }
    case 'consol': run(cmd('consolidate', x!, y!)); break;
    case 'fswap': run(cmd('swapFormation', x!, y!)); break;
    case 'dplan': run(cmd('changeDropPlan', x!, y === 'cancel' ? 'cancel' : 'delay')); break;
    case 'dplanNew': {
      const u = U(x!); if (!u) return;
      const min = game.pos.turn + 2;
      if (min > game.lastTurn) { flash('남은 턴이 모자라 계획할 수 없음 (14.10b: 2턴 이상 앞서)'); return; }
      const t = await dialog({ title: `${u.name}: 공수 강하 턴 (14.10b)`, text: `${min}턴 이후 (마지막 ${game.lastTurn}턴)`, input: min, max: game.lastTurn });
      if (!t) return;
      const turn = Math.round(Number(t));
      const land = [...map.hexes.keys()].filter((h) => map.isLand(h) && !view.outsideArea(h));
      startPick(`${u.name}: 강하할 헥스`, land, (h) => { if (run(cmd('planDrop', u.id, h, turn))) sel.delete(u.id); });
      break;
    }
    case 'consolAir': if (run(cmd('consolidateAir', x!, y!))) selAir.delete(y!); render(); break;
    case 'rebuildAir': {
      const base = game.airbases.find((b) => b.side === side)?.hex ?? `off:${(ctx.rules.offMapBases?.[side] ?? [])[0]}`;
      run(cmd('rebuildAir', x!, base)); break;
    }
    case 'attack': case 'attackW': {
      const t = selHex ? combatTargets().get(selHex) : undefined;
      const ids = (t ? t.eligible.filter((u) => sel.has(u.id)) : selUnits().filter((u) => u.side === side)).map((u) => u.id);
      const pool = arPool(ids.map((i) => U(i))).map((u) => u.id); const ar = atkAr && pool.includes(atkAr) ? atkAr : [...pool].sort((a, b) => effectiveAR(U(b)) - effectiveAR(U(a)))[0];
      // 보급원 표에서 바꾼 지불 (선언 창의 열쇠가 이 목표·유닛과 같을 때만), 없으면 엔진 기본
      const plan = supPlan && supKey === `A|${selHex}|${ids.join(',')}` ? supPlan : undefined;
      // 직접 굴리기로 굴림 대기가 열리면 선언(고른 유닛·AR·보급원)은 굴림이 적용될 때까지 그대로 — 그동안 창이 '공격할 유닛을 누르세요 (0/2)'로 돌아가 보이던 것, 취소하면 다시 고르던 것
      const clearDecl = () => { sel.clear(); atkAr = null; defAr = null; supPlan = null; };
      if (run(cmd('attack', ids, selHex!, { askDefender: true, arAttacker: ar, supplyPlan: plan }))) { if (gate) afterGate = clearDecl; else clearDecl(); }
      render(); break;
    }
    case 'selall': {
      const place = selBox ?? selHex; if (!place) break;
      const own = acting() ?? game.units.find((u) => u.hex === place && !u.dead)?.side;
      for (const u of game.units) if (u.hex === place && !u.dead && u.arrivesTurn === undefined && u.side === own) sel.add(u.id);
      for (const p2 of game.aircraft) if (p2.base === place && !p2.dead && p2.arrivesTurn === undefined && p2.side === own) selAir.add(p2.id);
      render(); break;
    }
    case 'selnone': sel.clear(); selAir.clear(); selShip.clear(); render(); break;
    case 'recon': run(cmd('recon', x!, y!)); render(); break;
    case 'shells': shellsN = Math.max(0, shellsN + (x === '+' ? 1 : -1)); supPlan = null; render(); break;
    case 'dockall': case 'docknone': {
      // 펼친 칸의 아군 카운터를 모두 넣기 / 모두 빼기
      const kind = view.state.expandedKind ?? 'ground', set = dockSet(kind), on = a === 'dockall';
      const own = acting() ?? viewerSide();
      for (const it of view.expandedItems()) {
        const sd = kind === 'air' ? game.aircraft.find((q) => q.id === it.id)?.side : kind === 'ship' ? game.ships.find((q) => q.id === it.id)?.side : U(it.id)?.side;
        if (on && own && sd !== own) continue;
        if (on) set.add(it.id); else set.delete(it.id);
      }
      if (on && kind === 'ground') { selAir.clear(); selShip.clear(); }
      if (view.state.expandedHex) { selHex = view.state.expandedHex; selBox = null; }
      render(); break;
    }
    case 'multi': setMulti(!multiMode); break;
    case 'atkall': { const t = selHex ? combatTargets().get(selHex) : undefined; if (t) for (const u of t.eligible) sel.add(u.id); render(); break; }
    case 'atkcancel': sel.clear(); selHex = null; atkAr = null; render(); break;
    case 'lossup': { const i = lossOrder.indexOf(x!); if (i > 0) { lossOrder.splice(i, 1); lossOrder.splice(i - 1, 0, x!); } render(); break; }
    case 'art': {
      const bt = selHex ? barrageTargets().get(selHex) : undefined;
      const ids = (bt ? bt.arts.filter((u) => sel.has(u.id)) : selUnits().filter((u) => (face(u).barrage ?? 0) > 0)).map((u) => u.id);
      const bplan = x === 'units' && supPlan && supKey === `B|${selHex}|${ids.join(',')}` ? supPlan : undefined;
      brSkip = !!brSteps; // 굴림 창(직접 굴리기)을 거쳐 나중에 처리돼도 결과 창은 굴림부터
      if (run(cmd('artillery', ids, selHex!, x as 'units', bplan, x === 'units' ? shellsN : 0, x === 'units' && shellsN && shellStr !== null ? shellStr : undefined))) {
        for (const id of ids) sel.delete(id); supPlan = null; shellsN = 0; shellStr = null;
        brSteps = null;
      }
      render(); break;
    }
    case 'refitsup': refitSupBase = refitSupBase === x ? null : x!; render(); break;
    case 'brtgt': brTarget = x as typeof brTarget; brShip = null; brSteps = null; supPlan = null; shellsN = 0; shellStr = null; render(); break;
    case 'brstep': { const n = Number(x); if (n <= 0 || (n === 1 && y === 'nav')) brShip = null; brSteps = n > 0 ? { key: brKey(), n, nav: y === 'nav' || (n > 1 && !!brSteps?.nav) } : null; render(); break; }
    case 'brship': brShip = x!; brSteps = { key: brKey(), n: 1, nav: true }; render(); break;
    case 'nav': brSkip = !!brSteps; brShip = null; run(cmd('naval', [...selShip], selHex!, x === 'ship' ? { shipId: y! } : (x as 'units'))); brSteps = null; render(); break;
    case 'air': {
      // 임무를 먼저 고르고, 지도에서 목표를 고름 — 갈 수 있는 목표(항속·목표 조건)만 강조. 기지 이동·항공 수송은 오프맵 기지 박스도
      const type = x as MissionType, ids = [...selAir];
      const ts = missionTargets(type, ids);
      if (!ts.length) { flash(`${TYPE_KO_AIR[type] ?? type}: 갈 수 있는 목표가 없음 (항속·목표 조건)`); return; }
      startPick(`${TYPE_KO_AIR[type] ?? type} 목표 — 강조된 ${ts.length}곳 중`, ts, (h) => { void flyMissionTo(type, ids, h); });
      break;
    }
    case 'pa': run(cmd('attackerChoice', { optionAsLoss: Number(x), lossOrder })); break;
    case 'pd': run(cmd('defenderChoice', { optionAsLoss: Number(x), lossOrder })); break;
    case 'pdfull': run(cmd('defenderChoice', { applyIgnorableOption: true, optionAsLoss: 0, lossOrder })); break;
    case 'papick': {
      const p = game.pending!; const asLoss = Number(x); const n = p.result.attacker.option - asLoss;
      const atk = p.attackerIds.map(U).filter((u) => u && !u.dead) as Unit[];
      const opts = atk.length ? retreatOptions(game, map, atk, atk[0]!.hex!, n, [p.defenderHex]) : [];
      if (!opts.length) { flash('후퇴할 곳 없음 — 그 몫은 손실로'); return; }
      startPick(`공격측 후퇴 도착지 (${n}헥스)`, opts.map((o2) => o2.dest), (h) => run(cmd('attackerChoice', { optionAsLoss: asLoss, retreatTo: h, lossOrder, askLoss: true })), retreatNotes(opts));
      break;
    }
    case 'pdpick': {
      const p = game.pending!; const asLoss = Number(x); const n = p.result.defender.option - asLoss;
      const def = p.defenderIds.map(U).filter((u) => u && !u.dead && u.hex === p.defenderHex);
      const opts = retreatOptions(game, map, def, p.defenderHex, n, p.enemyHexesAtStart);
      if (!opts.length) { flash('후퇴할 곳 없음'); return; }
      startPick(`후퇴 도착지 (${n}헥스)`, opts.map((o2) => o2.dest), (h) => run(cmd('defenderChoice', { optionAsLoss: asLoss, retreatTo: h, lossOrder, askLoss: true })), retreatNotes(opts));
      break;
    }
    case 'adv': {
      const p = game.pending!;
      const ids = x === 'all' ? p.suppliedAttackers.filter((id) => !U(id).dead) : x === 'none' ? [] : x === 'sel' ? p.suppliedAttackers.filter((id) => sel.has(id) && !U(id).dead) : [x!];
      run(cmd('advance', ids)); break;
    }
    case 'boxplace': if (!selHex) { flash('배치할 헥스를 먼저 선택'); return; } run(cmd('placeFromBox', [...sel].filter((id) => U(id)?.hex?.startsWith('box:')), [...selShip].filter((id) => game.ships.find((x) => x.id === id)?.hex?.startsWith('box:')), selHex!)); break;
    case 'act':
      if (x === 'on' || x === 'off') { if (!selAir.size) { flash('항공기를 먼저 고르세요'); return; } run(cmd('setStartActive', [...selAir], x === 'on')); }
      else if (x === 'auto') run(cmd('autoStartActive'));
      else run(cmd('confirmStartActive'));
      break;
    case 'actone': { // 배치 창: 카운터를 눌러 그 항공기의 시작 활성을 뒤집음
      const a = game.aircraft.find((p) => p.id === x); if (a) run(cmd('setStartActive', [a.id], !a.active));
      render(); break;
    }
    case 'ferry': if (run(cmd('ferry', x!, Number(y)))) { selHex = U(x!).hex; } break;
    case 'beachalt': { if (run(cmd('beach', x!, y as HexId))) { selShip.clear(); selHex = y as HexId; } render(); break; }
    case 'beach': {
      const hex = y as HexId, def = otherSide(side);
      const v = await dialog({ title: `해안 강습 → ${hex}: ${SIDE_KO[def]} 플레이어 선택 (18.6b)`, text: 'ALT로 해결하면 방어 유닛은 결과와 상관없이 제거되고, 공격측은 ALT 굴림으로 상륙정·화물 손실만 봅니다 (상륙 후 이동 없음, 보급 지출 없음). 일반 해안 강습이면 전투로 판정합니다.', choices: [['일반 해안 강습 (전투)', 'fight'], ['ALT로 해결', 'alt']] });
      if (!v) return;
      if (run(cmd('beach', x!, hex, { defenderAlt: v === 'alt', askDefender: true }))) { selShip.clear(); selHex = hex; }
      render(); break;
    }
    case 'ttodo': {
      // 타이틀 할 일 버튼: 고르기 단계를 차례로 묻고 titleCmd 명령으로 (상태는 명령으로만 바꾼다)
      const td = ctx.rules.titleTodos?.(game, ctx)[Number(x)];
      const b = y?.startsWith('m') ? td?.more?.buttons[Number(y.slice(1))] : td?.buttons[Number(y)];
      if (!b) return;
      const done: Array<string | number> = [];
      const step = async (k: number): Promise<void> => {
        if (k >= b.args.length) { run(cmd('titleCmd', b.cmd, ...done)); return; }
        const arg = b.args[k]!;
        if (typeof arg !== 'object') { done.push(arg); return step(k + 1); }
        if (arg.pick === 'choice') {
          const v = arg.choices.length === 1 ? arg.choices[0]![1] : await dialog({ title: arg.title, choices: arg.choices });
          if (!v) return;
          done.push(v); return step(k + 1);
        }
        if (!arg.hexes.length) { flash(arg.empty ?? '고를 수 있는 헥스가 없음'); return; }
        startPick(arg.title, arg.hexes, (h) => { done.push(h); void step(k + 1); });
      };
      await step(0);
      break;
    }
    case 'dsup': run(cmd('defSupply', x === 'pay', defAr ?? undefined, x === 'pay' && supKey.startsWith('D|') && supPlan ? supPlan : undefined, defTer ?? undefined, true)); defAr = null; defTer = null; supPlan = null; break;
    case 'srl': run(cmd('rollSurprise')); break;
    case 'crl': run(cmd('rollCombat')); break;
    case 'rsl': lossSnap(); run(cmd('resultStep', { kind: 'loss', order: lossOrder })); lossDiff(); render(); break;
    case 'rso': lossSnap(); run(cmd('resultStep', { kind: 'option', asLoss: Number(x), order: lossOrder })); lossDiff(); render(); break;
    case 'rsi': run(cmd('resultStep', { kind: 'ignore' })); break;
    case 'rsok': run(cmd('resultStep', { kind: 'ok' })); break;
    case 'rsr': run(cmd('resultStep', { kind: 'retreat', askLoss: true })); break;
    case 'rsrpick': {
      const p = game.pending!; const isA = p.stage === 'attacker'; const n = p.rs?.ret ?? 0;
      const us = (isA ? p.attackerIds : p.defenderIds).map(U).filter((u) => u && !u.dead && (isA || u.hex === p.defenderHex)) as Unit[];
      const opts = us.length ? retreatOptions(game, map, us, us[0]!.hex!, n, isA ? [p.defenderHex] : p.enemyHexesAtStart) : [];
      if (!opts.length) { flash('후퇴할 곳 없음 — 자동 경로를 누르면 남은 몫은 손실로'); return; }
      startPick(`${isA ? '공격측' : '방어측'} 후퇴 도착지 (${n}헥스)`, opts.map((o2) => o2.dest), (h) => run(cmd('resultStep', { kind: 'retreat', to: h, askLoss: true })));
      break;
    }
    case 'rsrsplit': {
      // 9.12c: 유닛마다 도착지 — 하나씩 지도에서 고르고, 다 고르면 한 번에 후퇴
      const p = game.pending!; const isA = p.stage === 'attacker'; const n = p.rs?.ret ?? 0;
      const us = (isA ? p.attackerIds : p.defenderIds).map(U).filter((u) => u && !u.dead && (isA || u.hex === p.defenderHex)) as Unit[];
      const split: Record<string, HexId> = {};
      const next = (i: number): void => {
        if (i >= us.length) { run(cmd('resultStep', { kind: 'retreat', split, askLoss: true })); render(); return; }
        const u = us[i]!;
        const opts = retreatOptions(game, map, [u], u.hex!, n, isA ? [p.defenderHex] : p.enemyHexesAtStart);
        if (!opts.length) { flash(`${u.name}: 후퇴할 곳 없음 — 자동 경로에 맡김 (남은 몫은 손실)`); next(i + 1); return; }
        sel.clear(); sel.add(u.id);
        startPick(`${u.name} 후퇴 도착지 (${n}헥스, ${i + 1}/${us.length})`, opts.map((o2) => o2.dest), (h) => { split[u.id] = h; next(i + 1); });
      };
      next(0);
      break;
    }
    case 'cbter': defTer = x === 'auto' ? null : x!; render(); break;
    case 'ovcancel': ovDecl = null; render(); break;
    case 'ovgo': {
      const d = ovDecl; if (!d) return;
      if (!(await confirmFuel(d.ids))) return;
      const plan = supPlan && supKey === `O|${d.hex}|${d.ids.join(',')}` ? supPlan : undefined;
      const pool = arPool(d.ids.map((i) => U(i))).map((u) => u.id); const ar = ovAr && pool.includes(ovAr) ? ovAr : [...pool].sort((a, b) => effectiveAR(U(b)) - effectiveAR(U(a)))[0];
      if (run(cmd('overrun', d.ids, d.hex, true, plan, ar))) { ovDecl = null; supPlan = null; selHex = d.hex; ovAr = null; }
      render(); break;
    }
    case 'sup': {
      if (!supView) return;
      if (x === 'reset') { supPlan = null; render(); break; }
      if (x === 'map') { supPlan = {}; supMapPick(); break; }
      const plan: SupplyPlan = { ...(supPlan ?? supView.def) };
      // y = 저장소 id 하나 또는 묶음(쉼표) — +는 남은 것이 있는 첫 저장소에서, −는 지정된 마지막 저장소에서
      const ids = y!.split(',');
      if (x === '+') { const id = ids.find((i) => (plan[i] ?? 0) < (supView!.max[i] ?? 0)); if (id) plan[id] = (plan[id] ?? 0) + 1; }
      if (x === '-') { const id = [...ids].reverse().find((i) => (plan[i] ?? 0) > 0); if (id) plan[id] = plan[id]! - 1; }
      for (const k of Object.keys(plan)) if (!plan[k]) delete plan[k];
      supPlan = plan; render(); break;
    }
    case 'hexgo': {
      // 헥스 번호 링크: 열린 전투·공중전 창을 접고 그 헥스로, 3초 강조
      const cs = combatFightState();
      if (cs) cbFoldKey = cs.mode === 'decl' ? `D|${cs.t.hex}` : cs.mode === 'ovr' ? `O|${cs.hex}` : `${cs.mode === 'live' ? 'L' : 'D'}|${cs.p.id}|${cs.p.stage}`;
      const ac = game.airCombat ?? game.lastAirCombat;
      if (ac && !document.getElementById('airfight')?.hidden) airFoldKey = `${game.airCombat ? 'L' : 'D'}|${ac.mission.target}|${ac.initIds.join(',')}`;
      const h = [x, y].filter(Boolean).join(':') as HexId;
      view.flyTo(h, 1.2, 0.45, 600);
      gotoFocus = h; clearTimeout(gotoTimer);
      gotoTimer = window.setTimeout(() => { gotoFocus = null; render(); }, 3000);
      render(); break;
    }
    case 'icpt': run(cmd('chooseIntercept', x === 'none' || !x ? null : x)); break;
    case 'airauto': {
      const ac = game.airCombat; if (!ac) return;
      if (x === 'both') { if (run(cmd('airAuto', ac.initSide)) && game.airCombat) run(cmd('airAuto', otherSide(ac.initSide))); }
      else run(cmd('airAuto', x as Side));
      break;
    }
    case 'ret': {
      const choices: Record<string, string> = {};
      document.querySelectorAll<HTMLSelectElement>('#pending select[data-ret]').forEach((sel2) => { choices[sel2.dataset.ret!] = sel2.value; });
      if (run(cmd('chooseReturn', choices))) { retChoice = {}; retFocus = null; }
      break;
    }
    case 'retfocus': retFocus = x!; render(); break;
    case 'cbsel': if (sel.has(x!)) sel.delete(x!); else sel.add(x!); render(); break;
    case 'cbarnext': {
      // AR 유닛 (9.6): 고른 공격 유닛을 AR 높은 순으로 돌아가며
      const t = selHex ? combatTargets().get(selHex) : undefined; if (!t) return;
      const ch = t.eligible.filter((u) => sel.has(u.id)).sort((a, b) => effectiveAR(b) - effectiveAR(a));
      const cur = ch.findIndex((u) => u.id === atkAr);
      atkAr = ch[(Math.max(0, cur) + 1) % ch.length]?.id ?? null; render(); break;
    }
    case 'cbdar': defAr = x!; render(); break;
    case 'disp': run(cmd('chooseDisplace', y ? `${x}:${y}` : x!)); break;
    case 'spplace': { const it = game.supplyToPlace?.find((q) => q.id === x); run(cmd('placeArrivedSupply', x!, z ? `${y}:${z}` : y!, it && spPlaceAmt && spPlaceAmt < it.tokens ? spPlaceAmt : undefined)); spPlaceAmt = 0; render(); break; } // 'off:Malta' 같은 오프맵 기지는 ':'로 나뉨
    case 'lossq':
      if (x === 'reset') lossQ = [];
      else if (x === 'go') {
        const picked = [...lossQ], names = [...new Set(picked)].map((id) => { const u = U(id); const n = picked.filter((y) => y === id).length; return u ? `${u.name} −${n}` : ''; }).filter(Boolean).join(', ');
        if (run(cmd('chooseLoss', picked))) { lossQ = []; const dead = [...new Set(picked)].map(U).filter((u) => u?.dead).map((u) => u!.name); flash(`손실 적용: ${names}${dead.length ? ` · 제거 ${dead.join(', ')}` : ''}`); }
      }
      else if (game.pendingLoss && lossQ.length < game.pendingLoss.n) lossQ.push(x!);
      render(); break;
    case 'arpick': if (x === 'a') atkAr = y!; else if (x === 'o') ovAr = y!; else defAr = y!; render(); break;
    case 'cbloss': {
      // 고른 유닛 (다시 누르면 뺌) — 엔진에는 고른 유닛을 앞에 둔 순서로 보냄 (AR 다음, 9.11a)
      const i = lossPicked.indexOf(x!);
      if (i >= 0) lossPicked.splice(i, 1); else lossPicked.push(x!);
      lossOrder = [...lossPicked, ...lossBase.filter((id) => !lossPicked.includes(id))];
      render(); break;
    }
    case 'cblossreset': lossFor = ''; render(); break;
    case 'cbfold': {
      const cs = combatFightState();
      cbFoldKey = x === 'close' && cs ? (cs.mode === 'decl' ? `D|${cs.t.hex}` : cs.mode === 'ovr' ? `O|${cs.hex}` : `${cs.mode === 'live' ? 'L' : 'D'}|${cs.p.id}|${cs.p.stage}`) : null;
      render(); break;
    }
    case 'cbclose': if (game.lastCombat) cbClosed = game.lastCombat.id; render(); break;
    case 'cbpickcancel': pick = null; render(); break;
    case 'pfold': pendingFoldKey = x === 'close' ? ($('pending').querySelector('h3')?.textContent ?? '결정 대기').trim() : null; render(); break;
    case 'afold': { const ac = game.airCombat ?? game.lastAirCombat; airFoldKey = x === 'close' && ac ? `${game.airCombat ? 'L' : 'D'}|${ac.mission.target}|${ac.initIds.join(',')}` : null; render(); break; }
    case 'airclose': if (game.lastAirCombat) airFightClosed = acKey(game.lastAirCombat); render(); break;
    case 'atkEmpty': if (selHex) run(cmd('attackEmpty', x!.split(','), selHex)); break;
    case 'brclose': brClosed = game.lastBarrage?.id ?? -1; render(); break;
    case 'astflak': run(cmd('strikeFlak')); strikeShown = 0; render(); break;
    case 'astnext': strikeShown = Number(x); render(); break;
    case 'astroll': brSkip = true; run(cmd('strikeRoll')); render(); break;
    case 'astdrop': run(cmd('strikeDrop')); render(); break;
    case 'astclose': strikeDropClosed = game.lastStrikeDrop?.logFrom ?? -1; render(); break;
    case 'rvnext': { const k = a.slice(7); reveal.set(k, revealN(k) + 1); render(); break; }
    case 'rvall': { const [k, n] = a.slice(6).split(':'); reveal.set(k!, Number(n)); render(); break; }
    case 'mclose': if (game.lastMission) { missionClosed = game.lastMission.logFrom; if (game.lastAirCombat) airFightClosed = acKey(game.lastAirCombat); } render(); break;
    case 'mopen': missionOpen = game.lastMission?.logFrom ?? -1; render(); break;
    case 'mfold': missionOpen = -1; render(); break;
    case 'mabort': {
      const keep = x === 'all' ? [] : [...document.querySelectorAll<HTMLInputElement>('#pending input[data-mkeep]')].filter((i) => i.checked).map((i) => i.dataset.mkeep!);
      if (!keep.length && game.pendingIntercept?.abort?.when === 'before') { flash('공중전 전에는 적어도 하나는 남아 싸워야 합니다 (14.3d A)'); return; }
      run(cmd('chooseMissionAbort', keep)); break;
    }
    case 'bdef': {
      const keep = [...document.querySelectorAll<HTMLInputElement>('#pending input[data-bkeep]')].filter((i) => i.checked).map((i) => i.dataset.bkeep!);
      if (!keep.length) { flash('적어도 하나는 남아 싸워야 합니다 (14.3d A)'); return; }
      run(cmd('chooseBaseDefense', keep)); break;
    }
    case 'skip': run(cmd('toggleSupplySkip', x!)); break;
    case 'forage': run(cmd('toggleForage', x!)); break;
    case 'lstport': run(cmd('lstPort', x!)); break;
    case 'autosetup': run(cmd('autoAssignSetup', setupSide(game) ?? undefined)); selAir.clear(); render(); break;
    case 'setupsel': { selAir.clear(); sel.clear(); for (const p2 of game.aircraft) if (p2.setup === a.slice(9) && !p2.dead) selAir.add(p2.id); render(); break; }
    case 'setupdone': if (run(cmd('finishSetupSide'))) { selAir.clear(); sel.clear(); } render(); break;
    case 'setupfold': setupFold = !setupFold; render(); break;
    case 'arrauto': { const w = arrivalWaiting(); if (w && run(cmd('autoArrivals', w.side))) sel.clear(); render(); break; }
    case 'arrsel': { const w = arrivalWaiting(); sel.clear(); selShip.clear(); selAir.clear(); if (w && x === 'all') { for (const u of w.units) sel.add(u.id); selBox = w.box; selHex = null; } render(); break; }
    case 'trayauto': {
      // 배치 창 묶음의 '자동으로 놓기' (titleTrays.auto) — 창이 그린 것과 같은 목록에서 찾음
      const ssd = setupSide(game); if (!ssd) break;
      const t = (ctx.rules.titleTrays?.(game, ssd) ?? []).filter((x) => x.side === ssd && x.unitIds.length)[Number(x)];
      if (t?.auto) run(cmd('titleCmd', t.auto.cmd, ...t.auto.args));
      render(); break;
    }
    case 'shipbox': {
      const side2 = acting()!;
      const ids = selUnits().filter((u) => u.hex?.startsWith('box:') && u.side === side2);
      const from = ids[0]?.hex ?? selBox;
      if (!from) { flash('박스를 먼저 고르세요'); return; }
      const t = await askTokens(`${placeName(from)}에서 같이 보낼 보급 (박스 보급은 무제한)`, Math.max(0, seaCapOf(ctx, game, side2) * 4 - game.seaCapUsed[side2] * 4), ids.length ? 0 : 4, '해상 수송량 안에서'); if (t === null) return;
      const ports = [...map.hexes.keys()].filter((h) => map.hex(h)!.features.port && game.ports[h]?.owner === side2 && (!ctx.rules.portUsable || ctx.rules.portUsable(h, side2)));
      if (!ports.length) { flash('쓸 수 있는 아군 항구가 없음 (1.2c)'); return; }
      startPick(`도착 항구 (1.2c 사용 가능 아군 항구)`, ports, (h) => { if (run(cmd('sea', ids.map((u) => u.id), t, from, h))) { sel.clear(); selBox = null; selHex = h; } });
      break;
    }
    case 'shiptobox': {
      const side2 = acting()!;
      const us = selUnits().filter((u) => u.side === side2);
      const boxes = Object.entries(ctx.rules.supplyBoxes ?? {}).filter(([p, sd]) => sd === side2 && p.startsWith('box:')).map(([p]) => p);
      const box = await dialog({ title: '보낼 오프맵 박스', choices: boxes.map((b) => [placeName(b), b] as [string, string]) }); if (!box) return;
      run(cmd('sea', us.map((u) => u.id), 0, us[0]!.hex!, box)); sel.clear(); render(); break;
    }
    case 'chart': {
      // chart:crt:공격:방어:지형:DRM:진지
      const [, , att, def, cat, drm, hh] = a.split(':');
      showCharts(x as ChartTab, x === 'crt' ? { att: Number(att) || 0, def: def === '' || def === undefined ? undefined : Number(def), cat: (cat || undefined) as CrtPreset['cat'], drm: drm === '' || drm === undefined ? undefined : Number(drm), hedgehog: Number(hh) || 0 } : undefined);
      break;
    }
    case 'expand': { const h = a.slice(7); view.state.expandedHex = view.state.expandedHex === h && (view.state.expandedKind ?? 'ground') === 'ground' ? null : h; view.state.expandedKind = 'ground'; render(); break; }
    case 'mode': run(cmd('changeMode', x!, y as 'combat' | 'move', (z || null) as never)); break;
    case 'release': run(cmd('releaseReserve', x!)); break;
    case 'modeall': {
      // 고른 유닛 각각: 그 모드를 고를 수 있는 유닛만 바꾸고, 안 되는 유닛은 건너뜀
      // 미리 한 유닛씩 해 보고(화면에서만) 되는 유닛만 한 명령으로 보냄 — 안 되는 유닛은 이유를 보여 줌
      const key = a.slice(8);
      let g2 = game; const items: ModeItem[] = []; const errs: string[] = [];
      for (const u of selUnits().filter((v) => v.side === side && onMap(v))) {
        const it = modeMenu(u).items.find((i) => i.act && modeKey(i.act) === key && !i.disabled && !i.current);
        if (!it) continue;
        const [, id, o, md] = it.act!.split(':');
        const m: ModeItem = key === 'release' ? { id: id!, release: true } : { id: id!, orientation: o as 'combat' | 'move', mode: md || null };
        try { g2 = applyCommand(ctx, g2, cmd('modeBatch', [m])); items.push(m); } catch (e) { if (e instanceof RuleError) errs.push(`${u.name}: ${e.message}`); else throw e; }
      }
      if (items.length) run(cmd('modeBatch', items));
      if (errs.length) flash(errs.join(' / '));
      render(); break;
    }
    case 'endmove': run(cmd('endMove')); break;
    case 'breakout': run(cmd('breakout', x!)); break;
    case 'fuelhq': run(cmd('fuelHq', x!)); break;
    case 'fuelform': run(cmd('fuelFormation', a.slice(9))); break;
    case 'load': {
      const u = U(x!); const max = Math.min(truckRoom(u), groundTokens(u.hex!, u.side));
      if (max <= 0) { flash(truckRoom(u) <= 0 ? '트럭이 가득 참' : '같은 헥스에 실을 보급 없음 (13.2f)'); break; }
      const t = await askTokens(`${u.name}에 실을 보급`, max, max); if (t) run(cmd('loadTruck', x!, t)); break;
    }
    case 'unload': {
      const max = carriedTokens(x!);
      const t = await askTokens(`${U(x!).name}에서 내릴 보급`, max, max); if (t) run(cmd('unloadTruck', x!, t)); break;
    }
    case 'spprefer': run(cmd('toggleSupplyPrefer', a.slice(9))); break;
    case 'sprail': case 'spsea': {
      const hex = a.slice(k.length + 1) as HexId;
      const t = await askTokens(`${hex}에서 ${k === 'sprail' ? '철도' : '해상'} 수송할 보급`, groundTokens(hex, side), 4); if (!t) return;
      const cands = k === 'sprail'
        ? railTargets(hex, side)
        : [...map.hexes.keys()].filter((h) => h !== hex && map.hex(h)!.features.port && game.ports[h]?.owner === side);
      startPick(k === 'sprail' ? RAIL_PICK : '도착 항구', cands, (h) => run(cmd(k === 'sprail' ? 'rail' : 'sea', [], t, hex, h)));
      break;
    }
    case 'extender': run(cmd('makeExtender', x!)); break;
    case 'collapse': run(cmd('collapseExtender', x!)); break;
    case 'rail': case 'sea': {
      const u = U(x!); const ids = selUnits().filter((v) => v.hex === u.hex).map((v) => v.id);
      if (k === 'rail' && railCapOf(ctx, game, u.side) <= 0 && !u.railRepair) { flash(`${SIDE_KO[u.side]}은 철도 수송을 쓸 수 없음 (철도 용량 0${ctx.rules.supplyPanelRefs?.noRail ? ` — ${ctx.rules.supplyPanelRefs.noRail}` : ''})`); return; }
      const t = await askTokens('같이 보낼 보급', groundTokens(u.hex!, u.side), 0); if (t === null) return;
      const cands = k === 'rail'
        ? railTargets(u.hex!, u.side)
        : [...map.hexes.keys()].filter((h) => map.hex(h)!.features.port && game.ports[h]?.owner === u.side);
      startPick(k === 'rail' ? RAIL_PICK : '도착 항구', cands, (h) => run(cmd(k === 'rail' ? 'rail' : 'sea', ids.length ? ids : [u.id], t, u.hex!, h)));
      break;
    }
    case 'breakdown': run(cmd('breakdown', x!)); break;
    case 'tsplit': {
      const t = U(x!); const p = t.points ?? 1;
      const v = await dialog({ title: `${t.name} 나누기 (13.2c)`, text: `지금 ${p}포인트 — 떼어 낼 포인트 (0.5 단위). 실린 짐은 남는 쪽에`, input: Math.max(0.5, Math.floor(p / 2 * 2) / 2), max: p - 0.5, unit: '포인트', step: 0.5 });
      if (v === null) return;
      run(cmd('splitTransport', x!, Number(v))); break;
    }
    case 'tcomb': run(cmd('combineTransports', selUnits().filter((u) => u.kind === 'transport').map((u) => u.id))); break;
    case 'kill': if (await askYes('이 유닛을 제거할까요?', '스택 초과(4.8a)를 풀 때 씁니다', '제거')) run(cmd('eliminateUnit', x!)); break;
    case 'lcload': { const lc0 = game.ships.find((s2) => s2.id === [...selShip][0]); const t = await askTokens('같이 실을 보급', lc0?.hex ? groundTokens(lc0.hex, lc0.side) : null, 0); if (t === null) return; run(cmd('loadLC', [...selShip][0]!, selUnits().map((u) => u.id), t)); break; }
    case 'land': if (selHex) run(cmd('queueLand', [...selShip][0]!, selHex!)); break;
    case 'altgo': { // 18.5f: 헥스 고르기 → 묶음이 하나뿐이면 바로 굴림 단계, 아니면 묶음 짜기
      const { units } = altQueuedCargo(game, x!);
      const def = altDefaultGroups(units);
      altAck = 0; altClosed = -1;
      if (def.length <= 1) { altPick = null; run(cmd('startAlt', x!)); }
      else { altPick = { hex: x!, asg: Object.fromEntries(def.flatMap((g, i) => g.map((u) => [u.id, i]))), n: def.length }; }
      render(); break;
    }
    case 'altmv': if (altPick) { altPick.asg[x!] = ((altPick.asg[x!] ?? 0) + 1) % altPick.n; render(); } break;
    case 'altreset': if (altPick) { const def = altDefaultGroups(altQueuedCargo(game, altPick.hex).units); altPick.asg = Object.fromEntries(def.flatMap((g, i) => g.map((u) => [u.id, i]))); render(); } break;
    case 'altcancel': altPick = null; render(); break;
    case 'altstart': if (altPick) { const p = altPick; const groups = Array.from({ length: p.n }, (_, i) => Object.keys(p.asg).filter((id) => p.asg[id] === i)); if (run(cmd('startAlt', p.hex, groups))) altPick = null; render(); } break;
    case 'altroll': run(cmd('rollAlt')); render(); break;
    case 'altack': altAck = Number(x); render(); break;
    case 'altclose': altClosed = Number(x); altAck = 0; render(); break;
    case 'portunload': if (!selHex) { flash('하역할 항구 헥스를 먼저 고르세요'); return; } run(cmd('portUnload', [...selShip][0]!, selHex)); break;
    case 'lcsplit': {
      const lc = game.ships.find((q) => q.id === x); if (!lc) break;
      const cap = lc.capacity ?? 0;
      const v = await dialog({ title: `상륙정 나누기 (${cap}포인트)`, text: '떼어 낼 빈 상륙정의 포인트 (18.4d). 남은 쪽에 지금 짐이 다 들어가야 합니다.', choices: Array.from({ length: Math.max(0, cap - 1) }, (_, i) => [`${i + 1}포인트 떼기`, String(i + 1)] as [string, string]) });
      if (!v) break;
      run(cmd('splitLC', x!, Number(v))); break;
    }
    case 'lcmerge': {
      const lc = game.ships.find((q) => q.id === x); if (!lc) break;
      const ids = [lc.id, ...game.ships.filter((q) => q !== lc && q.hex === lc.hex && q.side === lc.side && splittableLC(q)).map((q) => q.id)];
      if (run(cmd('mergeLC', ids))) { selShip.clear(); selShip.add(lc.id); render(); }
      break;
    }
    case 'dukwsea': if (run(cmd('dukwToSea', x!))) { sel.delete(x!); const sh = game.ships.find((q) => q.dukwUnitId === x); if (sh) { selShip.clear(); selShip.add(sh.id); } render(); } break;
    case 'dukwland': {
      const id = [...selShip][0];
      if (!id || !selHex) { flash('상륙할 해안 육지 헥스를 먼저 고르세요'); break; }
      const uid = game.ships.find((q) => q.id === id)?.dukwUnitId;
      if (run(cmd('dukwToLand', id, selHex!))) { selShip.clear(); if (uid && !U(uid)?.dead) { sel.clear(); sel.add(uid); } render(); }
      break;
    }
    case 'build': {
      if (!selHex) return;
      const ids = selUnits().map((u) => u.id);
      const src = buildSrc?.hex === selHex ? buildSrc.id : undefined; // 고른 공사 보급원 (없으면 엔진 추천 순서)
      if (x === 'hog') run(cmd('buildHedgehog', selHex!, ids, src));
      else if (x === 'ab') run(cmd('buildAirbase', selHex!, ids, false, src));
      else if (x === 'portfix') run(cmd('repairPort', selHex!, ids, src));
      else { const f = ({ hogdown: 'reduceHedgehog', abdown: 'reduceAirbase', portdmg: 'damagePort' } as const)[x as 'hogdown']; if (f) run(cmd(f, selHex!, ids)); }
      break;
    }
    case 'blow': if (selHex) run(cmd('blowDump', selHex!)); break;
  }
}

/** 공사 보급원: 고른 헥스에서 먼저 쓸 저장소 (헥스가 바뀌면 추천으로) */
let buildSrc: { hex: HexId; id: string } | null = null;
let toolsHtml = '';
function renderTools(): void {
  // 공사·보급 저장소 파괴는 이동 페이즈 공통 도구 — 그릴 때마다 (전에는 게임을 열 때 한 번만 그려 단계가 바뀌어도 그대로였음)
  const el = $('tools');
  const toolsOn = !game.setupPhase && !replay && step().id === 'mv.move' && acting() === phasingSide(game.pos);
  let src = '';
  if (toolsOn && selHex && map.hex(selHex) && !ovDecl) {
    // 13.8d·15·16: 공사 보급원 — 이 헥스에 닿는 저장소, 추천(엔진 순서: ★ → 가까운 것 → 작은 것)을 미리 고름. 지도에 보급이 오는 길
    const side = acting()!;
    const acc = accessibleDumps(game, ctx, side, selHex, null);
    const rows = new Map<string, SupRow>();
    for (const a of acc) {
      const r = rows.get(a.dump.id) ?? rows.set(a.dump.id, { id: a.dump.id, hex: dumpHex(game, a.dump) ?? '?', tokens: a.dump.unlimited ? 999 : a.dump.tokens, direct: false, via: [] }).get(a.dump.id)!;
      if (!a.via) r.direct = true; else { const hx = U(a.via)?.hex; if (hx && !r.via.includes(hx)) r.via.push(hx); }
    }
    const ord = payOrder(acc).map((d) => d.id); // 엔진이 자동으로 낼 순서 그대로 (★ → 가까운 것 → 작은 것)
    const list = [...rows.values()].sort((x, y) => ord.indexOf(x.id) - ord.indexOf(y.id));
    if (buildSrc && (buildSrc.hex !== selHex || !rows.has(buildSrc.id))) buildSrc = null;
    const cur = buildSrc?.id ?? list[0]?.id;
    if (cur) {
      const r = rows.get(cur)!;
      supView = { def: { [cur]: 1 }, max: {}, rows: [r], need: 1, to: [selHex], side }; supKey = `C|${selHex}`; supPlan = null; supShown = true;
      src = `<div class="muted" style="margin-top:4px">공사 보급원 (${selHex}에 닿는 저장소 — 고른 곳에서 먼저, 모자라면 나머지에서):</div>`
        + list.map((x, i) => `<label class="arpick" style="display:block"><input type="radio" name="bsrc" data-bsrc="${x.id}" ${x.id === cur ? 'checked' : ''}> ${hexLink(x.hex)} ${x.tokens >= 999 ? '무제한' : fmtTokens(x.tokens)} · ${x.direct ? '직접' : `사령부 ${x.via.join(', ')}`}${i === 0 ? ' <span class="muted">(추천)</span>' : ''}</label>`).join('')
        + '<div class="muted">지도의 주황 화살표 = 보급이 오는 길</div>';
    } else src = `<div class="muted" style="margin-top:4px">${selHex}에 닿는 보급 저장소 없음 — 보급이 드는 공사는 못 함</div>`;
  }
  const html = !toolsOn ? '' : `<summary>공사·파괴 (진지·항공 기지·항구·저장소, 13.8d·15·16장) — 헥스를 고른 뒤</summary><div class="btns">${btn('진지 +', 'build:hog', '16.0b 체크한 유닛이 작업 (1 RE 전투 모드 유닛 또는 공병 능력 유닛)')}${btn('진지 −', 'build:hogdown')}${btn('항공 기지 +', 'build:ab', '15.3 공병 능력')}${btn('항공 기지 −', 'build:abdown')}${btn('항구 수리', 'build:portfix')}${btn('항구 파괴', 'build:portdmg')}${btn('보급 저장소 파괴', 'blow')}</div>${src}`;
  if (html === toolsHtml) return;
  const open = !!el.querySelector('details')?.open;
  toolsHtml = html;
  el.innerHTML = html ? `<details class="tools" ${open ? 'open' : ''}>${html}</details>` : '';
}

// ---------------- 시작 ----------------

let loadedTitle = '';
let counters: CounterFile;
/** 지금 게임의 플레이 방식·선택 규칙 (저장 파일에 같이 넣음) */
let session: { mode: PlayMode; optionals: string[] } = { mode: 'hotseat', optionals: [] };
let menu: Menu;
let autoTimer = 0;

/** 타이틀의 지도·카운터·보조표를 읽어 화면에 연결 (이미 열린 타이틀이면 그대로) */
async function ensureTitle(t: TitleDef): Promise<void> {
  if (loadedTitle === t.id) return;
  const m = await loadMapData(t.data);
  const [img, cf] = await Promise.all([m.meta.tiles ? Promise.resolve(null) : loadImage(m.meta.image.path), loadCounters(t.data)]);
  // 카운터 그림 묶음은 Artifact 빌드에만 있음 (VITE_COUNTER_BUNDLE; 없으면 그림 파일을 하나씩). 보조표·박스도 없으면 없이 진행
  const [bundle, boxes, groundFile] = await Promise.all([
    import.meta.env.VITE_COUNTER_BUNDLE ? loadOptionalJSON<Record<string, string>>(t.counters + 'bundle.json').then((b) => b ?? {}) : ({} as Record<string, string>),
    loadOptionalJSON<NonNullable<MapView['boxes']>>(t.data + 'map_boxes.json'),
    loadOptionalJSON<{ boxes: MapView['groundBoxes'] }>(t.data + 'offmap_boxes.json'),
  ]);
  const ground = groundFile?.boxes;
  title = t; map = m; ctx = makeCtx(m, t.rules); counters = cf;
  SIDE_KO.allied = t.sideNames?.allied ?? '연합'; SIDE_KO.axis = t.sideNames?.axis ?? '추축';
  counterBundle.clear();
  for (const [k, v] of Object.entries(bundle)) counterBundle.set(k, v);
  if (view) view.setMap(m, img);
  else { view = new MapView($('map') as HTMLCanvasElement, m, img); wireView(); }
  view.boxes = boxes;
  // 증원 박스(GameRules.arrivalBoxes)·창 전용 박스(windowBoxes)는 지도 옆에 그리지 않음 — 증원 배치 창·게임 전 배치 창으로
  const arrBox = new Set([...Object.values(t.rules.arrivalBoxes ?? {}), ...(t.rules.windowBoxes ?? [])].map((b) => b!.replace(/^box:/, '')));
  view.groundBoxes = Object.fromEntries(Object.entries(ground ?? {}).filter(([n]) => !arrBox.has(n)));
  loadedTitle = t.id;
}

/** 지도(·펼친 스택 칸)에서 유닛·헥스를 누르면 선택 탭으로. 지도에서 고르는 중·판정 중이면 그대로 — 그 일은 진행 탭 */
function toSel(f: () => void): void {
  const busy = !!pick || judgeActive() || !!game.pendingDisplace || !!game.pendingLoss;
  const key = () => `${[...sel].join()}|${[...selAir].join()}|${[...selShip].join()}|${selHex ?? ''}`;
  const k0 = key();
  f();
  if (busy || wtab === 'sel' || judgeActive() || pick) return;
  if (key() !== k0 && (sel.size || selAir.size || selShip.size || selHex)) { setWTab('sel', true); syncWork(); }
}

function wireView(): void {
  const tip = $('tip');
  view.counterUrl = counterUrl;
  { let t = 0; view.onCounterImage = () => { if (!t) t = requestAnimationFrame(() => { t = 0; paintStackDock(); }); }; }
  view.onHexClick = (h, m) => toSel(() => onHexClick(h, m));
  view.onCounterClick = (id, m) => { toSel(() => onCounterClick(id, m)); const u = U(id); if (u && !m.ctrl && !m.shift && sel.has(id)) autoDock(u.hex ?? undefined, 'ground', u.side); };
  view.onStackDblClick = onStackDblClick;
  document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; }, true);
  view.onCounterMenu = onCounterMenu;
  // 펼친 스택 칸: 오른쪽 클릭(휴대폰은 길게 누르기) = 지도 카운터와 같은 모드 메뉴
  { const dock = $('stackDock');
    const menuAt = (t: EventTarget | null, x: number, y: number): boolean => {
      const pk = (t as HTMLElement | null)?.closest<HTMLElement>('#stackDock [data-pick]');
      if (!pk || !pk.dataset.pick!.startsWith('u:')) return false;
      onCounterMenu(pk.dataset.pick!.slice(2), x, y); return true;
    };
    dock.addEventListener('contextmenu', (e) => { e.preventDefault(); menuAt(e.target, e.clientX, e.clientY); });
    let lp: { timer: number; x: number; y: number } | null = null;
    const cancel = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
    dock.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      cancel();
      const t = e.target, x = e.clientX, y = e.clientY;
      lp = { x, y, timer: window.setTimeout(() => { lp = null; if (menuAt(t, x, y)) dockLongFired = true; }, 550) };
    });
    dock.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 8) cancel(); });
    dock.addEventListener('pointerup', cancel); dock.addEventListener('pointercancel', cancel);
  }
  view.onAirClick = (id, m) => { toSel(() => onAirClick(id, m)); const a = game.aircraft.find((x) => x.id === id); if (a && !m.ctrl && !m.shift && selAir.has(id)) autoDock(a.base ?? undefined, 'air', a.side); };
  view.onShipClick = (id, m) => { toSel(() => onShipClick(id, m)); const sh = game.ships.find((x) => x.id === id); if (sh && !m.ctrl && !m.shift && selShip.has(id)) autoDock(sh.hex ?? undefined, 'ship', sh.side); };
  view.onPlaceClick = onPlaceClick;
  // 끌어다 놓기: 박스·대기 칸의 카운터를 끌면 그것을 고르고, 놓은 헥스(또는 박스)를 누른 것과 같게 — 배치·박스에서 나가기·이동 모두
  view.onCounterDragStart = dragPickStart;
  view.onCounterDrop = dragDrop;
  view.canDragCounter = canDragSetupUnit;
  view.onSpClick = (hex) => run(cmd('toggleSupplyPrefer', hex));
  view.onSpMenu = (id, x, y) => showSpMenu(id, x, y);
  view.onSpDrop = (from, toId, toHex, x, y) => { void spDrop(from, toId, toHex, x, y); };
  view.tray = (g): TrayBox[] => {
    const out: TrayBox[] = [];
    const groups = new Map<string, Aircraft[]>();
    for (const a of g.aircraft) if (a.setup && !a.dead) (groups.get(a.setup) ?? groups.set(a.setup, []).get(a.setup)!).push(a);
    const sdNow = g.setupPhase && g.setupPhase.idx < g.setupPhase.order.length ? g.setupPhase.order[g.setupPhase.idx] : null;
    for (const [k, list] of groups) { const sg = g.setupGroups?.[k]; if (sdNow && (sg?.side ?? list[0]!.side) !== sdNow) continue; out.push({ place: `setup:${k}`, title: `시작 배치 — ${SIDE_KO[sg?.side ?? list[0]!.side]}: ${sg?.label ?? k}`, side: sg?.side ?? list[0]!.side, units: [], aircraft: list }); }
    for (const tr of ctx.rules.titleTrays?.(g, viewerSide() ?? null) ?? []) out.push({ place: tr.place, title: tr.title, side: tr.side, units: tr.unitIds.map((id) => g.units.find((u) => u.id === id)!).filter(Boolean), aircraft: [] });
    return out;
  };
  view.refitLimit = (base) => ctx.rules.offMapRefitLimit?.[base];
  view.onPortHits = (hex, hits) => { if ((game.ports[hex]?.hits ?? 0) !== hits) run(cmd('setPortHits', hex, hits)); };
  view.shippingCapT = (side) => seaCapOf(ctx, game, side) * 4;
  view.onGroundSupport = (side, n) => { if (game.gsAvail?.[side] !== n) run(cmd('setGroundSupport', side, n)); };
  view.onShipping = (side, t) => run(cmd('setShipping', side, t));
  view.onTrackClick = (b) => {
    const side = trackSide();
    if (b.kind === 'gs') view.onGroundSupport(side, b.n);
    else if (b.kind === 'ship') {
      const rem = Math.max(0, seaCapOf(ctx, game, side) * 4 - game.seaCapUsed[side] * 4);
      view.onShipping(side, b.unit === 'sp' ? b.n * 4 + (rem % 4) : Math.floor(rem / 4) * 4 + b.n);
    }
  };
  // 헥스 설명은 커서 옆이 아니라 지도 왼쪽 위 구석에 — 커서 옆에 띄우면 이동 범위의 MP 숫자·카운터를 가렸음. 커서가 그 구석에 오면 오른쪽 위로
  const placeTip = (x: number, y: number): void => {
    tip.style.display = 'block';
    const r = $('map').getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const left = r.left + 10, top = r.top + 10;
    const near = x < left + w + 30 && y < top + h + 30;
    tip.style.left = (near ? Math.max(r.left + 10, r.right - w - 10) : left) + 'px';
    tip.style.top = top + 'px';
  };
  view.onHover = (id, x, y) => {
    const [wx, wy] = view.world(x, y), bx = view.boxAt(wx, wy);
    if (bx) {
      tip.textContent = boxTip(bx);
      placeTip(x, y);
      return;
    }
    if (!id) { tip.style.display = 'none'; return; }
    const h = map.hex(id)!;
    const pn = pick?.notes?.get(id);
    tip.textContent = `${id} ${h.terrains.map((k) => map.terrain.hexTerrain[k]?.nameKo ?? k).join('/')}${h.features.names ? ' · ' + h.features.names.join(', ') : ''}${pn ? ` — ⚠ ${pn}` : ''}`;
    placeTip(x, y);
  };
}

const scenarioName = () => game.scenario?.name ?? game.scenarioTitle ?? (game.scenarioId.includes('demo') ? '데모' : game.scenarioId);
const whereText = () => (game.setupPhase ? '게임 전 배치' : locText(describeStep(game))) + (game.over ? ' · 종료' : '');

function snapshot(slot: string, label: string): SaveFile {
  return {
    app: 'ocs-webapp', v: SAVE_VERSION, slot, label, titleId: title.id, titleName: title.name,
    scenarioId: game.scenarioId, scenarioName: scenarioName(), mode: session.mode, optionals: session.optionals,
    where: whereText(), savedAt: Date.now(), game,
    ...(net?.role === 'host' ? { hostSide: net.room.side } : {}),
    ...(record ? { record, moves: record.cmds.length } : {}),
    ...(chat.length ? { chat } : {}),
  };
}

/** 저장: 저장 공간이 모자라면 기보를 빼고 다시 */
async function writeSnapshot(f: SaveFile): Promise<void> {
  try { await writeSave(f); } catch (e) {
    if (!f.record) throw e;
    const { record: _r, moves: _m, ...rest } = f;
    await writeSave(rest as SaveFile);
    if (!warnedNoRecord) { warnedNoRecord = true; flashInfo('저장 공간이 모자라 기보(리플레이) 없이 저장했습니다 — 파일로 내보내면 기보까지 저장됩니다'); }
  }
}
let warnedNoRecord = false;

/** 행동할 때마다 자동 저장 칸을 덮어씀 (잠깐 모아서) */
function autosave(): void {
  clearTimeout(autoTimer);
  if (net?.role === 'guest' || replay || qa?.active) return; // 참가자: 판은 방장 브라우저에 저장됨. 리플레이·QA 점검은 저장하지 않음
  autoTimer = window.setTimeout(() => { if (game && !replay && net?.role !== 'guest') try { writeSnapshot(snapshot(AUTO_SLOT, '')).catch(() => { /* 저장소 가득·없음 */ }); } catch { /* 저장소 없음 */ } }, 400);
}

function enterGame(g: GameState, s: typeof session, keep?: { record?: GameRecord | null; chat?: ChatMsg[] }): void {
  g = prepareLoaded(ctx, g); // 예전 저장: 항모 탑재기를 항모마다 묶음 (18.2)
  game = g; session = s;
  airFightClosed = g.lastAirCombat ? acKey(g.lastAirCombat) : '';
  missionClosed = g.lastMission?.logFrom ?? -1; missionOpen = -1; brClosed = g.lastBarrage?.id ?? -1; // 불러온 판의 지난 항공 임무 요약은 다시 띄우지 않음
  cbClosed = g.lastCombat?.id ?? -1; // 불러온 판의 지난 전투 결과도 // 불러온 판의 지난 공중전 결과는 다시 띄우지 않음
  if (replay?.timer) clearInterval(replay.timer);
  replay = null;
  // 기보: 불러온 저장에 있으면 이어서, 없으면 지금 상태부터 새로 (참가자는 null)
  record = keep && 'record' in keep ? keep.record ?? null : { app: APP_VERSION, start: cloneState(g), cmds: [] };
  chat = keep?.chat ? [...keep.chat] : []; chatUnread = 0;
  history.length = 0; histBy.length = 0; ver = 0; netWaiting = false; gate = null; noticeQ.length = 0; noticeStep = 0; afterGate = null; sel.clear(); selAir.clear(); selShip.clear(); pick = null; selHex = null; selBox = null;
  lastViewer = null; viewerHold = null; curtainWaiting = null;
  view.state.expandedHex = null;
  $('titleName').textContent = title.name;
  document.title = `OCS ${title.name}`;
  render(); renderTools();
  // 큰 타일 지도(Case Blue·GBII)는 전체를 맞추면 유닛이 점으로 보인다 → 지도 위 유닛이 있는 범위로
  const on = map.meta.tiles ? game.units.filter((u) => onMap(u) && map.hex(u.hex!)) : [];
  if (view.hasArea) view.fit(); // 지도 일부만 쓰는 시나리오: 구역과 옆에 붙인 박스에 맞춤
  else if (on.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const u of on) { const p = map.hex(u.hex!)!.px; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    view.fitRect(x0 - 300, y0 - 300, x1 + 300, y1 + 300);
  } else view.fit();
  autosave();
}

// ---------------- 온라인 방 열기·참가 ----------------

function leaveOnline(): void {
  const n = net; net = null; netWaiting = false;
  n?.room.close();
}

/** 방장: 지금 판으로 방을 연다 (이 브라우저가 권한자) */
function startHost(side: Side): void {
  leaveOnline();
  const room = new HostRoom(side, {
    info: () => ({ titleId: title.id, scenarioId: game.scenarioId, optionals: session.optionals, hostSide: side }),
    current: () => ({ ver, game, gate: gateView(), chat }),
    onChat: (from: Seat, text: string) => { const m: ChatMsg = { from, text, at: Date.now() }; addChat(m); net?.role === 'host' && net.room.broadcastChat(m); },
    onCmd: (seat, base, c) => {
      if (base !== ver) return '그 사이에 판이 바뀌었습니다 — 화면을 확인하고 다시 해 주세요';
      if (c.t === 'rolled' || c.t === 'rolledEach') return '굴림은 주사위 버튼으로';
      if (!mayIssue(game, c, seat)) return '지금은 그 진영의 차례가 아닙니다';
      try { return execute(c, seat); } catch (e) { console.error(e); return `처리 중 오류: ${String((e as Error)?.message ?? e)}`; }
    },
    onRoll: (seat, salt) => { if (gate?.each) { if (!eachMine(gate, seat)) return '지금은 상대가 굴릴 차례입니다'; eachGo(salt); return null; } return pressRoll(seat, salt); },
    onRollCancel: (seat) => cancelGate(seat),
    onUndo: (seat, base) => {
      if (gate) return cancelGate(seat);
      if (base !== ver) return '그 사이에 판이 바뀌었습니다';
      const why = undoBlock(seat); if (why) return why;
      undoNow(); return null;
    },
    onChange: (note) => { if (note) flashInfo(note); renderNet(); if (menu.open) menu.render(); },
  });
  net = { role: 'host', room };
  renderNet();
}

/** 참가자: 초대 코드 → 응답 코드. 방장이 응답 코드를 붙이면 연결되고 판을 받는다 */
async function joinOnline(code: string): Promise<string> {
  leaveOnline();
  let ready = false;
  let early: Parameters<GuestRoomHooks['onState']>[0] | null = null;
  const onState: GuestRoomHooks['onState'] = (m) => {
    if (!ready) { early = m; return; }
    const prevLen = game.log.length;
    history.push(game); histBy.push({ by: 'either', seed: 0 });
    if (history.length > 300) { history.shift(); histBy.shift(); }
    m.game.notices = m.notices;
    takeNotices(m.game, m.undo ? null : prevLen);
    game = m.game; ver = m.ver; netWaiting = false; gate = null; afterGate = null;
    if (m.undo) pick = null;
    pruneSelection(); render();
  };
  const { room, answer } = await GuestRoom.join(code, {
    onWelcome: (m) => {
      void (async () => {
        const t = titleById(m.info.titleId);
        if (!t) throw new Error(`이 게임 파일에 없는 타이틀입니다: ${m.info.titleId}`);
        await ensureTitle(t);
        bindCtx(ctx);
        enterGame(m.game, { mode: 'online', optionals: m.info.optionals }, { record: null, chat: m.chat ?? [] });
        ver = m.ver; ready = true;
        gate = gateFromView(m.gate); renderGate();
        if (early) { const e = early; early = null; onState(e); }
        menu.hide();
        flashInfo(m.seat === 'watch' ? '관전자로 들어왔습니다' : `${SIDE_KO[m.seat]} 진영으로 참가했습니다`);
      })().catch((e) => { menu.show('join'); menu.setError(String((e as Error)?.message ?? e)); });
    },
    onState,
    onError: (msg) => { netWaiting = false; if (gate) gate.rolling = false; flash(msg); renderNet(); renderGate(); },
    onSeats: () => renderNet(),
    onChat: (msg) => { if (ready) addChat(msg); },
    onGate: (g) => { netWaiting = false; gate = gateFromView(g); if (ready) render(); },
    onClose: (reason) => { netWaiting = false; flash(reason); renderNet(); if (menu.open) { menu.setError(reason); } },
  });
  net = { role: 'guest', room };
  return answer;
}
type GuestRoomHooks = Parameters<typeof GuestRoom.join>[1];

// ---------------- QA 점검 ----------------
let qa: QaPanel | null = null;
/** QA 점검의 바탕 판 (Sicily II 시나리오 6, 배치 끝) — 항목마다 이것을 고쳐 상황을 만든다 */
let qaBase: GameState | null = null;
let qaFogPrev: string | null = null;
async function openQa(): Promise<void> {
  const t = TITLES.find((x) => x.qaScenario);
  if (!t) throw new Error('QA 점검 시나리오가 있는 타이틀이 없음');
  await ensureTitle(t);
  if (!qaBase) {
    const sid = t.qaScenario!;
    const defs = optionalList(t, sid).filter((r) => r.default).map((r) => r.id);
    const init = t.buildScenario(await loadScenario(t.data, sid), counters, map, { optionals: defs });
    init.optionals = defs;
    qaBase = autoSetupAll(ctx, beginGame(ctx, init));
  }
  qa ??= new QaPanel($('qaPanel'), {
    start: async (item) => {
      const { s, ref } = buildQaItem(item, ctx, qaBase!);
      leaveOnline();
      enterGame(s, { mode: 'hotseat', optionals: s.optionals ?? [] });
      menu.hide();
      // 그 항목의 자리로 지도를 옮김 (목표·출발 헥스, 없으면 처음 고른 유닛)
      const at = Object.values(ref.hex)[0] ?? Object.values(ref.ids).map((id) => game.units.find((u) => u.id === id)?.hex ?? game.aircraft.find((a) => a.id === id)?.base ?? game.ships.find((x) => x.id === id)?.hex).find((h) => !!h && !!map.hex(h));
      if (at && map.hex(at)) { selHex = at; const f = focusPoint(); view.flyToHexes([at], 0.5, f.y, 300, Math.max(f.x, 0.68)); render(); } // QA 칸(왼쪽 위)을 피해 오른쪽에
      return ref;
    },
    saveNow: async (label) => { try { const slot = newSlotId(); await writeSave(snapshot(slot, label)); return slot; } catch { return undefined; } },
    where: () => whereText(),
    close: () => closeQa(),
  });
  if (qaFogPrev === null) { qaFogPrev = fogMode; fogMode = 'off'; } // 점검 중에는 차례 가림 없이 (안개 항목에서 메뉴로 켤 수 있음)
  qa.open();
  await qa.startCurrent();
  menu.hide();
  render();
}
/** QA 점검 끝: 칸을 닫고 안개 설정을 되돌림 (새 게임·불러오기를 하면 저절로) */
function endQa(): void {
  if (!qa?.active) return;
  qa.hide();
  if (qaFogPrev !== null) { fogMode = qaFogPrev; qaFogPrev = null; }
}
function closeQa(): void { endQa(); menu.show('home'); }

async function main(): Promise<void> {
  document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('#ctxmenu')) closeMenu(); }, true);
  document.addEventListener('wheel', closeMenu, { passive: true });
  menu = new Menu($('menu'), {
    start: async (o: NewGameOpts) => {
      const t = titleById(o.titleId);
      if (!t) throw new Error('알 수 없는 타이틀');
      await ensureTitle(t);
      const init = o.scenarioId === 'demo' && t.demo ? t.demo(counters) : t.buildScenario(await loadScenario(t.data, o.scenarioId), counters, map, { optionals: o.optionals });
      init.optionals = [...o.optionals]; // 엔진이 판마다 읽는 선택 규칙 (engine/options.ts)
      endQa();
      leaveOnline();
      enterGame(beginGame(ctx, init), { mode: o.mode, optionals: o.optionals });
      if (o.mode === 'online') startHost(o.hostSide ?? 'allied');
    },
    load: async (f: SaveFile) => {
      const t = titleById(f.titleId);
      if (!t) throw new Error(`이 앱에 없는 타이틀의 저장입니다: ${f.titleName ?? f.titleId}`);
      await ensureTitle(t);
      bindCtx(ctx);
      leaveOnline();
      // 기보는 저장 시점 상태로 이어져야 함 — 기보 없는 예전 저장이면 지금부터 새로
      enterGame(f.game, { mode: f.mode ?? 'hotseat', optionals: f.optionals ?? [] }, { record: f.record ? { ...f.record, cmds: [...f.record.cmds] } : { app: APP_VERSION, start: cloneState(f.game), cmds: [] }, chat: f.chat ?? [] });
      if (f.mode === 'online') startHost(f.hostSide ?? 'allied');
    },
    current: () => (game ? { titleName: title.name, scenarioName: replay ? `리플레이 · ${scenarioName()}` : scenarioName(), where: replay ? `${replay.idx} / ${replay.rec.cmds.length}수` : whereText() } : null),
    replay: (f: SaveFile) => startReplay(f),
    qa: () => openQa(),
    save: async (slot: string | null, label: string): Promise<SaveMeta> => {
      if (net?.role === 'guest') throw new Error('참가자는 저장하지 않습니다 — 판은 방장 브라우저에 자동 저장됩니다');
      if (replay) throw new Error('리플레이는 저장하지 않습니다 (원래 저장 파일에 기보가 있습니다)');
      const f = snapshot(slot ?? newSlotId(), label); await writeSnapshot(f); return metaOf(f);
    },
    snapshot: () => { if (net?.role === 'guest') throw new Error('참가자는 판을 내보낼 수 없습니다 (방장에게 있음)'); return snapshot('file', ''); },
    online: {
      status: () => {
        if (!net) return null;
        if (net.role === 'host') return { role: 'host', mySeat: net.room.side, seats: net.room.seats(), invite: net.room.inviteCode, connected: true };
        return { role: 'guest', mySeat: net.room.seat, seats: net.room.seatList, invite: '', connected: net.room.connected };
      },
      invite: () => { if (net?.role !== 'host') throw new Error('방장만 초대할 수 있습니다'); return net.room.invite(); },
      accept: (code) => { if (net?.role !== 'host') throw new Error('방장만 연결할 수 있습니다'); return net.room.accept(code); },
      join: (code) => joinOnline(code),
      leave: () => { leaveOnline(); render(); },
      sideNames: () => title.sideNames ?? { allied: '연합', axis: '추축' },
    },
  });
  menu.onSaved = (m) => flashInfo(`저장했습니다: ${m.label || m.scenarioName}`);
  menu.show('home');
  $('menuBtn').onclick = () => { closeMenu(); menu.show('home'); };
  $('saveBtn').onclick = () => { closeMenu(); menu.show('save'); };
  $('chartBtn').onclick = () => showCharts();

  $('next').onclick = async () => {
    pick = null;
    // 4.8a: 단계가 끝날 때 스택 초과가 남아 있으면 한 번 묻는다 (카운터 RE 판독이 불확실한 경우가 있어 막지는 않음)
    const ov = overList();
    // 타이틀이 막는 경우(stackingEnforced): 묻지 않고 알림 — 엔진이 거절하므로 '그래도 진행'은 없음
    if (ov.length && ctx.rules.stackingEnforced) { flash(`스택 초과 (4.8a): ${ov.map((o) => `${o.hex} ${+o.re.toFixed(2)} RE`).join(', ')} — 그 헥스에서 제거할 유닛을 고르거나 옮긴 뒤 다음 단계로`); selHex = ov[0]!.hex; view.centerOn?.(ov[0]!.hex); render(); return; }
    if (ov.length && !(await askYes('스택 초과가 남아 있습니다 (4.8a)', `${ov.map((o) => `${o.hex} ${SIDE_KO[o.side]} ${+o.re.toFixed(2)} RE`).join(', ')}
10 RE를 넘는 헥스는 단계가 끝날 때 소유자가 유닛을 골라 제거해야 합니다. 그래도 다음 단계로 갈까요?`, '그래도 진행'))) return;
    // 이동 단계를 한 유닛도 안 움직이고 넘기려 하면 한 번 묻는다 — 빈 단계를 건너뛴 '다음'을 한 번 더 눌러 이동 단계를 통째로 잃지 않게
    if (step().groundMove === 'movement' && step().id === 'mv.move' && canMoveAny() && !game.units.some((u) => u.side === acting() && (u.moved || u.mpSpent > 0))
      && !(await askYes('이번 이동 단계에 아직 아무 유닛도 움직이지 않았습니다', '그대로 넘기면 이번 이동 단계를 쓰지 못합니다 (이동·모드 변경·수송). 넘길까요?', '이동 단계 넘기기'))) return;
    if (run(cmd('next'))) { sel.clear(); selAir.clear(); selShip.clear(); render(); }
  };
  $('undo').onclick = onUndo;
  $('fit').onclick = () => view.fit();
  $('zin').onclick = () => view.zoomCenter(1.4);
  const dock = $('logdock'), fold = $('logfold');
  const setFold = (c: boolean) => { dock.classList.toggle('collapsed', c); fold.textContent = c ? '▴ 펴기' : '▾ 접기'; try { localStorage.setItem('ocs.logFold', c ? '1' : ''); } catch { /* 저장소 없음 */ } };
  try { setFold(localStorage.getItem('ocs.logFold') === '1'); } catch { setFold(false); }
  fold.onclick = () => setFold(!dock.classList.contains('collapsed'));
  setupResizers(() => { if (dock.classList.contains('collapsed')) setFold(false); });
  // 귀환 기지 목록에서 고른 값도 지도 강조와 같은 선택값으로 (14.1c)
  $('pending').addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement;
    if (t?.dataset?.ret) { retChoice[t.dataset.ret] = t.value; retFocus = t.dataset.ret; render(); }
  });
  $('zmulti').onclick = () => setMulti(!multiMode);
  const md = $('manualDice') as HTMLInputElement;
  md.checked = manualDice;
  md.onchange = () => { manualDice = md.checked; try { localStorage.setItem('ocs.manualDice', manualDice ? '1' : '0'); } catch { /* 저장소 없음 */ } };
  const fogSel = $('fogMode') as HTMLSelectElement;
  fogSel.value = fogMode;
  fogSel.onchange = () => { fogMode = fogSel.value; try { localStorage.setItem('ocs.fog', fogMode); } catch { /* 저장소 없음 */ } lastViewer = null; viewerHold = null; curtainWaiting = null; render(); };
  $('curtainGo').onclick = () => { $('curtain').hidden = true; };
  $('logExport').onclick = exportLog;
  $('chatSend').onclick = sendChat;
  ($('chatIn') as HTMLInputElement).onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendChat(); } };
  const rpBar = $('replayBar');
  rpBar.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rp]'); if (b && b.tagName === 'BUTTON') onReplayButton(b.dataset.rp!); });
  rpBar.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.dataset.rp === 'seek') onReplayButton('seek', t.value); });
  $('zout').onclick = () => view.zoomCenter(1 / 1.4);
  $('zfit').onclick = () => view.fit();
  // 작업 패널 탭·한 줄 기록 띠·시나리오 펼침 (2026-12-02 화면 개편)
  document.querySelectorAll<HTMLElement>('#wtabs [data-wtab]').forEach((b) => { b.onclick = () => setWTab(b.dataset.wtab as WTab); });
  setWTab('go', true);
  $('ticker').onclick = () => setWTab('log');
  // 휴대폰: 아래 시트의 '지금 할 일' 줄을 누를 때마다 높이 — 보통 → 크게 → 작게
  $('nowbar').onclick = () => { if (!window.matchMedia('(max-width: 900px)').matches) { setWTab('go'); return; } sheetAuto = null; const app = $('app'); const big = app.classList.contains('sheet-big'), small = app.classList.contains('sheet-small'); app.classList.toggle('sheet-big', !big && !small); app.classList.toggle('sheet-small', big); };
  // 창들이 렌더 밖에서 바뀌어도(굴림 애니메이션·알림 넘김) 탭·배지를 맞춤
  { let queued = false; new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; syncWork(); }); }).observe($('judgePane'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] }); }
  // 휴대폰: 아래 탭으로 패널을 지도 위에 띄움 (같은 탭 다시 누르면 닫힘)
  const setTab = (tab: string) => {
    const app = $('app');
    const next = app.dataset.tab === tab ? '' : tab;
    if (next) app.dataset.tab = next; else delete app.dataset.tab;
    document.body.classList.toggle('msheet', !!next); // 휴대폰: 시트가 열린 동안 배치·증원 창 숨김 (index.html)
    document.querySelectorAll<HTMLElement>('#mtabs [data-mtab]').forEach((b) => b.classList.toggle('on', b.dataset.mtab === (next || '')));
  };
  document.querySelectorAll<HTMLElement>('#mtabs [data-mtab]').forEach((b) => { b.onclick = () => setTab(b.dataset.mtab!); });
  setTab('');
  ($('grid') as HTMLInputElement).onchange = (e) => { view.state.showGrid = (e.target as HTMLInputElement).checked; view.draw(); };
  // 카운터 위 상태 표시 양 (이 브라우저에 기억)
  // 지도 오른쪽 버튼: 누를 때마다 전부 → 모드·경고만 → 끔
  const cl = $('chipLevel') as HTMLButtonElement;
  const CL_KO = { all: '전부', key: '모드·경고만', none: '끔' } as const;
  const clShow = () => { cl.textContent = chipLevel === 'all' ? '◉' : chipLevel === 'key' ? '◎' : '○'; cl.title = `카운터 상태 표시: ${CL_KO[chipLevel]} — 누를 때마다 전부 → 모드·경고만(행동·스텝·연료·MP 숨김) → 끔`; cl.setAttribute('aria-pressed', String(chipLevel !== 'all')); };
  clShow();
  cl.onclick = () => {
    chipLevel = chipLevel === 'all' ? 'key' : chipLevel === 'key' ? 'none' : 'all';
    try { localStorage.setItem('ocs.chips', chipLevel); } catch { /* 저장소 없음 */ }
    clShow();
    if (view) { view.state.chipLevel = chipLevel; view.draw(); }
    flash(`상태 표시: ${CL_KO[chipLevel]}`);
  };
  ($('zocToggle') as HTMLInputElement).onchange = (e) => { showZoc = (e.target as HTMLInputElement).checked; render(); };
  // 지도 표시 메뉴 (👁): 새 항목은 이 브라우저에 기억
  const VIEW_KEYS: Array<[string, keyof ViewShow]> = [['vPatrol', 'patrol'], ['vTrain', 'train'], ['vReachNum', 'reachNum'], ['vVictory', 'victory'], ['vOver', 'over'], ['vGauge', 'gauge']];
  for (const [id, k] of VIEW_KEYS) {
    const cb = $(id) as HTMLInputElement;
    cb.checked = k === 'gauge' ? viewShow[k] === true : viewShow[k] !== false; // 궤간 경계 하이라이트는 기본 끔
    cb.onchange = () => { viewShow = { ...viewShow, [k]: cb.checked }; try { localStorage.setItem('ocs.view', JSON.stringify(viewShow)); } catch { /* 저장소 없음 */ } view.state.show = viewShow; view.draw(); };
  }
  const vm = $('viewMenu'), vb = $('viewBtn');
  const viewMenuToggle = (open = vm.hidden) => { vm.hidden = !open; vb.classList.toggle('on', open); vb.setAttribute('aria-expanded', String(open)); };
  vb.onclick = (e) => { e.stopPropagation(); viewMenuToggle(); };
  document.addEventListener('pointerdown', (e) => { if (!vm.hidden && !vm.contains(e.target as Node) && e.target !== vb) viewMenuToggle(false); });
  (window as unknown as { __viewMenuToggle: typeof viewMenuToggle }).__viewMenuToggle = viewMenuToggle;
  ($('supplyToggle') as HTMLInputElement).onchange = (e) => { showSupply = (e.target as HTMLInputElement).checked; render(); };
  setupHtmlDrag();
  document.body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (suppressPickClick && t.closest('[data-pick]')) return; // 끌어다 놓은 뒤의 클릭은 고르기가 아님
    const rb = t.closest<HTMLElement>('[data-roll]');
    if (rb) { onRollButton(rb.dataset.roll as 'go' | 'cancel' | 'ok'); return; }
    const nb = t.closest<HTMLElement>('[data-notice]');
    if (nb) { dismissNotice(nb.dataset.notice as 'one' | 'next' | 'skip' | 'all'); return; }
    const ap = t.closest<HTMLElement>('[data-air-pick]'); // 공중전 창: 카운터를 눌러 고르기 (14.3e)
    if (ap) { run(cmd('airPick', ap.dataset.airPick!)); return; }
    const act = t.closest<HTMLElement>('[data-act]');
    if (act) { closeMenu(); void onAct(act.dataset.act!); return; }
    const pk = t.closest<HTMLElement>('[data-pick]');
    if (pk && dockLongFired && pk.closest('#stackDock')) { dockLongFired = false; return; } // 길게 눌러 메뉴를 연 뒤의 탭은 고르기가 아님
    if (pk) {
      const [kind, id] = [pk.dataset.pick!.slice(0, 1), pk.dataset.pick!.slice(2)];
      const inDock = !!pk.closest('#stackDock') || !!pk.closest('#setupwin'); // 배치·증원 창도 손가락이면 넣고 빼기
      const m: ClickMods = { ctrl: e.ctrlKey || e.metaKey || (inDock && touchUI()), shift: e.shiftKey, right: false }; // 손가락: 펼친 칸에서는 누를 때마다 넣고 빼기 (완료로 접음)
      // 펼친 스택 칸에서 하나를 고르면 접어서 지도(이동 범위 등)를 가리지 않게 — 여러 개 고르기·전진 유닛 고르기 중에는 그대로
      const fold = !!pk.closest('#stackDock') && !m.ctrl && !m.shift && !multiMode && game.pending?.stage !== 'advance';
      const pickIt = () => { if (kind === 'u') onCounterClick(id, m); else if (kind === 'a') onAirClick(id, m); else onShipClick(id, m); };
      if (pk.closest('#stackDock')) toSel(pickIt); else pickIt();
      if (fold && view.state.expandedHex) { view.state.expandedHex = null; render(); }
      return;
    }
    const lt = t.closest<HTMLElement>('[data-logtab]');
    if (lt) { logTab = lt.dataset.logtab!; try { localStorage.setItem('ocs.logTab', logTab); } catch { /* 저장소 없음 */ } const lg = $('log'); delete lg.dataset.n; renderLog(); return; }
    const tip = t.closest<HTMLElement>('.rtip');
    if (tip) { flashInfo(tip.dataset.tip ?? ''); return; }
    const ha = t.closest<HTMLElement>('[data-hexact]');
    if (ha && ctx.rules.doHexAction) { run(cmd('hexAction', ha.dataset.hexact!, ha.dataset.hex!)); return; }
    const go = t.closest<HTMLElement>('[data-goto]');
    if (go) { e.preventDefault(); selHex = go.dataset.goto!; selBox = null; view.centerOn(selHex); render(); }
  });
  document.body.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    const toggle = (set: Set<string>, id: string) => { if (t.checked) set.add(id); else set.delete(id); render(); };
    if (t.dataset.sel) toggle(sel, t.dataset.sel);
    if (t.dataset.shellstr !== undefined) { const v = Math.floor(Number(t.value)); shellStr = Number.isFinite(v) ? v : null; supPlan = null; render(); return; }
    if (t.dataset.selair) toggle(selAir, t.dataset.selair);
    if (t.dataset.selship) toggle(selShip, t.dataset.selship);
    if (t.dataset.atkar) { atkAr = t.dataset.atkar; render(); }
    if (t.dataset.defar) { defAr = t.dataset.defar; render(); }
    if (t.dataset.ssrc) { run(cmd('setSupplySrc', t.dataset.ssrc, (t as unknown as HTMLSelectElement).value || null)); render(); return; }
    if (t.dataset.bsrc && selHex) { buildSrc = { hex: selHex, id: t.dataset.bsrc }; render(); }
    if (t.dataset.spamt) { spPlaceAmt = Math.max(0, Math.floor(Number(t.value) || 0)); render(); }
  });
  window.addEventListener('keydown', (e) => {
    if (menu.open || chartsOpen()) return;
    if (!$('curtain').hidden) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('curtain').hidden = true; } return; } // 차례 가림 중에는 다른 키 무시
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (noticeQ.length && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) {
      e.preventDefault();
      const inSteps = (noticeQ[0]!.steps?.length ?? 0) > noticeStep;
      dismissNotice(e.key === 'Escape' ? (inSteps ? 'skip' : 'all') : 'next');
      return;
    }
    if (gate && e.key === 'Enter' && !noticeQ.length) { e.preventDefault(); onRollButton('go'); return; }
    if (!gate && rollShow && (e.key === 'Enter' || e.key === 'Escape') && !noticeQ.length) { e.preventDefault(); closeRollShow(); return; }
    if (replay && !noticeQ.length) {
      const k = e.key === 'ArrowRight' ? 'next' : e.key === 'ArrowLeft' ? 'prev' : e.key === 'Home' ? 'first' : e.key === 'End' ? 'last' : e.key === ' ' ? 'play' : '';
      if (k) { e.preventDefault(); onReplayButton(k); return; }
    }
    if (e.key === 'n' || e.key === 'N') { if (noticeQ.length) { dismissNotice('next'); return; } $('next').click(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); $('undo').click(); }
    if (e.key === 'Escape') closeMenu();
    if (e.key === 'Escape') { sel.clear(); selAir.clear(); selShip.clear(); pick = null; view.state.expandedHex = null; render(); }
    if (e.key === '+' || e.key === '=') view.zoomCenter(1.4);
    if (e.key === '-') view.zoomCenter(1 / 1.4);
    if (e.key === '0') view.fit();
    if (e.key === 'c' || e.key === 'C') { if (!e.ctrlKey && !e.metaKey) showCharts(); }
    if (e.key === 's' || e.key === 'S') { const cb = $('supplyToggle') as HTMLInputElement; cb.checked = !cb.checked; cb.onchange?.(new Event('change')); }
    if (e.key === 'v' || e.key === 'V') { const vm2 = $('viewMenu'); vm2.hidden = !vm2.hidden; $('viewBtn').classList.toggle('on', !vm2.hidden); }
    if (e.key === '?') void showShortcuts();
  });
  // 개발용: 콘솔에서 상태 확인
  (window as any).ocs = { get game() { return game; }, get map() { return map; }, get view() { return view; }, get ctx() { return ctx; }, accessibleDumps, totalTokens, isCombatUnit };
}

main().catch((e) => { document.body.innerHTML = `<pre style="color:#f88;padding:16px">${esc(String(e?.stack ?? e))}</pre>`; });
