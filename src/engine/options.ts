// 선택 규칙 (OCS 21장 공용 선택 규칙, 타이틀의 선택 규칙): 게임 시작 때 고른 것을 GameState.optionals에 남기고 엔진이 판마다 읽는다.
// 옛 저장(optionals 없음)은 각 규칙의 기본값 — 이 틀을 넣기 전과 같은 동작.
import type { GameRules, GameState } from './game';
import type { Side } from './units';

/** 엔진이 켜고 끄는 기능 (GameRules의 같은 이름 플래그·훅을 이 선택 규칙이 켤 때만 씀) */
export type OptFeature = 'gsLimit' | 'facilityOnlyAircraft' | 'slowRefit' | 'revisedRebuilds';

export interface OptionalRule {
  /** 규칙 번호 (예: '21.7', '1.9a') — 저장에 남는 값 */
  id: string;
  /** 새 게임 화면의 한 줄 설명 */
  text: string;
  /** 'core' = OCS 21장 공용 선택 규칙, 'title' = 타이틀 규칙서의 선택 규칙·변형 */
  group: 'core' | 'title';
  /** 고르지 않았을 때(옛 저장 포함) 켜져 있는지 — 타이틀 규칙서가 기본으로 쓰는 것은 true */
  default: boolean;
  /** 엔진의 어느 기능을 켜는지 (없으면 시나리오 생성 때만 쓰는 변형) */
  feature?: OptFeature;
  /** 이 시나리오에서만 (없으면 모두) */
  scenarios?: string[];
}

/** OCS 21장 공용 선택 규칙 중 엔진에 넣은 것 — 모든 타이틀의 새 게임 화면에 (기본 꺼짐). 타이틀이 같은 id를 optionalRules에 두면 그쪽이 우선 */
export const CORE_OPTIONALS: OptionalRule[] = [
  { id: '21.12a', group: 'core', default: false, text: '21.12a XYZ Transport Missions — 항공 수송이 X에서 싣고 Y에 내린 뒤, Y에서 다시 실어 Z 기지에 내리고 비활성. 거리는 두 구간 중 긴 쪽, Z에서 싣거나 내리면 Z도 요격·대공 대상 (방어측이 요격기를 고름)' },
  { id: '21.12b', group: 'core', default: false, text: '21.12b Cloak of Night — 적 ZOC 안 항구도 해상 수송은 지금 용량까지 오갈 수 있음 (19.0a의 폐쇄 대신). 그 항구를 오가는 해상 수송은 해상 수송량을 4배로 씀' },
  { id: '21.12c', group: 'core', default: false, text: '21.12c Strat Column Spacing — 이동 단계를 끝낼 때 한 헥스의 전략 이동 모드 유닛은 3 RE까지 (다단계 유닛 하나·편제 하나면 예외)' },
  { id: '21.12d', group: 'core', default: false, text: '21.12d Strat Direct Draw — 전략 이동 모드 유닛은 보급원에서 직접 보급(12.3a)이 닿는 헥스에서 이동을 끝냄 (사령부 보급 안 됨)' },
  { id: '21.12e', group: 'core', default: false, text: '21.12e Air Transport DRMs — 공수 강하 성공 굴림에 헥스의 아주 막힌 지형 −1, 극히 막힌 지형 −2' },
  { id: '21.10', group: 'core', default: false, text: '21.10 Supply Caches — 진영마다 보급 캐시 마커를 타이틀이 정한 수로 갖고 시작, 도착은 증원 페이즈마다 1d6 ≤ 그 수면 하나 더 — 또는 타이틀 규칙대로 (예: Sicily II 에라타 — 0개로 시작, 정해진 턴에 굴림 없이 도착). Shells(a): 아군 사령부가 보급을 던질 수 있는 포병 포격에 마커 하나당 2T를 대신 냄. Forage(b): 보급 페이즈에 일반 보급이 끊긴 첫 턴의 사령부가 마커 하나로 던지기 범위 안 전투 유닛을 일반 보급. Shells를 쓰면 포병이 포격력 일부만 쏠 수도 있음' },
  { id: '21.11', group: 'core', default: false, text: '21.11 Construction — 진지를 레벨 2 이상으로 올리는 것은 공병 능력 유닛만 (a), 용량이 1 SP 아래로 줄어든 항구의 수리 비용 = 지금 용량 (b), 노획한 진지는 한 레벨 낮아짐 (c)' },
  { id: '21.9', group: 'core', default: false, text: '21.9 Reactive Artillery — 전투·이동 모드 포병(진지 안 포함)은 예비로 두지 않아도 자기 반응 페이즈에 포격 (움직이지는 못함)' },
  { id: '21.5', group: 'core', default: false, text: '21.5 Re-Basing Limits — 한 기지에 턴마다 기지 레벨당 1기만 활성으로 들어옴: 기지 이동에서 활성을 유지하는 전투기(14.11)와 활성으로 도착하는 항공 증원. 넘친 것은 비활성. 공중 활주로 = 레벨 1' },
  { id: '21.6', group: 'core', default: false, text: '21.6 Convention Tempo — 빠른 판: 시작 때 지도 위 SP 2배(편제 트럭에 실린 것 제외)·수송 포인트 2배, 철도 수송량 2배, 증원 보급·해상 수송량 1.5배, 증원 페이즈마다 보충 표 두 번 굴림' },
  { id: '21.8', group: 'core', default: false, text: '21.8 Attacking Empties — 전투 단계에 적이 없는 인접 헥스도 공격: 공격 보급을 평소대로 내고 굴림 없이 그 헥스로 전진 (돌파 없음). 그 턴에 공수 강하한 유닛은 보급 없이' },
  { id: '21.4', group: 'core', default: false, text: '21.4 Long Range Air — 항속의 1/2보다 멀리 날아간 항공기는 공중전 등급 −1, 그런 기체가 낀 포격은 열 왼쪽 1, 그만큼 기지 이동한 전투기는 비활성' },
  { id: '21.3', group: 'core', default: false, text: '21.3 Independents — 사단 유닛 없이 독립 유닛만 공격하면 공격 보급 스텝당 2T, 내부 비축 불가. 사단·독립 유닛이 함께 공격하면 AR은 사단 유닛으로 (방어는 해당 없음). 사단 유닛 = 편제 소속이거나 다단계 유닛' },
  { id: '21.1', group: 'core', default: false, text: '21.1 Recon — 움직이는 페이즈에 정찰 유닛(연대 이하 정찰·오토바이·장갑차·기병·코만도)이 인쇄 MA의 1/4과 보급 1T를 써서 인접 적 헥스의 총 스텝 수와 대전차(중·경)를 알아냄. 정찰 유닛은 이름으로 판별' },
  { id: '21.2', group: 'core', default: false, text: '21.2 Proportional Loss — 스텝을 잃은 여러 스텝 유닛은 9.11d의 반감 대신 전투력 × 남은 스텝 / 원래 스텝 (반올림, 공격·방어 모두)' },
];

