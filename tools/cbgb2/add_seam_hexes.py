"""Case Blue + GBII: 보드가 맞닿는 줄에서 빠진 헥스를 hexes.json에 끼워 넣는다.

build_grid.py는 헥스 중심이 보드 그림 안·구역 다각형 안일 때만 헥스를 만든다. 중심이 보드와 보드 사이(이음매)에
딱 걸린 헥스는 양쪽 보드 모두에서 빠졌다 (약 120개: EatG D·E 아래 끝 ↔ CB G·H 위 끝의 짝수 열, CB H의 홀수 열 .27,
CB G의 32열 .01–.26).

하는 일 (hexes.json을 다시 만들지 않는다 — 사람이 고친 지형·특징을 그대로 둔다):
  1. 빈자리 찾기: 헥스의 여섯 이웃 자리 가운데 헥스가 없는데, 그 자리의 이웃 여섯 중 넷 이상이 차 있는 곳.
  2. 번호: 모듈의 구역 격자(build_grid.zone_name)로 그 자리의 번호를 구한다. 같은 줄의 기존 헥스가 쓰는 관례대로
     Case Blue 번호를 id로 삼고, 겹치는 다른 구역의 번호(EatG xx.01·xx.17, CB Jxx.35)는 aliases에 넣는다.
     번호가 성립하지 않는 자리(열 0·행 0)는 헥스가 아니라 격자가 어긋난 틈이라 넣지 않는다.
  3. 새 헥스: 축좌표는 이웃에서 이어 받고, 지형은 이웃에서 가장 흔한 것을 베끼고 review를 붙인다 (편집기에서 확인할 것).
  4. 둘레 헥스의 neighbors에 새 헥스를 더한다 (id 순서 유지). 헥스변은 만들지 않는다.

사용: python tools/cbgb2/add_seam_hexes.py "<모듈 폴더>"            # 미리보기 (아무것도 쓰지 않음)
      python tools/cbgb2/add_seam_hexes.py "<모듈 폴더>" --apply    # data/cbgb2/hexes.json에 반영
"""
import json
import math
import os
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_grid as G  # noqa: E402

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
PATH = os.path.join(ROOT, 'data', 'cbgb2', 'hexes.json')
OFF = [(92, 52.7), (92, -52.7), (-92, 52.7), (-92, -52.7), (0, 105.5), (0, -105.5)]
REVIEW = 'seam hex added — terrain copied from neighbors'
# 같은 자리에 번호가 둘 이상이면 앞의 구역이 id, 나머지는 aliases (같은 줄의 기존 헥스가 쓰는 관례)
PRIMARY = ['CB G', 'CB H', 'CB F', 'CB J', 'CB K', 'EatG D', 'EatG E']


