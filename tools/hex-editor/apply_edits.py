"""아티팩트판 헥스 편집기에서 고친 것을 로컬 data/cbgb2에 반영

1) Claude가 ArtifactData `list`(out_dir 지정)로 저장소의 hexEdits·sideEdits 문서를 내려받음
   → <dir>/hexEdits/*.json, <dir>/sideEdits/*.json
2) python tools/hex-editor/apply_edits.py <dir> --gen N [--out <다른 폴더>]
   gen이 N인 문서만 반영 (이전 세대는 이미 반영되어 기준 데이터에 들어간 것)
3) 결과는 classify_map.py·편집기와 같은 형식 (한 줄에 헥스/헥스변 하나, x·y·water는 실수)
   그 뒤 build_artifact.py --gen N+1 로 새 기준 데이터를 올리면 반영된 문서는 무시된다.
"""
import argparse, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FLOATK = {'x', 'y', 'water'}


def floats(v, key=None):
    if isinstance(v, dict):
        return {k: floats(x, k) for k, x in v.items()}
    if isinstance(v, list):
        return [floats(x) for x in v]
    if key in FLOATK and isinstance(v, int) and not isinstance(v, bool):
        return float(v)
    return v


SIDE_ORDER = ['id', 'hexes', 'road', 'track', 'railroad', 'multiTrack', 'river', 'lakeSide', 'review']


def reorder(new, old, first=()):
    """저장소에서 내려받은 문서는 키가 알파벳순일 수 있음 → 원래 줄의 키 순서를 따름 (새 키는 뒤에)"""
    if not isinstance(new, dict):
        return new
    old = old if isinstance(old, dict) else {}
    keys = [k for k in list(first) + list(old) if k in new]
    keys = list(dict.fromkeys(keys)) + [k for k in new if k not in keys]
    return {k: reorder(new[k], old.get(k)) for k in keys}


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def load_docs(d):
    out = []
    for f in sorted(Path(d).glob('*.json')) if Path(d).exists() else []:
        o = json.loads(f.read_text(encoding='utf-8'))
        body = o.get('data', o) if isinstance(o.get('data'), dict) else o   # 내려받은 파일이 {data:{...}, version}이든 문서 본문이든
        out.append(body)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dir'); ap.add_argument('--gen', type=int, required=True)
    ap.add_argument('--title', default='cbgb2'); ap.add_argument('--out')
    a = ap.parse_args()
    data = ROOT / 'data' / a.title
    out = Path(a.out) if a.out else data
    hexes = json.loads((data / 'hexes.json').read_text(encoding='utf-8'))
    sd = json.loads((data / 'hexsides.json').read_text(encoding='utf-8'))
    idx = {h['id']: i for i, h in enumerate(hexes)}
    sides = {s['id']: s for s in sd['hexsides']}
    nh = ns = skipped = 0
    for d in load_docs(Path(a.dir) / 'hexEdits'):
        if d.get('gen') != a.gen or d.get('id') not in idx or not d.get('hex'):
            skipped += 1; continue
        hexes[idx[d['id']]] = floats(reorder(d['hex'], hexes[idx[d['id']]])); nh += 1
    order = [s['id'] for s in sd['hexsides']]
    for d in load_docs(Path(a.dir) / 'sideEdits'):
        if d.get('gen') != a.gen or not d.get('id'):
            skipped += 1; continue
        sid = d['id']
        if d.get('side'):
            if sid not in sides:
                order.append(sid)
            sides[sid] = floats(reorder(d['side'], sides.get(sid), SIDE_ORDER))
        else:
            sides.pop(sid, None)
        ns += 1
    sd['hexsides'] = [sides[i] for i in order if i in sides]
    out.mkdir(parents=True, exist_ok=True)
    (out / 'hexes.json').write_text('[\n' + ',\n'.join(dumps(h) for h in hexes) + '\n]\n', encoding='utf-8', newline='\n')
    head = dumps({k: v for k, v in sd.items() if k != 'hexsides'})
    (out / 'hexsides.json').write_text(head[:-1] + ',"hexsides":[\n' + ',\n'.join(dumps(s) for s in sd['hexsides']) + '\n]}\n', encoding='utf-8', newline='\n')
    print(f'gen {a.gen}: 헥스 {nh}개 · 헥스변 {ns}개 반영, 건너뜀 {skipped}개 → {out}')


if __name__ == '__main__':
    main()
