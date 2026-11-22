"""transcription.txt(사람이 카운터 이미지를 보고 받아 적은 수치) + mobility_detected.json(MA 글자색 자동 판정)
+ piece_index.json(VASSAL 이름·이미지)을 합쳐 data/sicily2/counters.json을 만든다.
사용: python tools/counters/build_counters.py
⚠ 결과물은 MMP 카운터 수치다. 공개 저장소에는 넣지 않는다.
"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
idx = {e['n']: e for e in json.load(open(os.path.join(HERE, 'piece_index.json'), encoding='utf-8'))}
mob = json.load(open(os.path.join(HERE, 'mobility_detected.json'), encoding='utf-8'))
MOB = {'L': 'leg', 'K': 'truck', 'T': 'track', '-': 'leg'}
SIZE_RE = {'I': 0.25, 'II': 0.5, 'III': 1, 'X': 1, 'BG': 1, 'KG': 1, 'Grp': 1}
CLASS = {'A': 'armor', 'M': 'mech', 'O': 'other'}

FORMATIONS = {
    '2.Arm': '2.Arm', '82.Abn': '82.Abn', '1.Abn': '1.Abn', '23.Arm': '23.Arm', '29.PG': '29.PG',
    'KG Krnr': 'KG Krnr', 'KG Schm': 'KG Schm', 'HG.Pz': 'HG.Pz', '1.FJ': '1.FJ',
    '202 Div': '202', '206 Div': '206', '207 Div': '207', '208 Div': '208', '213 Div': '213',
}


def nationality(e):
    n = e['nation']
    name = e['name']
    if n == 'Navy':
        return 'American' if name.startswith('US') or name in ('DUKW',) else 'Commonwealth'
    if 'Can' in name.split() or 'Canadian' in name or name.split()[-2:-1] in (['Calgary'], ['Ontario'], ['Trois']):
        return 'Canadian'
    if name.startswith('Fr '):
        return 'French'
    return n


def formation_of(name, flags):
    m = re.search(r'form=(\S+)', flags)
    if m:
        return m.group(1)
    for k, v in FORMATIONS.items():
        if f' {k} ' in f' {name} ' and not name.endswith(k):
            return v
    return None


def face(spec, m, kind):
    """'3/4/7' 또는 '(5)/3/3' 또는 'B18/2/3/5' → (face, ar, range)"""
    p = spec.split('/')
    if kind == 'art':
        b, ar, rng, ma = p[0][1:], p[1], p[2], p[3]
        return {'strength': 1, 'attackCapable': False, 'ma': float(ma), 'mobility': MOB[m], 'barrage': float(b)}, int(ar), int(rng)
    s, ar, ma = p
    paren = s.startswith('(')
    return {'strength': float(s.strip('()')), 'attackCapable': not paren, 'ma': float(ma), 'mobility': MOB[m]}, int(ar), None


out = {'_note': 'Sicily II 카운터 수치 (MMP 저작물). tools/counters/transcription.txt에서 생성. 사람이 이미지에서 받아 적은 값이라 오독 가능.',
       'units': [], 'aircraft': [], 'ships': [], 'formations': []}
for line in open(os.path.join(HERE, 'transcription.txt'), encoding='utf-8'):
    if not line[:1].isdigit():
        continue
    f = [x.strip() for x in line.rstrip('\n').split('|')]
    n, kind = int(f[0]), f[1]
    e = idx[n]
    side = 'allied' if e['side'] == 'Allied' else 'axis'
    base = {'n': n, 'id': f'P{n}', 'name': e['name'], 'side': side, 'nationality': nationality(e), 'images': [e['front'], e['back']]}
    if kind.startswith('marker'):
        continue
    if kind.startswith('formation'):
        out['formations'].append({**base, 'formation': kind.split(' ', 1)[1]})
        continue
    mm = mob.get(str(n), 'LL')
    if kind in ('unit', 'art'):
        size, cls, fs, bs, flags = f[2], f[3], f[4], f[5], f[6] if len(f) > 6 else ''
        cf, ar, rng = face(fs, mm[0], kind)
        mf, _, rng2 = face(bs, mm[1], kind)
        re_m = re.search(r're=(\d+)', flags)
        re_v = int(re_m.group(1)) if re_m else SIZE_RE.get(size, 1)
        at = re.search(r'at=(\w+)', flags)
        u = {**base, 'kind': 'artillery' if kind == 'art' else 'combat', 'type': kind, 'size': size,
             'combatClass': CLASS.get(cls, 'other'), 'at': at.group(1) if at else 'none', 'ar': ar,
             're': re_v, 'steps': re_v if re_m else 1, 'faces': {'combat': cf, 'move': mf}}
        if kind == 'art':
            u['range'] = rng
        if 'nr' in flags.split():
            u['noRebuild'] = True
        if 'para' in flags or 'glider' in flags:
            u['para'] = True
        if 'eng' in flags.split() or 'pioneers' in flags:
            u['engineer'] = True
        if 'brkdwn' in flags:
            u['breakdown'] = True
        if re.search(r'\bcd\b', flags):
            u['coastalDefense'] = True
        form = formation_of(e['name'], flags)
        if form:
            u['formation'] = form
        u['notes'] = flags
        out['units'].append(u)
    elif kind == 'hq':
        t1, m1 = f[4].split('/')
        t2, m2 = f[5].split('/')
        out['units'].append({**base, 'kind': 'hq', 'type': 'hq', 'size': f[2], 'combatClass': 'other', 'at': 'none', 'ar': 0, 're': 1, 'steps': 1,
                             'faces': {'combat': {'strength': 5, 'attackCapable': False, 'ma': float(m1), 'mobility': 'truck', 'throwRange': float(t1), 'throwMobility': 'truck'},
                                       'move': {'strength': 1, 'attackCapable': False, 'ma': float(m2), 'mobility': 'truck', 'throwRange': float(t2), 'throwMobility': 'truck'}}})
    elif kind.startswith('trk') or kind == 'dukw':
        organic = 'organic' in kind
        p1, ma1 = f[4].split('/')
        p2, _ = f[5].split('/')
        rec = {**base, 'kind': 'transport', 'type': 'dukw' if kind == 'dukw' else ('mule' if 'mule' in line else 'wagon' if 'wagon' in line else 'truck'),
               'combatClass': 'other', 'at': 'none', 'ar': 0, 're': 0, 'steps': 1,
               'points': float(p1), 'pointsFlip': float(p2), 'organic': organic,
               'faces': {'move': {'strength': 0, 'attackCapable': False, 'ma': float(ma1), 'mobility': 'leg' if 'mule' in line else 'truck'}}}
        if organic:
            rec['formation'] = formation_of(e['name'] + ' x', '') or e['name'].split()[1]
        out['units'].append(rec)
    elif kind == 'air':
        typ, rng, full, red = f[2], int(f[3]), f[4], f[5]
        notes = f[6] if len(f) > 6 else ''

        def af(s):
            ac, b = s.split('/')
            return {'airCombat': float(ac.strip('()')), 'airCombatParen': ac.startswith('('), 'barrage': float(b.strip('()')), 'torpedo': b.startswith('(')}
        a = {**base, 'airType': typ, 'range': rng, 'full': af(full), 'reduced': af(red)}
        cap = re.search(r'cap ([\d.]+)T / ([\d.]+)T', notes)
        if cap:
            a['full']['capacityT'] = float(cap.group(1))
            a['reduced']['capacityT'] = float(cap.group(2))
        if 'glider' in notes:
            a['integralGlider'] = True
        out['aircraft'].append(a)
    elif kind == 'ship':
        typ = f[2]
        if typ == 'CV':
            out['ships'].append({**base, 'kind': 'carrier', 'barrage': 0, 'barrageDamaged': 0, 'range': 0, 'flak': 3, 'flakDamaged': 2, 'protection': 2})
        else:
            b1, fl1, r1 = f[3].split('/')
            b2, fl2, _ = f[4].split('/')
            out['ships'].append({**base, 'kind': 'ship', 'class': typ, 'barrage': float(b1), 'barrageDamaged': float(b2), 'flak': int(fl1), 'flakDamaged': int(fl2), 'range': int(r1), 'protection': 1})
    elif kind == 'lst':
        out['ships'].append({**base, 'kind': 'landingCraft', 'class': 'LST', 'capacity': 3, 'portWhenDeployedSP': 1})
    elif kind == 'lc':
        out['ships'].append({**base, 'kind': 'landingCraft', 'class': 'LC', 'capacity': float(f[2]), 'capacityFlip': float(f[3])})

dst = os.path.join(ROOT, 'data', 'sicily2', 'counters.json')
json.dump(out, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print({k: len(v) for k, v in out.items() if isinstance(v, list)})
