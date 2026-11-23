"""Case Blue + GBII: 판독 결과 + 사람이 적은 보정 → data/cbgb2/counters.json, 카운터 그림 복사.

입력
  <ocr_units.json>          ocr_counters.py 자동 판독 (지상 유닛)
  counter_overrides.txt     자동 판독이 틀렸거나 못 읽은 것 (사람이 확대 그림을 보고 적음)
  aircraft.txt              항공기 (사람이 적음)
  <pieces.json>             extract_pieces.py (이름·그림·프로토타입)
출력
  data/cbgb2/counters.json  엔진 형식 (src/scenarios/counters.ts CounterFile)
  assets/counters/cbgb2/    카운터 그림 (공백 → _)   ⚠ MMP 저작물

해석(가정)이 들어간 부분
  - 포병의 작은 숫자 둘: 위 = AR, 아래 = 사거리 (Sicily II와 같은 읽기)
  - RE (4.6): 다단계 유닛 = 스텝 수, 대대(Bn) 1/2, 중대(Co) 1/4, 나머지 1
  - 대전차(9.4e): 기호 상자 노랑(Armor) = heavy, 빨강(Mech) = light, 이름에 PJ/AT = heavy, 나머지 none
  - 소련 전차 부대는 이동 모드면 AR이 1 낮게 인쇄돼 있다 → 엔진은 유닛당 AR 하나라 전투 모드 값을 쓰고 arMove에 적어 둠
  - 철도 포(뒷면 'rr'), 해안포(MA 0) 등은 MA 0으로 둠

사용: python tools/cbgb2/build_counters.py "<모듈 폴더>" <pieces.json> <ocr_units.json> [--no-copy]
"""
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
MOB = {'L': 'leg', 'K': 'truck', 'T': 'track', 'R': 'leg'}
NAT = {'Ge': 'German', 'Sv': 'Soviet', 'Ital': 'Italian', 'Rum': 'Rumanian', 'Hun': 'Hungarian', 'Slv': 'Slovak', 'Sp': 'Spanish',
       'Fr': 'French', 'Blg': 'Belgian', 'Croat': 'Croat', 'Est': 'Estonian', 'Lat': 'Latvian', 'Czech': 'Czech', 'Axis': 'German', 'Allied': 'Soviet'}


def parse_face(kind, spec):
    if not spec:
        return None
    if kind == 'hq':
        a, b = spec.split('-')
        return {'kind': 'hq', 'throw': int(a), 'ma': int(b.rstrip('R')), 'mobility': 'truck'}
    p = spec.split('/')
    mob = MOB[p[-1][-1]]
    ma = int(p[-1][:-1])
    if kind == 'art':
        return {'kind': 'art', 'barrage': int(p[0]), 'ar': int(p[1]), 'range': int(p[2]), 'ma': ma, 'mobility': mob, 'rail': p[-1][-1] == 'R'}
    return {'kind': 'unit', 'strength': int(p[0].strip('()')), 'paren': p[0].startswith('('), 'ar': int(p[1]), 'ma': ma, 'mobility': mob}


def formation_of(name):
    """'Ge 1.Pz I/1 Pz Bn' → '1.Pz'  (두 번째 낱말이 '번호.병과' 꼴)"""
    t = name.split()
    if len(t) >= 3 and re.match(r'^[\w]+\.[A-Za-z]+(\(\w+\))?$', t[1]):
        return t[1]
    if len(t) >= 3 and t[1].endswith('.SS'):
        return t[1]
    return None


def size_re(name, steps):
    if steps > 1:
        return steps
    if re.search(r'\b(Bn|Abt)\b', name):
        return 0.5
    if re.search(r'\bCo\b', name):
        return 0.25
    return 1


