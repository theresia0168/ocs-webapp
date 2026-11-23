"""Case Blue + GBII: scan_map.py 측정값 → data/cbgb2/hexes.json, hexsides.json.

자동 판정이라 틀린 곳이 있다. 애매한 값은 review에 이유를 적어 헥스 편집기에서 고칠 수 있게 한다.
이미 사람이 고친 hexes.json이 있으면 덮어쓰지 않는다 (--force로만 덮어씀).

사용: python tools/cbgb2/classify_map.py <grid.json> <raw.json> <out_dir> [--force]
      python tools/cbgb2/classify_map.py <grid.json> <raw.json> --overlay "<모듈 폴더>" <board> x0 y0 x1 y1 out.png
"""
import json
import os
import sys

BOARD_IMG = {'GB West': 'Map-GBIIa.jpg', 'GB East edge': 'Map-GBIIb.jpg', 'CB NW': 'Map-CB1.jpg',
             'CB NE': 'Map-CB2.jpg', 'CB SW': 'Map-CB3.jpg', 'CB SE': 'Map-CB4.jpg'}

TH = dict(
    waterAll=0.85,      # 이 이상 물이면 물 헥스
    waterCoast=0.04,    # 육지 헥스에 물이 이만큼 있으면 호안·해안
    hills=0.10, rough=0.10, mountainWhite=0.025, mountainBrown=0.30,
    heavy=0.22, lightSum=0.16, swamp=0.035, drylake=0.12,
    majorCity=0.10, minorCity=0.14,
    riverFrac=0.6, riverMajorW=7.5, navyFrac=0.4, lakeSideNavyW=6, volgaFrac=0.5, volgaW=14,
    railMin=3, railMax=20, trackMin=3, roadArea=80, trackArea=25, village=0.002,
)


def classify(grid, raw):
    N = raw['classes']
    I = {n: i for i, n in enumerate(N)}
    hexes, flags = [], {}
    for h in grid['hexes']:
        r = raw['hex'].get(h['id'])
        f, c = r['f'], r['c']
        g = lambda n: f[I[n]]
        water = g('sea') + g('lake') + g('river') + g('volga') + g('navy')
        review, terr, feat = [], [], {}
        brown = g('hills') + g('rough') + g('dark')
        if water >= TH['waterAll']:
            terr = ['lake' if g('lake') > g('sea') + g('river') else 'sea']
        else:
            if g('white') >= TH['mountainWhite'] and brown >= TH['mountainBrown']:
                terr.append('mountain')
            if g('rough') + g('dark') >= TH['rough'] and 'mountain' not in terr:
                terr.append('rough')
            if g('hills') >= TH['hills'] and 'mountain' not in terr:
                terr.append('hills')
            if g('green') >= TH['heavy']:
                terr.append('heavywoods')
            elif g('green') + g('lgreen') >= TH['lightSum'] and g('lgreen') >= 0.08:
                terr.append('lightwoods')
            if g('ink') >= TH['swamp'] and brown < 0.5:   # 산악 능선 음영이 늪 잉크색과 비슷함
                terr.append('swamp')
            if g('drylake') >= TH['drylake']:
                terr.append('drylake')
            if not terr or g('open') >= 0.30:
                terr.insert(0, 'open')
            if water >= TH['waterCoast']:
                feat['water'] = round(water, 2)
            # 애매한 값 표시
            for name, v, t in (('rough', g('rough') + g('dark'), TH['rough']), ('hills', g('hills'), TH['hills']),
                               ('heavywoods', g('green'), TH['heavy']), ('swamp', g('ink'), TH['swamp'])):
                if 0.6 * t <= v < 1.4 * t:
                    review.append(f'{name} {v:.2f}')
            if 0.5 <= water < TH['waterAll']:
                review.append(f'water {water:.2f}')
            if c[I['cred']] >= TH['majorCity']:
                feat['settlement'] = 'majorCity'
            elif c[I['grey']] >= TH['minorCity']:
                feat['settlement'] = 'minorCity'
            elif (g('vgreen') >= TH['village'] and g('green') < 0.03) or (g('green') >= 0.03 and g('roof') >= 0.006 and brown < 0.02):
                feat['settlement'] = 'village'
            if feat.get('settlement') in ('majorCity', 'minorCity') and 'swamp' in terr and g('ink') < 0.12:
                terr.remove('swamp')   # 도시 블록의 회색이 늪 잉크색과 비슷함
                if not terr:
                    terr = ['open']
        if brown >= 0.5:
            feat['_brown'] = True
        rec = {'id': h['id'], 'zone': h['zone'], 'col': h['col'], 'row': h['row'], 'q': h['q'], 'r': h['r'],
               'px': h['px'], 'terrains': terr, 'neighbors': h['neighbors'], 'features': feat}
        if review:
            rec['review'] = review
        hexes.append(rec)
    by = {h['id']: h for h in hexes}
    sides = []
    for key, e in raw['edge'].items():
        a, b = key.split('~')
        s = {}
        wa = by[a]['terrains'][0] in ('sea', 'lake')
        wb = by[b]['terrains'][0] in ('sea', 'lake')
        if not (wa and wb):
            if e['nf'] >= 0.5 and e['nw'] >= TH['lakeSideNavyW'] and e['wf'] < 0.9:
                s['lakeSide'] = True
            elif e['vf'] >= TH['volgaFrac'] and not (wa or wb):
                # 진한 파랑: 폭이 넓으면 볼가급, 아니면 대하천 (GBII 지도는 대하천도 진한 파랑)
                s['river'] = 'volga' if e['vw'] >= TH['volgaW'] else 'major'
                if TH['volgaW'] - 3 <= e['vw'] < TH['volgaW'] + 3:
                    s['review'] = [f"volga? width {e['vw']:.0f}"]
            elif e['wf'] >= TH['riverFrac'] and e['allwater'] < 0.6 and not (wa or wb):
                s['river'] = 'major' if (e['nf'] >= TH['navyFrac'] or e['ww'] >= TH['riverMajorW']) else 'minor'
                if e['allwater'] >= 0.3 and e['wf'] < 0.95:
                    s['review'] = ['lake edge or river?']
                if e['ww'] >= 16:
                    s['review'] = [f"river width {e['ww']:.0f}"]
        if TH['railMin'] <= e['rail'][0] <= TH['railMax']:
            s['railroad'] = True
        if e['tan'][0] >= TH['trackMin'] and e['tanA'] >= TH['roadArea']:
            s['road'] = True
        elif e['tan'][0] >= TH['trackMin'] and e['tanA'] >= TH['trackArea']:
            s['track'] = True
        if (s.get('road') or s.get('track')) and by[a]['features'].get('_brown') and by[b]['features'].get('_brown'):
            # 산악·험지의 능선 색이 도로색과 같다: 폭이 좁은 것만 남기고 검수 표시
            if e['tan'][0] > 14 or e['tan'][1] > 1:
                s.pop('road', None)
                s.pop('track', None)
            else:
                s['review'] = s.get('review', []) + ['road in brown terrain']
        if s:
            sides.append({'id': key, 'hexes': [a, b], **s})
    for h in hexes:
        h['features'].pop('_brown', None)
    return dedupe(hexes, sides)


