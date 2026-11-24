"""지도 분류기 검수 서버 (로컬 전용, 포트 8001). 헥스 편집기(8000)의 review.html이 여기에 붙는다.

사용: python tools/map-classifier/server.py      → http://localhost:8001/ (검수 화면도 여기서 바로 열림)

API
  GET  /api/titles                          타이틀별 상태 (예측 유무, 수정 수, 표본 점검 결과, 학습 진행)
  GET  /api/queue?title=&mode=priority|flagged|random&n=50&seed=&land=1
  GET  /api/item?title=&id=                 헥스 + 6면 헥스변의 예측·확률·현재값·수정값·플래그
  GET  /api/crop?title=&id=&k=2.6           헥스 주변 지도 조각 (JPEG, 반지름 k·R)
  POST /api/correct  {title, hex:{id,terrains,settlement}, sides:[{id,...}], spot:{run,ok,okHex,okSides}}
  POST /api/retrain  {title, folds}         train.py → predict.py (백그라운드)
지도 조각은 MMP 저작물이므로 이 서버는 localhost에만 열린다.
"""
import io
import json
import math
import random
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image

from titles import KO, TITLES, load_corrections, save_corrections

Image.MAX_IMAGE_PIXELS = None
HERE = Path(__file__).resolve().parent
REVIEW_HTML = HERE.parent / 'hex-editor' / 'review.html'
PORT = 8001
LOCK = threading.Lock()
DIRS = ['N', 'NE', 'SE', 'S', 'SW', 'NW']


class State:
    def __init__(self):
        self.pred = {}        # title → (mtime, data)
        self.hexes = {}
        self.imgs = OrderedDict()
        self.jobs = {}        # title → {running, log, started, finished, rc}

    def predictions(self, key):
        t = TITLES[key]
        p = t.work / 'predictions.json'
        if not p.exists():
            return None
        m = p.stat().st_mtime
        if key not in self.pred or self.pred[key][0] != m:
            self.pred[key] = (m, json.load(open(p, encoding='utf-8')))
        return self.pred[key][1]

    def hexmap(self, key):
        if key not in self.hexes:
            self.hexes[key] = {h['id']: h for h in TITLES[key].load_hexes()}
        return self.hexes[key]

    def board(self, key, name, path):
        k = (key, name)
        if k not in self.imgs:
            im = Image.open(path).convert('RGB')
            im.load()
            self.imgs[k] = im
            while len(self.imgs) > 3:
                self.imgs.popitem(last=False)
        self.imgs.move_to_end(k)
        return self.imgs[k]


ST = State()


def crop(key, hid, k):
    t = TITLES[key]
    h = ST.hexmap(key)[hid]
    half = int(k * t.R)
    x0, y0 = int(round(h['px']['x'])) - half, int(round(h['px']['y'])) - half
    out = Image.new('RGB', (2 * half, 2 * half), (255, 255, 255))
    for name, path, gx, gy, w, hh in t.boards():
        bx0, by0, bx1, by1 = max(x0, gx), max(y0, gy), min(x0 + 2 * half, gx + w), min(y0 + 2 * half, gy + hh)
        if bx1 <= bx0 or by1 <= by0:
            continue
        with LOCK:
            im = ST.board(key, name, path)
        out.paste(im.crop((bx0 - gx, by0 - gy, bx1 - gx, by1 - gy)), (bx0 - x0, by0 - y0))
    buf = io.BytesIO()
    out.save(buf, 'JPEG', quality=90)
    return buf.getvalue()


def item(key, hid):
    t = TITLES[key]
    P = ST.predictions(key)
    hx = ST.hexmap(key)
    h = hx[hid]
    r = dict(P['hexes'].get(hid) or {})
    sides = []
    for n in h['neighbors']:
        if n not in hx:
            continue
        o = hx[n]
        ang = math.degrees(math.atan2(o['px']['x'] - h['px']['x'], -(o['px']['y'] - h['px']['y']))) % 360
        sid = t.side_id(hid, n)
        s = dict(P['sides'].get(sid) or {})
        sides.append({'id': sid, 'nb': n, 'dir': DIRS[round(ang / 60) % 6],
                      'dx': o['px']['x'] - h['px']['x'], 'dy': o['px']['y'] - h['px']['y'], **s})
    sides.sort(key=lambda s: DIRS.index(s['dir']))
    return {'id': hid, 'R': t.R, 'hex': r, 'sides': sides}


def queue(key, mode, n, seed, land):
    P = ST.predictions(key)
    H = P['hexes']
    corr = load_corrections(TITLES[key])
    ids = [k for k, r in H.items() if not (land and set(r['final']['terrains']) & {'sea', 'lake'})]
    if mode == 'random':
        rnd = random.Random(seed)
        pick = rnd.sample(sorted(ids), min(n, len(ids)))
        return [{'id': k, 'score': H[k]['score'], 'conf': H[k]['conf'], 'flags': H[k]['flags']} for k in pick]
    ids = [k for k in ids if k not in corr['hexes']]
    if mode == 'flagged':
        ids = [k for k in ids if any(f != '현재 데이터와 다름' for f in H[k]['flags'])]
    ids.sort(key=lambda k: -H[k]['score'])
    return [{'id': k, 'score': H[k]['score'], 'conf': H[k]['conf'], 'flags': H[k]['flags']} for k in ids[:n]]


def wilson(ok, n, z=1.96):
    if not n:
        return None
    p = ok / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    w = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(p, 3), round(max(0, c - w), 3), round(min(1, c + w), 3)]


