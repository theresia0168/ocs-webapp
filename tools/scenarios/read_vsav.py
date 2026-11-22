"""VASSAL 저장 파일(.vsav)을 풀어 말(piece) 목록을 뽑는다.
.vsav = zip 안의 savedGame. 내용은 '!VCSK' + XOR 키(16진 2자리) + 16진 문자열로 가려져 있다.
명령은 ESC(0x1b)로 나뉘고, '+/<id>/<type>/<state>' 가 말 추가 명령이다.
BasicPiece 상태는 맨 끝에 '<map>;<x>;<y>;<gpid>;...' 로 들어 있다.

사용: python tools/scenarios/read_vsav.py <file.vsav> [out.json]
"""
import json
import re
import sys
import zipfile

BS = chr(92)


def decode(path):
    d = zipfile.ZipFile(path).read('savedGame').decode('latin1')
    if not d.startswith('!VCSK'):
        return d
    key = int(d[5:7], 16)
    h = d[7:]
    return bytes(int(h[i:i + 2], 16) ^ key for i in range(0, len(h) - 1, 2)).decode('utf-8', 'replace')


TAIL = re.compile(r'([^;\t' + re.escape(BS) + r']+);(-?\d+);(-?\d+);(\d+);[^\t' + re.escape(BS) + r']*$')
NAME = re.compile(r'piece;[^;]*;[^;]*;([^;]*);([^/\t' + re.escape(BS) + r']*)')


def pieces(text):
    out = []
    for c in text.split(chr(27)):
        if not c.startswith('+/'):
            continue
        _, pid, rest = c.split('/', 2)
        # 마지막 BasicPiece 상태 (map;x;y;gpid;...)
        tail = rest.rstrip(BS)
        m = None
        for seg in reversed(re.split(r'[\t]', tail)):
            seg = seg.strip(BS)
            m = TAIL.search(seg)
            if m:
                break
        nm = NAME.search(rest)
        # 특성(trait)과 상태(state)는 같은 순서로 탭 구분되어 있다
        layers, props = {}, {}
        if nm:
            j = rest.index('/', rest.index('piece;'))
            traits = [x.strip(BS) for x in rest[:j].split('\t')]
            states = [x.strip(BS) for x in rest[j + 1:].split('\t')]
            for tr, st in zip(traits, states):
                if tr.startswith('emb2;'):
                    f = tr.split(';')
                    lname = f[4] or f[1]
                    imgs = f[16].split(',') if len(f) > 16 else []
                    try:
                        lvl = int(st.split(';')[0])
                    except ValueError:
                        lvl = None
                    layers[lname] = {'level': lvl, 'images': imgs}
                elif tr.startswith('PROP;'):
                    props[tr.split(';')[1]] = st
        # 층(layer) 상태: 'Move Mode' 같은 뒤집기 상태 — 숫자 레벨이 1이면 앞면, 2이면 뒷면 (VASSAL Embellishment)
        rec = {
            'id': pid,
            'image': nm.group(1) if nm else None,
            'name': nm.group(2) if nm else None,
            'map': m.group(1) if m else None,
            'x': int(m.group(2)) if m else None,
            'y': int(m.group(3)) if m else None,
            'gpid': m.group(4) if m else None,
            'layers': layers,
            'props': props,
        }
        out.append(rec)
    return out


if __name__ == '__main__':
    t = decode(sys.argv[1])
    ps = pieces(t)
    if len(sys.argv) > 2:
        json.dump(ps, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(len(ps))
