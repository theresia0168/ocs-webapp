"""
Sicily II (OCS) 지도 이미지 → 헥스 지형 JSON 추출기
사용법 (01_Sicily II_WebApp 루트에서):
  pip install numpy opencv-python pillow
  python tools/map-extract/extract_hexes.py
출력: data/sicily2/hexes.json, data/sicily2/map_meta.json, docs/extraction/*
격자 값은 VASSAL 모듈 buildFile.xml의 HexGrid 정의(dx/dy/x0/y0)를 그대로 사용.
"""
import json, math, os, argparse
import numpy as np, cv2
from PIL import Image, ImageFilter, ImageDraw
Image.MAX_IMAGE_PIXELS = None

# ---------------- 격자 (VASSAL HexGrid: sideways=false, stagger=true) ----------------
DX, DY, X0, Y0 = 94.9, 109.7, 71.0, 57.0      # px, 원본 5952x3848 기준
R = DX / 1.5                                   # flat-top 헥스 외접반지름
MAX_ROW = 35

def center(rc, rr):            # rc/rr = VASSAL 내부 0-based 열/행
    return X0 + rc * DX, Y0 + rr * DY + (DY / 2 if rc % 2 else 0)
def label(rc, rr):             # 지도 인쇄 번호 (col.row), 행은 아래→위로 증가
    return rc + 1, (MAX_ROW - rr if rc % 2 == 0 else MAX_ROW - 1 - rr)
def corners(cx, cy):
    return [(cx + R * math.cos(math.radians(60 * i)), cy + R * math.sin(math.radians(60 * i))) for i in range(6)]
def all_hexes(W, H):
    for rc in range(0, 64):
        for rr in range(-1, 37):
            cx, cy = center(rc, rr)
            if -DX / 2 < cx < W + DX / 2 and -DY / 2 < cy < H + DY / 2:
                c, r = label(rc, rr)
                if c >= 1 and r >= 1:
                    yield c, r, cx, cy
def neighbors(c, r, exists):
    a, b = (r, r - 1) if c % 2 == 1 else (r, r + 1)
    cand = [(c, r + 1), (c + 1, a), (c + 1, b), (c, r - 1), (c - 1, b), (c - 1, a)]
    return [f'{x}.{y:02d}' for x, y in cand if f'{x}.{y:02d}' in exists]

# ---------------- 범례 색상 프로토타입 (BoxBlur(4) 후 평균색) ----------------
PROTOS = {
    'sea':      [(163, 208, 228), (185, 218, 233), (148, 184, 198)],
    'open':     [(210, 208, 177), (221, 221, 186)],
    'lowhills': [(145, 154, 124), (141, 155, 124)],
    'hills':    [(185, 178, 150), (189, 177, 146)],
    'rough':    [(194, 158, 85), (206, 178, 121)],
    'mountain': [(169, 137, 61), (162, 115, 36), (152, 97, 24), (135, 88, 20)],
}
NAMES = list(PROTOS)
LAVA_RGB = (71, 40, 28)   # 범례 Lava Flow 채움색(팔레트 정확값)

# 지도 위 게임 보조 표(오프맵 디스플레이) 영역: 지형 판정에서 제외
DISPLAYS = {
 'turn_record_track': (12, 12, 368, 1317), 'air_barrage_shipping': (707, 37, 1700, 412),
 'sardinia_airfields': (1806, 30, 2250, 370), 'central_italy': (2279, 30, 2899, 775),
 'south_italy_airfields': (2923, 30, 3456, 370), 'title': (3486, 75, 4223, 475),
 'toe_holding_box': (5590, 30, 5952, 835), 'messina_port_table': (4335, 75, 4885, 175),
 'trapani_port_table': (457, 900, 1005, 1030), 'palermo_port_table': (1957, 857, 2499, 987),
 'reggio_port_table': (5397, 1212, 5947, 1337), 'catania_augusta_syracuse_tables': (5372, 1687, 5947, 2099),
 'marsala_port_table': (12, 2279, 512, 2404), 'terrain_key': (30, 2786, 392, 3823),
 'tunisia_box': (412, 2806, 1324, 3823), 'floating_forces': (1344, 3168, 2599, 3823),
 'porto_empedocle_port_table': (1404, 2918, 1954, 3048), 'licata_port_table': (2878, 3328, 3423, 3461),
 'pantelleria_airfields': (2623, 3485, 3086, 3823), 'malta_airfields': (3098, 3485, 3623, 3823)}