def title_status(key):
    t = TITLES[key]
    P = ST.predictions(key)
    c = load_corrections(t)
    runs = {}
    for s in c['spot']:
        runs.setdefault(s['run'], []).append(s)
    spot = []
    for run, L in runs.items():
        # basis 없음 = 검수 화면이 모델 예측을 기본값으로 띄우던 때의 점검 (모델 정확도), 'data' = 현재 데이터 정확도
        spot.append({'run': run, 'basis': L[-1].get('basis', 'pred'), 'n': len(L), 'all': wilson(sum(s['ok'] for s in L), len(L)),
                     'hex': wilson(sum(s['okHex'] for s in L), len(L)), 'sides': wilson(sum(s['okSides'] for s in L), len(L))})
    st = {'key': key, 'hasPred': P is not None, 'corrHex': len(c['hexes']), 'corrSide': len(c['sides']), 'spot': spot,
          'job': {k: v for k, v in ST.jobs.get(key, {}).items() if k != 'proc'}}
    if P:
        st['generatedAt'] = P['generatedAt']
        st['nHex'] = len(P['hexes'])
        st['heads'] = P['heads']
        st['flagged'] = sum(any(f != '현재 데이터와 다름' for f in r['flags']) for r in P['hexes'].values())
        st['diff'] = sum('현재 데이터와 다름' in r['flags'] for r in P['hexes'].values())
        st['lowConf'] = sum(r['conf'] < 0.8 for r in P['hexes'].values())
    return st


def correct(body):
    key = body['title']
    t = TITLES[key]
    now = time.strftime('%Y-%m-%d %H:%M:%S')
    with LOCK:
        c = load_corrections(t)
        if body.get('hex'):
            h = body['hex']
            c['hexes'][h['id']] = {'terrains': h['terrains'], 'settlement': h.get('settlement'), 'at': now}
        for s in body.get('sides') or []:
            rec = {k: v for k, v in s.items() if k in t.side_heads and v}
            rec['at'] = now
            c['sides'][s['id']] = rec
        if body.get('spot'):
            sp = body['spot']
            c['spot'] = [x for x in c['spot'] if not (x['run'] == sp['run'] and x['id'] == sp['id'])]
            c['spot'].append({'run': sp['run'], 'id': sp['id'], 'ok': bool(sp['ok']), 'okHex': bool(sp['okHex']),
                              'okSides': bool(sp['okSides']), 'basis': 'data', 'at': now})
        save_corrections(t, c)
    return {'ok': True, 'corrHex': len(c['hexes']), 'corrSide': len(c['sides'])}


def retrain(body):
    key = body['title']
    j = ST.jobs.get(key)
    if j and j.get('running'):
        return {'ok': False, 'msg': '이미 학습 중'}
    folds = str(int(body.get('folds') or 5))
    log = TITLES[key].work / 'retrain.log'
    job = {'running': True, 'started': time.strftime('%H:%M:%S'), 'log': str(log)}
    ST.jobs[key] = job

    def run():
        with open(log, 'w', encoding='utf-8') as f:
            env = {**__import__('os').environ, 'PYTHONIOENCODING': 'utf-8'}
            rc = subprocess.call([sys.executable, str(HERE / 'train.py'), key, '--folds', folds], cwd=HERE, stdout=f, stderr=subprocess.STDOUT, env=env)
            if rc == 0:
                rc = subprocess.call([sys.executable, str(HERE / 'predict.py'), key], cwd=HERE, stdout=f, stderr=subprocess.STDOUT, env=env)
        job.update(running=False, finished=time.strftime('%H:%M:%S'), rc=rc)

    threading.Thread(target=run, daemon=True).start()
    return {'ok': True}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype='application/json; charset=utf-8'):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send(204, b'')

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path in ('/', '/review.html'):
                return self.send(200, REVIEW_HTML.read_bytes(), 'text/html; charset=utf-8')
            if u.path == '/api/titles':
                return self.send(200, {'titles': [title_status(k) for k in TITLES], 'ko': KO})
            key = q.get('title')
            if key not in TITLES:
                return self.send(404, {'error': 'title'})
            if u.path == '/api/status':
                return self.send(200, title_status(key))
            if ST.predictions(key) is None:
                return self.send(409, {'error': '예측 파일 없음 — train.py, predict.py를 먼저 실행'})
            if u.path == '/api/queue':
                return self.send(200, queue(key, q.get('mode', 'priority'), int(q.get('n', 200)), q.get('seed', '0'), q.get('land') == '1'))
            if u.path == '/api/item':
                return self.send(200, item(key, q['id']))
            if u.path == '/api/crop':
                return self.send(200, crop(key, q['id'], float(q.get('k', 2.6))), 'image/jpeg')
            self.send(404, {'error': 'not found'})
        except Exception as e:  # noqa
            self.send(500, {'error': repr(e)})

    def do_POST(self):
        u = urlparse(self.path)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            if body.get('title') not in TITLES:
                return self.send(404, {'error': 'title'})
            if u.path == '/api/correct':
                return self.send(200, correct(body))
            if u.path == '/api/retrain':
                return self.send(200, retrain(body))
            self.send(404, {'error': 'not found'})
        except Exception as e:  # noqa
            self.send(500, {'error': repr(e)})


if __name__ == '__main__':
    print(f'지도 분류기 검수 서버: http://localhost:{PORT}/  (Ctrl+C로 종료)')
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
