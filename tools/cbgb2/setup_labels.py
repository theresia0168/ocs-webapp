"""Case Blue + GBII: VASSAL 시나리오 저장 파일의 'Set Up' 창에 붙은 라벨 → data/cbgb2/scenarios/<id>.json의 유닛 loc.label.

모듈은 헥스가 정해지지 않은 시작 유닛을 'Allied Set Up'·'Axis Set Up' 창에 묶음으로 두고, 묶음마다 라벨 말(Label)에
놓는 조건을 적어 두었다 (예: 'w/ any Russian unit', 'Stacked w/ any unit on Map B, N of B22.06', 'Orphan units').
build_scenarios.py는 이 유닛들에 loc.setup(진영)만 남기므로, 어느 유닛이 어느 라벨 아래인지를 여기서 뽑아 시나리오 파일에 적는다.
build_scenarios.py를 다시 돌린 뒤에는 이 도구도 다시 돌릴 것.

사용: python tools/cbgb2/setup_labels.py "<모듈 폴더>"
  한 창 안에서 유닛은 자기보다 위에 있는 라벨 가운데 가장 가까운 것에 속한다 (라벨이 묶음의 머리글).
  지상 유닛과 항공기 모두 (항공기의 'Air units: GB II' 같은 라벨은 시작 배치 묶음을 지도 세트별로 나누는 데 쓴다).
  같은 카운터가 여러 라벨 아래에 있으면 파일의 유닛 순서대로 나눠 준다.
"""
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'scenarios'))
import read_vsav  # noqa: E402


def label_text(raw):
    try:
        _, _, rest = raw.split('/', 2)
        j = rest.index('/', rest.index('piece;'))
        traits = [x.strip(chr(92)) for x in rest[:j].split('\t')]
        states = [x.strip(chr(92)) for x in rest[j + 1:].split('\t')]
        for tr, st in zip(traits, states):
            if tr.startswith('label;') and st:
                return st.replace('\\/', '/')
    except ValueError:
        pass
    return None


def main():
    mod = sys.argv[1]
    counters = json.load(open(os.path.join(ROOT, 'data', 'cbgb2', 'counters.json'), encoding='utf-8'))
    ground = {c['gpid']: c['n'] for c in counters['units']}
    air = {c['gpid']: c['n'] for c in counters['aircraft']}
    out = {}
    for f in sorted(glob.glob(f'{mod}/*.vsav')):
        base = os.path.basename(f)[:-5]
        sid = 'cbgb2-' + re.sub(r'[^a-z0-9]+', '-', base.lower()).strip('-')
        text = read_vsav.decode(f)
        raw_of = {}
        for c in text.split(chr(27)):
            if c.startswith('+/'):
                raw_of[c.split('/', 2)[1]] = c
        ps = [p for p in read_vsav.pieces(text) if p['map'] in ('Allied Set Up', 'Axis Set Up')]
        sides = {}
        for mp, side in (('Allied Set Up', 'allied'), ('Axis Set Up', 'axis')):
            here = [p for p in ps if p['map'] == mp]
            labels = sorted(((p['y'], label_text(raw_of.get(p['id'], '')) or '') for p in here if p['name'] == 'Label'), key=lambda t: t[0])
            groups = [{'label': t, 'counters': {}, 'air': {}} for _, t in labels]
            for p in here:
                if p['name'] == 'Label':
                    continue
                key, n = ('counters', ground.get(p['gpid'])) if p['gpid'] in ground else ('air', air.get(p['gpid']))
                if n is None:
                    continue
                above = [i for i, (y, _) in enumerate(labels) if y <= p['y']]
                if not above:
                    continue
                g = groups[above[-1]]
                g[key][str(n)] = g[key].get(str(n), 0) + 1
            groups = [g for g in groups if g['counters'] or g['air']]
            if groups:
                sides[side] = groups
        if sides:
            out[sid] = sides
    changed = 0
    for sid, sides in out.items():
        path = os.path.join(ROOT, 'data', 'cbgb2', 'scenarios', sid + '.json')
        if not os.path.exists(path):
            print('  (시나리오 파일 없음)', sid)
            continue
        sc = json.load(open(path, encoding='utf-8'))
        for field, key in (('units', 'counters'), ('aircraft', 'air')):
            left = {side: [(g['label'], dict(g[key])) for g in gs] for side, gs in sides.items()}
            for u in sc[field]:
                loc = u.get('loc') or {}
                side = loc.get('setup')
                loc.pop('label', None)
                if not side:
                    continue
                for label, cnt in left.get(side, []):
                    k = str(u['counter'])
                    if cnt.get(k, 0) > 0:
                        cnt[k] -= 1
                        loc['label'] = label
                        changed += 1
                        break
        with open(path, 'w', encoding='utf-8') as fp:
            json.dump(sc, fp, ensure_ascii=False, separators=(',', ':'))
        for side, gs in sides.items():
            for g in gs:
                print(f"  {sid} {side}: {g['label']!r} × 지상 {sum(g['counters'].values())} · 항공 {sum(g['air'].values())}")
    print('labelled', changed, 'units in', len(out), 'scenarios')


if __name__ == '__main__':
    main()