def main():
    mod, pieces_path, ocr_path = sys.argv[1:4]
    copy = '--no-copy' not in sys.argv
    pieces = json.load(open(pieces_path, encoding='utf-8'))
    ocr = {r['n']: r for r in json.load(open(ocr_path, encoding='utf-8'))}
    ov = {}
    for line in open(os.path.join(HERE, 'counter_overrides.txt'), encoding='utf-8'):
        if line.startswith('#') or not line.strip():
            continue
        n, kind, f, b, _name = line.rstrip('\n').split('|', 4)
        ov[int(n)] = (kind, f, b)
    air = {}
    for line in open(os.path.join(HERE, 'aircraft.txt'), encoding='utf-8'):
        if line.startswith('#') or not line.strip():
            continue
        n, typ, rng, f, b = line.rstrip('\n').split('|')
        air[int(n)] = (typ, int(rng), f, b)

    out = {'_note': 'Case Blue + GBII 카운터 수치 (MMP 저작물). tools/cbgb2/build_counters.py가 생성 — 자동 판독 + 사람이 적은 보정. 오독 가능.',
           'units': [], 'aircraft': [], 'ships': [], 'formations': [], 'markers': []}
    used_images = set()
    problems = []
    for n, p in enumerate(pieces):
        pr = set(p['prototypes'])
        path = p['path']
        if len(path) < 2 or path[0] != 'Counters':
            continue
        side = 'axis' if path[1] == 'Axis' else 'allied' if path[1] == 'Soviets' else None
        front = p['front']
        backs = [i for i in p['images'] if i != front]
        nat = NAT.get(p['name'].split()[0], 'German' if side == 'axis' else 'Soviet')
        base = {'n': n, 'id': f'C{n}', 'gpid': p['gpid'], 'name': p['name'], 'side': side, 'nationality': nat,
                'images': [front, backs[0] if backs else None]}
        if side is None:
            out['markers'].append({'n': n, 'gpid': p['gpid'], 'name': p['name'], 'images': p['images'], 'prototypes': p['prototypes']})
            continue
        steps = next((int(x[9]) for x in pr if x.startswith('Multistep')), 1)
        # --- 항공기
        if pr & {'XAir', 'AAir'}:
            if n not in air:
                out['markers'].append({'n': n, 'gpid': p['gpid'], 'name': p['name'], 'images': p['images'], 'prototypes': p['prototypes']})
                continue
            typ, rng, f, b = air[n]

            def af(spec):
                torp = 'torp' in spec
                q = spec.replace(' torp', '').split('/')
                d = {'airCombat': float(q[0].strip('()')), 'airCombatParen': q[0].startswith('('), 'barrage': float(q[1]), 'torpedo': torp}
                if len(q) > 2:
                    d['capacityT'] = float(q[2])
                return d
            full = af(f)
            out['aircraft'].append({**base, 'airType': typ, 'range': rng, 'full': full, 'reduced': af(b) if b else full, **({'oneStep': True} if not b else {})})
            used_images.update(i for i in base['images'] if i)
            continue
        # --- 수송
        if pr & {'XTransport', 'ATransport'}:
            nm = p['name']
            rec = {**base, 'kind': 'transport', 'type': 'truck', 'combatClass': 'other', 'at': 'none', 'ar': 0, 're': 0, 'steps': 1, 'organic': 'OrgTruck' in pr}
            if 'Train' in nm:
                rec.update(points=0.5, pointsFlip=0.5, faces={'move': {'strength': 0, 'attackCapable': False, 'ma': 40, 'mobility': 'leg'}}, rail=True, notes='2T 열차: 철도 헥스로만 이동 (CB 2.6f)')
            elif 'Camels' in nm:
                rec.update(points=1, pointsFlip=1, faces={'move': {'strength': 0, 'attackCapable': False, 'ma': 8, 'mobility': 'leg'}})
            elif 'Turkistan' in nm:
                rec.update(points=1, pointsFlip=1, faces={'move': {'strength': 0, 'attackCapable': False, 'ma': 6, 'mobility': 'leg'}})
            elif 'Aerosan' in nm:
                rec.update(points=0.25, pointsFlip=0.25, faces={'move': {'strength': 0, 'attackCapable': False, 'ma': 12, 'mobility': 'leg'}}, notes='1T 에어로산')
            elif 'Wagon' in nm:
                rec.update(points=1, pointsFlip=1, sizeImages=[i for i in p['images'] if 'Wagon' in i], faces={'move': {'strength': 0, 'attackCapable': False, 'ma': 10, 'mobility': 'leg'}})
            else:
                rec.update(points=1, pointsFlip=1, sizeImages=[i for i in p['images'] if 'Truck' in i], faces={'move': {'strength': 0, 'attackCapable': False, 'ma': 45, 'mobility': 'truck'}})
            f = formation_of(nm)
            if f:
                rec['formation'] = f
            elif nm.endswith(' truck'):
                rec['formation'] = nm.split()[1]
            out['units'].append(rec)
            used_images.update(i for i in p['images'] if i)
            continue
        if pr & {'ANavy'}:
            out['markers'].append({'n': n, 'gpid': p['gpid'], 'name': p['name'], 'images': p['images'], 'prototypes': p['prototypes'], 'note': 'Crimea 함선 — 수치 미입력'})
            used_images.update(i for i in p['images'] if i)
            continue
        if not pr & {'ALand', 'XLand', 'ALandRD', 'XBreakdown', 'ABreakdown', 'XPool', 'APool'}:
            out['markers'].append({'n': n, 'gpid': p['gpid'], 'name': p['name'], 'images': p['images'], 'prototypes': p['prototypes']})
            used_images.update(i for i in p['images'] if i)
            continue
        # --- 지상 유닛
        r = ocr.get(n, {})
        if n in ov:
            kind, fs, bs = ov[n]
            if kind == 'skip':
                out['markers'].append({'n': n, 'gpid': p['gpid'], 'name': p['name'], 'images': p['images'], 'prototypes': p['prototypes']})
                used_images.update(i for i in p['images'] if i)
                continue
            if kind == 'form':
                f = b = None
            else:
                f, b = parse_face(kind, fs), parse_face(kind, bs)
        else:
            f, b = r.get('f'), r.get('b')
            kind = f.get('kind') if f else '?'
            if kind == '?':
                kind = 'form'
                f = b = None
        used_images.update(i for i in base['images'] if i)
        if kind == 'form':
            t = p['name'].split()
            out['formations'].append({**base, 'formation': t[1] if len(t) > 1 else p['name']})
            continue
        if b is None or b.get('kind') == '?':
            b = None
        cls = r.get('class', 'other')
        form = formation_of(p['name'])
        rec = {**base, 'size': 'XX' if steps > 1 else None, 'combatClass': cls, 'steps': steps, 're': size_re(p['name'], steps)}
        if form:
            rec['formation'] = form
        if 'XRailRepair' in pr or 'ARailRepair' in pr:
            rec['railRepair'] = True
        if pr & {'XBreakdown', 'ABreakdown'}:
            rec['breakdown'] = True
        if re.search(r'\bAbn\b', p['name']):
            rec['para'] = True
        if re.search(r'\b(Pio|Pioneer|Eng|Sapper|Pontoon)\b', p['name']):
            rec['engineer'] = True

        def face(x):
            if x is None:
                return None
            if kind == 'hq':
                return {'strength': 5 if x['ma'] == 0 else 1, 'attackCapable': False, 'ma': x['ma'], 'mobility': 'truck', 'throwRange': x['throw'], 'throwMobility': 'truck'}
            if kind == 'art':
                return {'strength': 1, 'attackCapable': False, 'ma': x['ma'], 'mobility': x['mobility'], 'barrage': x['barrage']}
            return {'strength': x['strength'], 'attackCapable': not x['paren'], 'ma': x['ma'], 'mobility': x['mobility']}
        ff, bf = face(f), face(b)
        if ff is None:
            problems.append((n, p['name']))
            continue
        if kind == 'hq':
            rec.update(kind='hq', type='hq', at='none', ar=0, combatClass='other')
        elif kind == 'art':
            rec.update(kind='artillery', type='art', at='none', ar=f['ar'], range=f['range'])
            if f.get('rail') or (b and b.get('rail')):
                rec['railOnly'] = True
        else:
            at = 'heavy' if cls == 'armor' or re.search(r'\b(PJ|AT|Tiger)\b', p['name']) else 'light' if cls == 'mech' else 'none'
            rec.update(kind='combat', type='unit', at=at, ar=f['ar'])
            if b and b.get('ar') is not None and b['ar'] != f['ar']:
                rec['arMove'] = b['ar']
        rec['faces'] = {'combat': ff, 'move': bf} if bf else {'move': ff}
        if not bf:
            rec['oneSided'] = True
        out['units'].append(rec)

    for u in out['units']:
        if u.get('size') is None:
            u.pop('size', None)
    dest = os.path.join(ROOT, 'data', 'cbgb2', 'counters.json')
    with open(dest, 'w', encoding='utf-8') as fp:
        fp.write('{\n"_note": ' + json.dumps(out['_note'], ensure_ascii=False))
        for k in ('units', 'aircraft', 'ships', 'formations', 'markers'):
            fp.write(f',\n"{k}": [\n' + ',\n'.join(json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in out[k]) + '\n]')
        fp.write('\n}\n')
    print({k: len(out[k]) for k in ('units', 'aircraft', 'ships', 'formations', 'markers')}, 'problems', problems[:20], len(problems))
    if copy:
        od = os.path.join(ROOT, 'assets', 'counters', 'cbgb2')
        os.makedirs(od, exist_ok=True)
        c = 0
        for m in out['markers']:
            used_images.update(m['images'])
        for i in used_images:
            src = os.path.join(mod, 'images', i)
            if os.path.exists(src):
                shutil.copyfile(src, os.path.join(od, i.replace(' ', '_')))
                c += 1
        print('copied', c)


if __name__ == '__main__':
    main()