class Index:
    def __init__(self, hexes, cell=60):
        self.cell = cell
        self.g = defaultdict(list)
        for h in hexes:
            self.add(h)

    def add(self, h):
        self.g[(int(h['px']['x'] // self.cell), int(h['px']['y'] // self.cell))].append(h)

    def near(self, x, y, r):
        bx, by = int(x // self.cell), int(y // self.cell)
        best = None
        rng = range(-(int(r // self.cell) + 1), int(r // self.cell) + 2)
        for i in rng:
            for j in rng:
                for o in self.g[(bx + i, by + j)]:
                    d = math.hypot(o['px']['x'] - x, o['px']['y'] - y)
                    if d < r and (best is None or d < best[0]):
                        best = (d, o)
        return best[1] if best else None

    def around(self, x, y, lo, hi):
        bx, by = int(x // self.cell), int(y // self.cell)
        out = []
        rng = range(-(int(hi // self.cell) + 1), int(hi // self.cell) + 2)
        for i in rng:
            for j in rng:
                for o in self.g[(bx + i, by + j)]:
                    d = math.hypot(o['px']['x'] - x, o['px']['y'] - y)
                    if lo < d < hi:
                        out.append((d, o))
        return out


def find_gaps(hexes, idx, need=4):
    cand = []
    for h in hexes:
        for dx, dy in OFF:
            x, y = h['px']['x'] + dx, h['px']['y'] + dy
            if idx.near(x, y, 45):
                continue
            if sum(1 for ex, ey in OFF if idx.near(x + ex, y + ey, 45)) >= need:
                cand.append((x, y))
    # 같은 자리를 여러 이웃이 가리킨다 (보드마다 격자가 몇 px 어긋나기도 함) → 30px 안은 한 자리로
    groups = []
    for x, y in cand:
        for g in groups:
            if math.hypot(g[0][0] - x, g[0][1] - y) < 30:
                g.append((x, y))
                break
        else:
            groups.append([(x, y)])
    return [(sum(p[0] for p in g) / len(g), sum(p[1] for p in g) / len(g)) for g in groups]


def names_at(zones, off, x, y, cols):
    """그 자리의 구역별 번호 (성립하는 것만): [(id, 구역 접두사, 중심 x, 중심 y)]"""
    out = {}
    for z in zones:
        if 'dx' not in z:
            continue
        ox, oy = off[z['board']]
        lx, ly = x - ox, y - oy
        xs = [p[0] for p in z['poly']]
        ys = [p[1] for p in z['poly']]
        if not (min(xs) - 70 <= lx <= max(xs) + 70 and min(ys) - 70 <= ly <= max(ys) + 70):
            continue
        rc, rr, col, row = G.zone_name(z, lx, ly)
        cx, cy = G.center(z, rc, rr)
        # 번호가 성립해야 한다: 그 구역에 실제로 있는 열, 행 1–35
        if math.hypot(cx - lx, cy - ly) >= 25 or row < 1 or row > 35 or col not in cols[z['prefix'].strip()]:
            continue
        hid = f"{z['prefix']}{col}.{row:02d}"
        out.setdefault(hid, (hid, z['prefix'].strip(), col, row, cx + ox, cy + oy))
    return sorted(out.values(), key=lambda n: (PRIMARY.index(n[1]) if n[1] in PRIMARY else 99, n[0]))


def plan(mod):
    hexes = json.load(open(PATH, encoding='utf-8'))
    by = {h['id']: h for h in hexes}
    alias_of = {a: h['id'] for h in hexes for a in h.get('aliases', [])}
    idx = Index(hexes)
    zones, off, _ = G.build(mod)
    cols = defaultdict(set)
    for h in hexes:
        cols[h['zone']].add(h['col'])
    new, skipped = [], []

    def take(gaps, only_rows=None):
        for x, y in sorted(gaps, key=lambda p: (round(p[1] / 40), p[0])):
            if any(math.hypot(n['px']['x'] - x, n['px']['y'] - y) < 30 for n in new):
                continue
            names = [n for n in names_at(zones, off, x, y, cols) if n[0] not in by and n[0] not in alias_of]
            if not names:
                if only_rows is None:
                    skipped.append((round(x, 1), round(y, 1)))
                continue
            hid, zone, col, row, cx, cy = names[0]
            if only_rows is not None and (zone, row) not in only_rows:
                continue
            new.append({'id': hid, 'zone': zone, 'col': col, 'row': row, 'px': {'x': round(x, 1), 'y': round(y, 1)},
                        'aliases': [n[0] for n in names[1:]]})

    take(find_gaps(hexes, idx))
    # CB H58·60·62.35는 넣지 않는다: 위쪽 절반이 지도 밖(흰 여백)인 반쪽 헥스다 — 지도 그림으로 확인
    # 이웃·축좌표·지형: 새 헥스끼리도 이웃일 수 있으니 먼저 모두 색인에 넣는다
    for n in new:
        idx.add(n)
    for n in new:
        nb = {}
        for d, o in idx.around(n['px']['x'], n['px']['y'], 60, 135):
            k = int((math.degrees(math.atan2(o['px']['y'] - n['px']['y'], o['px']['x'] - n['px']['x'])) % 360) // 60)
            if k not in nb or d < nb[k][0]:
                nb[k] = (d, o)
        n['_nb'] = {k: v[1] for k, v in nb.items()}
    pending = list(new)
    for _ in range(6):                      # 새 헥스가 줄지어 있으면(32열) 이웃에서 차례로 이어 받는다
        rest = []
        for n in pending:
            src = next(((k, o) for k, o in sorted(n['_nb'].items()) if 'q' in o), None)
            if not src:
                rest.append(n)
                continue
            k, o = src
            n['q'], n['r'] = o['q'] - G.DIRS[k][0], o['r'] - G.DIRS[k][1]
        pending = rest
    assert not pending, [n['id'] for n in pending]
    for n in new:
        for k, o in n['_nb'].items():       # 축좌표가 모든 이웃과 맞는지 확인
            assert (o['q'], o['r']) == (n['q'] + G.DIRS[k][0], n['r'] + G.DIRS[k][1]), (n['id'], o['id'])
        old = [o for o in n['_nb'].values() if 'terrains' in o]
        terr = Counter(json.dumps(o['terrains']) for o in old).most_common(1)
        n['terrains'] = json.loads(terr[0][0]) if terr else ['open']
        n['neighbors'] = sorted(o['id'] for o in n['_nb'].values())
        n['features'] = {}
        n['review'] = [REVIEW]
    return hexes, by, new, skipped


def record(n):
    r = {k: n[k] for k in ('id', 'zone', 'col', 'row', 'q', 'r', 'px', 'terrains', 'neighbors', 'features')}
    r['review'] = n['review']
    if n['aliases']:
        r['aliases'] = n['aliases']
    return r


def dump(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def main():
    mod = sys.argv[1]
    hexes, by, new, skipped = plan(mod)
    c = Counter((n['zone'], 'row ' + str(n['row']) if n['zone'] == 'CB H' or n['row'] in (35,) else 'col ' + str(n['col'])) for n in new)
    print('existing hexes', len(hexes), '| new hexes', len(new), '| skipped (번호가 성립하지 않는 틈)', skipped)
    for k, v in sorted(c.items()):
        print(' ', k, v)
    print('with aliases', sum(1 for n in new if n['aliases']), 'e.g.', [(n['id'], n['aliases']) for n in new if n['aliases']][:4])
    print('neighbor counts', dict(Counter(len(n['neighbors']) for n in new)))
    touched = defaultdict(list)
    for n in new:
        for o in n['_nb'].values():
            if 'terrains' in o and o['id'] in by:
                touched[o['id']].append(n['id'])
    print('existing hexes whose neighbors change', len(touched))
    if '--apply' not in sys.argv:
        print('미리보기 — --apply를 주면 hexes.json에 씁니다')
        return
    text = open(PATH, encoding='utf-8', newline='').read()
    nl = '\r\n' if '\r\n' in text else '\n'
    lines = text.split(nl)
    changed = 0
    for i, line in enumerate(lines):
        if not line.startswith('{"id":"'):
            continue
        hid = line[7:line.index('"', 7)]
        if hid not in touched:
            continue
        a = line.index('"neighbors":[')
        b = line.index(']', a)
        cur = json.loads(line[a + 12:b + 1])
        lines[i] = line[:a + 12] + dump(sorted(set(cur) | set(touched[hid]))) + line[b + 1:]
        changed += 1
    assert changed == len(touched), (changed, len(touched))
    end = max(i for i, line in enumerate(lines) if line.startswith('{"id":"'))
    lines[end] = lines[end].rstrip(',') + ','
    add = [dump(record(n)) + ',' for n in new]
    add[-1] = add[-1].rstrip(',')
    lines[end + 1:end + 1] = add
    out = nl.join(lines)
    chk = json.loads(out)
    ids = {h['id'] for h in chk}
    assert len(ids) == len(chk) == len(hexes) + len(new)
    for h in chk:                            # 이웃은 서로 대칭이어야 한다
        for m in h['neighbors']:
            assert m in ids and h['id'] in next(x for x in chk if x['id'] == m)['neighbors'] if h['id'] in {n['id'] for n in new} else m in ids, (h['id'], m)
    open(PATH, 'w', encoding='utf-8', newline='').write(out)
    print('written:', len(chk), 'hexes (+%d), neighbors updated on %d' % (len(new), changed))


if __name__ == '__main__':
    main()
