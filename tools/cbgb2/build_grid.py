"""Case Blue + GBII: VASSAL buildFile.xml의 구역(Zone)별 헥스 격자 → 합본 지도 전체의 헥스 목록.

지도는 보드 6장(2열×3행)을 붙인 것이고, 보드마다 인쇄 지도 구역(GB A–F, EatG A–E, CB F–K)이
자기 격자 원점과 번호(1.01–62.35, 행은 아래에서 위로)를 따로 가진다. 헥스 id는 VASSAL 위치 이름
그대로 '<구역> <열>.<행>' (예: 'GB A12.34').

번호 계산은 VASSAL HexGridNumbering을 그대로 따른다:
  rawCol = round((x-x0)/dx),  rawRow = round((y-y0-(rawCol 홀수 ? dy/2 : 0))/dy)
  col = rawCol + hOff,  row = maxRows - rawRow + vOff - (stagger && rawCol 홀수 ? 1 : 0)
  maxRows = floor(구역 높이/dx + 0.5)   (VASSAL은 여기서 dy가 아니라 dx를 쓴다)

사용: python tools/cbgb2/build_grid.py "<모듈 폴더>" [out_dir]
출력: grid.json (boards / hexes: id, zone, board, col, row, px, q, r, neighbors)
"""
import json
import math
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict, deque

P = 'VASSAL.build.module.map.boardPicker.'
LAYOUT = [['GB West', 'GB East edge'], ['CB NW', 'CB NE'], ['CB SW', 'CB SE']]
BOARD_SIZE = {'GB West': (8533, 10752), 'GB East edge': (8559, 10755), 'CB NW': (8544, 6367),
              'CB NE': (8542, 6370), 'CB SW': (8544, 6400), 'CB SE': (8541, 6367)}


def board_offsets(layout=LAYOUT):
    """VASSAL BoardPicker: 행마다 왼쪽부터 폭을 더하고, 행 높이는 그 행에서 가장 큰 보드."""
    off = {}
    y = 0
    for row in layout:
        x = 0
        for b in row:
            off[b] = (x, y)
            x += BOARD_SIZE[b][0]
        y += max(BOARD_SIZE[b][1] for b in row)
    return off


def poly(path):
    return [tuple(map(float, p.split(','))) for p in path.split(';')]


