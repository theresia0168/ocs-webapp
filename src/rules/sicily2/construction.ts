// Sicily II 1.3 공사 제한과 3.4a 기뢰 구역.
// 엔진 훅으로 꽂힌다: buildLimit(진지·새 항공 기지), shipForbiddenHex(함선 이동).

import type { GameRules, GameState } from '../../engine/game';
import { sicilyPeek } from './state';

/** 1.3: 연합이 새로 지을 수 있는 항공 기지 수 */
export const ALLIED_NEW_AIRBASES = 4;

/** 시나리오 시작 때 없던 연합 항공 기지 (비행장에서 올린 것 포함, 노획한 기지는 시작 때 있던 헥스라 빠짐) */
export function newAlliedAirbases(s: GameState): string[] {
  const list = sicilyPeek(s).startAirbases;
  if (!list) return []; // 옛 저장: 시작 때 기지를 모르므로 세지 않음
  const start = new Set(list);
  return s.airbases.filter((b) => b.side === 'allied' && !b.strip && !start.has(b.hex)).map((b) => b.hex);
}

/**
 * 1.3 공사 제한: 연합은 새 항공 기지를 4개까지, 추축은 하나도 못 짓는다. 기존 기지 개량은 양쪽 모두 가능.
 * 양쪽 모두 진지(hedgehog)를 지을 수 없다. 그 밖의 공병 기능(13.8)은 보통대로.
 * ⚠ 해석: 비행장(Air Strip)은 이 게임에서 불허(airStripsAllowed: false)라 따로 세지 않음
 */
export const buildLimit: NonNullable<GameRules['buildLimit']> = (s, side, kind) => {
  if (kind === 'hedgehog') return '이 게임은 양쪽 모두 진지를 지을 수 없음 (Sicily II 1.3)';
  if (kind !== 'newAirbase') return null;
  if (side === 'axis') return '추축은 새 항공 기지를 지을 수 없음 — 기존 기지 개량만 (Sicily II 1.3)';
  const n = newAlliedAirbases(s).length;
  return n >= ALLIED_NEW_AIRBASES ? `연합은 새 항공 기지를 ${ALLIED_NEW_AIRBASES}개까지 (이미 ${n}개, Sicily II 1.3)` : null;
};

/** 3.4a: 지도에 인쇄된 기뢰 구역(Sea Mine) 헥스에는 함선이 들어갈 수 없다 */
export const shipForbiddenHex: NonNullable<GameRules['shipForbiddenHex']> = (hex, map) => !!map.hex(hex)?.features.seaMines;

/**
 * 시나리오 6: 7월 10일 연합 항모·순양함·구축함은 NRP 두 곳만 쓴다 (영연방 지원 하나, 미군 하나). 상륙정은 모든 NRP.
 * ⚠ 해석: 그 턴에 연합 전투 함선이 머무는 NRP 헥스가 두 곳을 넘게 되는 이동을 막는다 (지나가는 것은 막지 않음)
 */
export const shipMoveLimit: NonNullable<GameRules['shipMoveLimit']> = (s, ship, to, map) => {
  const lim = (s.scenario as { warshipNrpLimit?: { turn: number; max: number } } | undefined)?.warshipNrpLimit;
  if (!lim || s.pos.turn !== lim.turn || ship.side !== 'allied' || ship.kind === 'landingCraft' || !map.hex(to)?.features.nrp) return null;
  const used = new Set(s.ships.filter((x) => x.id !== ship.id && x.side === 'allied' && x.kind !== 'landingCraft' && !x.dead && x.hex && map.hex(x.hex)?.features.nrp).map((x) => x.hex!));
  used.add(to);
  return used.size > lim.max ? `7월 10일 연합 항모·순양함·구축함은 NRP ${lim.max}곳만 (시나리오 6 특별 규칙 — 지금 ${[...used].filter((h) => h !== to).join(', ')})` : null;
};

/** 3.4b 항모: 항모 이름의 약자(CV-F = Formidable, CV-I = Indomitable)가 적힌 항공 유닛만 그 항모에 탑재 */
export const carrierAllows: NonNullable<GameRules['carrierAllows']> = (ship, a) => {
  const m = /CV-([A-Z])/.exec(a.name);
  return !!m && ship.name.startsWith(m[1]!);
};

/** 3.4b: 손상된 항모는 정비 0 (OCS 18.2b의 '손상 2기' 대신). 멀쩡하면 엔진 기본(탑재기 전부) */
export const carrierRefitLimit: NonNullable<GameRules['carrierRefitLimit']> = (ship) => (ship.damaged ? 0 : Infinity);
