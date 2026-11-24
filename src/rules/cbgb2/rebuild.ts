// Case Blue + GBII 1.2d 공용 재건표 (VASSAL 모듈 CB Rebuild Table.jpg). 순수 표 — 상태를 모른다.

import type { UnitDef } from '../../engine/units';

export interface CbRebuild { eq: number; pax: number; /** 재건 불가 ('No Rebuild') 또는 풀로 돌아감 ('Return to Pool') */ none?: 'no' | 'pool'; /** 'rebuilds two': 보충 1로 둘을 재건 */ two?: boolean }
const RB = (eq: number, pax: number, extra: Partial<CbRebuild> = {}): CbRebuild => ({ eq, pax, ...extra });

/**
 * 유닛 이름·종류 → 재건 비용 (다단계 유닛은 스텝당). 표는 병과 이름으로 돼 있어 카운터 이름의 낱말로 찾는다.
 * 표 각주: 산악·차량화 변형은 기본 병과와 같다. 이름으로 못 찾으면 크기로 (대대·중대 Pax 1, 그 밖 Pax 2 — 보병 줄과 같음)
 */
export function cbRebuild(u: Pick<UnitDef, 'name' | 'kind' | 'nationality' | 'combatClass' | 'faces'>): CbRebuild {
  const n = u.name;
  const has = (re: RegExp) => re.test(n);
  const bn = has(/\b(Bn|Abt)\b/), co = has(/\bCo\b/), rgt = has(/\bRgt\b/), bde = has(/\bBde\b/), div = has(/\b(Div|RD|ID)\b/);
  // 재건 불가 / 풀로
  if (has(/Aerosan|Train\b|Oil Exploitation|Stalin|Funklenk|\bFkl\b|\bFlm\b|Commando|Brandenburg|T-34|\bRR\b.*Arty|Rail Arty|\bBdr Rgt\b/)) return RB(0, 0, { none: 'no' });
  if (has(/\bAG\b/) && co) return RB(0, 0, { none: 'no' });
  if (u.nationality === 'German' && has(/\bAufk\b/) && bn) return RB(0, 0, { none: 'no' });
  if (has(/\bAlert\b|\bAlarm\b|\bIrreg|Partisan/) || (has(/\bSki\b/) && bn)) return RB(0, 0, { none: 'pool' });
  if (u.kind === 'hq') return RB(1, 1);
  if (has(/KG Nehring/)) return RB(0, 1); // 표의 'Nehring Inf KG 1x Pax'
  if (u.kind === 'artillery' || has(/\bArty\b|Werfer|Katy|Mortar/)) {
    if (has(/Bty|Battery/)) return RB(1, 0, { two: true });
    return RB(rgt || bde || has(/\bGrp\b/) ? 2 : 1, 0);
  }
  if (has(/Pontoon/)) return RB(1, 0);
  if (has(/\bFlak\b/)) return RB(1, 0, co ? { two: true } : {});
  if (has(/\b(PJ|AT|AG|Arm Car|Arm Rec|Arm Recon)\b/)) return RB(1, 0);
  if (has(/\b(Tk|Tank|Pz|Tiger)\b/) && !has(/\bPz Gren|\bPG\b/)) {
    if (div) return RB(1, 0);
    if (co) return RB(1, 0, { two: true });
    if (bde) return RB(u.nationality === 'Soviet' ? 1 : 2, 0);
    return RB(1, 0);
  }
  if (has(/\bPG\b/) && rgt) return RB(1, 1);
  if (has(/\bMech\b/) && bde) return RB(1, 1);
  if (has(/\b(MC|Krd)\b/)) return bn ? (u.faces.move.mobility === 'track' ? RB(1, 0) : RB(0, 1)) : RB(0, 2);
  if (has(/\b(Abn|Para)\b/)) return RB(0, bn ? 2 : 3);
  if (has(/\b(Pio|Pioneer|Eng|Sapper)\b/)) return RB(0, 2);
  if (has(/\b(Ost|Pol|Police|Territorial)\b/) && bn) return RB(0, 1, { two: true });
  if (has(/\bSec\b/)) return RB(0, 1, bn ? { two: true } : {});
  if (has(/\b(Pol|Police)\b/)) return RB(0, 1);
  if (has(/\b(MG|Schnell|Koruck|UR|RR|Ski|Militia)\b/)) return RB(0, 1);
  if (has(/\b(Lw|LW)\b/)) return RB(0, 1);
  if (has(/Naval/)) return RB(0, 2);
  if (has(/\b(Jager|Jg)\b/)) return RB(0, bn ? 1 : 2);
  if (has(/\bCav\b/)) return RB(0, bn ? 1 : 2);
  // 보병과 그 변형(산악·차량화·자전거·흑셔츠 등): 대대 1, 연대·여단·사단 스텝 2
  return RB(0, bn || co ? 1 : 2);
}
