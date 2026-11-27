// Sicily II 2.6b 이탈리아 해안 방어(coastal) 유닛 충성도 검사.
// 엔진 훅 onCombatDeclared로 꽂힌다: 전투 선언 뒤, 보급·기습 전.

import { logp, notify, type GameRules, type GameState, type NoticeStep } from '../../engine/game';
import { d6 } from '../../engine/rng';
import type { Unit } from '../../engine/units';
import { sicily } from './state';

/**
 * 처음 전투에 휘말린 해안 방어 유닛마다 주사위 1개, 1–4 항복(데드 파일), 5–6 정상.
 * 같은 편제의 해안 방어 유닛은 첫 검사 결과를 함께 따른다 (D). 게임당 한 번 (C).
 * ⚠ 기록 문구 '충성도 검사'는 명령 계층(commands.ts rollCheck)이 '양쪽 모두 굴림'을 가리는 데 쓴다 — 바꾸지 말 것.
 */
export function loyaltyTests(s: GameState, units: Unit[]): void {
  const book = (sicily(s).loyalty ??= {});
  const steps: NoticeStep[] = [];
  for (const u of units) {
    if (!u.coastal || u.loyalty || u.dead) continue;
    const key = u.formation ? `f:${u.formation}` : `u:${u.id}`;
    let res = book[key];
    const group = u.formation ? s.units.filter((x) => x.coastal && x.formation === u.formation && !x.dead) : [u];
    const hex = u.hex;
    if (!res) {
      const r = d6(s.rng);
      res = r >= 5 ? 'passed' : 'failed';
      book[key] = res;
      const names = group.map((x) => x.name).join(', ');
      logp(s, `충성도 검사 (2.6b) ${u.name}: 주사위 ${r} → ${res === 'passed' ? '정상 전투' : '항복'}${group.length > 1 ? ` — 편제 전체 적용: ${names}` : ''}`);
      steps.push({ hex: hex ?? undefined, unitIds: group.map((x) => x.id), place: `${u.name}${u.formation ? ` (${u.formation} 편제)` : ''}`, dice: [r], mod: '1–4 항복, 5–6 정상 (2.6b)', result: res === 'passed' ? '정상 전투' : '항복 → 데드 파일', detail: group.length > 1 ? `편제의 해안 방어 유닛 ${group.length}개 모두 같은 결과` : undefined, severity: res === 'passed' ? 0 : 3 });
    }
    for (const x of group) {
      if (res === 'passed') x.loyalty = 'passed';
      else { x.dead = true; x.hex = null; x.loyalty = 'passed'; }
    }
  }
  if (steps.length) notify(s, '이탈리아 해안 방어 유닛 충성도 검사 (2.6b)', steps.map((x) => `${x.place}: ${x.dice[0]} → ${x.result}`), 'roll', steps);
}

/** 엔진 훅: 검사할 해안 방어 유닛이 있으면 검사하고, 없어진 이유를 알린다 (2.6b A·B는 엔진이 처리) */
export const onCombatDeclared: NonNullable<GameRules['onCombatDeclared']> = (s, { attackers, defenders }) => {
  const all = [...attackers, ...defenders];
  if (!all.some((u) => u.coastal && !u.loyalty)) return null;
  loyaltyTests(s, all);
  return { why: '항복', rule: '2.6b' };
};
