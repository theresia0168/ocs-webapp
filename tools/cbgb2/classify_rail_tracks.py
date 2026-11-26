"""Case Blue + GBII: 철도 헥스변의 단선·복선 판별.

지도에서 복선(multi-track)은 침목이 걸친 검붉은 선 두 줄, 단선은 가는 선 한 줄에 X 표시다.
hexsides.json에서 railroad인 헥스변마다, 지도 그림에서 그 헥스변을 따라(선로를 가로질러) 붉은 선의 폭을 잰다:
  - 헥스변 중앙선에서 양옆으로 조금씩 옮긴 여러 줄을 재고 가운데값을 쓴다 (단선의 X 표시·복선의 침목이 한두 줄에만 걸리므로)
  - 붉은 구간이 둘로 나뉘거나, 한 덩어리의 폭이 단선보다 훨씬 넓으면 복선
그 뒤 한 번 다듬는다: 이웃한 철도 헥스변(같은 헥스를 지나는)이 모두 반대 판정이면 따라간다.

결과: tools/cbgb2/rail_tracks.json (헥스변 id → 측정값·판정). --apply를 주면 data/cbgb2/hexsides.json의
railroad 헥스변에 multiTrack: true를 더한다 (다른 값은 건드리지 않고, 단선은 속성 없음).

사용: python tools/cbgb2/classify_rail_tracks.py "<모듈 images 폴더>" [--apply]
"""
import json
import math
import os
import sys
from collections import defaultdict

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
D = os.path.join(ROOT, 'data', 'cbgb2')
BOARD_IMG = {'GB West': 'Map-GBIIa.jpg', 'GB East edge': 'Map-GBIIb.jpg', 'CB NW': 'Map-CB1.jpg',
             'CB NE': 'Map-CB2.jpg', 'CB SW': 'Map-CB3.jpg', 'CB SE': 'Map-CB4.jpg'}
HALF = 30            # 헥스변을 따라 재는 반길이 (px) — 헥스변 길이 약 61
OFFSETS = (-9, -6, -3, 0, 3, 6, 9)   # 헥스변 중앙선에서 선로 방향으로 옮긴 줄들
SINGLE_MAX = 8       # 단선: 붉은 선 한 줄의 폭 (약 4–6px)
CENTRAL = 13         # 빠진 철도 후보: 선로가 헥스변 가운데에서 이 안쪽을 지나야 '확실한 후보'
DOUBLE_MIN, DOUBLE_MAX = 11, 26   # 복선: 두 줄의 바깥 끝에서 끝까지 (약 15–18px, 비스듬히 지나면 더 넓다)


def red_mask(a):
    r, g, b = a[..., 0].astype(int), a[..., 1].astype(int), a[..., 2].astype(int)
    # 선로의 검붉은 색만: 언덕의 갈색(초록 성분이 큼)과 도로의 황갈색은 뺀다
    return (r > 85) & (r - g > 48) & (r - b > 40) & (g < 72) & (b < 80)


def measure(mask, ax, ay, bx, by, centers=None):
    """헥스 중심 A·B 사이 헥스변에서: 줄마다 (붉은 구간 수, 바깥 폭)"""
    H, W = mask.shape
    mx, my = (ax + bx) / 2, (ay + by) / 2
    dl = math.hypot(bx - ax, by - ay)
    ux, uy = (bx - ax) / dl, (by - ay) / dl      # 선로 방향 (A→B)
    tx, ty = -uy, ux                             # 헥스변 방향
    t = np.arange(-HALF, HALF + 1)
    out = []
    for o in OFFSETS:
        px = np.round(mx + o * ux + t * tx).astype(int)
        py = np.round(my + o * uy + t * ty).astype(int)
        if px.min() < 0 or py.min() < 0 or px.max() >= W or py.max() >= H:
            return None
        row = mask[py, px]
        idx = np.flatnonzero(row)
        if not len(idx):
            out.append('N')
            continue
        runs = 1 + int((np.diff(idx) > 3).sum())      # 3px 이하 틈은 같은 구간으로
        span = int(idx[-1] - idx[0] + 1)
        if centers is not None:                       # 붉은 선이 헥스변의 어디를 지나는가 (가운데 = 0)
            centers.append((int(idx[0]) + int(idx[-1])) / 2 - HALF)
        # 한 줄의 꼴: 단선 = 가는 한 구간, 복선 = 두 구간(또는 침목이 메운 한 덩어리)이 알맞은 폭 안에.
        # 그보다 넓으면 선로가 아니라 승리 점수 숫자·도시 그림·다른 선로가 섞인 것 → 모름
        if runs == 1 and span <= SINGLE_MAX:
            out.append('S')
        elif runs <= 2 and DOUBLE_MIN <= span <= DOUBLE_MAX:
            out.append('D')
        else:
            out.append('?')
    return out