ISLAND_ZONES = [(4150, 0, 4450, 220)]   # Isola Lipari / Isola Vulcano (작은 섬 보존)

TH = dict(landMin=0.05, nubMin=0.02, nubSure=0.06, lavaNubMin=0.01, lavaSure=0.05, coastalSeaMin=0.03, colorMaxDist=32, sliverBelow=0.12)

def dump_hexes(hexes):
    """헥스 1개 = 여러 줄, 필드 1개 = 1줄(값은 한 줄 압축)"""
    def norm(v):   # 71.0 → 71 (브라우저 편집기 저장 결과와 동일하게)
        if isinstance(v, float) and v.is_integer(): return int(v)
        if isinstance(v, dict): return {k: norm(x) for k, x in v.items()}
        if isinstance(v, list): return [norm(x) for x in v]
        return v
    out = []
    for o in map(norm, hexes):
        body = ',\n'.join(f'    {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False, separators=(", ", ": "))}' for k, v in o.items())
        out.append('  {\n' + body + '\n  }')
    return '[\n' + ',\n'.join(out) + '\n]\n'

def classify_pixels(blur):
    pr, pi = [], []
    for i, k in enumerate(NAMES):
        for c in PROTOS[k]: pr.append(c); pi.append(i)
    pr = np.array(pr, np.int32); pi = np.array(pi)
    H, W, _ = blur.shape; cls = np.full((H, W), -1, np.int8)
    for y in range(0, H, 256):
        b = blur[y:y + 256].reshape(-1, 1, 3).astype(np.int32)
        d = ((b - pr[None]) ** 2).sum(-1)
        c = pi[d.argmin(1)].astype(np.int8); c[np.sqrt(d.min(1)) > TH['colorMaxDist']] = -1
        cls[y:y + 256] = c.reshape(-1, W)
    return cls

