"""철도망이 끊긴 곳 찾기 (검수 보조 — 데이터는 고치지 않는다).

data/cbgb2/hexsides.json의 railroad 헥스변으로 연결 성분을 만들고, 서로 다른 성분에 속한 철도 헥스가
맞붙어 있거나(거리 1) 한 헥스 건너(거리 2) 있는 자리를 '빠진 헥스변 후보'로 적는다.
결과: tools/cbgb2/rail_gaps.json (지도 세트별 성분 수·크기, 후보 목록). 헥스 편집기에서 후보를 눈으로 확인해 고친다.

    python tools/cbgb2/find_rail_gaps.py
"""
import json
import os
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
D = os.path.join(ROOT, 'data', 'cbgb2')


def main():
    hexes = json.load(open(os.path.join(D, 'hexes.json'), encoding='utf-8'))
    sides = json.load(open(os.path.join(D, 'hexsides.json'), encoding='utf-8'))['hexsides']
    nbr = {h['id']: h['neighbors'] for h in hexes}
    rail = defaultdict(set)
    for s in sides:
        if s.get('railroad'):
            a, b = s['hexes']
            rail[a].add(b)
            rail[b].add(a)

    comp, sizes = {}, []
    for st in rail:
        if st in comp:
            continue
        cid, n, stack = len(sizes), 0, [st]
        comp[st] = cid
        while stack:
            h = stack.pop()
            n += 1
            for m in rail[h]:
                if m not in comp:
                    comp[m] = cid
                    stack.append(m)
        sizes.append(n)

    set_of = lambda h: h.split(' ')[0]
    by_set = defaultdict(list)
    for h, c in comp.items():
        by_set[set_of(h)].append(c)
    summary = {}
    for k, cs in by_set.items():
        ids = sorted(set(cs), key=lambda c: -sizes[c])
        summary[k] = {'railHexes': len(cs), 'components': len(ids), 'largest': [sizes[c] for c in ids[:8]]}

    # 후보: 서로 다른 성분의 철도 헥스가 이웃(거리 1)이거나, 철도가 없는 헥스 하나를 사이에 둔 경우(거리 2)
    adj, via = [], []
    seen = set()
    for a in rail:
        for b in nbr.get(a, []):
            if b in rail:
                if comp[a] != comp[b] and (b, a) not in seen:
                    seen.add((a, b))
                    adj.append({'a': a, 'b': b, 'sizes': [sizes[comp[a]], sizes[comp[b]]]})
            else:
                for c in nbr.get(b, []):
                    if c != a and c in rail and comp[c] != comp[a] and c not in nbr.get(a, []) and (c, a) not in seen:
                        seen.add((a, c))
                        via.append({'a': a, 'via': b, 'b': c, 'sizes': [sizes[comp[a]], sizes[comp[c]]]})
    # 큰 성분끼리 잇는 후보가 먼저
    key = lambda x: -min(x['sizes'])
    adj.sort(key=key)
    via.sort(key=key)

    out = {'note': '철도 연결 성분과 빠진 헥스변 후보 (find_rail_gaps.py가 만든 검수 보조 파일 — 게임은 읽지 않는다)',
           'summary': summary, 'adjacent': adj, 'oneHexGap': via}
    p = os.path.join(os.path.dirname(__file__), 'rail_gaps.json')
    json.dump(out, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    for k, v in summary.items():
        print(k, v)
    print('adjacent candidates', len(adj), '| one-hex-gap candidates', len(via))


if __name__ == '__main__':
    main()
