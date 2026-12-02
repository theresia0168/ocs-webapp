// QA 점검 항목: 장(chapter)마다 기능 하나씩 — 준비된 상황(setup), 할 일, 맞으면 보이는 것, 자동 확인(check)
// check가 없는 항목은 사람이 보고 '확인됨'을 누른다. demo는 테스트가 check를 확인할 때 내는 명령 (화면에서는 안 씀)
import type { Command } from '../engine/commands';
import { applyCommand, cmd } from '../engine/commands';
import { planSupplyPhase } from '../engine/supply';
import { currentStep } from '../engine/sequence';
import type { GameState } from '../engine/game';
import { isFighter, isTransport, type Side } from '../engine/units';
import { Kit, P, type QaRef } from './kit';

export interface QaItem {
  id: string;
  ch: number;
  title: string;
  /** 준비된 상황 (한 줄) */
  where: string;
  /** 할 일 (번호 순서) */
  todo: string[];
  /** 맞으면 화면에 보이는 것 */
  expect: string;
  setup(k: Kit): void;
  check?(s: GameState, r: QaRef): boolean;
  demo?(s: GameState, r: QaRef): Command[];
}

export const QA_CHAPTERS = ['이동·모드', '지상 전투', '포격', '항공 임무', '보급·수송', '상륙·함선', '증원·보충', '선택 규칙 (OCS 21장)', '화면·조작'];

/** 시험장 가운데 헥스 (섬 가운데 내륙) */
const C = '40.10';
const since = (s: GameState, r: QaRef) => s.log.slice(r.logFrom);
const logHas = (re: RegExp) => (s: GameState, r: QaRef) => since(s, r).some((l) => re.test(l));
const unit = (s: GameState, r: QaRef, name: string) => s.units.find((u) => u.id === r.ids[name]);
const air = (s: GameState, r: QaRef, name: string) => s.aircraft.find((a) => a.id === r.ids[name]);

/** 공격 시험장: 아군 둘이 C에, 적 하나가 옆 헥스에, 보급 저장소 */
function attackSite(k: Kit, side: Side = 'allied'): void {
  const en: Side = side === 'allied' ? 'axis' : 'allied';
  k.clear(C, 4);
  const T = k.land(C, 0);
  const a1 = k.take('공격1', P.fighter(side), C); k.take('공격2', (u) => P.fighter(side)(u) && u.nationality === a1.nationality, C); // 한 공격은 같은 진영 (Sicily II 1.8a)
  k.take('방어', P.inf(en), T);
  k.dump(C, 20, side).mark('목표', T);
}

/** 포격 시험장: 포병과 관측자, 사거리 2 안 목표 */
function barrageSite(k: Kit, spotter: boolean): void {
  k.clear(C, 4);
  const T = k.land(k.land(C, 0), 0) === C ? k.land(k.land(C, 0), 1) : k.land(k.land(C, 0), 0);
  const art = k.take('포병', P.arty('allied'), C);
  k.take('목표 유닛', P.inf('axis'), T);
  if (spotter) spot(k, T, art.nationality); // 관측자는 쏘는 쪽과 같은 진영 (Sicily II 1.8a)
  // 보급원 둘: 2헥스 떨어진 저장소(직접) + 사령부를 거쳐 오는 먼 저장소 — 보급원 고르기·지도 경로 확인용
  const back = k.land(k.land(C, 3), 3);
  k.dump(back, 20).mark('목표', T);
  try {
    const hqHex = k.land(C, 4);
    k.take('사령부', (u) => P.hq('allied')(u) && u.nationality === art.nationality, hqHex, { orientation: 'combat' });
    k.dump(k.land(k.land(k.land(hqHex, 4), 4), 4), 12);
  } catch { /* 같은 국적 사령부가 없으면 직접 보급만 */ }
}

/** 항공 시험장: 아군 기지(C)와 비행기, 2헥스 밖 적 유닛 */
function airSite(k: Kit): void {
  k.clear(C, 5);
  k.base(C, 'allied', 3);
  const T = k.land(k.land(C, 1), 1);
  k.take('목표 유닛', P.inf('axis'), T);
  k.mark('목표', T);
}

/** 목표 옆에 관측자 (쏘는 쪽과 같은 국적 — Sicily II 1.8a의 진영) */
function spot(k: Kit, T: string, nationality: string | undefined): void {
  const h = k.map.neighbors(T).find((x) => k.map.isLand(x) && x !== C && !k.s.units.some((u) => u.hex === x))!;
  k.take('관측자', (u) => P.inf('allied')(u) && u.nationality === nationality, h);
}

const isBomber = (a: { airType: string; side: Side }) => a.side === 'allied' && (a.airType === 'T' || a.airType === 'F/T');

