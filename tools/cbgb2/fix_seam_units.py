"""fix_seam_units.py [--write]

시나리오 파일(data/cbgb2/scenarios/*.json)에서 '지도 이음매에 놓였는데 헥스를 못 받은 유닛'을 헥스로 옮긴다.
모듈의 구역에는 격자가 없지만(이웃 지도 이름의 반쪽 줄 'EatG Map D' 등, 또는 격자 밖 'off-grid') 우리 지도에는 그 자리에
이음매 헥스가 있다 (add_seam_hexes.py). 그런 유닛은 게임에 올라오지 않고 빠져 있었다 — 보드 좌표를 합본 좌표로 옮겨
헥스 한가운데(40px 안)면 그 헥스로 바꾼다. 보드 밖에 놓여 좌표가 없는 유닛(zone off-map)은 시나리오 책의 헥스로 (BOOK 표). 지도 가장자리 박스(South Edge Box, Nikolayev Air Base 등)의 유닛은 그대로 둔다.
build_scenarios.py도 같은 규칙으로 고쳤다 (다시 만들 때는 이 도구가 필요 없다). index.json의 유닛 수(지도 위)도 맞춘다.
"""
import glob
import io
import json
import math
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
D = os.path.join(ROOT, 'data', 'cbgb2')
write = '--write' in sys.argv
meta = json.load(io.open(os.path.join(D, 'map_meta.json'), encoding='utf-8'))
off = {b['name']: (b['x'], b['y']) for b in meta['tiles']['boards']}
hexes = json.load(io.open(os.path.join(D, 'hexes.json'), encoding='utf-8'))


def nearest(x, y):
    b = min(hexes, key=lambda h: (h['px']['x'] - x) ** 2 + (h['px']['y'] - y) ** 2)
    return b['id'], math.hypot(b['px']['x'] - x, b['px']['y'] - y)


# 모듈에서 보드 밖(zone 'off-map')에 놓여 좌표가 없는 유닛: 시나리오 책의 배치 헥스로 (책은 두 지도 세트의 번호를 함께 적는다 — 'G13.27/B45.09')
BOOK = {
    ('cbgb2-cb-7-5-7-6', 'Sv 151 UR Bde'): 'CB G13.27',       # 7.6 G13.27/B45.09
    ('cbgb2-cb-7-5-7-6', 'Sv 5 Gd Tk Bde'): 'CB G13.27',      # 7.6 G13.27/B45.09
    ('cbgb2-cb-7-7-7-8', 'Sv 151 UR Bde'): 'CB G13.27',       # 7.8 G13.27/B45.09
    ('cbgb2-cb-7-9', 'Sv 151 UR Bde'): 'CB G13.27',           # 7.9 G13.27
    ('cbgb2-cb-7-13-7-14-7-15', 'Sv 2 Tk Bde'): 'CB G13.27',  # 7.14 EatG B45.09 (= CB G13.27)
    ('cbgb2-cb-7-13-7-14-7-15', 'Ge 5.SS Mtr 5 PJ Bn'): 'CB G31.27',  # 7.14 EatG D1.09 (= CB G31.27)
}
counters = json.load(io.open(os.path.join(D, 'counters.json'), encoding='utf-8'))
NAME = {c.get('n'): c.get('name', '') for g in ('units', 'aircraft', 'ships') for c in counters.get(g, [])}
HEX_IDS = {h['id'] for h in hexes}

idx_path = os.path.join(D, 'scenarios', 'index.json')
index = json.load(io.open(idx_path, encoding='utf-8'))
total = 0
for f in sorted(glob.glob(os.path.join(D, 'scenarios', 'cbgb2-*.json'))):
    raw = io.open(f, encoding='utf-8').read()
    sc = json.loads(raw)
    n = 0
    for u in sc['units']:
        L = u['loc']
        book = BOOK.get((sc['id'], NAME.get(u['counter'], '')))
        if book and L.get('zone') == 'off-map' and book in HEX_IDS:
            u['loc'] = {'hex': book}
            n += 1
            continue
        if 'hex' in L or 'bx' not in L or L.get('board') not in off:
            continue
        if not (L.get('zone') == 'off-grid' or re.search(r'Map [A-K]$', L.get('zone') or '')):
            continue
        hid, d = nearest(L['bx'] + off[L['board']][0], L['by'] + off[L['board']][1])
        if d > 40:
            continue
        u['loc'] = {'hex': hid}
        n += 1
    if not n:
        continue
    total += n
    print(f"{os.path.basename(f)}: {n}개")
    for e in index:
        if e['id'] == sc['id']:
            e['units'] = sum(1 for u in sc['units'] if 'hex' in u['loc'])
    if write:
        io.open(f, 'w', encoding='utf-8', newline='').write(json.dumps(sc, ensure_ascii=False, separators=(',', ':')) + ('\n' if raw.endswith('\n') else ''))
if write and total:
    raw = io.open(idx_path, encoding='utf-8').read()
    io.open(idx_path, 'w', encoding='utf-8', newline='').write(json.dumps(index, ensure_ascii=False, indent=1) + ('\n' if raw.endswith('\n') else ''))
print(f"모두 {total}개" + ('' if write else ' (--write 없이 확인만)'))
