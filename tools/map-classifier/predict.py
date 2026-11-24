"""교차검증 확률(oof_*.npz) + 사람 수정 → work/<title>/predictions.json (+ 일관성 검사).

사용: python tools/map-classifier/predict.py <title>            predictions.json 만들기
      python tools/map-classifier/predict.py <title> --export   후보 hexes/hexsides를 work/<title>/에 쓰기
      python tools/map-classifier/predict.py <title> --export --write
                                    data/<title>/hexes.json·hexsides.json을 덮어씀 (사용자 허락 받은 뒤에만!)

최종값 우선순위: 사람 수정(classifier_corrections.json) > 현재 데이터. 모델 예측은 의심 표시·검수 순서에만 쓴다.
data 파일의 다른 필드(px, neighbors, 항구, aliases 등)는 그대로 두고 terrains·settlement·선 특징만 바꾼다.
"""
import argparse
import json
import shutil
import time

import numpy as np

from titles import TITLES, load_corrections

CITY = ('city', 'minorCity', 'majorCity')
WATER = ('sea', 'lake')


def load_oof(t, kind):
    d = np.load(t.work / f'oof_{kind}.npz')
    names = list(d['names'])
    return list(d['ids']), names, d['Y'], [d[f'p{j}'] for j in range(len(names))]


def decode_lab(t, kind, row, names):
    lab = {n: int(v) for n, v in zip(names, row)}
    return t.hex_decode(lab) if kind == 'hex' else t.side_decode(lab)


def build(t):
    corr = load_corrections(t)
    hexes = {h['id']: h for h in t.load_hexes()}
    patches = np.load(t.work / 'patches.npz')
    ink = dict(zip(patches['hex_ids'], patches['ink']))
    out = {'title': t.key, 'generatedAt': time.strftime('%Y-%m-%d %H:%M'),
           'heads': {'hex': t.hex_heads, 'side': {k: [str(v) for v in vs] for k, vs in t.side_heads.items()}},
           'hexes': {}, 'sides': {}}
    for kind, key, cmap in (('hex', 'hexes', corr['hexes']), ('edge', 'sides', corr['sides'])):
        ids, names, Y, P = load_oof(t, kind)
        pred = np.stack([p.argmax(1) for p in P], 1)
        conf = np.min(np.stack([p.max(1) for p in P], 1), 1)
        for i, k in enumerate(ids):
            rec = {'p': {n: ([round(float(P[j][i, 1]), 3)] if P[j].shape[1] == 2 else [round(float(x), 3) for x in P[j][i]])
                         for j, n in enumerate(names)},
                   'pred': decode_lab(t, 'hex' if kind == 'hex' else 'side', pred[i], names),
                   'conf': round(float(conf[i]), 3), 'flags': []}
            if k in cmap:
                c = cmap[k]
                rec['corr'] = ({'terrains': c['terrains'], 'settlement': c.get('settlement')} if kind == 'hex'
                               else {h: v for h, v in c.items() if h in t.side_heads and v})
            else:
                rec['cur'] = decode_lab(t, 'hex' if kind == 'hex' else 'side', Y[i], names)
                if (pred[i] != Y[i]).any():
                    rec['flags'].append('현재 데이터와 다름')
            if kind == 'hex':
                rec['ink'] = round(float(ink.get(k, 0)), 4)
            out[key][k] = rec
    checks(t, out, hexes)
    # 최종값: 사람 수정 > 현재 데이터. 모델 예측은 "의심 표시"로만 쓴다
    # (Sicily 검수 데이터 기준 모델이 육지 헥스 전체를 맞히는 비율은 72%뿐이라 기본값으로 쓰면 데이터가 나빠진다)
    for k, r in list(out['hexes'].items()) + list(out['sides'].items()):
        r['final'] = final(r)
    return out


def pyes(r, head):
    p = r['p'][head]
    return p[0] if len(p) == 1 else 1 - p[0]