def inside(pt, pg):
    x, y = pt
    c = False
    n = len(pg)
    for i in range(n):
        x1, y1 = pg[i]
        x2, y2 = pg[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def load_zones(mod):
    root = ET.parse(f'{mod}/buildFile.xml').getroot()
    zones = []
    for mp in root.iter('VASSAL.build.module.Map'):
        if mp.get('mapName') != 'Main Map':
            continue
        for b in mp.iter(P + 'Board'):
            for z in b.iter(P + 'board.mapgrid.Zone'):
                g = z.find(P + 'board.HexGrid')
                pg = poly(z.get('path'))
                rec = {'board': b.get('name'), 'name': z.get('name'), 'poly': pg, 'loc': z.get('locationFormat')}
                if g is not None:
                    n = g.find(P + 'board.mapgrid.HexGridNumbering')
                    ys = [p[1] for p in pg]
                    rec.update(dx=float(g.get('dx')), dy=float(g.get('dy')), x0=float(g.get('x0')), y0=float(g.get('y0')),
                               hOff=int(n.get('hOff')), vOff=int(n.get('vOff')), stagger=n.get('stagger') == 'true',
                               prefix=n.get('locationFormat').replace('$gridLocation$', ''),
                               height=max(ys) - min(ys))
                    # 'EatG C' 구역 하나는 모듈에서 접두사가 빠져 있다 (CB NW 보드 오른쪽의 가는 띠)
                    if rec['prefix'] == '':
                        rec['prefix'] = 'EatG C'
                zones.append(rec)
    return zones


def zone_name(z, x, y):
    """보드 좌표 (x, y) → (rawCol, rawRow, col, row)"""
    rc = round((x - z['x0']) / z['dx'])
    rr = round((y - z['y0'] - (z['dy'] / 2 if rc % 2 else 0)) / z['dy'])
    max_rows = math.floor(z['height'] / z['dx'] + 0.5)
    col = rc + z['hOff']
    row = max_rows - rr + z['vOff'] - (1 if z['stagger'] and rc % 2 else 0)
    return rc, rr, col, row


def center(z, rc, rr):
    return z['x0'] + rc * z['dx'], z['y0'] + rr * z['dy'] + (z['dy'] / 2 if rc % 2 else 0)


def build(mod):
    zones = load_zones(mod)
    off = board_offsets()
    hexes = {}
    for z in zones:
        if 'dx' not in z:
            continue
        xs = [p[0] for p in z['poly']]
        ys = [p[1] for p in z['poly']]
        bw, bh = BOARD_SIZE[z['board']]
        ox, oy = off[z['board']]
        rc0, rc1 = int((min(xs) - z['x0']) / z['dx']) - 1, int((max(xs) - z['x0']) / z['dx']) + 2
        rr0, rr1 = int((min(ys) - z['y0']) / z['dy']) - 2, int((max(ys) - z['y0']) / z['dy']) + 2
        for rc in range(rc0, rc1):
            for rr in range(rr0, rr1):
                x, y = center(z, rc, rr)
                if not (0 <= x < bw and 0 <= y < bh) or not inside((x, y), z['poly']):
                    continue
                _, _, col, row = zone_name(z, x, y)
                hid = f"{z['prefix']}{col}.{row:02d}"
                rec = {'id': hid, 'zone': z['prefix'].strip(), 'board': z['board'], 'col': col, 'row': row,
                       'px': {'x': round(x + ox, 1), 'y': round(y + oy, 1)}}
                if hid in hexes:
                    rec['dup'] = True
                    hexes[hid + '#' + z['board']] = rec
                else:
                    hexes[hid] = rec
    return zones, off, hexes


DIRS = {0: (1, 0), 1: (0, 1), 2: (-1, 1), 3: (-1, 0), 4: (0, -1), 5: (1, -1)}  # 화면 각도 30°,90°,150°,210°,270°,330°


def link(hexes):
    """가까운 중심끼리 이웃으로 잇고, 축좌표 (q, r)을 BFS로 매긴다."""
    cell = 130
    buckets = defaultdict(list)
    for h in hexes.values():
        buckets[(int(h['px']['x'] // cell), int(h['px']['y'] // cell))].append(h)
    for h in hexes.values():
        bx, by = int(h['px']['x'] // cell), int(h['px']['y'] // cell)
        nb = {}
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for o in buckets[(bx + i, by + j)]:
                    if o is h:
                        continue
                    ddx, ddy = o['px']['x'] - h['px']['x'], o['px']['y'] - h['px']['y']
                    d = math.hypot(ddx, ddy)
                    if 60 < d < 135:
                        k = int((math.degrees(math.atan2(ddy, ddx)) % 360) // 60)
                        if k not in nb or d < nb[k][0]:
                            nb[k] = (d, o)
        h['_nb'] = {k: v[1] for k, v in nb.items()}
    start = next(iter(hexes.values()))
    start['q'], start['r'] = 0, 0
    dq = deque([start])
    conflicts = 0
    while dq:
        h = dq.popleft()
        for k, o in h['_nb'].items():
            q, r = h['q'] + DIRS[k][0], h['r'] + DIRS[k][1]
            if 'q' not in o:
                o['q'], o['r'] = q, r
                dq.append(o)
            elif (o['q'], o['r']) != (q, r):
                conflicts += 1
    return conflicts


if __name__ == '__main__':
    mod = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else 'data/cbgb2'
    zones, off, hexes = build(mod)
    dups = [h for h in hexes.values() if h.get('dup')]
    conflicts = link(hexes)
    print('hexes', len(hexes), 'dup ids', len(dups), 'axial conflicts', conflicts, 'unreached', sum('q' not in h for h in hexes.values()))
    seen = defaultdict(list)
    for h in hexes.values():
        if 'q' in h:
            seen[(h['q'], h['r'])].append(h['id'])
    multi = {k: v for k, v in seen.items() if len(v) > 1}
    print('same-axial groups', len(multi), list(multi.items())[:8])
    close = 0
    by_zone = defaultdict(list)
    for h in hexes.values():
        by_zone[(h['zone'], h['board'])].append(h)
    for k, v in sorted(by_zone.items()):
        print(k, len(v), 'cols', min(h['col'] for h in v), max(h['col'] for h in v), 'rows', min(h['row'] for h in v), max(h['row'] for h in v))
    nbc = defaultdict(int)
    for h in hexes.values():
        nbc[len(h['_nb'])] += 1
    print('neighbor count histogram', dict(sorted(nbc.items())))
    json.dump({'boards': {b: {'x': off[b][0], 'y': off[b][1], 'w': BOARD_SIZE[b][0], 'h': BOARD_SIZE[b][1]} for b in off},
               'hexes': [{k: v for k, v in h.items() if k != '_nb'} | {'neighbors': [o['id'] for _, o in sorted(h['_nb'].items())]} for h in hexes.values()]},
              open(f'{out}/grid.json', 'w', encoding='utf-8'), ensure_ascii=False)