export const QA_ITEMS: QaItem[] = [
  // ---------------- 1 이동·모드 ----------------
  { id: 'mv-move', ch: 1, title: '지상 유닛 이동 (6.0)', where: `연합 이동 단계. ${C}에 연합 보병 하나`,
    todo: ['보병 카운터를 누른다', '파랗게 표시된 헥스 하나를 누른다'], expect: '유닛이 그 헥스로 가고, 쓴 MP가 카드에 보임',
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('보병', P.inf('allied'), C, { orientation: 'move' }); k.mark('출발', C); },
    check: (s, r) => { const u = unit(s, r, '보병'); return !!u && u.hex !== r.hex['출발']; },
    demo: (_s, r) => [cmd('moveUnits', [r.ids['보병']!], '40.09')] },
  { id: 'mv-mode', ch: 1, title: '모드 바꾸기 — 전투 → 이동 (5.3)', where: `연합 이동 단계. ${C}에 전투 모드 차량 유닛`,
    todo: ['유닛을 고른다', "오른쪽 칸 '이동' 버튼 (또는 오른쪽 클릭·길게 누르기 → 이동)"], expect: '카운터가 이동면으로 뒤집히고 MA가 바뀜',
    setup: (k) => { k.step('mv.move').clear(C, 3); k.take('차량', P.motor('allied'), C, { orientation: 'combat' }); },
    check: (s, r) => unit(s, r, '차량')?.orientation === 'move',
    demo: (_s, r) => [cmd('changeMode', r.ids['차량']!, 'move', null)] },
  { id: 'mv-strat', ch: 1, title: '전략 이동 모드 (5.8)', where: `연합 이동 단계. ${C}에 차량 유닛 (적 ZOC 밖)`,
    todo: ['유닛을 고른다', "'전략 이동' 버튼"], expect: "카운터에 '전략' 표시, MA 2배",
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('차량', P.motor('allied'), C, { orientation: 'move' }); },
    check: (s, r) => unit(s, r, '차량')?.mode === 'strat',
    demo: (_s, r) => [cmd('changeMode', r.ids['차량']!, 'move', 'strat')] },
  { id: 'mv-reserve', ch: 1, title: '예비 모드 (5.7)', where: `연합 이동 단계. ${C}에 차량 유닛`,
    todo: ['유닛을 고른다', "'예비 (전투면)' 버튼"], expect: "카운터에 '예비' 표시 — 이번 페이즈에는 못 움직임",
    setup: (k) => { k.step('mv.move').clear(C, 4); for (const u of k.s.units) if (u.side === 'allied' && u.mode === 'reserve') u.mode = null; k.s.reservePool = true; k.s.reserveMarkers = { ...(k.s.reserveMarkers ?? {}), allied: Math.max(2, k.s.reserveMarkers?.allied ?? 0) } as NonNullable<GameState['reserveMarkers']>; /* 시나리오 예비 마커 수 (6은 연합 0) — 점검용으로 2 */ k.take('차량', P.motor('allied'), C); },
    check: (s, r) => unit(s, r, '차량')?.mode === 'reserve',
    demo: (_s, r) => [cmd('changeMode', r.ids['차량']!, 'combat', 'reserve')] },
  { id: 'mv-zoc', ch: 1, title: '적 ZOC에 들어가면 멈춤 (4.5)', where: `연합 이동 단계. ${C}에 바퀴(Truck MP) 유닛, 두 헥스 옆에 전투 모드 추축 유닛 (보병·궤도는 ZOC 영향 없음 4.5a)`,
    todo: ['바퀴 유닛을 고른다', '추축 유닛 바로 옆 헥스로 옮긴다', '다시 고른다'], expect: '적 ZOC 헥스에서 더 갈 수 있는 파란 헥스가 없음 (이동 끝)',
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('바퀴', P.wheeled('allied'), C, { orientation: 'move' }); k.take('적', P.inf('axis'), k.land(k.land(C, 2), 2), { orientation: 'combat' }); } },
  { id: 'mv-overrun', ch: 1, title: '오버런 (8.0)', where: `연합 이동 단계. ${C}에 차량 유닛 둘(이동 모드), 옆 헥스에 약한 추축 보병`,
    todo: ['차량 유닛 둘을 고른다 (Ctrl+클릭, 휴대폰은 펼친 칸)', '추축 보병 헥스를 누른다', "'오버런'"], expect: '오버런 창 — 3 MP 쓰고 기습·판정 굴림',
    setup: (k) => {
      k.clear(C, 4);
      const T = k.land(C, 0);
      const a1 = k.take('공격1', P.motor('allied'), C, { orientation: 'move' });
      k.take('공격2', (u) => P.motor('allied')(u) && u.nationality === a1.nationality, C, { orientation: 'move' }); // 한 공격은 같은 진영 (Sicily II 1.8a)
      k.take('방어', P.inf('axis'), T); k.dump(C, 20).mark('목표', T); k.step('mv.move');
    },
    check: logHas(/오버런/),
    demo: (_s, r) => [cmd('overrun', [r.ids['공격1']!, r.ids['공격2']!], r.hex['목표']!)] },
  { id: 'mv-stack', ch: 1, title: '여러 유닛 함께 이동', where: `연합 이동 단계. ${C}에 보병 둘`,
    todo: ['둘 다 고른다 (Ctrl+클릭 또는 Shift+클릭, 휴대폰은 스택을 누른 뒤 펼친 칸에서)', '파란 헥스를 누른다'], expect: '둘이 함께 그 헥스로',
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('보병1', P.inf('allied'), C, { orientation: 'move' }); k.take('보병2', P.inf('allied'), C, { orientation: 'move' }); k.mark('출발', C); },
    check: (s, r) => { const a = unit(s, r, '보병1'), b = unit(s, r, '보병2'); return !!a && !!b && a.hex === b.hex && a.hex !== r.hex['출발']; },
    demo: (_s, r) => [cmd('moveUnits', [r.ids['보병1']!, r.ids['보병2']!], '40.09')] },
  { id: 'mv-overstack', ch: 1, title: '스택 초과 (4.8a)', where: `연합 이동 단계. ${C}에 연합 11 RE 넘게`,
    todo: ["'다음 단계 ▶'를 누른다 — 막히고 그 헥스로 이동", '그 헥스 유닛 하나를 골라 유닛 칸의 「제거」 (또는 옆으로 옮김)', "'다음 단계 ▶'"], expect: "넘은 채로는 '스택 초과 (4.8a)' 알림, 10 RE 이하가 되면 다음 단계로",
    setup: (k) => { k.step('mv.move').clear(C, 4); let re = 0; for (let i = 0; re <= 10.5 && i < 20; i++) { const u = k.take(`보병${i}`, (x) => P.inf('allied')(x) && x.re >= 1, C, { orientation: 'move' }); re += u.re; } },
    check: (s) => currentStep(s.pos).id !== 'mv.move', // 넘은 채로는 다음 단계로 못 가므로, 넘어갔으면 해결한 것
    demo: (_s, r) => [cmd('eliminateUnit', r.ids['보병0']!), cmd('eliminateUnit', r.ids['보병1']!), cmd('next')] },
  { id: 'mv-undo', ch: 1, title: '되돌리기', where: '연합 이동 단계. 보병 하나',
    todo: ['보병을 한 칸 옮긴다', "위쪽 '되돌리기' (Ctrl+Z)"], expect: '유닛이 원래 헥스로 돌아오고 MP가 되돌아옴',
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('보병', P.inf('allied'), C, { orientation: 'move' }); } },

  // ---------------- 2 지상 전투 ----------------
  { id: 'cb-attack', ch: 2, title: '공격 선언과 공격 보급 (9.2·12.4)', where: `연합 전투 단계. ${C}에 연합 둘, 옆 헥스에 추축 보병, ${C}에 보급 20T`,
    todo: ['추축 헥스를 누른다', '공격할 유닛을 체크', "AR 유닛 확인 → '공격'"], expect: "전투 창: 전투비·지형, '전투 보급 nT ← 헥스' 기록",
    setup: (k) => { attackSite(k); k.step('cb.combat'); }, check: logHas(/전투 보급|공격:/),
    demo: (_s, r) => [cmd('attack', [r.ids['공격1']!, r.ids['공격2']!], r.hex['목표']!, {})] },
  { id: 'cb-steps', ch: 2, title: '전투 판정을 한 단계씩 (기습 9.8 → 결과 9.10)', where: '같은 공격 상황',
    todo: ['공격을 선언한다', "기습 굴림 → '다음' → 전투 굴림 → 결과를 하나씩 넘긴다"], expect: '굴림 전에 결과가 미리 보이지 않고, 단계마다 굴림·수정치가 보임',
    setup: (k) => { attackSite(k); k.step('cb.combat'); } },
  { id: 'cb-loss', ch: 2, title: '손실·후퇴 고르기 (9.11·9.12)', where: '같은 공격 상황 (결과에 손실·후퇴 선택이 나올 때)',
    todo: ['공격 → 결과에서 o(선택) 결과가 나오면', '방어측: 스텝 손실 대신 후퇴 헥스를 지도에서 고른다'], expect: '후퇴 가능한 헥스만 강조, 적 ZOC 지나는 곳은 경고',
    setup: (k) => { attackSite(k); k.step('cb.combat'); } },
  { id: 'cb-advance', ch: 2, title: '전투 후 전진 (9.12g)', where: '같은 공격 상황 (방어측이 헥스를 비울 때)',
    todo: ['방어측이 후퇴·전멸하면', '전진할 유닛을 지도에서 눌러 넣고 빼기 → 전진'], expect: '고른 유닛만 빈 헥스로 들어감',
    setup: (k) => { attackSite(k); k.step('cb.combat'); } },
  { id: 'cb-optloss', ch: 2, title: '옵션 손실도 잃을 유닛을 고름 (9.11a·c)', where: `방어 결과 'DL1 o1', ${C} 옆 헥스에 추축 1스텝 유닛 셋 (첫째가 AR)`,
    todo: ["전투 창에서 '손실 1스텝 적용' — AR 유닛이 먼저 잃음", '옵션 단계에서 오른쪽 카운터 하나를 눌러 고른다', "'손실 1스텝 (후퇴 없음)'"], expect: '고른 유닛이 제거됨 (목록 순서가 아니라)',
    setup: (k) => {
      attackSite(k); k.step('cb.combat');
      const T = k.ref.hex['목표']!;
      k.take('방어2', P.inf('axis'), T); k.take('방어3', P.inf('axis'), T);
      const defs = ['방어', '방어2', '방어3'].map((n) => k.ref.ids[n]!);
      k.s.pending = { kind: 'combat', id: 9901, overrun: false, attackerSide: 'allied', defenderHex: T, attackerIds: [k.ref.ids['공격1']!, k.ref.ids['공격2']!], defenderIds: defs, enemyHexesAtStart: [C], attackHexes: [C], arAttacker: k.ref.ids['공격1']!, arDefender: defs[0]!,
        result: { attacker: { loss: 0, option: 0 }, defender: { loss: 1, option: 1 }, text: 'DL1o1' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: [], exploitEligible: false, summary: [] } as NonNullable<GameState['pending']>;
    },
    check: (s, r) => !!unit(s, r, '방어')?.dead && [unit(s, r, '방어2'), unit(s, r, '방어3')].filter((u) => u?.dead).length === 1,
    demo: (_s, r) => [cmd('resultStep', { kind: 'loss' }), cmd('resultStep', { kind: 'option', asLoss: 1, order: [r.ids['방어3']!, r.ids['방어2']!] })] },
  { id: 'cb-split', ch: 2, title: '스택을 나눠 후퇴 (9.12c)', where: `방어 결과 'o1', ${C} 옆 헥스에 추축 유닛 셋`,
    todo: ["전투 창에서 '손실 0스텝 → 1헥스 후퇴'", "'유닛마다 따로 후퇴 (9.12c)'", '유닛마다 강조된 헥스 중 하나를 누른다 — 서로 다른 헥스로'], expect: '추축 유닛들이 고른 헥스로 나뉘어 감, 기록에 \'스택을 나눠 후퇴\'',
    setup: (k) => {
      attackSite(k); k.step('cb.combat');
      const T = k.ref.hex['목표']!;
      k.take('방어2', P.inf('axis'), T); k.take('방어3', P.inf('axis'), T);
      const defs = ['방어', '방어2', '방어3'].map((n) => k.ref.ids[n]!);
      k.s.pending = { kind: 'combat', id: 9902, overrun: false, attackerSide: 'allied', defenderHex: T, attackerIds: [k.ref.ids['공격1']!, k.ref.ids['공격2']!], defenderIds: defs, enemyHexesAtStart: [C], attackHexes: [C], arAttacker: k.ref.ids['공격1']!, arDefender: defs[0]!,
        result: { attacker: { loss: 0, option: 0 }, defender: { loss: 0, option: 1 }, text: 'Do1' }, stage: 'defender', attackerRetreated: false, suppliedAttackers: [], exploitEligible: false, summary: [] } as NonNullable<GameState['pending']>;
    },
    check: (s, r) => { const hs = new Set(['방어', '방어2', '방어3'].map((n) => unit(s, r, n)).filter((u) => u && !u.dead && u.hex !== r.hex['목표']).map((u) => u!.hex)); return hs.size >= 2; } },
  { id: 'cb-defsup', ch: 2, title: '방어측 전투 보급 (12.4)', where: '추축이 방어, 방어측 보급이 닿는 저장소 있음',
    todo: ['공격을 선언한다', '방어측 창에서 보급을 낼지 고른다'], expect: '안 내면 방어력 1/2 (내부 비축이 있으면 쓰는지 표시)',
    setup: (k) => { attackSite(k); k.dump(k.ref.hex['목표']!, 8, 'axis'); k.step('cb.combat'); } },
  { id: 'cb-empty-blocked', ch: 2, title: '적 없는 헥스는 공격 못 함 (9.0)', where: '연합 전투 단계, 옆 헥스가 비어 있음 (21.8 끔)',
    todo: ['빈 옆 헥스를 누른다'], expect: '공격 버튼이 없음 — 9.14 특수 전투 안내만',
    setup: (k) => { k.step('cb.combat').clear(C, 3); k.take('공격1', P.fighter('allied'), C); } },

  // ---------------- 3 포격 ----------------
  { id: 'br-art', ch: 3, title: '포병 포격 (10.1)', where: `연합 전투 페이즈 포격 단계. ${C}에 포병, 사거리 안 추축 유닛과 관측자`,
    todo: ['목표 헥스를 누른다', '포병을 체크 → 보급원 표 확인', "'포병 포격'"], expect: "포격 결과 창이 '포격력 → 열 → 굴림 → 결과' 순서로 한 단계씩",
    setup: (k) => { barrageSite(k, true); k.step('cb.barrage'); }, check: logHas(/^포격 /),
    demo: (_s, r) => [cmd('artillery', [r.ids['포병']!], r.hex['목표']!)] },
  { id: 'br-nospot', ch: 3, title: '관측자 없는 포격 (10.0b)', where: '포병과 목표만 (목표 옆 아군 없음)',
    todo: ['목표를 누른다', '포병 포격'], expect: "'관측자 없음 — 열 왼쪽 3 (목표에 인접한 아군 전투 유닛 없음 10.0b)'",
    setup: (k) => { barrageSite(k, false); k.step('cb.barrage'); }, check: logHas(/^포격 /),
    demo: (_s, r) => [cmd('artillery', [r.ids['포병']!], r.hex['목표']!)] },
  { id: 'br-twice', ch: 3, title: '같은 헥스는 페이즈에 한 번 (10.0e A)', where: '포병 둘, 같은 목표',
    todo: ['포병 하나로 포격한다', '같은 목표를 다시 누른다'], expect: '두 번째는 목표 목록에 없거나 거절 (10.0e A)',
    setup: (k) => { barrageSite(k, true); k.take('포병2', P.arty('allied'), C); k.step('cb.barrage'); } },
  { id: 'br-naval', ch: 3, title: '함포 포격 (18.3)', where: '연합 이동 페이즈 포격 단계, 해안 목표 옆 바다에 연합 함선',
    todo: ['해안의 추축 유닛 헥스를 누른다', "함선을 체크 → '함포 포격'"], expect: '함포 결과 (보급 필요 없음, 관측자 표시)',
    setup: (k) => {
      const m = k.map;
      const T = [...m.hexes.keys()].filter((h) => m.isLand(h) && m.neighbors(h).some((n) => !m.isLand(n) && m.hex(n)) && m.neighbors(h).filter((n) => m.isLand(n)).length >= 3).sort((a, b) => a.localeCompare(b)).find((h) => Number(h.split('.')[0]) > 40)!;
      k.clear(T, 3);
      const sea = m.neighbors(T).find((n) => !m.isLand(n) && m.hex(n))!;
      k.take('목표 유닛', P.inf('axis'), T);
      const sh = k.ship('함선', (x) => x.side === 'allied' && x.kind === 'ship' && x.barrage > 0, sea);
      k.take('관측자', (u) => P.inf('allied')(u) && u.nationality === sh.nationality, k.land(T, 0));
      k.mark('목표', T).step('mv.barrage');
    }, check: logHas(/함포|포격 /),
    demo: (_s, r) => [cmd('naval', [r.ids['함선']!], r.hex['목표']!, 'units')] },
  { id: 'br-facility', ch: 3, title: '시설 포격 — 항공 기지 (10.0c)', where: '포병과 목표, 목표 헥스에 추축 항공 기지(레벨 2)',
    todo: ['목표 헥스를 누른다', "포격 창 '목표:'에서 '항공 기지 (시설 포격표)'", '포병 체크 → 보급원 확인 → 포격 시작', "'다음'으로 포격력 → 굴림 단계에서 주사위 1개"], expect: '시설 포격표 열과 비용으로, 굴림 뒤 기지 레벨 감소나 항공기 손실 판정',
    setup: (k) => { barrageSite(k, true); k.base(k.ref.hex['목표']!, 'axis', 2); k.step('cb.barrage'); }, check: logHas(/항공 기지|시설/) },
  { id: 'br-loss', ch: 3, title: '포격 손실 고르기 (10.0a)', where: '포격 결과가 손실이고 목표 헥스에 유닛이 둘 이상일 때',
    todo: ['포병 넷을 모두 체크해 포격한다 (손실이 안 나오면 되돌리기로 다시)', '방어측: 잃을 유닛을 손실 수만큼 누른다'], expect: "'손실 n스텝 확정'으로 적용",
    setup: (k) => {
      barrageSite(k, true);
      const nat = k.s.units.find((u) => u.id === k.ref.ids['포병'])!.nationality;
      for (const n of ['포병2', '포병3', '포병4']) k.take(n, (u) => P.arty('allied')(u) && u.nationality === nat, C); // 손실이 나올 만큼 포격력
      k.take('목표 유닛2', P.inf('axis'), k.ref.hex['목표']!); k.step('cb.barrage');
    } },

  // ---------------- 4 항공 임무 ----------------
  { id: 'air-refit', ch: 4, title: '항공 정비 (14.2)', where: `연합 정비 페이즈. ${C} 기지(레벨 3)에 비활성 항공기`,
    todo: ['헥스·유닛 탭 할 일의 정비 줄에서 추천 보급원을 본다 (바꾸려면 「보급원 바꾸기」)', '「정비」'], expect: '항공기가 활성으로, 기록에 낸 저장소',
    setup: (k) => { k.clear(C, 2).base(C, 'allied', 3); k.plane('비행기', (a) => a.side === 'allied' && isFighter(a), C, { active: false }); k.dump(k.land(C, 3), 4).dump(k.land(k.land(C, 3), 3), 12); k.step('refit'); }, // 정비 1T를 낼 저장소 둘 (보급원 고르기)
    check: (s, r) => !!air(s, r, '비행기')?.active,
    demo: (_s, r) => [cmd('refit', C, [r.ids['비행기']!])] },
  { id: 'air-barrage', ch: 4, title: '항공 포격 (14.7)', where: `연합 이동 페이즈 포격 단계. ${C} 기지에 폭격기, 2헥스 밖 추축 유닛과 관측자`,
    todo: ['폭격기를 고른다', "임무 '항공 포격' → 목표 헥스"], expect: '판정 탭: 대공 굴림 → 포격력 → 열 이동 → 포격 굴림 → 결과를 한 단계씩(주사위는 그 단계에서만), 끝에 귀환 기지',
    setup: (k) => { airSite(k); const b = k.plane('폭격기', isBomber, C); spot(k, k.ref.hex['목표']!, b.nationality); k.step('mv.barrage'); },
    check: (s, r) => !!s.lastMission && s.lastMission.logFrom >= r.logFrom && s.lastMission.type === 'barrage',
    demo: (_s, r) => [cmd('mission', { type: 'barrage', aircraftIds: [r.ids['폭격기']!], target: r.hex['목표']!, autoIntercept: true })] },
  { id: 'air-sweep', ch: 4, title: '전투기 초계 (14.6)', where: `연합 이동 단계. ${C} 기지에 전투기`,
    todo: ['전투기를 고른다', "'전투기 초계' → 목표 헥스"], expect: '적 활성기가 있으면 공중전, 없으면 그대로 귀환',
    setup: (k) => { airSite(k); k.plane('전투기', (a) => a.side === 'allied' && isFighter(a), C); k.step('mv.move'); },
    check: (s, r) => !!s.lastMission && s.lastMission.logFrom >= r.logFrom && s.lastMission.type === 'sweep',
    demo: (_s, r) => [cmd('mission', { type: 'sweep', aircraftIds: [r.ids['전투기']!], target: r.hex['목표']!, autoIntercept: true })] },
  { id: 'air-transport', ch: 4, title: '항공 수송 (14.9)', where: `연합 이동 단계. ${C} 기지에 수송기와 보병, 다른 아군 기지`,
    todo: ['수송기를 고르고, 보병도 고른다 (Ctrl+클릭)', "'항공 수송' → 도착 기지 → 보급 수"], expect: "'항공 수송: 보병 → 기지' 기록, 수송기 귀환",
    setup: (k) => { airSite(k); const Y = k.land(k.land(C, 3), 3); k.base(Y, 'allied', 2); k.plane('수송기', (a) => a.side === 'allied' && isTransport(a), C); k.take('보병', (u) => P.inf('allied')(u) && u.faces.move.ma <= 10, C, { orientation: 'move' }); k.mark('도착', Y).step('mv.move'); },
    check: logHas(/항공 수송: /),
    demo: (_s, r) => [cmd('mission', { type: 'transport', aircraftIds: [r.ids['수송기']!], target: r.hex['도착']!, cargoUnitIds: [r.ids['보병']!], autoIntercept: true })] },
  { id: 'air-drop', ch: 4, title: '공수 강하 (14.10)', where: `연합 이동 단계. ${C} 기지에 수송기와 공수 유닛`,
    todo: ['수송기와 공수 유닛을 고른다', "'공수 강하' → 빈 헥스", "판정 탭에서 짐마다 '판정'"], expect: '판정 탭: (경계 영공 안이면 대공) → 짐마다 판정 한 번씩 — 성공·흩어짐·손실',
    setup: (k) => { airSite(k); k.plane('수송기', (a) => a.side === 'allied' && isTransport(a), C); k.take('공수', (u) => u.side === 'allied' && !!u.para && u.steps === 1, C, { orientation: 'move' }); k.step('mv.move'); },
    check: logHas(/강하|공수/),
    demo: (_s, r) => [cmd('mission', { type: 'drop', aircraftIds: [r.ids['수송기']!], target: '40.09', cargoUnitIds: [r.ids['공수']!], autoIntercept: true })] },
  { id: 'air-transfer', ch: 4, title: '기지 이동 (14.11)', where: `연합 이동 단계. ${C} 기지의 전투기, 다른 아군 기지`,
    todo: ['전투기를 고른다', "'기지 이동' → 다른 기지"], expect: '전투기가 활성 그대로 새 기지로 (항속 안)',
    setup: (k) => { airSite(k); const Y = k.land(k.land(C, 3), 3); k.base(Y, 'allied', 2); k.plane('전투기', (a) => a.side === 'allied' && isFighter(a), C); k.mark('도착', Y).step('mv.move'); },
    check: (s, r) => air(s, r, '전투기')?.base === r.hex['도착'],
    demo: (_s, r) => [cmd('mission', { type: 'transfer', aircraftIds: [r.ids['전투기']!], target: r.hex['도착']!, autoIntercept: true })] },
  { id: 'air-intercept', ch: 4, title: '요격과 공중전 (14.5·14.3)', where: '연합 항공 포격, 목표 근처 추축 기지에 활성 전투기',
    todo: ['연합 폭격기로 항공 포격', '추축: 요격 창에서 전투기를 고른다', '공중전 창에서 라운드마다 기체 고르기'], expect: '공중전 창이 카운터로, 공격측은 요격기 (14.3c)',
    setup: (k) => { airSite(k); const b = k.plane('폭격기', isBomber, C); spot(k, k.ref.hex['목표']!, b.nationality); const B = k.land(k.ref.hex['목표']!, 1); k.base(B, 'axis', 2); k.plane('요격기', (a) => a.side === 'axis' && isFighter(a), B); k.step('mv.barrage'); } },
  { id: 'air-tb', ch: 4, title: '항공 저지 (14.8)', where: '연합 이동 페이즈 포격 단계, 폭격기',
    todo: ['폭격기를 고른다', "'항공 저지' → 철도·도로 헥스", '판정 탭에서 대공 → 포격 굴림'], expect: "판정 탭: 대공 → 포격력 → 시설 포격표 굴림 → 결과, 성공이면 지도에 보라 '항공 저지' 마커와 둘레(인접 6헥스) — 철도 수송 2배, 이동 MP +",
    setup: (k) => { airSite(k); k.plane('폭격기', isBomber, C); k.step('mv.barrage'); },
    check: (s, r) => !!s.lastMission && s.lastMission.logFrom >= r.logFrom && s.lastMission.type === 'trainbusting',
    demo: (_s, r) => [cmd('mission', { type: 'trainbusting', aircraftIds: [r.ids['폭격기']!], target: r.hex['목표']!, autoIntercept: true })] },

  // ---------------- 5 보급·수송 ----------------
  { id: 'sp-fuel', ch: 5, title: '연료 (12.5)', where: `연합 이동 단계. ${C}에 차량 유닛과 저장소 8T`,
    todo: ['차량 유닛을 움직인다'], expect: "'연료 1T' 기록 (편제·HQ 연료가 없으면 자동)",
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('차량', P.motor('allied'), C, { orientation: 'move', fuel: 'none' }); k.dump(C, 8); },
    check: logHas(/연료/),
    demo: (_s, r) => [cmd('moveUnits', [r.ids['차량']!], '40.09')] },
  { id: 'sp-truck', ch: 5, title: '트럭 적재·하역 (13.2)', where: `연합 이동 단계. ${C}에 트럭과 저장소 8T`,
    todo: ['트럭을 고른다', "'적재' → 양", "움직인 뒤 '하역'"], expect: "'트럭: nT 적재' / '하역' 기록",
    setup: (k) => { k.step('mv.move').clear(C, 4); k.take('트럭', P.truck('allied'), C); k.dump(C, 8); },
    check: logHas(/T 적재$/), demo: (_s, r) => [cmd('loadTruck', r.ids['트럭']!, 4)] },
  { id: 'sp-phase', ch: 5, title: '보급 페이즈 (12.6·12.8)', where: '연합 보급 페이즈. 보급 범위 밖 유닛 하나',
    todo: ['할 일 칸의 SP 쓸 유닛 체크를 본다', '유닛 옆 저장소 고르기에서 먹을 저장소를 바꿔 본다 (맨 위가 추천)', "'다음 단계 ▶'"], expect: "'보급 페이즈: 전투 유닛 n개 중 …' 알림, 기록에 'SP로 일반 보급 — 고른 저장소'",
    setup: (k) => { k.clear(C, 3); k.take('보병', P.inf('allied'), C); k.dump(k.land(C, 0), 2).dump(k.land(C, 1), 6); k.step('supply'); k.s.supplyPlan = planSupplyPhase(k.s, k.ctx, 'allied'); }, // 먹을 저장소 둘
    check: logHas(/보급 페이즈: 전투 유닛/),
    demo: () => [cmd('next')] },
  { id: 'sp-range', ch: 5, title: '보급 범위 보기', where: '아무 단계',
    todo: ["위쪽 '보급 범위' 체크"], expect: '지도에 일반 보급이 닿는 헥스가 칠해짐',
    setup: (k) => { k.step('mv.move'); } },
  { id: 'sp-sea', ch: 5, title: '해상 수송 (19.0f)', where: '연합 이동 단계. 연합 박스(북아프리카)에 유닛',
    todo: ['박스를 누르고 유닛을 고른다', "'해상 수송: 유닛 → 항구' → 아군 항구"], expect: "'해상 수송: … — 남은 수송량' 기록",
    setup: (k) => { seaPort(k); k.step('mv.move'); }, check: logHas(/해상 수송: /),
    demo: (_s, r) => [cmd('sea', [r.ids['보병']!], 0, 'box:Tunisia', r.hex['항구']!)] },

  // ---------------- 6 상륙·함선 ----------------
  { id: 'sh-move', ch: 6, title: '함선 이동 (18.1)', where: '연합 이동 단계. 바다에 연합 함선 하나',
    todo: ['함선을 누른다', '파란 바다 헥스를 누른다'], expect: '함선이 이동, 남은 MP',
    setup: (k) => { const sea = seaHex(k); k.ship('함선', (x) => x.side === 'allied' && x.kind === 'ship', sea); k.mark('출발', sea).mark('도착', seaNb(k, sea)).step('mv.move'); },
    check: (s, r) => { const x = s.ships.find((y) => y.id === r.ids['함선']); return !!x && x.hex !== r.hex['출발']; },
    demo: (_s, r) => [cmd('moveShip', r.ids['함선']!, r.hex['도착']!)] },
  { id: 'sh-many', ch: 6, title: '함선 여러 척 함께 이동 (6.1f)', where: '같은 바다 헥스에 연합 함선 셋',
    todo: ['함선 셋을 고른다 (Ctrl+클릭, 휴대폰은 펼친 칸)', '바다 헥스를 누른다'], expect: '셋이 함께 (가장 느린 함선 기준)',
    setup: (k) => { const sea = seaHex(k); for (const n of ['함선1', '함선2', '함선3']) k.ship(n, (x) => x.side === 'allied' && x.kind === 'ship', sea); k.mark('출발', sea).mark('도착', seaNb(k, sea)).step('mv.move'); },
    check: (s, r) => { const xs = ['함선1', '함선2', '함선3'].map((n) => s.ships.find((y) => y.id === r.ids[n])); return xs.every((x) => x && x.hex !== r.hex['출발'] && x.hex === xs[0]!.hex); },
    demo: (_s, r) => [cmd('moveShips', [r.ids['함선1']!, r.ids['함선2']!, r.ids['함선3']!], r.hex['도착']!)] },
  { id: 'sh-load', ch: 6, title: '상륙정 적재 (18.4)', where: 'Floating Forces 박스의 연합 상륙정과 보병',
    todo: ['상륙정을 고른다', "'적재' → 실을 유닛 체크"], expect: "'상륙정: 유닛 적재' 기록, 카드에 짐",
    setup: (k) => { k.step('mv.move'); lcAndCargo(k); }, check: logHas(/ 적재$/),
    demo: (_s, r) => [cmd('loadLC', r.ids['상륙정']!, [r.ids['보병']!], 0)] },
  { id: 'sh-alt', ch: 6, title: 'ALT 상륙 (18.5)', where: '짐을 실은 상륙정이 해안 옆 바다에',
    todo: ['상륙정을 고르고 해안 헥스를 누른다', "'상륙 대기' → 할 일 칸의 '🎲 ALT 굴리기'", '묶음 → 굴림 → 결과 → 요약 (18.5f)'], expect: '굴리지 않고 상륙 대기로 내리고, ALT 창에서 묶음마다 하나씩 굴림',
    setup: (k) => {
      k.step('mv.move'); lcAndCargo(k);
      const H = '42.05'; k.clear(H, 2);
      k.s = applyCommand(k.ctx, k.s, cmd('loadLC', k.ref.ids['상륙정']!, [k.ref.ids['보병']!], 0));
      const lc = k.s.ships.find((x) => x.id === k.ref.ids['상륙정'])!;
      lc.hex = k.map.neighbors(H).find((n) => !k.map.isLand(n) && k.map.hex(n))!; lc.mpSpent = 0;
      k.mark('해안', H);
    }, check: logHas(/^ALT .+→ (성공|혼합|실패)/), demo: (_s, r) => [cmd('queueLand', r.ids['상륙정']!, r.hex['해안']!), cmd('startAlt', r.hex['해안']!), cmd('rollAlt')] },
  { id: 'sh-gate', ch: 6, title: '하나씩 굴리기 (직접 굴리기)', where: "메뉴 → 설정 '직접 굴리기' 켬",
    todo: ['굴림이 여럿인 행동(ALT 여러 곳 등)을 한다', "'🎲 주사위 굴리기' → '다음 ▶' … → '요약 ▶' → '확인'"], expect: '목록 없이 한 굴림씩, 굴리기 전에 결과가 보이지 않음',
    setup: (k) => { k.step('mv.move'); } },

  // ---------------- 7 증원·보충 ----------------
  { id: 'rf-arrive', ch: 7, title: '증원 도착 (13.6)', where: '연합 2턴 정비 페이즈 — 이번 턴 증원 11개가 기다림',
    todo: ["'다음 단계 ▶'로 증원 페이즈", '증원 배치 창에서 유닛을 고르고 초록 헥스(또는 박스)를 누른다'], expect: "'증원: 유닛 → 튀니지 박스' 기록, 증원 배치 창",
    setup: (k) => { k.step('refit'); k.s.pos = { ...k.s.pos, turn: 2 }; }, check: logHas(/^증원: /), demo: () => [cmd('next')] },
  { id: 'rf-repl', ch: 7, title: '보충 굴림과 재건 (13.5)', where: '연합 2턴 정비 페이즈 — 죽은 연합 유닛 하나',
    todo: ["'다음 단계 ▶'로 증원 페이즈", '보충 굴림 알림을 본다', "할 일 칸 '재건' 버튼으로 죽은 유닛을 살린다"], expect: '받은 Pax/Eq로 재건, 쓰지 않은 보충 경고',
    setup: (k) => { k.step('refit'); k.s.pos = { ...k.s.pos, turn: 2 }; const u = k.take('죽은 유닛', (x) => P.inf('allied')(x) && !x.noRebuild, null as never); u.dead = true; u.hex = null; },
    check: logHas(/보충 굴림/), demo: () => [cmd('next')] },

  // ---------------- 8 선택 규칙 ----------------
  { id: 'op-recon', ch: 8, title: '21.1 정찰', where: `21.1 켬. 연합 이동 단계. ${C}에 정찰 유닛(레인저·코만도 등), 옆에 추축`,
    todo: ['정찰 유닛을 고른다', "'🔍 정찰 → 헥스'"], expect: "'총 n스텝 · 대전차' 알림, MP 1/4·1T",
    setup: (k) => { k.step('mv.move').opts('21.1').clear(C, 3); k.take('정찰', (u) => u.side === 'allied' && /Ranger|Cdo|SAS|RM\b/.test(u.name) && u.steps === 1, C, { orientation: 'move' }); k.take('적', P.inf('axis'), k.land(C, 0)); k.dump(C, 4).mark('목표', k.land(C, 0)); },
    check: logHas(/^정찰: /), demo: (_s, r) => [cmd('recon', r.ids['정찰']!, r.hex['목표']!)] },
  { id: 'op-prop', ch: 8, title: '21.2 비례 손실', where: '21.2 켬. 스텝을 잃은 다단계 사단',
    todo: ['사단 카드의 전투력을 본다'], expect: '전투력 = 인쇄값 × 남은 스텝 / 원래 스텝 (반감 대신)',
    setup: (k) => { k.step('cb.combat').opts('21.2').clear(C, 3); k.take('사단', (u) => u.side === 'allied' && u.steps >= 3 && u.kind === 'combat', C, { stepsLost: 1 } as never); } },
  { id: 'op-indep', ch: 8, title: '21.3 독립 유닛', where: '21.3 켬. 독립 유닛만 공격 / 사단과 함께 공격',
    todo: ['독립 유닛만 체크 → 공격 보급 줄 확인', '사단도 체크 → AR 유닛 확인'], expect: "독립만: '스텝당 2T, 내부 비축 불가' / 함께: AR은 사단 유닛만",
    setup: (k) => { attackSite(k); k.opts('21.3').step('cb.combat'); } },
  { id: 'op-long', ch: 8, title: '21.4 장거리 항공', where: '21.4 켬. 항속의 1/2보다 먼 목표',
    todo: ['폭격기로 먼 목표에 항공 포격'], expect: "결과에 '장거리 L1 (21.4)'",
    setup: (k) => { airSite(k); const b = k.plane('폭격기', isBomber, C, { range: 3 }); spot(k, k.ref.hex['목표']!, b.nationality); k.opts('21.4').step('mv.barrage'); }, check: logHas(/장거리/),
    demo: (_s, r) => [cmd('mission', { type: 'barrage', aircraftIds: [r.ids['폭격기']!], target: r.hex['목표']!, autoIntercept: true })] },
  { id: 'op-rebase', ch: 8, title: '21.5 기지 이동 한도', where: '21.5 켬. 전투기 둘, 레벨 1 기지로',
    todo: ['전투기 둘을 함께 기지 이동'], expect: "하나만 활성, 하나는 '비활성 — 기지 레벨마다 1 (21.5)'",
    setup: (k) => { airSite(k); const Y = k.land(k.land(C, 3), 3); k.base(Y, 'allied', 1); const f = k.plane('전투기1', (a) => a.side === 'allied' && isFighter(a), C); k.plane('전투기2', (a) => a.side === 'allied' && isFighter(a) && a.nationality === f.nationality, C); k.opts('21.5').mark('도착', Y).step('mv.move'); },
    check: logHas(/21\.5/),
    demo: (_s, r) => [cmd('mission', { type: 'transfer', aircraftIds: [r.ids['전투기1']!, r.ids['전투기2']!], target: r.hex['도착']!, autoIntercept: true })] },
  { id: 'op-tempo', ch: 8, title: '21.6 컨벤션 템포', where: "21.6 켬. 새 게임으로 시작해야 하는 규칙 — 새 게임 화면에서 켜고 시작",
    todo: ['새 게임 → 선택 규칙 21.6 켬 → 시작', '시작 기록을 본다'], expect: "'21.6 Convention Tempo: 지도 위 보급 nT → 2배…' 한 줄, 증원 페이즈 보충 굴림 두 번",
    setup: (k) => { k.step('mv.move'); } },
  { id: 'op-empty', ch: 8, title: '21.8 빈 헥스 공격', where: '21.8 켬. 연합 전투 단계, 옆 헥스가 빔',
    todo: ['빈 옆 헥스를 누른다', "'빈 헥스 공격'"], expect: '보급을 내고 굴림 없이 그 헥스로 전진',
    setup: (k) => { k.step('cb.combat').opts('21.8').clear(C, 3); k.take('공격1', P.fighter('allied'), C); k.dump(C, 8).mark('목표', k.land(C, 0)); },
    check: logHas(/빈 헥스 공격/), demo: (_s, r) => [cmd('attackEmpty', [r.ids['공격1']!], r.hex['목표']!)] },
  { id: 'op-reactart', ch: 8, title: '21.9 반응 포격', where: '21.9 켬. 추축 턴의 연합 반응 페이즈 포격 단계, 예비 아닌 포병',
    todo: ['목표 헥스를 누른다', '포병 포격'], expect: '예비가 아니어도 포격 가능',
    setup: (k) => { barrageSite(k, true); k.opts('21.9').step('re.barrage', 'allied'); }, check: logHas(/^포격 /),
    demo: (_s, r) => [cmd('artillery', [r.ids['포병']!], r.hex['목표']!)] },
  { id: 'op-shells', ch: 8, title: '21.10a 보급 캐시 — Shells', where: '21.10 켬. 포병 포격, 사령부가 포병에게 던짐, 캐시 2개',
    todo: ['목표를 누른다', "'🎯 보급 캐시' + 로 개수", '쏠 포격력을 줄여 본다 → 포격'], expect: "'보급 캐시 n개 (Shells … 21.10a)' 기록, 캐시 줄어듦",
    setup: (k) => { barrageSite(k, true); k.take('사령부', P.hq('allied'), C); k.opts('21.10'); k.s.caches = { allied: 2, axis: 1 }; k.step('cb.barrage'); },
    check: logHas(/Shells/), demo: (_s, r) => [cmd('artillery', [r.ids['포병']!], r.hex['목표']!, 'units', undefined, 1)] },
  { id: 'op-forage', ch: 8, title: '21.10b 보급 캐시 — Forage', where: '21.10 켬. 연합 보급 페이즈, 보급이 끊긴 사령부와 옆 보병',
    todo: ["할 일 칸 '🎯 Forage' 체크", "'다음 단계 ▶'"], expect: "'Forage로 일반 보급 (21.10b)' 기록, 캐시 하나 씀",
    setup: (k) => { const m = k.map; const H = [...m.hexes.keys()].filter((h) => m.isLand(h) && Number(h.split('.')[0]) <= 8 && m.neighbors(h).filter((n) => m.isLand(n)).length >= 3).sort()[0]!; k.clear(H, 3); k.s.dumps = k.s.dumps.filter((d) => !d.hex || !m.hex(d.hex) || Number(d.hex.split('.')[0]) > 20); k.take('사령부', P.hq('allied'), H); k.take('보병', P.inf('allied'), k.land(H, 0)); k.opts('21.10'); k.s.caches = { allied: 1, axis: 1 }; k.step('supply'); k.s.supplyPlan = planSupplyPhase(k.s, k.ctx, 'allied'); },
    check: logHas(/Forage로/),
    demo: (_s, r) => [cmd('toggleForage', r.ids['사령부']!), cmd('next')] },
  { id: 'op-hog', ch: 8, title: '21.11 진지 공사', where: '21.11 켬. 레벨 1 진지에 일반 보병',
    todo: ['진지를 레벨 2로 올려 본다'], expect: '공병 능력 유닛만 (21.11a) 거절 문구',
    setup: (k) => { k.step('mv.move').opts('21.11').clear(C, 3); k.take('보병', P.inf('allied'), C); k.s.hedgehogs.push({ hex: C, side: 'allied', level: 1 }); k.dump(C, 8); } },
  { id: 'op-xyz', ch: 8, title: '21.12a XYZ 수송', where: '21.12a 켬. 수송기, 기지 셋 (X·Y·Z), Y에 보급, Z 옆 추축 기지에 활성 전투기 하나',
    todo: ["수송기로 '항공 수송' → Y", "'XYZ 수송?' 창에서 Z 고름 → Y에서 실을 보급", '추축: Z(또는 Y)에서 요격 결정 창 — 요격기를 고르거나 요격 안 함'], expect: "Z에서도 방어측이 요격을 고르고, 'XYZ: … → Z에 비활성 (21.12a)' 기록",
    setup: (k) => { airSite(k); const Y = k.land(k.land(C, 3), 3), Z = k.land(k.land(Y, 3), 3); k.base(Y, 'allied', 3).base(Z, 'allied', 3).dump(Y, 4).mark('Y', Y).mark('Z', Z); k.plane('수송기', (a) => a.side === 'allied' && isTransport(a), C, { range: 20 });
      for (const a of k.s.aircraft) if (a.side === 'axis' && a.active) a.active = false; // 다른 추축기는 끄고
      const B = k.map.neighbors(Z).find((h) => k.map.isLand(h) && !k.s.airbases.some((b) => b.hex === h))!; k.base(B, 'axis', 2); k.plane('요격기', (a) => a.side === 'axis' && isFighter(a), B);
      k.opts('21.12a').step('mv.move'); },
    check: logHas(/XYZ/),
    demo: (_s, r) => [cmd('mission', { type: 'transport', aircraftIds: [r.ids['수송기']!], target: r.hex['Y']!, cargoUnitIds: [], autoIntercept: true, xyz: { z: r.hex['Z']!, cargoTokens: 1 } })] },
  { id: 'op-cloak', ch: 8, title: '21.12b 밤 수송', where: '21.12b 켬. 적 ZOC 안 아군 항구로 해상 수송',
    todo: ['해상 수송을 적 ZOC 항구로'], expect: "'밤 수송 — 해상 수송량 ×4, 21.12b' 기록",
    setup: (k) => { seaPort(k); const P2 = k.ref.hex['항구']!; k.take('적', P.inf('axis'), k.land(P2, 0)); k.opts('21.12b').step('mv.move'); }, check: logHas(/21\.12b/),
    demo: (_s, r) => [cmd('sea', [r.ids['보병']!], 0, 'box:Tunisia', r.hex['항구']!)] },
  { id: 'op-strat', ch: 8, title: '21.12c·d 전략 이동 제한', where: '21.12c·d 켬. 한 헥스에 전략 이동 모드 유닛 4 RE',
    todo: ["'다음 단계 ▶'"], expect: "이유와 함께 막힘 (21.12c: 3 RE까지)",
    setup: (k) => { k.step('mv.move').opts('21.12c', '21.12d').clear(C, 3); for (let i = 0; i < 4; i++) k.take(`전략${i}`, (u) => P.motor('allied')(u) && u.steps === 1, C, { orientation: 'move', mode: 'strat', formation: `qa${i}` } as never); } },

  // ---------------- 9 화면·조작 ----------------
  { id: 'ui-mobile', ch: 9, title: '휴대폰에서 여러 유닛 고르기', where: '휴대폰(또는 좁은 화면 + 터치). 아군 스택',
    todo: ['스택을 누른다 → 아래 펼친 칸', "카운터를 눌러 넣고 빼기, '모두'·'해제'·'✓ 완료'"], expect: "'N개 고름', 고른 카운터는 노란 테두리",
    setup: (k) => { k.step('mv.move').clear(C, 3); for (const n of ['보병1', '보병2', '보병3']) k.take(n, P.inf('allied'), C, { orientation: 'move' }); } },
  { id: 'ui-save', ch: 9, title: '저장·불러오기', where: '아무 상황',
    todo: ["메뉴 → '저장' → 칸에 저장", "메뉴 → '불러오기' → 그 칸"], expect: '같은 상황으로 돌아옴',
    setup: (k) => { k.step('mv.move'); } },
  { id: 'ui-replay', ch: 9, title: '리플레이', where: '몇 가지 행동을 한 뒤',
    todo: ['저장 → 불러오기 화면에서 리플레이'], expect: '처음부터 같은 결과로 재생',
    setup: (k) => { k.step('mv.move'); } },
  { id: 'ui-fog', ch: 9, title: '전장의 안개 (4.9)', where: "메뉴 설정 '전장의 안개' 켬",
    todo: ['적 스택을 눌러 본다', '차례를 넘긴다'], expect: '적 스택은 맨 위만, 차례가 바뀌면 화면 가림',
    setup: (k) => { k.step('mv.move'); } },
  { id: 'ui-charts', ch: 9, title: '차트 보기', where: '아무 상황',
    todo: ["위쪽 '차트' (C)"], expect: '전투표·지형표 등이 열림',
    setup: (k) => { k.step('mv.move'); } },
  { id: 'ui-options', ch: 9, title: '새 게임 화면 — 선택 규칙 고르기', where: '메뉴 → 새 게임',
    todo: ['타이틀 → 시나리오 → 선택 규칙 카드 켜고 끄기 → 플레이 방식'], expect: '네 칸, 규칙 번호 오름차순, 켠 카드 강조',
    setup: (k) => { k.step('mv.move'); } },
];