def main():
    img_dir = sys.argv[1]
    apply = '--apply' in sys.argv
    hexes = {h['id']: h for h in json.load(open(os.path.join(D, 'hexes.json'), encoding='utf-8'))}
    hs_path = os.path.join(D, 'hexsides.json')
    hs_text = open(hs_path, encoding='utf-8', newline='').read()
    hs = json.loads(hs_text)
    meta = json.load(open(os.path.join(D, 'map_meta.json'), encoding='utf-8'))
    rails = [s for s in hs['hexsides'] if s.get('railroad')]
    res = {}
    for b in meta['tiles']['boards']:
        im = np.asarray(Image.open(os.path.join(img_dir, BOARD_IMG[b['name']])).convert('RGB'))
        mask = red_mask(im)
        n = 0
        for s in rails:
            if s['id'] in res:
                continue
            a, c = hexes[s['hexes'][0]], hexes[s['hexes'][1]]
            m = measure(mask, a['px']['x'] - b['x'], a['px']['y'] - b['y'], c['px']['x'] - b['x'], c['px']['y'] - b['y'])
            if m is None:
                continue
            nS, nD = m.count('S'), m.count('D')
            # 줄의 과반이 같은 꼴이어야 판정. 아니면 모름(None) — 아래에서 이웃을 따라간다
            multi = True if nD >= 4 else False if nS >= 4 else None
            res[s['id']] = {'rows': ''.join(m), 'multi': multi}
            n += 1
        print(b['name'], n, flush=True)
        del im, mask

    # 다듬기: 같은 헥스를 지나는 이웃 철도 헥스변이 둘 이상이고 모두 반대 판정이면 따라간다
    by_hex = defaultdict(list)
    for s in rails:
        for h in s['hexes']:
            by_hex[h].append(s['id'])
    unknown = sum(1 for r in res.values() if r['multi'] is None)
    flips = filled = 0
    for _ in range(4):
        change = {}
        for s in rails:
            r = res.get(s['id'])
            if not r:
                continue
            nb = [res[i]['multi'] for h in s['hexes'] for i in by_hex[h] if i != s['id'] and i in res and res[i]['multi'] is not None]
            if r['multi'] is None:
                # 모름: 판정된 이웃의 다수를 따른다 (이웃이 없거나 반반이면 다음 바퀴로)
                if nb and nb.count(True) != nb.count(False):
                    change[s['id']] = nb.count(True) > nb.count(False)
            elif len(nb) >= 2 and all(v != r['multi'] for v in nb):
                change[s['id']] = not r['multi']
        for i, v in change.items():
            if res[i]['multi'] is None:
                filled += 1
            else:
                flips += 1
            res[i]['multi'] = v
            res[i]['from'] = 'neighbors'
    left = 0
    for r in res.values():
        if r['multi'] is None:      # 끝까지 모르면 단선으로 (보수적으로 — 복선은 수송량을 절반만 쓰게 하는 이득이라)
            r['multi'] = False
            r['from'] = 'default'
            left += 1

    multi = sum(1 for r in res.values() if r['multi'])
    print('rail sides', len(rails), 'measured', len(res), 'multi', multi, 'single', len(res) - multi, '| unknown at first', unknown, 'filled from neighbors', filled, 'flipped', flips, 'defaulted to single', left)
    json.dump({'note': '철도 헥스변의 단선·복선 판별 (classify_rail_tracks.py) — rows = 줄마다의 꼴 (S 단선, D 복선, N 붉은 선 없음, ? 모름), from = 그림이 아니라 이웃·기본값으로 정한 경우',
               'sides': res}, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rail_tracks.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    if apply:
        multi_ids = {i for i, r in res.items() if r['multi']}
        out, n = apply_text(hs_text, multi_ids)
        open(hs_path, 'w', encoding='utf-8', newline='').write(out)
        print('apply: multiTrack on', n, 'hexsides ->', hs_path)


def apply_text(text, multi_ids):
    """hexsides.json 글에서 줄 단위로 multiTrack만 붙이거나 뗀다 (헥스변 하나가 한 줄 — 다른 값·줄바꿈은 그대로)"""
    out, n = [], 0
    for line in text.split('\n'):
        if line.startswith('{"id":"'):
            line = line.replace(',"multiTrack":true', '')
            sid = line[7:line.index('"', 7)]
            if sid in multi_ids and '"railroad":true' in line:
                line = line.replace('"railroad":true', '"railroad":true,"multiTrack":true', 1)
                n += 1
        out.append(line)
    return '\n'.join(out), n


def audit(img_dir):
    """철도 헥스변 자체의 검수 보조 (데이터는 고치지 않는다): 지도 그림에는 선로가 지나는데 railroad가 아닌 헥스변(missing)과,
    railroad인데 그림에 선로가 안 보이는 헥스변(suspect)을 tools/cbgb2/rail_audit.json에 적는다.
    선로가 헥스변을 가로지르면 일곱 줄 대부분이 단선(S)이나 복선(D) 꼴로 나온다 — 여섯 줄 이상이면 후보로 친다
    (헥스 꼭짓점 근처를 지나는 선로는 이웃 헥스변에도 걸릴 수 있어, 후보는 지도와 대조해 확인할 것)."""
    hexes = {h['id']: h for h in json.load(open(os.path.join(D, 'hexes.json'), encoding='utf-8'))}
    hs = json.load(open(os.path.join(D, 'hexsides.json'), encoding='utf-8'))
    meta = json.load(open(os.path.join(D, 'map_meta.json'), encoding='utf-8'))
    rail_ids = {s['id'] for s in hs['hexsides'] if s.get('railroad')}
    pairs = {}
    for h in hexes.values():
        for n in h['neighbors']:
            if n in hexes:
                pairs['~'.join(sorted((h['id'], n)))] = (h['id'], n)
    known = {'~'.join(sorted(s['hexes'])): s['id'] for s in hs['hexsides']}
    rows, offs = {}, {}
    for b in meta['tiles']['boards']:
        im = np.asarray(Image.open(os.path.join(img_dir, BOARD_IMG[b['name']])).convert('RGB'))
        mask = red_mask(im)
        for key, (ha, hb) in pairs.items():
            if key in rows:
                continue
            a, c = hexes[ha], hexes[hb]
            if not (b['x'] - 100 <= a['px']['x'] <= b['x'] + b['w'] + 100 and b['y'] - 100 <= a['px']['y'] <= b['y'] + b['h'] + 100):
                continue
            cen = []
            m = measure(mask, a['px']['x'] - b['x'], a['px']['y'] - b['y'], c['px']['x'] - b['x'], c['px']['y'] - b['y'], cen)
            if m is not None:
                rows[key] = ''.join(m)
                offs[key] = round(float(np.median(np.abs(cen))), 1) if cen else None
        print(b['name'], len(rows), flush=True)
        del im, mask
    missing, suspect = [], []
    for key, r in rows.items():
        sid = known.get(key, key)
        is_rail = sid in rail_ids
        nS, nD = r.count('S'), r.count('D')
        if not is_rail and nS + nD >= 6 and max(nS, nD) >= 5:
            # off = 선로가 헥스변 가운데에서 벗어난 정도(px, 헥스변 반길이 약 30). 크면 꼭짓점 근처라 옆 헥스변의 선로일 수 있다
            missing.append({'id': sid, 'rows': r, 'multi': nD > nS, 'off': offs.get(key), 'central': offs.get(key) is not None and offs[key] <= CENTRAL})
        elif is_rail and nS + nD <= 1:
            suspect.append({'id': sid, 'rows': r})
    # sure = 넣어도 거의 틀림없는 후보: 가운데를 지나고, 일곱 줄 중 여섯 이상이 같은 꼴이고, 한쪽 끝 헥스가 이미 철도 위
    # (승리 점수 숫자·닻·범례 그림은 꼴이 섞이거나 둘레에 철도가 없어서 걸러진다)
    on_rail = set()
    for sd in hs['hexsides']:
        if sd.get('railroad'):
            on_rail.update(sd['hexes'])
    for x in missing:
        a, c = pairs['~'.join(sorted(x['id'].split('~')))]
        x['sure'] = bool(x['central'] and max(x['rows'].count('S'), x['rows'].count('D')) >= 6 and (a in on_rail or c in on_rail))
    print('sure', sum(1 for x in missing if x['sure']))
    json.dump({'note': '철도 헥스변 검수 후보 (classify_rail_tracks.py --audit). missing = 그림에 선로가 지나는데 railroad가 아님 (multi = 복선으로 보임, off = 선로가 헥스변 가운데에서 벗어난 px, central = 헥스변 가운데를 지남, sure = 가운데를 지나고 꼴이 고르고 한쪽 끝이 이미 철도 — 거짓 후보가 드문 묶음(범례 그림 위 한 곳 확인)), '
                       'suspect = railroad인데 그림에 선로가 안 보임. rows = 줄마다의 꼴 (S 단선, D 복선, N 없음, ? 모름). 게임은 이 파일을 읽지 않는다',
               'missing': missing, 'suspect': suspect},
              open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rail_audit.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('hexsides measured', len(rows), '| rail now', len(rail_ids), '| missing candidates', len(missing), '(central', sum(1 for x in missing if x['central']), ', multi', sum(1 for x in missing if x['multi']), ') | suspect rail', len(suspect))


if __name__ == '__main__':
    if '--audit' in sys.argv:
        audit(sys.argv[1])
    else:
        main()
