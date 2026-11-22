"""
Sicily II — 헥스 특징(도시·마을·항구 등) + 헥스변(도로·소로·철도·소하천) 추출
사용법 (01_Sicily II_WebApp 루트에서):
  python tools/map-extract/extract_features.py
입력:  data/sicily2/hexes.json (검수 완료된 지형 — terrains/coastal은 건드리지 않음)
       tools/map-extract/features_manual.json (사람이 확인한 점 특징 목록)
출력:  data/sicily2/hexes.json 의 features / review 갱신
       data/sicily2/hexsides.json
       docs/extraction/features_overlay_half.jpg, hexside_review.csv
"""
import json, math, os, argparse, sys
import numpy as np, cv2
from PIL import Image, ImageFilter, ImageDraw
Image.MAX_IMAGE_PIXELS = None
sys.path.insert(0, os.path.dirname(__file__))
from extract_hexes import DX, DY, R, classify_pixels, dump_hexes, corners

TH = dict(roadOutline=0.32, roadOutlineReview=(0.25, 0.38), khakiMinPx=30, railMinPx=15,
          riverCenterMinPx=3, riverGrazingPx=6, alongSideExt=48, sideTrim=0.08, bandHalfWidth=6)

def hexkey(s):
    c, r = s.split('.'); return (int(c), int(r))

def load_masks(raw):
    r, g, b = (raw[..., i].astype(np.int16) for i in range(3))
    def near(cols, tol):
        m = np.zeros(r.shape, bool)
        for c in cols: m |= (abs(r - c[0]) <= tol) & (abs(g - c[1]) <= tol) & (abs(b - c[2]) <= tol)
        return m
    # 도로/소로: 디더링된 카키색 채움 → 5x5 밀도 30% 이상
    khaki = near([(165, 165, 66), (178, 169, 66), (145, 144, 59), (186, 186, 74), (156, 156, 74)], 8)
    khaki = cv2.blur(khaki.astype(np.float32), (5, 5)) > 0.3
    dark = (r + g + b) < 120
    rail = near([(126, 14, 24), (144, 48, 53)], 10)
    water = near([(178, 221, 238), (161, 204, 230), (202, 231, 247), (145, 195, 216)], 10)
    lava = ((r == 71) & (g == 40) & (b == 28)).astype(np.float32)
    lavaZone = cv2.dilate((cv2.blur(lava, (7, 7)) > 0.05).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41))) > 0
    return khaki, dark, rail & ~lavaZone, water   # 용암 테두리(붉은색)는 철도로 오인되므로 제외

