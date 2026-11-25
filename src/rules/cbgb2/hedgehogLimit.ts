// Case Blue + GBII 3.5k Hedgehog Limits.
//   소련은 EatG·Case Blue 지도에서 레벨 1·2 진지만 지을 수 있다 — 독일이 돈 강 북쪽(EatG C7.26–C46.07 사이)에 발을 디딜 때까지.
//   독일이 그 구간에서 강을 건넌 뒤로는 레벨 3·4도 지을 수 있다. 예외: 세바스토폴(F17.04)에서 5헥스 안은 언제나 모든 레벨.
//   GBII 지도와 독일에는 제한이 없다.
// '돈 강을 건넜는가'는 지도 데이터로 가릴 수 없어 플레이어가 확인한다: 소련이 레벨 2 진지 헥스에서 버튼으로 표시하거나,
// 1.13b 보충표 두 번째 굴림(같은 조건)을 하면 repls.ts가 같은 표시(state의 donCrossed)를 켠다. 한 번 켜지면 끝까지.

import type { GameRules } from '../../engine/game';
import { hedgehogAt, logp, RuleError } from '../../engine/game';
import type { HexId } from '../../engine/hexgrid';
import { hexDistance } from '../../engine/hexgrid';
import { phasingSide } from '../../engine/sequence';
import { SEVASTOPOL } from './places';
import { cbMarkers, cbPeek } from './state';
import type { CbFeature } from './feature';

export const SEVASTOPOL_HOG_RANGE = 5;
const limited = (hex: HexId): boolean => (hex.startsWith('EatG ') || hex.startsWith('CB ')) && hexDistance(SEVASTOPOL[0]!, hex) > SEVASTOPOL_HOG_RANGE;

/** 진지 공사를 막는 이유 (없으면 null) — 엔진의 buildLimit 훅에 꽂는다 */
export const hedgehogLimit: NonNullable<GameRules['buildLimit']> = (s, side, kind, hex) => {
  if (kind !== 'hedgehog' || side !== 'allied' || cbPeek(s)?.donCrossed || !limited(hex)) return null;
  const level = hedgehogAt(s, hex)?.level ?? 0;
  return level >= 2 ? '소련은 EatG·Case Blue 지도에서 레벨 2 진지까지만 — 독일이 돈 강 북쪽(EatG C7.26–C46.07)으로 건넌 뒤에야 레벨 3·4 (3.5k). 세바스토폴에서 5헥스 안은 예외' : null;
};

export const hedgehogLimitFeature: CbFeature = {
  name: '3.5k 소련 진지 레벨 제한',
  hexActions(s, _map, hex) {
    if (phasingSide(s.pos) !== 'allied' || cbPeek(s)?.donCrossed || !limited(hex)) return [];
    const hog = hedgehogAt(s, hex);
    if (!hog || hog.side !== 'allied' || hog.level < 2) return [];
    return [{ id: 'don-crossed', label: '독일이 돈 강을 건넘 — 레벨 3·4 진지 허용 (3.5k)', title: '독일 유닛이 돈 강 북쪽, EatG C7.26과 C46.07 사이(양 끝 포함)에 발을 디뎠으면 누르세요. 한 번 켜면 끝까지 유지되고, 그 뒤로 소련은 EatG·Case Blue 지도에서도 레벨 3·4 진지를 지을 수 있음' }];
  },
  actions: {
    'don-crossed'(s) {
      if (phasingSide(s.pos) !== 'allied') throw new RuleError('소련 차례에만 표시 (3.5k)');
      if (cbPeek(s)?.donCrossed) throw new RuleError('이미 표시했음 (3.5k)');
      cbMarkers(s).donCrossed = true;
      logp(s, '3.5k: 독일이 돈 강 북쪽(EatG C7.26–C46.07)으로 건넘 — 소련은 이제 EatG·Case Blue 지도에서도 레벨 3·4 진지를 지을 수 있음');
    },
  },
};