/** 해상 수송 시험장: 리카타(40.07)를 연합 항구로, 튀니지 박스에 보병 */
function seaPort(k: Kit): void {
  const H = '40.07';
  k.clear(H, 2);
  k.s.ports[H] = { owner: 'allied', hits: 0, usedT: 0 };
  k.take('보병', (u) => P.inf('allied')(u) && u.hex === 'box:Tunisia', 'box:Tunisia', { orientation: 'move' });
  k.mark('항구', H);
}

/** Floating Forces 박스의 빈 상륙정과 보병 */
function lcAndCargo(k: Kit): void {
  const FF = 'box:Floating Forces';
  const lc = k.ship('상륙정', (x) => x.side === 'allied' && x.kind === 'landingCraft' && x.hex === FF && (x.capacity ?? 0) >= 1 && !(x.cargoUnits ?? []).length && x.nationality === 'American', FF);
  k.take('보병', (u) => P.inf('allied')(u) && u.hex === FF && u.re <= 1 && u.nationality === lc.nationality, FF, { orientation: 'move' }); // 1.10b: 상륙정 국적 짐만
}

/** 옆 바다 헥스 (함선 시범 이동) */
function seaNb(k: Kit, h: string): string {
  return k.map.neighbors(h).find((n) => !k.map.isLand(n) && k.map.hex(n))!;
}

/** 바다 시험장: 함선이 움직일 수 있는 바다 헥스 (섬 남쪽 앞바다) */
function seaHex(k: Kit): string {
  const m = k.map;
  return [...m.hexes.keys()].filter((h) => !m.isLand(h) && m.neighbors(h).filter((n) => !m.isLand(n) && m.hex(n)).length >= 5).sort((a, b) => Math.abs(Number(a.split('.')[0]) - 42) - Math.abs(Number(b.split('.')[0]) - 42) || a.localeCompare(b))[0]!;
}

/** 항목의 상황 만들기 — base는 Sicily II 시나리오 상태(beginGame·자동 배치 끝난 것) */
export function buildQaItem(item: QaItem, ctx: Kit['ctx'], base: GameState): { s: GameState; ref: QaRef } {
  const k = new Kit(ctx, JSON.parse(JSON.stringify(base)) as GameState);
  item.setup(k);
  k.s.log.push(`— QA 점검: ${item.title} —`);
  k.ref.logFrom = k.s.log.length;
  return { s: k.s, ref: k.ref };
}
