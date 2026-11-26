"""parse_guards_exchange.py <소련 도착표 텍스트> [--write]

소련 도착표(CB-Russian-OOA)의 'Guards Exchange:' 항목(3.5a)에서 근위 유닛을 뽑아 counters.json의 카운터 이름과 맞춘다.
'Guards Corps Exchange'(3.5b)와 'Guards Air Unit Exchange'(3.4e)는 건너뛴다.
--write: src/rules/cbgb2/guardsExchangeData.ts를 쓴다 (이름 목록). 못 맞춘 항목은 화면에 낸다.
도착표 텍스트는 저작물이라 저장소에 두지 않는다 — PDF에서 뽑은 텍스트 경로를 인자로 준다.
"""
import json
import re
import sys

src = open(sys.argv[1], encoding='utf-8').read().split('\n')
counters = {c['name'] for c in json.load(open('data/cbgb2/counters.json', encoding='utf-8'))['units'] if c['side'] == 'allied'}

# 항목 끝: 다음 지도 세트 머리(GBII:, EatG—Remove …), 날짜 줄(22—), 쪽 머리
END = re.compile(r'^\s*(GBII|EatG|CB|Transfer|The Gamers|Page|\d+—|[A-Z][a-z]+ 19\d\d)')
entries = []
i = 0
while i < len(src):
    m = re.search(r'Guards Exchange\s*:\s*(.*)', src[i])
    if not m or 'Corps Exchange' in src[i] or 'Air Unit' in src[i]:
        i += 1
        continue
    text = m.group(1)
    j = i + 1
    while j < len(src) and not END.match(src[j]):
        text += ' ' + src[j].strip()
        j += 1
    entries.append((i + 1, re.sub(r'-\s+(?=\d)', '-', text)))
    i = j

KIND = [(re.compile(r'Tank\s+Bde'), 'Tk Bde'), (re.compile(r'Inf\s+Bde'), 'Inf Bde'), (re.compile(r'Abn\s+Div'), 'Abn Div'), (re.compile(r'Inf\s+Div'), 'RD')]
names, missed = [], []
for line, text in entries:
    # '13-3-3 Gd Inf Div (17 Gd, 20 Gd), 12-2-2 Gd Inf Div (18 Gd)' → 종류마다 괄호 안의 번호들. 괄호 안의 '(m)'은 차량화 표시
    for m in re.finditer(r'[\d()]+-\d+-\d+\s+([A-Za-z ]+?)\s*\(((?:[^()]|\([^()]*\))*)\)', text):
        kind = next((k for rx, k in KIND if rx.search(m.group(1))), None)
        for part in re.split(r',\s*', m.group(2)):
            part = part.strip()
            second = '(II)' in part
            num = re.match(r'(\d+)\s*(?:\(II\)\s*)?Gd', part)
            if not kind or not num:
                missed.append((line, m.group(1), part))
                continue
            n = num.group(1)
            mot = '(m)' in part
            cands = [f'Sv {n} Gd {kind} (mot)', f'Sv {n} Gd {kind}(mot)'] if mot else [f'Sv {n} Gd {kind} (II)'] if second else [f'Sv {n} Gd {kind}', f'Sv {n} Gd {kind} (AR3)', f'Sv {n} Gd {kind} (AR4)']
            hit = [c for c in cands if c in counters]
            if hit:
                names += hit
            else:
                missed.append((line, m.group(1), part))

names = sorted(set(names), key=lambda s: (re.sub(r'\d+', '', s), int(re.search(r'\d+', s).group())))
print(f'항목 {len(entries)}줄, 카운터 {len(names)}개, 못 맞춤 {len(missed)}개')
for x in missed:
    print('  못 맞춤:', x)
if '--write' in sys.argv:
    body = ',\n  '.join(json.dumps(n, ensure_ascii=False).replace('"', "'") for n in names)
    out = ("// 자동 생성: tools/cbgb2/parse_guards_exchange.py — 소련 도착표의 'Guards Exchange'(3.5a)로 오는 근위 유닛의 카운터 이름.\n"
           "// 손으로 고치지 말 것 (도구를 다시 돌린다).\n"
           f"export const GUARDS_EXCHANGE_UNITS: readonly string[] = [\n  {body},\n];\n")
    open('src/rules/cbgb2/guardsExchangeData.ts', 'w', encoding='utf-8', newline='\n').write(out)
    print('wrote src/rules/cbgb2/guardsExchangeData.ts')