def dedupe(hexes, sides):
    """인쇄 지도가 한 줄씩 겹치는 구역 경계에서는 같은 자리에 두 구역의 헥스가 하나씩 생긴다 (축좌표가 같음).
    하나만 남기고 다른 id는 aliases로 돌리며, 이웃 관계를 대칭으로 맞춘다."""
    keep, alias = {}, {}
    for h in hexes:
        k = (h['q'], h['r'])
        if k in keep:
            alias[h['id']] = keep[k]['id']
            keep[k].setdefault('aliases', []).append(h['id'])
            # 지형은 두 측정 중 정보가 많은 쪽
            if len(h['terrains']) > len(keep[k]['terrains']):
                keep[k]['terrains'] = h['terrains']
            for f, v in h['features'].items():
                keep[k]['features'].setdefault(f, v)
        else:
            keep[k] = h
    out = list(keep.values())
    ids = {h['id'] for h in out}
    nb = {h['id']: set() for h in out}
    for h in out:
        for n in h['neighbors']:
            n = alias.get(n, n)
            if n in ids and n != h['id']:
                nb[h['id']].add(n)
                nb[n].add(h['id'])
    by = {h['id']: h for h in out}
    for h in out:
        # 축좌표로 한 번 더 거른다 (거리 1인 것만 이웃)
        h['neighbors'] = sorted(n for n in nb[h['id']] if (abs(by[n]['q'] - h['q']) + abs(by[n]['r'] - h['r']) + abs(by[n]['q'] + by[n]['r'] - h['q'] - h['r'])) == 2)
    merged = {}
    for s in sides:
        a, b = (alias.get(x, x) for x in s['hexes'])
        if a == b or b not in by[a]['neighbors']:
            continue
        key = '~'.join(sorted((a, b)))
        if key in merged:
            for k, v in s.items():
                if k not in ('id', 'hexes'):
                    merged[key].setdefault(k, v)
        else:
            merged[key] = {**s, 'id': key, 'hexes': sorted((a, b))}
    return out, list(merged.values())