def main(root):
    map_path = os.path.join(root, 'assets', 'maps', 'sicily2_map.png')
    img = Image.open(map_path).convert('RGB'); W, H = img.size
    raw = np.asarray(img).astype(np.int32)
    blur = np.asarray(img.filter(ImageFilter.BoxBlur(4))).astype(np.int32)
    cls = classify_pixels(blur)

    void = np.zeros((H, W), bool)
    for x0, y0, x1, y1 in DISPLAYS.values(): void[y0:y1, x0:x1] = True
    # 바다: 하천(가는 파란 선) 제거 위해 열림 연산 후 큰 덩어리만
    sea = cv2.morphologyEx((cls == 0).astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(sea, 8)
    keep = np.zeros(n, bool); keep[1:] = st[1:, 4] > 200000
    seaM = keep[lab]
    # 라벨·글자·선 주변 픽셀은 지형 비율 계산에서 제외(블러 오염)
    white = raw.min(-1) > 235; dark = raw.sum(-1) < 180
    red = (raw[..., 0] - raw[..., 1] > 70) & (raw[..., 0] > 100) & (raw[..., 2] < 80) & (raw[..., 1] < 60)
    noise = cv2.dilate((white | dark | red).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))) > 0
    cls0 = cls; cls = cls.copy(); cls[noise & (cls >= 1)] = -2
    land = ((cls >= 1) | (cls == -2)) & ~void
    lc = cv2.morphologyEx(land.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(lc, 8)
    keep = np.zeros(n, bool)
    for i in range(1, n):
        x, y, w, h, a = st[i]
        inz = any(x < zx1 and x + w > zx0 and y < zy1 and y + h > zy0 for zx0, zy0, zx1, zy1 in ISLAND_ZONES)
        keep[i] = a > 8000 or (inz and a > 300)
    land &= keep[lab]
    lava = (raw[..., 0] == LAVA_RGB[0]) & (raw[..., 1] == LAVA_RGB[1]) & (raw[..., 2] == LAVA_RGB[2])
    # 용암: 범례색은 디더링되어 있고 마을 아이콘 등에도 점처럼 섞여 있음 → 7x7 밀도 30% 이상인 곳만
    lava = cv2.blur(lava.astype(np.float32), (7, 7)) > 0.3
    # 지형별 마스크: 경계 블러로 생기는 가는 띠(가짜 중간색)를 열림 연산으로 제거
    kern = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
    tmask = {NAMES[k]: cv2.morphologyEx(((cls == k) & land).astype(np.uint8), cv2.MORPH_OPEN, kern) > 0 for k in range(1, 6)}

    yy, xx = np.mgrid[-60:61, -60:61]
    IN = (np.abs(yy) <= DY / 2 * 0.92) & (np.abs(xx) <= R * 0.92 - np.abs(yy) * R / DY)
    meas = []
    for c, r, cx, cy in all_hexes(W, H):
        ix = np.round(cx + xx).astype(int); iy = np.round(cy + yy).astype(int)
        m = IN & (ix >= 0) & (ix < W) & (iy >= 0) & (iy < H)
        X, Y = ix[m], iy[m]; N = len(X)
        if N == 0: continue
        L = land[Y, X]
        cc = cls[Y, X][L]; cc = cc[cc >= 1]
        if len(cc) < 40: cc = cls0[Y, X][L]; cc = cc[cc >= 1]
        cnt = np.bincount(cc, minlength=6)[1:]
        mix = {NAMES[i + 1]: round(float(cnt[i]) / max(cnt.sum(), 1), 3) for i in range(5) if cnt[i]}
        area = {k: float(tmask[k][Y, X].sum()) / N for k in tmask}   # 헥스 면적 대비 비율(가는 띠 제거 후)
        meas.append(dict(id=f'{c}.{r:02d}', col=c, row=r, cx=cx, cy=cy, landFrac=L.sum() / N,
                         seaFrac=seaM[Y, X].sum() / N, voidFrac=void[Y, X].sum() / N, lavaFrac=lava[Y, X].sum() / N, mix=mix, area=area))
    exists = {h['id'] for h in meas}
    ORDER = ['open', 'lowhills', 'hills', 'rough', 'mountain', 'lava']
    hexes = []
    for h in meas:
        o = dict(id=h['id'], col=h['col'], row=h['row'], px={'x': round(h['cx'], 1), 'y': round(h['cy'], 1)})
        flags = []
        if h['landFrac'] < TH['landMin'] or not h['mix']:
            o['terrains'] = ['sea']
            if h['landFrac'] >= 0.02: flags.append('land_sliver')
            if h['voidFrac'] > 0.3:
                for k, (x0, y0, x1, y1) in DISPLAYS.items():
                    if x0 <= h['cx'] <= x1 and y0 <= h['cy'] <= y1: o['underDisplay'] = k
        else:
            pres = {k: v for k, v in h['area'].items() if v >= TH['nubMin']}
            if h['lavaFrac'] >= TH['lavaNubMin']: pres['lava'] = h['lavaFrac']
            if not pres:   # 너무 잘게 쪼개진 경우: 다수결 지형 하나
                pres = {max(h['mix'], key=h['mix'].get): 1.0}; flags.append('no_clear_terrain')
            if any(TH['nubMin'] <= v < TH['nubSure'] for k, v in pres.items() if k != 'lava') or \
               (TH['lavaNubMin'] <= h['lavaFrac'] < TH['lavaSure']):
                flags.append('small_nub')
            if h['landFrac'] < TH['sliverBelow']: flags.append('land_sliver')
            o['terrains'] = [k for k in ORDER if k in pres]
            o['coastal'] = bool(h['seaFrac'] >= TH['coastalSeaMin'])
        o['neighbors'] = neighbors(h['col'], h['row'], exists)
        o['features'] = {}
        if flags: o['review'] = flags
        o['auto'] = {'landFrac': round(float(h['landFrac']), 3), 'seaFrac': round(float(h['seaFrac']), 3),
                     'lavaFrac': round(float(h['lavaFrac']), 3),
                     'area': {k: round(v, 3) for k, v in h['area'].items() if v >= 0.005}}
        hexes.append(o)
    hexes.sort(key=lambda o: (o['col'], o['row']))
    seaish = {o['id'] for o in hexes if o['terrains'] == ['sea'] or o['auto']['landFrac'] < TH['sliverBelow']}
    for o in hexes:   # 해안 = 바다 포함 OR 전부-바다/육지조각 헥스와 인접
        if o['terrains'] != ['sea']:
            o['coastal'] = bool(o['coastal'] or any(n in seaish and n != o['id'] for n in o['neighbors']))

    ddir = os.path.join(root, 'data', 'sicily2'); os.makedirs(ddir, exist_ok=True)
    with open(os.path.join(ddir, 'hexes.json'), 'w', encoding='utf-8') as f:
        f.write(dump_hexes(hexes))
    meta = {
        'schemaVersion': 1, 'game': 'Sicily II (OCS)', 'mapId': 'main',
        'image': {'path': 'assets/maps/sicily2_map.png', 'width': W, 'height': H},
        'grid': {'source': 'VASSAL buildFile.xml HexGrid', 'orientation': 'flat-top (columns)',
                 'dx': DX, 'dy': DY, 'x0': X0, 'y0': Y0, 'hexRadius': round(R, 3),
                 'stagger': 'VASSAL 0-based odd columns (= printed even columns) shifted down by dy/2',
                 'pixelCenter': 'x = x0 + (col-1)*dx ; odd col: y = y0 + (35-row)*dy ; even col: y = y0 + (34-row)*dy + dy/2'},
        'numbering': {'format': 'col.row (row zero-padded to 2)', 'rowDirection': 'increases upward', 'maxRow': MAX_ROW,
                      'coastalRule': 'land hex containing >=3% sea pixels or adjacent to an all-sea or land-sliver hex',
                      'neighborRule': 'odd col: (c,r±1),(c±1,r),(c±1,r-1) / even col: (c,r±1),(c±1,r),(c±1,r+1)'},
        'terrainKeys': ['sea', 'open', 'lowhills', 'hills', 'rough', 'mountain', 'lava'],
        'terrainRules': {'terrains': 'hex에 존재하는 모든 지형(면적 무관, OCS 6.2d/9.3b). 바다가 섞인 해안 헥스는 육지 지형만 기록',
                         'movement': 'terrains 중 이동비용 최대 (OCS 6.2d, 도로 이동 시 예외 6.2a)',
                         'combat': '방어자가 terrains 중 하나를 선택 — 공격 스택별(9.4b), 방어 스택용(9.4c) 각각'},
        'offMapDisplays': {k: {'x0': v[0], 'y0': v[1], 'x1': v[2], 'y1': v[3]} for k, v in DISPLAYS.items()},
        'extraction': {'method': 'legend-color nearest match on BoxBlur(4) pixels, majority within 92% inner hex', 'thresholds': TH},
        'hexCount': len(hexes)}
    with open(os.path.join(ddir, 'map_meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)

    # 검수용 오버레이 + 목록
    edir = os.path.join(root, 'docs', 'extraction'); os.makedirs(edir, exist_ok=True)
    COL = {'sea': (110, 160, 230), 'open': (245, 245, 205), 'lowhills': (110, 150, 90), 'hills': (205, 185, 140),
           'rough': (230, 160, 50), 'mountain': (130, 70, 15), 'lava': (170, 0, 40)}
    ov = img.copy(); dr = ImageDraw.Draw(ov, 'RGBA')
    for o in hexes:
        if o['terrains'] == ['sea'] and 'review' not in o: continue
        x, y = o['px']['x'], o['px']['y']
        worst = o['terrains'][-1]
        dr.polygon(corners(x, y), fill=COL[worst] + (130,), outline=(0, 0, 0, 160))
        for i, t in enumerate(o['terrains']):
            dr.rectangle((x - 30 + i * 16, y - 8, x - 16 + i * 16, y + 6), fill=COL[t] + (255,), outline=(0, 0, 0, 255))
        if o.get('coastal'): dr.ellipse((x - 6, y - 32, x + 6, y - 20), fill=(0, 60, 255, 255))
        if 'review' in o: dr.rectangle((x - 7, y + 18, x + 7, y + 32), fill=(255, 0, 255, 255))
    ov.reduce(2).save(os.path.join(edir, 'terrain_overlay_half.jpg'), quality=85)
    with open(os.path.join(edir, 'review_list.csv'), 'w', encoding='utf-8-sig') as f:
        f.write('hex,terrains,flags,landFrac,area\n')
        for o in hexes:
            if 'review' in o:
                f.write(f"{o['id']},{'|'.join(o['terrains'])},{'|'.join(o['review'])},{o['auto']['landFrac']},\"{o['auto']['area']}\"\n")
    from collections import Counter
    print('hexes', len(hexes), 'terrain present:', Counter(t for o in hexes for t in o['terrains']))
    print('terrain count per land hex:', Counter(len(o['terrains']) for o in hexes if o['terrains'] != ['sea']))
    print('flags', Counter(f for o in hexes for f in o.get('review', [])))
    print('coastal', sum(1 for o in hexes if o.get('coastal')), 'review', sum(1 for o in hexes if 'review' in o))

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--root', default='.')
    main(ap.parse_args().root)
