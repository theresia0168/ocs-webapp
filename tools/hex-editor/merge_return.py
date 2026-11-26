"""외주로 고쳐 받은 hexes.json·hexsides.json을 지금 data/<title>에 3방향 병합

사용: python tools/hex-editor/merge_return.py <보낸 기준 폴더> <돌려받은 폴더> [--title cbgb2] [--out <폴더>] [--theirs-wins]

- 기준(base) = 외주 묶음을 만들 때의 hexes/hexsides (외주 폴더의 base-날짜/)
- 돌려받은 것(theirs)에서 base와 달라진 헥스·헥스변만 골라, 지금 data(current)에 넣음
- current도 그사이 같은 헥스를 base와 다르게 고쳤으면 충돌 → 지금 값을 두고 목록만 보고 (--theirs-wins면 외주 값으로)
- 결과 형식은 classify_map.py·편집기와 같음 (한 줄에 레코드 하나)
"""
import argparse, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
dumps = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def load(d):
    h = json.loads((Path(d) / 'hexes.json').read_text(encoding='utf-8'))
    s = json.loads((Path(d) / 'hexsides.json').read_text(encoding='utf-8'))
    return h, s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('base'); ap.add_argument('theirs')
    ap.add_argument('--title', default='cbgb2'); ap.add_argument('--out'); ap.add_argument('--theirs-wins', action='store_true')
    a = ap.parse_args()
    data = ROOT / 'data' / a.title
    (bh, bs), (th, ts), (ch, cs) = load(a.base), load(a.theirs), load(data)
    B, T = {h['id']: h for h in bh}, {h['id']: h for h in th}
    idx = {h['id']: i for i, h in enumerate(ch)}
    nh, conf = 0, []
    for hid, t in T.items():
        b = B.get(hid)
        if hid not in idx or t == b:
            continue
        cur = ch[idx[hid]]
        if cur != b and cur != t:
            conf.append(hid)
            if not a.theirs_wins:
                continue
        ch[idx[hid]] = t; nh += 1
    Bs, Ts = {s['id']: s for s in bs['hexsides']}, {s['id']: s for s in ts['hexsides']}
    Cs = {s['id']: s for s in cs['hexsides']}; order = [s['id'] for s in cs['hexsides']]
    ns = 0
    for sid in list(dict.fromkeys(list(Bs) + list(Ts))):
        b, t, c = Bs.get(sid), Ts.get(sid), Cs.get(sid)
        if t == b:
            continue
        if c != b and c != t:
            conf.append(sid)
            if not a.theirs_wins:
                continue
        if t is None:
            Cs.pop(sid, None)
        else:
            if sid not in Cs:
                order.append(sid)
            Cs[sid] = t
        ns += 1
    cs['hexsides'] = [Cs[i] for i in order if i in Cs]
    out = Path(a.out) if a.out else data
    out.mkdir(parents=True, exist_ok=True)
    (out / 'hexes.json').write_text('[\n' + ',\n'.join(dumps(h) for h in ch) + '\n]\n', encoding='utf-8', newline='\n')
    head = dumps({k: v for k, v in cs.items() if k != 'hexsides'})
    (out / 'hexsides.json').write_text(head[:-1] + ',"hexsides":[\n' + ',\n'.join(dumps(s) for s in cs['hexsides']) + '\n]}\n', encoding='utf-8', newline='\n')
    print(f'헥스 {nh}개 · 헥스변 {ns}개 반영 → {out}')
    if conf:
        print(f'충돌 {len(conf)}개 ({"외주 값으로" if a.theirs_wins else "지금 값 유지"}): ' + ', '.join(conf[:40]) + (' …' if len(conf) > 40 else ''))


if __name__ == '__main__':
    main()
