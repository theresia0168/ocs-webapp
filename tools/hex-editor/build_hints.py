"""헥스 편집기 '경로 긋기'가 실제 노선을 따라가게 하는 헥스변 힌트 만들기

사용: python tools/hex-editor/build_hints.py [--title cbgb2]
  → tools/hex-editor/hints/<title>.json  {"kinds":["rail","road","river"], "s":{헥스변 id: [철도, 도로·소로, 하천] 0–100}}

- 지도 분류기 예측(tools/map-classifier/work/<title>/predictions.json, 헥스변마다 특징 확률)에서 뽑음
- Case Blue + GBII는 철도 검수 후보(tools/cbgb2/rail_audit.json)의 'missing'(그림에 선로가 보이는데 철도가 아닌 곳)을 철도 90으로 올림
- 셋 다 8 미만인 헥스변은 뺌 (편집기는 없는 헥스변을 0으로 봄)
- 경로 비용에만 쓰는 참고값이라 데이터(hexsides.json)는 바꾸지 않는다
"""
import argparse, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--title', default='cbgb2')
    a = ap.parse_args()
    pred = json.loads((ROOT / 'tools' / 'map-classifier' / 'work' / a.title / 'predictions.json').read_text(encoding='utf-8'))
    s = {}
    for sid, v in pred['sides'].items():
        p = v['p']
        rail = p['railroad'][0]
        road = max(p['road'][0], p.get('track', [0])[0])
        river = 1 - p['river'][0] if len(p['river']) > 1 else p['river'][0]
        s[sid] = [round(rail * 100), round(road * 100), round(river * 100)]
    audit = ROOT / 'tools' / a.title / 'rail_audit.json'
    if audit.exists():
        for m in json.loads(audit.read_text(encoding='utf-8')).get('missing', []):
            if m['id'] in s:
                s[m['id']][0] = max(s[m['id']][0], 90)
    s = {k: v for k, v in s.items() if max(v) >= 8}
    out = HERE / 'hints' / f'{a.title}.json'
    out.parent.mkdir(exist_ok=True)
    body = ',\n'.join(json.dumps(k, ensure_ascii=False) + ':' + json.dumps(v, separators=(',', ':')) for k, v in sorted(s.items()))
    out.write_text('{"kinds":["rail","road","river"],"from":' + json.dumps(pred.get('generatedAt', '')) + ',"s":{\n' + body + '\n}}\n', encoding='utf-8', newline='\n')
    print(f'{len(s)}개 헥스변 → {out} ({out.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main()