def final(r):
    for k in ('corr', 'cur', 'pred'):   # 헥스변 수정값은 {}(특징 없음)일 수 있으니 키 존재로 판단
        if k in r:
            return r[k]


def checks(t, out, hexes):
    """자동 일관성 검사 — 결과는 각 항목의 flags에 붙는다 (수정값이 있으면 수정값 기준)"""
    H, S = out['hexes'], out['sides']
    terr = lambda k: final(H[k])['terrains'] if k in H else []
    water = lambda k: any(x in WATER for x in terr(k))
    nb = {k: [n for n in hexes[k]['neighbors'] if n in H] for k in H}
    sid = t.side_id
    side = lambda a, b: final(S[sid(a, b)]) if sid(a, b) in S else {}

    def flag(rec, msg):
        if msg not in rec['flags']:
            rec['flags'].append(msg)

    # 1) 하천: 꼭짓점에서 끊긴 하천 (꼭짓점 = 세 헥스가 만나는 점)
    for k, (a, b) in ((k, k.split('~')) for k in S):
        if not final(S[k]).get('river'):
            continue
        if water(a) or water(b):
            flag(S[k], '물 헥스에 붙은 하천')
            continue
        common = [c for c in nb.get(a, []) if c in nb.get(b, [])]
        if len(common) < 2:
            continue     # 지도 가장자리
        for c in common:
            if water(c):
                continue
            if not (side(a, c).get('river') or side(b, c).get('river') or side(a, c).get('lakeSide') or side(b, c).get('lakeSide')):
                # 하천 발원지는 원래 끊겨 있으므로, 이어질 만한 옆 헥스변(하천 확률 0.1~0.5)이 있을 때만 표시
                near = [S[sid(x, c)] for x in (a, b) if sid(x, c) in S]
                if any(0.1 <= pyes(n, 'river') for n in near):
                    flag(S[k], '하천이 끊김')
                    for n in near:
                        if pyes(n, 'river') >= 0.1:
                            flag(n, '하천이 끊김')
    # 2) 철도·도로: 끝나는 헥스 (도시·지도 가장자리·물가가 아닌데 한 갈래뿐)
    for feat, msg in (('railroad', '철도 끝'), ('road', '도로 끝')):
        for k in H:
            if water(k) or len(nb[k]) < 6:
                continue
            deg = [n for n in nb[k] if side(k, n).get(feat)]
            if len(deg) == 1 and final(H[k]).get('settlement') not in CITY and not any(water(n) for n in nb[k]):
                flag(H[k], msg)
                flag(S[sid(k, deg[0])], msg)
    # 3) 바다·육지: 홀로 떨어진 물 헥스, 물로 둘러싸인 육지 헥스, 물 사이 헥스변의 선 특징
    for k in H:
        if len(nb[k]) < 6:
            continue
        w = [water(n) for n in nb[k]]
        if water(k) and not any(w) and 'lake' not in terr(k):
            flag(H[k], '육지로 둘러싸인 바다 헥스')
        if not water(k) and all(w):
            flag(H[k], '물로 둘러싸인 육지 헥스')
    for k, (a, b) in ((k, k.split('~')) for k in S):
        f = final(S[k])
        if water(a) and water(b) and any(f.get(x) for x in ('road', 'track', 'railroad', 'lakeSide')):
            flag(S[k], '물 헥스 사이의 선 특징')
    # 4) 도시: 근처에 지명 글자(검은 잉크)가 없음 / 바다 위 도시
    inks = sorted(H[k]['ink'] for k in H if final(H[k]).get('settlement') in CITY)
    if inks:
        lo = 0.5 * inks[len(inks) // 2]
        for k in H:
            s = final(H[k]).get('settlement')
            if s in CITY and H[k]['ink'] < lo:
                flag(H[k], '도시인데 근처에 지명 글자가 적음')
            if s and water(k):
                flag(H[k], '물 헥스에 마을·도시')


def item_score(H, S, t, k, hexes):
    """검수 우선순위: 일관성 문제 > 현재 데이터와 다름 > 낮은 확신도"""
    r = H[k]
    sides = [S[t.side_id(k, n)] for n in hexes[k]['neighbors'] if t.side_id(k, n) in S]
    flags = r['flags'] + [f for s in sides for f in s['flags']]
    hard = sum(f != '현재 데이터와 다름' for f in flags)
    diff = sum(f == '현재 데이터와 다름' for f in flags)
    conf = min([r['conf']] + [s['conf'] for s in sides])
    return 3 * min(hard, 3) + min(diff, 3) + (1 - conf) * 2


def export(t, out, write):
    hexes = t.load_hexes()
    sdoc = json.load(open(t.data / 'hexsides.json', encoding='utf-8'))
    for h in hexes:
        r = out['hexes'].get(h['id'])
        if not r:
            continue
        f = final(r)
        h['terrains'] = f['terrains']
        h.setdefault('features', {})
        if f.get('settlement'):
            h['features']['settlement'] = f['settlement']
        else:
            h['features'].pop('settlement', None)
        h.pop('review', None)
    old = {s['id']: s for s in sdoc['hexsides']}
    new = []
    for k, r in out['sides'].items():
        f = final(r)
        base = {kk: v for kk, v in old.get(k, {}).items() if kk not in t.side_heads and kk != 'review'}
        if not base:
            base = {'id': k, 'hexes': k.split('~')}
        rec = {**base, **f}
        if set(rec) - {'id', 'hexes'}:
            new.append(rec)
    for k, s in old.items():   # 분류 대상이 아닌 헥스변(지도 밖 등)은 그대로
        if k not in out['sides']:
            new.append(s)
    sdoc['hexsides'] = new
    if write:
        dst = t.data
        for n in ('hexes.json', 'hexsides.json'):
            shutil.copy(dst / n, t.work / (n + '.bak'))
    else:
        dst = t.work
    hp = dst / ('hexes.json' if write else 'hexes.predicted.json')
    sp = dst / ('hexsides.json' if write else 'hexsides.predicted.json')
    with open(hp, 'w', encoding='utf-8') as f:
        f.write('[\n' + ',\n'.join(json.dumps(h, ensure_ascii=False, separators=(',', ':')) for h in hexes) + '\n]\n')
    head = {k: v for k, v in sdoc.items() if k != 'hexsides'}
    with open(sp, 'w', encoding='utf-8') as f:
        f.write(json.dumps(head, ensure_ascii=False, separators=(',', ':'))[:-1] + ',"hexsides":[\n'
                + ',\n'.join(json.dumps(s, ensure_ascii=False, separators=(',', ':')) for s in new) + '\n]}\n')
    print('wrote', hp, sp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('title')
    ap.add_argument('--export', action='store_true')
    ap.add_argument('--write', action='store_true')
    a = ap.parse_args()
    t = TITLES[a.title]
    out = build(t)
    rep = t.work / 'report.json'
    if rep.exists():
        out['report'] = json.load(open(rep, encoding='utf-8'))
    hexes = {h['id']: h for h in t.load_hexes()}
    for k, r in out['hexes'].items():
        r['score'] = round(item_score(out['hexes'], out['sides'], t, k, hexes), 3)
    with open(t.work / 'predictions.json', 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    from collections import Counter
    fl = Counter(f for r in list(out['hexes'].values()) + list(out['sides'].values()) for f in r['flags'])
    print('hexes', len(out['hexes']), 'sides', len(out['sides']), 'flags', dict(fl))
    print('확신도 < 0.8 헥스', sum(r['conf'] < 0.8 for r in out['hexes'].values()),
          '/ 헥스변', sum(r['conf'] < 0.8 for r in out['sides'].values()))
    if a.export:
        export(t, out, a.write)


if __name__ == '__main__':
    main()
