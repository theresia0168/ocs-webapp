"""VASSAL 시나리오 저장 파일(.vsav)을 data/sicily2/scenarios/<id>.json 으로 바꾼다.

사용: python tools/scenarios/build_scenarios.py "<모듈 폴더>"

읽는 것
- 지도 위 말: 좌표(지도 여백 100px 제외) → 먼저 VASSAL 구역(턴 트랙, 오프맵 비행장·지상 박스, 항구 피해 칸, GS·해상 수송 트랙), 아니면 가장 가까운 헥스
- 사단 보관함(Axis/Allied Divisions) 안의 유닛 → 그 포메이션 마커가 있는 곳
- 도착표(Order of Arrival) 위 유닛 → 도착 날짜(턴)와 도착 위치(본토/섬). 도착표 칸 위치는 도착표 그림을 보고 정한 y 구간
- 데드 파일 → 제거된 유닛, 오프맵 박스의 예비 마커·분견대 → 풀(pool)
- 층(layer) 상태: 보급량, 항공 기지 레벨·국적, 항공기 비활성·손상, 함선 손상, 트럭 크기·적재, 상륙정 크기, 다단계 유닛 스텝 손실(PROP StepLossN)

시작·종료 턴, 첫 플레이어, 보급원, 승리 조건 등 규칙서 6.0의 시나리오 정보는 src/scenarios/sicily2-scenarios.ts 에 있다.
⚠ 결과물은 MMP 시나리오 배치다. 공개 저장소에는 넣지 않는다.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import read_vsav  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
MOD = sys.argv[1]
EDGE = 100  # Main Map edgeWidth/edgeHeight

counters = json.load(open(os.path.join(ROOT, 'data', 'sicily2', 'counters.json'), encoding='utf-8'))
hexes = {h['id']: h for h in json.load(open(os.path.join(ROOT, 'data', 'sicily2', 'hexes.json'), encoding='utf-8'))}
boxes_peer = json.load(open(os.path.join(ROOT, 'data', 'sicily2', 'map_boxes.json'), encoding='utf-8'))

# 구역
sys.argv = [sys.argv[0]]
zones_raw = {}
import xml.etree.ElementTree as ET  # noqa: E402
root = ET.parse(os.path.join(MOD, 'buildFile.xml')).getroot()


def walk(el, mapname):
    tag = el.tag.split('.')[-1]
    if tag in ('Map', 'PrivateMap', 'PlayerHand'):
        mapname = el.get('mapName')
    if tag == 'Zone' and mapname:
        pts = [tuple(int(v) for v in p.split(',')) for p in (el.get('path') or '').split(';') if p]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        zones_raw.setdefault(mapname, []).append((el.get('name'), min(xs), min(ys), max(xs), max(ys)))
    for c in el:
        walk(c, mapname)


walk(root, None)


def zone_at(mapname, x, y):
    for name, x0, y0, x1, y1 in zones_raw.get(mapname, []):
        if name == 'Hex Grid':
            continue
        if x0 <= x <= x1 and y0 <= y <= y1:
            return name
    return None


# 턴 트랙 이름 → 턴 번호
TURN_NAMES = [z[0] for z in zones_raw['Main Map'] if re.match(r'^(July|Aug) \d+$', z[0])]
TURN_OF = {n: i + 1 for i, n in enumerate(TURN_NAMES)}

# 헥스 격자 (VASSAL HexGrid)
DX, DY, X0, Y0 = 94.9, 109.7, 71.0, 57.0


def nearest_hex(px, py):
    best = None
    c0 = round((px - X0) / DX) + 1
    for c in range(c0 - 1, c0 + 2):
        for row in range(0, 37):
            x = X0 + (c - 1) * DX
            y = Y0 + (35 - row) * DY if c % 2 == 1 else Y0 + (34 - row) * DY + DY / 2
            d = (x - px) ** 2 + (y - py) ** 2
            if best is None or d < best[0]:
                best = (d, f'{c}.{row:02d}')
    return best[1]


# 카운터 이름 → counters.json 항목
by_name = {}
for kind in ('units', 'aircraft', 'ships'):
    for c in counters[kind]:
        by_name.setdefault(c['name'], (kind, c))
formation_marker_names = {f['name']: f['formation'] for f in counters['formations']}
# 저장 파일에만 다른 이름으로 들어 있는 말(예: 'It E')은 앞면 그림으로 찾는다
by_image = {}
for kind in ('units', 'aircraft', 'ships'):
    for c in counters[kind]:
        by_image.setdefault(c['images'][0], (kind, c))

# 이미지 → 수송 포인트 수 (트럭·노새·마차·상륙정 크기 층)
IMG_POINTS = {}
for c in counters['units']:
    if c['kind'] == 'transport':
        IMG_POINTS[c['images'][0]] = c.get('points')
        if c['images'][1]:
            IMG_POINTS[c['images'][1]] = c.get('pointsFlip')
IMG_POINTS.update({'Si2 S1 R13 C08.png': 2, 'Si2 S1 R13 C08B.png': 1,
                   'Si2 S1 R13 C06.png': 1, 'Si2 S1 R13 C06B.png': 2, 'Si2 S1 R13 C05.png': 3, 'Si2 S1 R13 C03.png': 4})
# 편제 트럭·노새의 'F'(가득 참) 면: 카운터 대조표에서 확인한 면 (n → 0 앞면 / 1 뒷면)
F_SIDE = {4: 1, 16: 0, 59: 1, 75: 1, 133: 1, 140: 1, 148: 1, 154: 1, 163: 1, 195: 1}
PARTIAL_T = {'3Ta.png': 3, '2Ta.png': 2, '1Ta.png': 1, '3T Organic c.png': 3, '2T Organic c.png': 2, '1T Organic c.png': 1}
SP_LEVEL = {1: 1, 2: 2, 3: 3, 4: 4, 5: 8, 6: 12, 7: 16, 8: 20, 9: 40, 10: 60}  # 토큰 (1 SP = 4T). 9·10 = 10·15 SP 칸

# 사단 보관함 구역 → 포메이션 마커 이름
DIV_ZONE_MARKER = {'HG.Pz': 'Ge HG.Pz', 'Krnr': 'Ge KG Krnr', 'Schm': 'Ge KG Schm', '29.PG': 'Ge 29.PG', '1.FJ': 'Ge 1.FJ',
                   'US2.Arm': 'US 2.Arm', 'US82.Abn': 'US 82 Abn', 'CW1.Abn': 'CW 1.Abn', 'CW23.Arm': 'CW 23.Arm'}

# 오프맵 비행장 구역 → 기지 이름 (rules/sicily2.ts offMapBases 와 같은 이름)
AIRFIELD_BASE = {'Sardinia': 'Sardinia', 'Central Italy': 'Central', 'South Italy': 'South', 'Tunisian': 'Tunisia', 'Pantelleria': 'Pantelleria', 'Malta': 'Malta'}
GROUND_BOX = {'Central Italy Gound Units': 'Central Italy', 'The Toe Ground Units': 'The Toe', 'Tunisia Ground Units': 'Tunisia', 'Floating Forces': 'Floating Forces'}

# 시나리오 배치표(규칙서 6.0)의 '어디든 배치' 항공기 더미: VASSAL 저장 파일의 더미 좌표 → (진영, 배치 구역, 규칙서 문구)
# 구역: offmap = 자기 진영 오프맵 기지(1.4c), sicily = 시칠리아의 아군 항공 기지, sicilyOrToe = 시칠리아·토(The Toe) 아군 항공 기지,
#       toeOrOffmap = 토의 아군 항공 기지 또는 오프맵 기지, any = 아군 항공 기지 어디든(오프맵 포함)
SETUP_GROUPS = {
    'sicily2-3b': {(5199, 1964): ('axis', 'offmap', 'Based Off-Map (시나리오 3)'),
                   (5199, 2183): ('axis', 'sicily', 'Based on Sicily (시나리오 3)'),
                   (5484, 3445): ('allied', 'any', 'At any Allied Air Base (시나리오 3)')},
    'sicily2-4a': {(3681, 649): ('axis', 'offmap', 'At air bases in Off-Map Boxes (시나리오 4)'),
                   (3681, 868): ('axis', 'sicilyOrToe', 'At air bases on Sicily or The Toe (시나리오 4)'),
                   (3871, 3499): ('allied', 'any', 'At any Allied Air Base (시나리오 4)'),
                   (3966, 3554): ('allied', 'any', 'At any Allied Air Base (시나리오 4)')},
}
for _sid in ('sicily2-5b', 'sicily2-6b'):
    SETUP_GROUPS[_sid] = {(2827, 3335): ('allied', 'offmap', 'Based Off-Map (시나리오 5·6)'),
                          (2922, 3389): ('allied', 'offmap', 'Based Off-Map (시나리오 5·6)'),
                          (4535, 376): ('axis', 'toeOrOffmap', 'Based on The Toe or Off-Map (시나리오 5·6)'),
                          (4345, 485): ('axis', 'sicily', 'Based on Sicily (시나리오 5·6)'),
                          # 시나리오 5의 공수 임무기 (planes must return to base): 임무는 생략, 귀환 기지만 고름
                          (4060, 3170): ('allied', 'offmap', '공수 임무기 — 귀환 기지 (시나리오 5)'),
                          (5294, 2897): ('allied', 'offmap', '공수 임무기 — 귀환 기지 (시나리오 5)')}

# 지도 위 지상 유닛 오프맵 박스 (Main Map 구역, 지도 그림 좌표)
GROUND_BOX_RECTS = {}
for _name, _x0, _y0, _x1, _y1 in zones_raw['Main Map']:
    if _name in GROUND_BOX:
        GROUND_BOX_RECTS[GROUND_BOX[_name]] = [_x0, _y0, _x1, _y1]

# 도착표: (열, y 상한, 날짜, 도착 위치, 선택 규칙)  — 도착표 그림(Sicily II Allied OOA.png / AxOOA.png)을 보고 정한 구간
OOA = {
    'Allied Order of Arrival': [
        ('L', 200, 'July 10', 'allied', '4.3/4.4'),
        ('L', 480, 'July 14', 'allied', None),
        ('L', 9999, 'July 17', 'allied', None),   # 14 July 턴 끝에 배치 (노새) → 다음 턴
        ('R', 140, 'July 17', 'allied', None),
        ('R', 230, 'July 24', 'allied', None),
        ('R', 9999, 'July 31', 'allied', None),
    ],
    'Axis Order of Arrival': [
        ('L', 195, 'July 10', 'island', None),
        ('L', 440, 'July 10', 'mainland', None),
        ('L', 650, 'July 14', 'mainland', None),
        ('L', 9999, 'July 17', 'mainland', None),  # 14 July 턴 끝 노새
        ('R', 300, 'July 17', 'mainland', None),
        ('R', 420, 'July 21', 'mainland', None),
        ('R', 500, 'July 21', 'mainland', '4.3'),   # Alpi G (선택 규칙)
        ('R', 9999, 'July 28', 'mainland', None),
    ],
}


def ooa_slot(mapname, x, y):
    col = 'L' if x < 300 else 'R'
    for c, ymax, date, where, opt in OOA[mapname]:
        if c == col and y <= ymax:
            return date, where, opt
    return None


def lvl(p, name):
    v = p['layers'].get(name)
    return v['level'] if v else None


def shown_image(p, name):
    v = p['layers'].get(name)
    if not v or not v['level'] or v['level'] < 2 or v['level'] > len(v['images']):
        return None
    return v['images'][v['level'] - 1] or None


def build(path, sid, title):
    t = read_vsav.decode(path)
    ps = [p for p in read_vsav.pieces(t) if p['gpid'] and p['map'] and not p['map'].startswith('stack')]
    sc = {'id': sid, 'title': title, 'source': os.path.basename(path), 'startTurn': 1, 'lastTurn': len(TURN_NAMES),
          'turnNames': TURN_NAMES, 'units': [], 'aircraft': [], 'ships': [], 'dumps': [], 'airbases': [], 'ports': {},
          'victoryHexes': [], 'trainbusting': [], 'pools': {'reserveMarkers': {'allied': 0, 'axis': 0}, 'breakdowns': []},
          'markers': {}, 'unknown': [], 'notes': []}
    marker_loc = {}  # 포메이션 마커 이름 → 위치
    seq = {}

    def loc_of(p):
        """→ ('hex', id) | ('box', name) | ('dead', side) | ('ooa', (date, where, opt)) | ('pool', zone) | ('div', zone) | ('zone', name)"""
        m, x, y = p['map'], p['x'], p['y']
        if m == 'Main Map':
            bx, by = x - EDGE, y - EDGE
            z = zone_at('Main Map', bx, by)
            if z:
                return ('zone', z, (bx, by))
            return ('hex', nearest_hex(bx, by), (bx, by))
        if m in ('Allied Dead Pile', 'Axis Dead Pile'):
            return ('dead', m, None)
        if m in OOA:
            return ('ooa', ooa_slot(m, x, y), None)
        if m in ('Allied Offboard Boxes', 'Axis Offboard Boxes'):
            return ('pool', zone_at(m, x, y), None)
        if m in ('Allied Divisions', 'Axis Divisions'):
            return ('div', zone_at(m, x, y), None)
        return ('other', m, (x, y))

    # 1차: 포메이션 마커 위치
    for p in ps:
        if p['name'] in formation_marker_names:
            marker_loc[p['name']] = loc_of(p)

    def resolve(p):
        loc = loc_of(p)
        if loc[0] == 'div':
            mk = DIV_ZONE_MARKER.get(loc[1] or '')
            if mk and mk in marker_loc:
                return marker_loc[mk]
            sc['notes'].append(f"{p['name']}: 사단 보관함 '{loc[1]}'의 포메이션 마커 위치를 못 찾음")
        return loc

    for p in ps:
        name = p['name']
        loc = resolve(p)
        if name in formation_marker_names:
            continue
        # ---- 마커류 ----
        if name in ('Allied Supply', 'Axis Supply'):
            side = 'allied' if name.startswith('Allied') else 'axis'
            tokens = SP_LEVEL.get(lvl(p, 'Increase') or 4, 4)
            sc['dumps'].append({'side': side, 'loc': place(loc), 'tokens': tokens})
            continue
        if name == 'Airbase':
            level = lvl(p, 'Change Size') or 1
            nat = lvl(p, 'Change Nationality') or 1
            if loc[0] == 'hex':
                sc['airbases'].append({'hex': loc[1], 'side': 'axis' if nat == 1 else 'allied', 'level': level})
            else:
                sc['notes'].append(f'항공 기지 마커가 헥스 밖({loc[1]})에 있음 — 무시')
            continue
        if name == 'Port Hits':
            sc['markers'].setdefault('portHits', []).append(loc[2] if loc[2] else None)
            continue
        if name == 'Turn':
            if loc[0] == 'zone' and loc[1] in TURN_OF:
                sc['startTurn'] = TURN_OF[loc[1]]
                sc['markers']['turnFlipped'] = (lvl(p, 'Flip') or 1) == 2
            continue
        if name in ('Allied GS Avail', 'Axis GS Avail', 'Allied Sea Cap', 'Axis Sea Cap', 'Allied Rail Cap', 'Axis Rail Cap'):
            sc['markers'].setdefault(name, []).append(loc[1] if loc[0] == 'zone' else (loc[0], loc[1], loc[2]))
            continue
        if name == 'Victory Hex Marker':
            if loc[0] == 'hex':
                sc['victoryHexes'].append(loc[1])
            continue
        if name.startswith('Interdiction'):
            if loc[0] == 'hex':
                sc['trainbusting'].append({'hex': loc[1], 'bySide': 'allied' if 'Allied' in name else 'axis', 'vassal': name})
            continue
        if name in ('Allied Reserve', 'Axis Reserve'):
            side = 'allied' if name.startswith('Allied') else 'axis'
            if loc[0] == 'hex':
                sc['markers'].setdefault('reserveAt', []).append({'side': side, 'hex': loc[1]})
            elif loc[0] == 'ooa' and loc[1]:
                sc['markers'].setdefault('reserveArrivals', []).append({'side': side, 'turn': TURN_OF.get(loc[1][0])})
            else:
                sc['pools']['reserveMarkers'][side] += 1
            continue
        if name in ('Boundary', 'Hex Outline Solid', 'Hex Outline Dashed', 'Hex Fill Translucent', 'Label', 'KTX Marker', 'Circle Marker') or name.startswith('Step Loss'):
            continue
        hit = by_name.get(name) or by_image.get(p['image'])
        if not hit:
            sc['unknown'].append({'name': name, 'loc': place(loc)})
            continue
        kind, c = hit
        seq[c['id']] = seq.get(c['id'], 0) + 1
        uid = c['id'] + (f"_{seq[c['id']]}" if seq[c['id']] > 1 else '')
        pl = place(loc)
        if kind == 'aircraft':
            rec = {'counter': c['n'], 'id': uid, 'reduced': lvl(p, 'Step Loss') == 2, 'inactive': lvl(p, 'Mark Inactive') == 2}
            if loc[0] == 'zone':
                z = loc[1]
                base = next((v for k, v in AIRFIELD_BASE.items() if z.startswith(k)), None)
                if base:
                    rec['base'] = f'off:{base}'
                    rec['inactive'] = rec['inactive'] or z.endswith('Inactive')
                else:
                    rec['base'] = None; rec['loc'] = pl
            elif loc[0] == 'hex':
                rec['base'] = loc[1]
            else:
                rec['base'] = None; rec['loc'] = pl
            if rec.get('base') and not rec['base'].startswith('off:') and rec['base'] not in {b['hex'] for b in sc['airbases']}:
                rec['pile'] = rec['base']; rec['base'] = None  # 항공 기지가 없는 헥스에 쌓여 있음 → 아래에서 배치 구역 지정
                rec['pileXY'] = [p['x'], p['y']]
            sc['aircraft'].append(rec)
            continue
        if kind == 'ships':
            rec = {'counter': c['n'], 'id': uid, 'loc': pl, 'damaged': lvl(p, 'Damaged') == 2}
            sz = shown_image(p, 'Increase Size')
            if sz:
                rec['capacity'] = IMG_POINTS.get(sz)
            if lvl(p, 'Deployed') == 2:
                rec['deployed'] = True
            sc['ships'].append(rec)
            continue
        if pl.get('pool'):
            if c.get('breakdown'):
                sc['pools']['breakdowns'].append(c['n'])
            else:
                sc['unknown'].append({'name': name, 'loc': pl})
            continue
        rec = {'counter': c['n'], 'id': uid, 'loc': pl}
        steps_prop = next((v for k, v in p['props'].items() if k.startswith('StepLoss') and k[-1].isdigit()), None)
        if steps_prop and steps_prop.isdigit() and int(steps_prop) > 0:
            rec['stepsLost'] = int(steps_prop)
        if lvl(p, 'Move Mode') == 2:
            rec['orientation'] = 'move'
        if c['kind'] == 'transport':
            szimg = shown_image(p, 'Increase Size') or shown_image(p, 'Change Size')
            if szimg and IMG_POINTS.get(szimg):
                rec['points'] = IMG_POINTS[szimg]
            fill = shown_image(p, 'Full') or shown_image(p, 'Fill Level')
            pts = rec.get('points', c.get('points') or 1)
            if fill in PARTIAL_T:
                rec['loadedT'] = PARTIAL_T[fill]
            elif fill == 'Full T2a.png':
                rec['loadedT'] = int(pts * 4)
            elif c['n'] in F_SIDE:
                shown = fill or c['images'][0]
                side_shown = 0 if shown == c['images'][0] else 1
                if side_shown == F_SIDE[c['n']]:
                    rec['loadedT'] = int(pts * 4)
        sc['units'].append(rec)

    # 비행장·항공 기지 밖에 쌓인 항공기 = 시나리오 배치표의 '어디든 배치' 항공기 (규칙서 6.0).
    # VASSAL은 이 더미를 지도 빈 곳에 쌓아 두므로, 더미 위치 → 배치 구역을 규칙서대로 정한다. 실제 기지는 시작 전에 플레이어가 고른다.
    by_a = {c['n']: c for c in counters['aircraft']}
    groups = SETUP_GROUPS.get(sid, {})
    sc['setupGroups'] = {}
    unknown_piles = 0
    for a in sc['aircraft']:
        if a.get('base') or a.get('loc', {}).get('arrives') or a.get('loc', {}).get('dead'):
            continue
        c = by_a[a['counter']]
        if 'CV-' in c['name']:
            a['setup'] = 'carrier'  # 3.4b 항모 탑재기는 자기 항모에만
            sc['setupGroups']['carrier'] = {'side': 'allied', 'where': 'carrier', 'label': '항모 탑재 (3.4b)'}
            continue
        xy = tuple(a.get('pileXY') or ())
        g = groups.get(xy)
        if not g:
            g = (c['side'], 'any', '기지 미지정 (규칙서 배치표에 없는 더미)')
            unknown_piles += 1
        key = f'{g[0]}:{g[1]}'
        sc['setupGroups'][key] = {'side': g[0], 'where': g[1], 'label': g[2]}
        a['setup'] = key
    if unknown_piles:
        sc['notes'].append(f'규칙서 배치표와 맞추지 못한 항공기 {unknown_piles}기: 아무 아군 기지에 배치하도록 둠')
    # 예비 마커: 그 헥스의 같은 진영 유닛 → 예비 모드
    by_n = {c['n']: c for c in counters['units']}
    for r in sc['markers'].get('reserveAt', []):
        for u in sc['units']:
            if u['loc'].get('hex') == r['hex'] and by_n[u['counter']]['side'] == r['side']:
                u['mode'] = 'reserve'
    # 항구 피해 마커: 지도 보조표 칸(map_boxes.json) → 항구 헥스와 피해 수
    for pt in sc['markers'].pop('portHits', []):
        if not pt:
            continue
        found = False
        for pname, tbl in boxes_peer['portDamageTables'].items():
            for i, (x0, y0, x1, y1) in enumerate(tbl['cells']):
                if x0 - 10 <= pt[0] <= x1 + 10 and y0 - 10 <= pt[1] <= y1 + 10:
                    sc['ports'][tbl['hex']] = {'hits': i, 'name': pname}
                    found = True
        if not found:
            sc['notes'].append(f'항구 피해 마커 위치를 해석 못 함: {pt}')
    # GS·해상 수송 트랙: 지도 보조표 칸(map_boxes.json)으로 해석
    def track_value(pt, cells):
        best = None
        for i, (x0, y0, x1, y1) in enumerate(cells):
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            d = (cx - pt[0]) ** 2 + (cy - pt[1]) ** 2
            if best is None or d < best[0]:
                best = (d, i)
        return best[1] if best and best[0] < 150 ** 2 else None
    # 트랙 마커 → 값
    for key, vals in list(sc['markers'].items()):
        if key.endswith(('GS Avail', 'Sea Cap', 'Rail Cap')):
            out = []
            for v in vals:
                if not isinstance(v, str) and key.endswith('GS Avail') and v[2]:
                    out.append({'value': track_value(v[2], boxes_peer['airBarrageTrack']['cells']), 'xy': v[2]})
                    continue
                m = re.match(r'Avail (Air Barrages|Shipping) (\d+)\s*(SP|T)?$', v) if isinstance(v, str) else None
                out.append({'zone': v, 'value': int(m.group(2)) if m else None, 'unit': (m.group(3) if m else None)} if isinstance(v, str) else {'raw': v})
            sc['markers'][key] = out
    return sc


def place(loc):
    k = loc[0]
    if k == 'hex':
        return {'hex': loc[1]}
    if k == 'zone':
        z = loc[1]
        if z in GROUND_BOX:
            return {'box': GROUND_BOX[z]}
        return {'zone': z}
    if k == 'dead':
        return {'dead': True}
    if k == 'ooa':
        if not loc[1]:
            return {'ooa': None}
        date, where, opt = loc[1]
        d = {'arrives': TURN_OF.get(date), 'arrivesDate': date, 'entry': where}
        if opt:
            d['optional'] = opt
        return d
    if k == 'pool':
        return {'pool': loc[1]}
    return {'other': loc[1], 'xy': loc[2]}


SCEN = [
    ('Scen 1a No FoW.vsav', 'sicily2-1a', 'Scenario 1a'),
    ('Scen 2a No FoW.vsav', 'sicily2-2a', 'Scenario 2a'),
    ('Scen 3b No FoW.vsav', 'sicily2-3b', 'Scenario 3b'),
    ('Scen 4a No FoW.vsav', 'sicily2-4a', 'Scenario 4a'),
    ('Scen 5b No FoW.vsav', 'sicily2-5b', 'Scenario 5b'),
    ('Scen 6b No FoW.vsav', 'sicily2-6b', 'Scenario 6b'),
]
outdir = os.path.join(ROOT, 'data', 'sicily2', 'scenarios')
os.makedirs(outdir, exist_ok=True)
index = []
for f, sid, title in SCEN:
    sc = build(os.path.join(MOD, f), sid, title)
    json.dump(sc, open(os.path.join(outdir, sid + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    summary = {'id': sid, 'title': title, 'startTurn': sc['startTurn'], 'startDate': TURN_NAMES[sc['startTurn'] - 1],
               'units': len(sc['units']), 'aircraft': len(sc['aircraft']), 'ships': len(sc['ships']), 'unknown': len(sc['unknown'])}
    index.append(summary)
    print(summary)
json.dump(index, open(os.path.join(outdir, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
json.dump({'_note': '지상 유닛 오프맵 박스 (VASSAL Main Map 구역 = 지도 그림 px [x0,y0,x1,y1]). build_scenarios.py가 생성', 'boxes': GROUND_BOX_RECTS},
          open(os.path.join(ROOT, 'data', 'sicily2', 'offmap_boxes.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