def sea_mask(img):
    # 바다 = 블러 후 바다색으로 분류된 픽셀 → 15px 열림(가는 하천 제거) → 큰 덩어리만. 좁은 만·해협은 남김
    cls = classify_pixels(np.asarray(img.filter(ImageFilter.BoxBlur(4))).astype(np.int32))
    sea = cv2.morphologyEx((cls == 0).astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(sea, 8)
    keep = np.zeros(n, bool); keep[1:] = st[1:, 4] > 200000
    return keep[lab]

def band(p0, p1, width, trim, W, H):
    (x0, y0), (x1, y1) = p0, p1; L = math.hypot(x1 - x0, y1 - y0); ux, uy = (x1 - x0) / L, (y1 - y0) / L
    xs = np.arange(int(min(x0, x1) - width - 2), int(max(x0, x1) + width + 3))
    ys = np.arange(int(min(y0, y1) - width - 2), int(max(y0, y1) + width + 3))
    X, Y = np.meshgrid(xs, ys); t = (X - x0) * ux + (Y - y0) * uy; d = np.abs(-(X - x0) * uy + (Y - y0) * ux)
    m = (t >= L * trim) & (t <= L * (1 - trim)) & (d <= width) & (X >= 0) & (X < W) & (Y >= 0) & (Y < H)
    return X[m], Y[m]

def comps(hit, X, Y, minpx):
    if hit.sum() < minpx: return []
    x0, y0 = X.min(), Y.min(); im = np.zeros((Y.max() - y0 + 1, X.max() - x0 + 1), np.uint8)
    im[Y[hit] - y0, X[hit] - x0] = 1
    n, lab, st, cen = cv2.connectedComponentsWithStats(im, 8)
    return [dict(px=int(st[i, 4]), x=int(cen[i][0] + x0), y=int(cen[i][1] + y0), ext=int(max(st[i, 2], st[i, 3])))
            for i in range(1, n) if st[i, 4] >= minpx]

def outline_ratio(khaki, dark, cx, cy, r=25):
    # 도로 = 실선 검은 테두리, 소로 = 점선 테두리 → 채움 주변 7px 띠 중 검은 픽셀 비율
    F = khaki[cy - r:cy + r, cx - r:cx + r].astype(np.uint8)
    if F.sum() < 20: return None
    ring = (cv2.dilate(F, np.ones((7, 7), np.uint8)) > 0) & (F == 0)
    return float((dark[cy - r:cy + r, cx - r:cx + r] & ring).sum()) / max(ring.sum(), 1)

def main(root):
    img = Image.open(os.path.join(root, 'assets', 'maps', 'sicily2_map.png')).convert('RGB')
    raw = np.asarray(img); H, W = raw.shape[:2]
    hex_path = os.path.join(root, 'data', 'sicily2', 'hexes.json')
    hexes = json.load(open(hex_path, encoding='utf-8')); by = {h['id']: h for h in hexes}
    manual = json.load(open(os.path.join(os.path.dirname(__file__), 'features_manual.json'), encoding='utf-8'))
    is_sea = lambda h: h['terrains'] == ['sea']

    def hex_at(x, y):
        return min(hexes, key=lambda h: (h['px']['x'] - x) ** 2 + (h['px']['y'] - y) ** 2)
    def land_hex_at(x, y):
        h = hex_at(x, y)
        if not is_sea(h): return h, False
        land = [by[n] for n in h['neighbors'] if not is_sea(by[n])]
        if not land: return h, False
        return min(land, key=lambda k: (k['px']['x'] - x) ** 2 + (k['px']['y'] - y) ** 2), True

    # ---------- 1) 점 특징 ----------
    for h in hexes:
        h['features'] = {}
        h['review'] = [f for f in h.get('review', []) if not f.startswith('feat_')]
    def F(h): return h['features']
    def add_name(h, name):
        F(h).setdefault('names', [])
        if name not in F(h)['names']: F(h)['names'].append(name)
    def flag(h, f):
        if f not in h['review']: h['review'].append(f)

    for c in manual['cities']:
        for hid in c['hexes']:
            h = by[hid]; F(h)['settlement'] = 'city'; add_name(h, c['name'])
            if hid in manual.get('cityReview', []): flag(h, 'feat_city_extent')
    for v in manual['villages']:
        h, moved = land_hex_at(v['x'], v['y'])
        if F(h).get('settlement') != 'city': F(h)['settlement'] = 'village'
        add_name(h, v['name'])
        if moved: flag(h, 'feat_moved_from_sea')
    port_hex = {}
    for p in manual['ports']:
        h, moved = land_hex_at(p['x'], p['y'])
        port = {'name': p['name']}
        if 'capacityTrack' in p: port['capacity'] = p['capacityTrack'][0]; port['damageTrack'] = p['capacityTrack']
        else: port['capacity'] = p['capacity']
        if moved: port['symbolInHex'] = hex_at(p['x'], p['y'])['id']; flag(h, 'feat_port_symbol_in_sea')
        F(h).setdefault('ports', []).append(port); port_hex[p['name']] = h['id']
    for fp in manual['ferryPorts']:
        h, moved = land_hex_at(fp['x'], fp['y'])
        F(h)['ferryPort'] = fp['name']; port_hex[fp['name']] = h['id']
    for fl in manual['flak']:
        h = hex_at(fl['x'], fl['y']); F(h)['flak'] = max(F(h).get('flak', 0), fl['v'])
    for a in manual['aep']:
        F(hex_at(a['x'], a['y']))['aep'] = a['values']
    for n in manual['nrp']:
        h = hex_at(n['x'], n['y']); F(h)['nrp'] = {'restrictedUse': True} if n.get('restrictedUse') else True
    for s in manual['seaMines']: F(hex_at(s['x'], s['y']))['seaMines'] = True
    for s in manual['dangerous']: F(hex_at(s['x'], s['y']))['dangerous'] = True
    for h in hexes:
        if 'ports' in F(h) and len(F(h)['ports']) == 1: F(h)['port'] = F(h).pop('ports')[0]
    ferry_routes = [{'from': port_hex[a], 'to': port_hex[b], 'names': [a, b]} for a, b in manual['ferryRoutes']]

    # ---------- 2) 헥스변 ----------
    khaki, dark, rail, water = load_masks(raw)
    # 물 = 바다·하천 공통 색. 폭으로 구분: 중심에서 가장자리까지 10px 이상인 '넓은 물'과 그 주변 = 바다/만/해협, 나머지 가는 물 = 하천
    Wt = cv2.morphologyEx(water.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    dt = cv2.distanceTransform(Wt, cv2.DIST_L2, 3)
    wide = (cv2.dilate((dt >= 10).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))) > 0) & (Wt > 0)
    river = (Wt > 0) & ~wide
    OVR = {tuple(sorted(o['hexes'], key=hexkey)): o['set'] for o in manual.get('hexsideOverrides', [])}
    sides = []; seen = set()
    for a in hexes:
        for nid in a['neighbors']:
            k = tuple(sorted([a['id'], nid], key=hexkey))
            if k in seen: continue
            seen.add(k); A, B = by[k[0]], by[k[1]]
            if is_sea(A) and is_sea(B): continue
            ax, ay, bx, byy = A['px']['x'], A['px']['y'], B['px']['x'], B['px']['y']
            mx, my = (ax + bx) / 2, (ay + byy) / 2; L = math.hypot(bx - ax, byy - ay); px, py = -(byy - ay) / L, (bx - ax) / L
            p0, p1 = (mx - px * R / 2, my - py * R / 2), (mx + px * R / 2, my + py * R / 2)
            X, Y = band(p0, p1, TH['bandHalfWidth'], TH['sideTrim'], W, H)
            s = {'id': f'{k[0]}~{k[1]}', 'hexes': list(k)}; rev = []
            both_land = not is_sea(A) and not is_sea(B)
            # 도로/소로
            kc = comps(khaki[Y, X], X, Y, TH['khakiMinPx'])
            if kc:
                kinds = []
                for c in kc:
                    o = outline_ratio(khaki, dark, c['x'], c['y'])
                    kinds.append('road' if (o or 0) >= TH['roadOutline'] else 'track')
                    if o is not None and TH['roadOutlineReview'][0] <= o <= TH['roadOutlineReview'][1]: rev.append('road_or_track')
                    if c['ext'] > TH['alongSideExt']: rev.append('road_along_hexside')
                if 'road' in kinds: s['road'] = True
                if 'track' in kinds: s['track'] = True
                if not both_land: rev.append('road_touches_sea_hex')
            # 철도
            if comps(rail[Y, X], X, Y, TH['railMinPx']):
                s['railroad'] = True
                if not both_land: rev.append('rail_touches_sea_hex')
            # 헥스변 전체가 물(바다) → 통행 불가 (OCS 6.2c/6.2d: 육지가 조금이라도 있으면 해안선 물은 무시)
            if both_land and float(Wt[Y, X].mean()) >= 0.9:
                s['seaBlocked'] = True
            # 소하천: 두 헥스 중심을 잇는 선분이 가는 물(하천)을 지나면 그 헥스변 = 하천
            elif both_land:
                X2, Y2 = band((ax, ay), (bx, byy), 1.5, 0.0, W, H)
                n_center = int(river[Y2, X2].sum())
                if n_center >= TH['riverCenterMinPx']:
                    s['river'] = True
                    if n_center < TH['riverGrazingPx']: rev.append('river_grazing')
            ovr = OVR.get(k)
            if ovr:
                for kk, vv in ovr.items():
                    if vv: s[kk] = vv
                    else: s.pop(kk, None)
            if s.get('river') and (A.get('coastal') or B.get('coastal')) and not ovr and float(Wt[Y, X].mean()) >= 0.4: rev.append('river_or_bay')
            if rev: s['review'] = sorted(set(rev))
            if len(s) > 2: sides.append(s)

    with open(hex_path, 'w', encoding='utf-8') as f:
        f.write(dump_hexes([{**h, 'review': h['review']} if h['review'] else {k: v for k, v in h.items() if k != 'review'} for h in hexes]))
    out = {'schemaVersion': 1,
           'rules': {'road': 'OCS 6.2a — 도로로 연결된 헥스변', 'track': 'TEC: Railroad or Track 비용 1', 'railroad': 'TEC: Railroad or Track 비용 1 + 철도수송(13.3)',
                     'seaBlocked': '헥스변 전체가 바다 — 지상 이동 불가(페리 노선 제외)', 'river': 'Minor River 헥스변 (+3/+5/+1). 지도의 강이 두 헥스 중심을 잇는 선분과 교차하면 그 헥스변을 하천으로 봄'},
           'ferryRoutes': ferry_routes, 'hexsides': sides}
    with open(os.path.join(root, 'data', 'sicily2', 'hexsides.json'), 'w', encoding='utf-8') as f:
        f.write('{\n')
        for key in ('schemaVersion', 'rules', 'ferryRoutes'):
            f.write(f'  {json.dumps(key)}: {json.dumps(out[key], ensure_ascii=False)},\n')
        f.write('  "hexsides": [\n' + ',\n'.join('    ' + json.dumps(s, ensure_ascii=False, separators=(", ", ": ")) for s in sides) + '\n  ]\n}\n')

    # ---------- 3) 검수용 출력 ----------
    edir = os.path.join(root, 'docs', 'extraction'); os.makedirs(edir, exist_ok=True)
    ov = img.copy(); d = ImageDraw.Draw(ov, 'RGBA')
    for s in sides:
        A, B = by[s['hexes'][0]], by[s['hexes'][1]]
        ax, ay, bx, byy = A['px']['x'], A['px']['y'], B['px']['x'], B['px']['y']
        mx, my = (ax + bx) / 2, (ay + byy) / 2; L = math.hypot(bx - ax, byy - ay); px, py = -(byy - ay) / L, (bx - ax) / L
        seg = [(mx - px * R / 2, my - py * R / 2), (mx + px * R / 2, my + py * R / 2)]
        if s.get('river'): d.line(seg, fill=(0, 90, 255, 230), width=10)
        if s.get('seaBlocked'): d.line(seg, fill=(0, 0, 0, 255), width=6)
        dots = [c for c, on in (((0, 0, 0), s.get('road')), ((240, 150, 0), s.get('track')), ((220, 0, 0), s.get('railroad'))) if on]
        for i, c in enumerate(dots):
            ox = (i - (len(dots) - 1) / 2) * 16
            d.ellipse((mx + ox - 8, my - 8, mx + ox + 8, my + 8), fill=c + (255,), outline=(255, 255, 255, 255))
        if s.get('review'): d.rectangle((mx - 5, my + 10, mx + 5, my + 20), fill=(255, 0, 255, 255))
    for h in hexes:
        x, y = h['px']['x'], h['px']['y']; f = h['features']
        if f.get('settlement') == 'city': d.regular_polygon((x, y, 22), 4, fill=(60, 60, 60, 200), outline=(255, 255, 255, 255))
        if f.get('settlement') == 'village': d.ellipse((x - 10, y - 10, x + 10, y + 10), fill=(90, 90, 90, 220), outline=(255, 255, 255, 255))
        if 'port' in f or 'ports' in f: d.ellipse((x + 14, y - 30, x + 34, y - 10), fill=(180, 0, 30, 255))
        if 'review' in h and any(r.startswith('feat_') for r in h['review']): d.rectangle((x - 30, y + 20, x - 18, y + 32), fill=(255, 0, 255, 255))
    ov.reduce(2).save(os.path.join(edir, 'features_overlay_half.jpg'), quality=85)
    with open(os.path.join(edir, 'hexside_review.csv'), 'w', encoding='utf-8-sig') as f:
        f.write('hexside,features,flags\n')
        for s in sides:
            if s.get('review'):
                f.write(f"{s['id']},{'|'.join(k for k in ('road', 'track', 'railroad', 'river', 'seaBlocked') if s.get(k))},{'|'.join(s['review'])}\n")
    from collections import Counter
    print('hexsides with features:', len(sides), Counter(k for s in sides for k in ('road', 'track', 'railroad', 'river', 'seaBlocked') if s.get(k)))
    print('hexside review:', Counter(r for s in sides for r in s.get('review', [])))
    print('settlements:', Counter(h['features'].get('settlement') for h in hexes if h['features'].get('settlement')))
    print('ports:', sum(('port' in h['features']) + len(h['features'].get('ports', [])) for h in hexes),
          'hex review:', Counter(r for h in hexes for r in h.get('review', [])))

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--root', default='.')
    main(ap.parse_args().root)
