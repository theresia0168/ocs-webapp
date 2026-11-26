// Case Blue + GBII 3.5b Guards Corps Exchanges — 근위 군단 교환.
//   도착표의 'Guards Corps Exchange'(기병·전차·기계화 군단)는 새 근위 유닛과 빼는 유닛을 함께 적는다.
//   빼는 유닛이 있는 자리(지도 위든 데드 파일이든)에 새 근위 유닛을 그대로 놓는다 — 내부 비축·보급 끊김·DG 표시는 물려받는다.
//   새 편제의 카운터가 더 많으면 남는 것은 정상 교환된 것 어느 하나와 같이 쌓는다. 빼는 군단은 게임에서 제거 (재건 불가).
// 전에는 새 근위 군단이 보통 증원으로 들어오고 옛 군단도 그대로 남았다.
// 소련 증원 페이즈 시작에 자동으로 한다 (고를 것이 없는 규칙) — 새 유닛의 도착 턴은 시나리오 파일의 값.
// 가정: 새 유닛과 옛 유닛은 지도 위의 것부터 차례로 짝짓는다. 옛 유닛이 지도에 하나도 없고 데드 파일에만 있으면 새 유닛도 데드 파일로
//   (재건 가능). 옛 유닛이 이 판에 아예 없으면 새 유닛은 보통 증원으로 들어온다.
//   모스크바 함락 중(4.7c)에는 교환을 하지 않는다 — 그 턴의 새 유닛은 보통 증원 규칙을 따른다 (AR 4는 도착하지 않음).

import type { GameState } from '../../engine/game';
import { logp } from '../../engine/game';
import type { Side, Unit } from '../../engine/units';
import { moscowFallen } from './control';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

interface CorpsExchange { name: string; units: string[]; old: RegExp }
const corps = (prefix: string, ids: string[]): string[] => ids.map((x) => `Sv ${prefix} ${x}`);
/** 도착표의 근위 군단 교환 (새 유닛의 카운터 이름, 빼는 유닛의 이름 꼴) */
export const GUARDS_CORPS: readonly CorpsExchange[] = [
  { name: '2 근위 기병 군단 (20 기병 사단)', units: corps('2.GdCav', ['20 Cav Div']), old: /^Sv 20 Mtn Cav Div$/ },
  { name: '3 근위 기병 군단', units: corps('3.GdCav', ['5 Gd Cav Div', '6 Gd Cav Div', '32 Cav Div']), old: /^Sv 5\.Cav |^Sv 32 Cav Div$/ },
  { name: '1 근위 전차 군단', units: corps('1.GdTk', ['15 Gd Tk Bde', '16 Gd Tk Bde', '17 Gd Tk Bde', '1 Gd Mot Inf Bde']), old: /^Sv 26\.Tk / },
  { name: '3 근위 기계화 군단', units: corps('3.GdM', ['7 Gd Mech Bde', '8 Gd Mech Bde', '9 Gd Mech Bde', '41 Gd Tk Bn', '42 Gd Tk Bn']), old: /^Sv 4\.M / },
  { name: '2 근위 전차 군단', units: corps('2.GdTk', ['4 Gd Tk Bde', '25 Gd Tk Bde', '26 Gd Tk Bde', '4 Gd Mot Inf Bde']), old: /^Sv 24\.Tk / },
  { name: '3 근위 전차 군단', units: corps('3.GdTk', ['3 Gd Tk Bde', '18 Gd Tk Bde', '19 Gd Tk Bde', '2 Gd Mot Inf Bde']), old: /^Sv 7\.Tk / },
  { name: '4 근위 전차 군단', units: corps('4.GdTk', ['12 Gd Tk Bde', '13 Gd Tk Bde', '14 Gd Tk Bde', '3 Gd Mot Inf Bde']), old: /^Sv 17\.Tk / },
  { name: '4 근위 기계화 군단', units: corps('4.GdM', ['13 Gd Mech Bde', '14 Gd Mech Bde', '15 Gd Mech Bde', '41 Tk Bn']), old: /^Sv 13\.M / },
  { name: '5 근위 기계화 군단', units: corps('5.GdM', ['10 Gd Mech Bde', '11 Gd Mech Bde', '12 Gd Mech Bde', '52 Gd Tk Bn', '53 Gd Tk Bn']), old: /^Sv 6\.M / },
  { name: '5 근위 전차 군단', units: corps('5.GdTk', ['20 Gd Tk Bde', '21 Gd Tk Bde', '22 Gd Tk Bde', '6 Gd Mot Inf Bde']), old: /^Sv 4\.Tk / },
];

const onMapNow = (u: Unit): boolean => !u.dead && !!u.hex && u.arrivesTurn === undefined;

/** 증원 페이즈 시작: 이번 턴까지 올 근위 군단을 옛 군단의 자리에 놓는다 */
function exchange(s: GameState, side: Side): string[] {
  if (side !== 'allied') return [];
  const out: string[] = [];
  for (const [i, x] of GUARDS_CORPS.entries()) {
    if (cbPeek(s)?.corpsExchanged?.includes(i)) continue;
    const fresh = s.units.filter((u) => u.side === 'allied' && u.arrivesTurn !== undefined && u.arrivesTurn <= s.pos.turn && x.units.includes(u.name));
    if (!fresh.length) continue;
    if (moscowFallen(s)) { out.push(`3.5b ${x.name}: 모스크바 함락 중이라 근위 군단 교환을 하지 않음 (4.7c) — 보통 증원으로`); (cbMarkers(s).corpsExchanged ??= []).push(i); continue; }
    (cbMarkers(s).corpsExchanged ??= []).push(i);
    const old = s.units.filter((u) => u.side === 'allied' && x.old.test(u.name) && !x.units.includes(u.name)).sort((a, b) => Number(onMapNow(b)) - Number(onMapNow(a)));
    if (!old.length) { out.push(`3.5b ${x.name}: 빼는 군단이 이 판에 없어 보통 증원으로 들어옴`); continue; }
    let stackHex: string | null = null;
    const placed: string[] = [];
    fresh.forEach((g, k) => {
      const o = old[k];
      g.arrivesTurn = undefined;
      if (o && onMapNow(o)) {
        g.dead = false; g.hex = o.hex; g.phaseStartHex = o.hex!; g.orientation = o.orientation; g.mode = o.mode; g.internal = o.internal; g.outOfSupply = o.outOfSupply;
        stackHex ??= o.hex;
        placed.push(`${g.name.replace(/^Sv /, '')} @${o.hex}`);
      } else if (!o && stackHex) { g.dead = false; g.hex = stackHex; g.phaseStartHex = stackHex; placed.push(`${g.name.replace(/^Sv /, '')} @${stackHex}`); }
      else { g.dead = true; g.hex = null; placed.push(`${g.name.replace(/^Sv /, '')} (데드 파일)`); }
    });
    for (const o of old) { o.dead = true; o.hex = null; o.arrivesTurn = undefined; o.noRebuild = true; }
    const line = `3.5b ${x.name} 교환: ${placed.join(', ')} — 옛 군단 ${old.length}개 유닛은 게임에서 제거`;
    logp(s, line);
    out.push(line);
  }
  return out;
}

export const guardsCorpsFeature: CbFeature = { name: '3.5b 근위 군단 교환', beforeArrivals: exchange };
