"""타이틀별 설정: 지도 이미지, 헥스·헥스변 데이터, 분류 머리(head) 정의, 라벨 ↔ 숫자 변환.

분류 머리 하나 = 범주 하나를 고르는 문제(예: 'T:hills' = 없음/있음, 'settlement' = 없음/마을/도시).
지형은 헥스 하나에 여러 개가 함께 있을 수 있어서 지형마다 '있음/없음' 머리를 둔다.
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # ocs-webapp
OBJ = ROOT.parent / 'original-objects'
WORK = Path(__file__).resolve().parent / 'work'      # 캐시·모델·예측 (git에 넣지 않음, 지도 조각 포함)

CB_MOD = OBJ / 'Case Blue + GBII' / 'CaseBlue GBII v6.22.0'
CB_BOARD_IMG = {'GB West': 'Map-GBIIa.jpg', 'GB East edge': 'Map-GBIIb.jpg', 'CB NW': 'Map-CB1.jpg',
                'CB NE': 'Map-CB2.jpg', 'CB SW': 'Map-CB3.jpg', 'CB SE': 'Map-CB4.jpg'}


class Title:
    def __init__(self, key, terr, settle, side_heads, R):
        self.key = key
        self.terr = terr                       # 지형 키 목록 (sea/lake = 헥스 전체가 물)
        self.settle = settle                   # settlement 값 목록 (0번 = 없음)
        self.side_heads = side_heads           # {머리 이름: [값...]} 0번 = 없음
        self.R = R                             # 헥스 외접반지름 (px)
        self.hex_heads = {f'T:{t}': [0, 1] for t in terr}
        self.hex_heads['settlement'] = settle
        self.data = ROOT / 'data' / key
        self.work = WORK / key
        self.corr_path = self.data / 'classifier_corrections.json'

    # ---------- 데이터 ----------
    def load_hexes(self):
        return json.load(open(self.data / 'hexes.json', encoding='utf-8'))

    def load_sides(self):
        return json.load(open(self.data / 'hexsides.json', encoding='utf-8'))['hexsides']

    def usable(self, h):
        """학습·예측 대상 헥스인가 (게임 표 아래에 깔린 헥스 등 제외)"""
        return 'underDisplay' not in h

    def edges(self, hexes):
        """이웃 쌍 전체 (헥스변 id는 데이터 파일과 같은 규칙)"""
        by = {h['id']: h for h in hexes}
        out = {}
        for h in hexes:
            if not self.usable(h):
                continue
            for n in h['neighbors']:
                if n in by and self.usable(by[n]):
                    k = self.side_id(h['id'], n)
                    out.setdefault(k, tuple(k.split('~')))
        return out

    def side_id(self, a, b):
        return '~'.join(sorted((a, b)))

    # ---------- 라벨 변환 ----------
    def hex_label(self, h):
        t = set(h.get('terrains', []))
        lab = {f'T:{k}': int(k in t) for k in self.terr}
        s = (h.get('features') or {}).get('settlement') or self.settle[0]
        lab['settlement'] = self.settle.index(s) if s in self.settle else 0
        return lab

    def hex_decode(self, lab):
        """{머리: 값 번호} → hexes.json 모양 (terrains, settlement)"""
        water = [k for k in ('sea', 'lake') if k in self.terr and lab.get(f'T:{k}')]
        if water:
            terr = water[:1]
        else:
            terr = [k for k in self.terr if k not in ('sea', 'lake') and lab.get(f'T:{k}')]
        s = self.settle[lab.get('settlement', 0)]
        return {'terrains': terr, 'settlement': None if s == 'none' else s}

    def side_label(self, s):
        lab = {}
        for head, vals in self.side_heads.items():
            v = (s or {}).get(head)
            if v is True:
                v = vals[1]
            lab[head] = vals.index(v) if v in vals else 0
        return lab

    def side_decode(self, lab):
        out = {}
        for head, vals in self.side_heads.items():
            i = lab.get(head, 0)
            if i:
                out[head] = True if len(vals) == 2 else vals[i]
        return out

    # ---------- 지도 이미지 ----------
    def boards(self):
        """[(이름, 이미지 경로, 전역 x, 전역 y, 폭, 높이)]"""
        raise NotImplementedError


class Sicily(Title):
    def boards(self):
        p = ROOT / 'assets' / 'maps' / 'sicily2_map.png'
        return [('main', p, 0, 0, 5952, 3848)]


class CaseBlue(Title):
    def boards(self):
        meta = json.load(open(self.data / 'map_meta.json', encoding='utf-8'))
        return [(b['name'], CB_MOD / 'images' / CB_BOARD_IMG[b['name']], b['x'], b['y'], b['w'], b['h'])
                for b in meta['tiles']['boards']]


TITLES = {
    'sicily2': Sicily('sicily2', ['sea', 'open', 'lowhills', 'hills', 'rough', 'mountain', 'lava'],
                      ['none', 'village', 'city'],
                      {'road': [0, 1], 'track': [0, 1], 'railroad': [0, 1], 'river': [0, 1], 'seaBlocked': [0, 1]},
                      94.9 / 1.5),
    'cbgb2': CaseBlue('cbgb2', ['sea', 'lake', 'open', 'drylake', 'lightwoods', 'heavywoods', 'hills', 'rough', 'mountain', 'swamp'],
                      ['none', 'village', 'minorCity', 'majorCity'],
                      {'river': [0, 'minor', 'major', 'volga'], 'lakeSide': [0, 1], 'railroad': [0, 1], 'road': [0, 1], 'track': [0, 1]},
                      91.9 / 1.5),
}

KO = {'sea': '바다', 'lake': '호수', 'open': '개활지', 'drylake': '마른 호수', 'lightwoods': '성긴 숲', 'heavywoods': '울창한 숲',
      'lowhills': '낮은 구릉', 'hills': '구릉', 'rough': '험지', 'mountain': '산악', 'swamp': '늪', 'lava': '용암',
      'village': '마을', 'city': '도시', 'minorCity': '소도시', 'majorCity': '대도시',
      'road': '도로', 'track': '소로', 'railroad': '철도', 'river': '하천', 'seaBlocked': '바다 막힘', 'lakeSide': '호수·바다 헥스변',
      'minor': '소하천', 'major': '대하천', 'volga': '볼가급'}


def load_corrections(t):
    if t.corr_path.exists():
        return json.load(open(t.corr_path, encoding='utf-8'))
    return {'schemaVersion': 1, 'hexes': {}, 'sides': {}, 'spot': []}


def save_corrections(t, c):
    tmp = t.corr_path.with_suffix('.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(c, f, ensure_ascii=False, indent=1)
    tmp.replace(t.corr_path)


def edge_geom(a, b):
    """두 헥스 중심 → (중점, A→B 단위벡터, 중심 거리)"""
    ax, ay, bx, by = a['px']['x'], a['px']['y'], b['px']['x'], b['px']['y']
    d = math.hypot(bx - ax, by - ay)
    return ((ax + bx) / 2, (ay + by) / 2), ((bx - ax) / d, (by - ay) / d), d
