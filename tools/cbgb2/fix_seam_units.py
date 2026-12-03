"""fix_seam_units.py [--write]

시나리오 파일(data/cbgb2/scenarios/*.json)에서 '지도 이음매에 놓였는데 헥스를 못 받은 유닛'을 헥스로 옮긴다.
모듈의 구역에는 격자가 없지만(이웃 지도 이름의 반쪽 줄 'EatG Map D' 등, 또는 격자 밖 'off-grid') 우리 지도에는 그 자리에
이음매 헥스가 있다 (add_seam_hexes.py). 그런 유닛은 게임에 올라오지 않고 빠져 있었다 — 보드 좌표를 합본 좌표로 옮겨
헥스 한가운데(40px 안)면 그 헥스로 바꾼다. 지도 가장자리 박스(South Edge Box, Nikolayev Air Base 등)의 유닛은 그대로 둔다.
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


idx_path = os.path.join(D, 'scenarios', 'index.json')
index = json.load(io.open(idx_path, encoding='utf-8'))
total = 0
for f in sorted(glob.glob(os.path.join(D, 'scenarios', 'cbgb2-*.json'))):
    raw = io.open(f, encoding='utf-8').read()
    sc = json.loads(raw)
    n = 0
    for u in sc['units']:
        L = u['loc']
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