/** 이 판에서 선택 규칙 id가 켜져 있는지 */
export function optionOn(s: { optionals?: string[] }, rules: GameRules, id: string): boolean {
  if (s.optionals) return s.optionals.includes(id);
  return (rules.optionalRules?.find((r) => r.id === id) ?? CORE_OPTIONALS.find((r) => r.id === id))?.default ?? false;
}

/** 기본이 꺼진 공용 선택 규칙이 켜져 있는지 (규칙 정의 없이 상태만으로 — 전투 계산처럼 rules를 넘기지 않는 곳) */
export function coreOn(s: { optionals?: string[] }, id: string): boolean {
  return !!s.optionals?.includes(id);
}

/** 기능이 이 판에서 켜져 있는지: 그 기능을 맡는 선택 규칙이 없으면 타이틀 설정 그대로(켜짐) */
export function featureOn(s: { optionals?: string[] }, rules: GameRules, f: OptFeature): boolean {
  const r = rules.optionalRules?.find((x) => x.feature === f);
  return !r || optionOn(s, rules, r.id);
}

/** 21.6b·c Convention Tempo: 철도 수송량 2배 (SP) */
export function railCapOf(ctx: { rules: GameRules }, s: GameState, side: Side): number {
  const c = ctx.rules.railCap(s, side);
  return coreOn(s, '21.6') ? c * 2 : c;
}
/** 21.6c Convention Tempo: 해상 수송량 1.5배 (SP) */
export function seaCapOf(ctx: { rules: GameRules }, s: GameState, side: Side): number {
  const c = ctx.rules.seaCap(s, side);
  return coreOn(s, '21.6') ? c * 1.5 : c;
}
