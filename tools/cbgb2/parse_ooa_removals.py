"""parse_ooa_removals.py <추축 도착표 텍스트> <소련 도착표 텍스트> [--write]

도착표(Order of Arrival)의 'Remove'·'Disband'·'Transfer'·'Exchange' 항목을 날짜와 함께 뽑는다 (1.4c).
'—At any … HQ/Airbase …:'(놓을 곳을 따로 정한 증원)는 kind 'place'로, 조건 글을 다섯째 칸에. '—Optional…:'(선택 증원)는 kind 'optional'.
비상 증원 풀(1.14): '(If not already released|Release) from Emergency Reinforcements…:' = kind 'emRelease'(풀에서 방출), 'Add to|Available as Emergency Reinforcements…:' = kind 'emAdd'(풀에 추가). 꼬리표가 두 줄에 걸치기도 한다.
'Exchange'는 '—Exchange:'로 시작하는 것만 (추축의 유닛 바꾸기) — 소련의 'Guards Exchange' 등은 따로 다룬다 (guardsExchange.ts).
이 항목들은 VASSAL 시나리오 파일에 없어 게임이 알려 주지 못했다 — 증원 페이즈의 알림으로 쓴다.
--write: src/rules/cbgb2/ooaData.ts를 쓴다. 도착표 텍스트는 저작물이라 저장소에 두지 않는다 (PDF에서 뽑은 텍스트 경로를 준다).
"""
import json
import re
import sys

MONTHS = {m: i + 1 for i, m in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])}
MONTH = re.compile(r'^\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(19\d\d)')
DAY = re.compile(r'^\s*(\d{1,2})\s*—')
SET = r'(GBII|EatG|CB|Case Blue)'
HEAD = re.compile(rf'^\s*(?:(?:{SET}|Any)?\s*[—:-]+\s*)?(Remove|Disband)[^:]*:\s*(.*)')
EXCH = re.compile(rf'^\s*{SET}\s*[—-]+\s*Exchange\s*:\s*(.*)')
PLACE = re.compile(rf'^\s*{SET}\s*[—-]+\s*((?:At|In) [^:]*?(?:HQ|Airbase)[^:]*?)\s*:\s*(.*)', re.I)
OPT = re.compile(rf'^\s*{SET}\s*[—-]+\s*Optional[^:]*:\s*(.*)')
EMERG = re.compile(rf'^\s*(?:{SET}\s*[—-]+\s*)?(If not already released from|Release from|Add to|Available as) Emergency\b(.*)')
TRANS = re.compile(rf'^\s*Transfer\s+(?:from\s+)?{SET}\s+to\s+{SET}\s*:?\s*(.*)', re.I)
# 다음 항목의 시작 (이어지는 줄이 아닌 것)
STOP = re.compile(rf'^\s*({SET}\b\s*[—:-]|{SET}\s*$|Transfer|Remove|\d{{1,2}}\s*—|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+19|The Gamers|Page|Multi-Man|GBII & Case Blue|Historical Main Effort|=====)')
norm = lambda s: {'Case Blue': 'CB'}.get(s, s) if s else ''


def parse(path, side):
    src = open(path, encoding='utf-8').read().split('\n')
    out, y, m, d = [], None, None, 1
    i = 0
    while i < len(src):
        ln = src[i]
        mm = MONTH.match(ln)
        if mm:
            y, m, d = int(mm.group(2)), MONTHS[mm.group(1)], 1
            i += 1
            continue
        dm = DAY.match(ln)
        if dm:
            d = int(dm.group(1))
            ln = ln[dm.end():]
        em = EMERG.match(ln)
        if y and em:
            # 꼬리표가 ':'로 끝날 때까지 줄을 잇는다 ('Reinforce -' / 'ments: …')
            label, j = ln, i + 1
            while ':' not in label and j < len(src) and src[j].strip() and not DAY.match(src[j]):
                label += ' ' + src[j].strip()
                j += 1
            if ':' in label:
                text = label.split(':', 1)[1].strip()
                while j < len(src) and src[j].strip() and not STOP.match(src[j]) and not HEAD.match(src[j]) and not EXCH.match(src[j]) and not PLACE.match(src[j]) and not OPT.match(src[j]) and not EMERG.match(src[j]):
                    text += ' ' + src[j].strip()
                    j += 1
                text = re.sub(r'\s+', ' ', re.sub(r'-\s+(?=\d)', '-', text)).strip()
                kind = 'emRelease' if em.group(2) in ('If not already released from', 'Release from') else 'emAdd'
                out.append([side, y * 10000 + m * 100 + d, kind, norm(em.group(1)), '', text])
                i = j
                continue
        h, t, x, pl, op = HEAD.match(ln), TRANS.match(ln), EXCH.match(ln), PLACE.match(ln), OPT.match(ln)
        if y and (h or t or x or pl or op):
            text = (h.group(3) if h else t.group(3) if t else x.group(2) if x else pl.group(3) if pl else op.group(2)).strip()
            j = i + 1
            while j < len(src) and src[j].strip() and not STOP.match(src[j]) and not HEAD.match(src[j]) and not EXCH.match(src[j]) and not PLACE.match(src[j]) and not OPT.match(src[j]) and not EMERG.match(src[j]):
                text += ' ' + src[j].strip()
                j += 1
            text = re.sub(r'\s+', ' ', re.sub(r'-\s+(?=\d)', '-', text)).strip()
            day = y * 10000 + m * 100 + d
            if pl:
                out.append([side, day, 'place', norm(pl.group(1)), re.sub(r'\s+', ' ', pl.group(2)).strip(), text])
            elif op:
                out.append([side, day, 'optional', norm(op.group(1)), '', text])
            elif x:
                out.append([side, day, 'exchange', norm(x.group(1)), '', text.replace('beeomes', 'becomes')])
            elif h:
                out.append([side, day, 'disband' if h.group(2) == 'Disband' else 'remove', norm(h.group(1)), '', text])
            else:
                out.append([side, day, 'transfer', norm(t.group(1)), norm(t.group(2)), text])
            i = j
            continue
        i += 1
    return out


rows = parse(sys.argv[1], 'axis') + parse(sys.argv[2], 'allied')
rows.sort(key=lambda r: (r[1], r[0]))
from collections import Counter
print(len(rows), Counter((r[0], r[2]) for r in rows))
print('세트 없는 제거:', sum(1 for r in rows if r[2] != 'transfer' and not r[3]))
for r in rows[:6] + rows[-4:]:
    print(' ', r)
if '--write' in sys.argv:
    body = ',\n  '.join(json.dumps(r, ensure_ascii=False) for r in rows)
    out = ("// 자동 생성: tools/cbgb2/parse_ooa_removals.py — 도착표의 Remove·Disband·Transfer·Exchange·At(놓을 곳 지정)·Optional 항목 (1.4c).\n"
           "// [진영, yyyymmdd, 종류, 지도 세트(Transfer는 떠나는 세트), Transfer의 가는 세트(place는 놓는 조건), 도착표의 글]. 손으로 고치지 말 것.\n"
           "export type OoaNote = [side: 'axis' | 'allied', day: number, kind: 'remove' | 'disband' | 'transfer' | 'exchange' | 'place' | 'optional' | 'emRelease' | 'emAdd', set: string, to: string, text: string];\n"
           f"export const OOA_NOTES: readonly OoaNote[] = [\n  {body},\n];\n")
    open('src/rules/cbgb2/ooaData.ts', 'w', encoding='utf-8', newline='\n').write(out)
    print('wrote src/rules/cbgb2/ooaData.ts')