def overlay(grid, hexes, sides, mod, board, box, out):
    from PIL import Image, ImageDraw
    Image.MAX_IMAGE_PIXELS = None
    b = grid['boards'][board]
    x0, y0, x1, y1 = box
    im = Image.open(f'{mod}/images/{BOARD_IMG[board]}').convert('RGB').crop(box)
    d = ImageDraw.Draw(im, 'RGBA')
    by = {h['id']: h for h in hexes}
    AB = {'open': '', 'lightwoods': 'LW', 'heavywoods': 'HW', 'swamp': 'SW', 'hills': 'HI', 'rough': 'RO', 'mountain': 'MT',
          'drylake': 'DL', 'sea': 'SEA', 'lake': 'LAKE'}
    loc = lambda h: (h['px']['x'] - b['x'] - x0, h['px']['y'] - b['y'] - y0)
    for h in hexes:
        x, y = loc(h)
        if not (-60 < x < x1 - x0 + 60 and -60 < y < y1 - y0 + 60):
            continue
        t = ' '.join(AB[k] for k in h['terrains'] if AB[k])
        st = h['features'].get('settlement')
        if st:
            t += ' ' + {'majorCity': 'MAJ', 'minorCity': 'MIN', 'village': 'VIL'}[st]
        if t:
            d.rectangle((x - 30, y + 8, x + 30, y + 24), fill=(0, 0, 0, 150))
            d.text((x - 28, y + 9), t, fill=(255, 255, 0, 255))
    for s in sides:
        A, B = by[s['hexes'][0]], by[s['hexes'][1]]
        ax, ay = loc(A)
        bx, by2 = loc(B)
        if not (-60 < ax < x1 - x0 + 60 and -60 < ay < y1 - y0 + 60):
            continue
        mx, my = (ax + bx) / 2, (ay + by2) / 2
        ux, uy = (bx - ax), (by2 - ay)
        ln = (ux * ux + uy * uy) ** 0.5
        ux, uy = ux / ln, uy / ln
        tx, ty = -uy, ux
        if s.get('river') or s.get('lakeSide'):
            col = {'minor': (255, 0, 255, 220), 'major': (255, 0, 0, 230), 'volga': (0, 0, 0, 255)}.get(s.get('river'), (255, 140, 0, 255))
            d.line((mx - tx * 26, my - ty * 26, mx + tx * 26, my + ty * 26), fill=col, width=5)
        for k, col, off in (('railroad', (0, 0, 0, 255), -6), ('road', (0, 160, 0, 255), 0), ('track', (0, 200, 200, 255), 6)):
            if s.get(k):
                d.line((ax + (bx - ax) * .3 + tx * off, ay + (by2 - ay) * .3 + ty * off, ax + (bx - ax) * .7 + tx * off, ay + (by2 - ay) * .7 + ty * off), fill=col, width=4)
    im.save(out)


if __name__ == '__main__':
    grid = json.load(open(sys.argv[1], encoding='utf-8'))
    raw = json.load(open(sys.argv[2], encoding='utf-8'))
    hexes, sides = classify(grid, raw)
    if sys.argv[3] == '--overlay':
        mod, board = sys.argv[4], sys.argv[5]
        box = tuple(int(v) for v in sys.argv[6:10])
        overlay(grid, hexes, sides, mod, board, box, sys.argv[10])
        sys.exit()
    out = sys.argv[3]
    force = '--force' in sys.argv
    from collections import Counter
    print(Counter(t for h in hexes for t in h['terrains']).most_common())
    print(Counter(h['features'].get('settlement') for h in hexes))
    print(Counter(k for s in sides for k in s if k not in ('id', 'hexes', 'review')), Counter(s.get('river') for s in sides))
    print('review hexes', sum('review' in h for h in hexes))
    for name, data in (('hexes.json', hexes), ('hexsides.json', {'schemaVersion': 1, 'ferryRoutes': [], 'hexsides': sides})):
        p = os.path.join(out, name)
        if os.path.exists(p) and not force:
            print('건너뜀 (이미 있음, --force로 덮어쓰기):', p)
            continue
        with open(p, 'w', encoding='utf-8') as fp:
            if name == 'hexes.json':
                fp.write('[\n' + ',\n'.join(json.dumps(h, ensure_ascii=False, separators=(',', ':')) for h in data) + '\n]\n')
            else:
                fp.write('{"schemaVersion":1,"ferryRoutes":[],"hexsides":[\n' + ',\n'.join(json.dumps(s, ensure_ascii=False, separators=(',', ':')) for s in data['hexsides']) + '\n]}\n')
        print('wrote', p)
