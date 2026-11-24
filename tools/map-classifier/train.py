"""헥스 지형·헥스변 특징 분류기 학습 + 교차검증 예측.

라벨 = data/<title>/hexes.json·hexsides.json (사람이 검수했으면 정답, 자동 판정이면 '잡음 섞인 라벨')
     + data/<title>/classifier_corrections.json (사람이 고친 값: 가중치 크게, 항상 우선)
지역 블록 단위 K겹 교차검증: 각 헥스·헥스변의 예측은 그 자리를 학습에 쓰지 않은 모델이 낸다.
그래서 '라벨과 다른 예측'은 라벨이 틀렸을 가능성이 높은 곳이다 (자동 판정 오류 찾기).

사용: python tools/map-classifier/train.py <title> [--folds 5] [--epochs N] [--noise 0.15] [--only hex|edge]
  --noise: 실험용. 학습 라벨을 일부러 틀리게 만들고(검증은 원래 라벨로) 잡음에 얼마나 버티는지 잰다.
출력: work/<title>/oof.npz (확률), work/<title>/report.json (정확도), 그 뒤 predict.py가 predictions.json을 만든다.
"""
import argparse
import json
import math
import time
import zlib

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from titles import TITLES, edge_geom, load_corrections

W_CORR = 10.0      # 사람이 고친 라벨의 가중치
W_REVIEW = 0.3     # 자동 판정이 스스로 '애매함'이라 표시한 라벨의 가중치
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'


# ---------------- 모델 ----------------
def block(i, o):
    return nn.Sequential(nn.Conv2d(i, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True),
                         nn.Conv2d(o, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True), nn.MaxPool2d(2))


class Net(nn.Module):
    def __init__(self, in_ch, hw, heads):
        super().__init__()
        self.f = nn.Sequential(block(in_ch, 32), block(32, 64), block(64, 128), nn.Conv2d(128, 32, 1), nn.ReLU(inplace=True))
        n = 32 * (hw[0] // 8) * (hw[1] // 8)
        self.fc = nn.Sequential(nn.Flatten(), nn.Dropout(0.3), nn.Linear(n, 192), nn.ReLU(inplace=True), nn.Dropout(0.3))
        self.heads = nn.ModuleList([nn.Linear(192, k) for k in heads])

    def forward(self, x):
        z = self.fc(self.f(x))
        return [h(z) for h in self.heads]


def hex_mask(hp, R_px):
    yy, xx = np.mgrid[0:hp, 0:hp] + 0.5 - hp / 2
    ay, ax = np.abs(yy), np.abs(xx)
    apo = R_px * math.sqrt(3) / 2
    return ((ay <= apo) & (ax <= R_px - ay / math.sqrt(3))).astype(np.float32)


def edge_mask(eh, ew):
    yy, xx = np.mgrid[0:eh, 0:ew] + 0.5
    m = (np.abs(yy - eh / 2) <= 3) & (np.abs(xx - ew / 2) <= 0.5 / 1.3 * ew)
    return m.astype(np.float32)


def to_tensor(x_u8, extra):
    x = torch.from_numpy(x_u8).to(DEV).permute(0, 3, 1, 2).float() / 255 - 0.5
    e = torch.from_numpy(extra).to(DEV)[None, None].expand(x.shape[0], 1, *extra.shape)
    return torch.cat([x, e], 1)


def augment(x):
    """뒤집기(라벨 불변) + 색 흔들기 (스캔·인쇄 차이 대비)"""
    n = x.shape[0]
    f1 = torch.rand(n, device=DEV) < 0.5
    f2 = torch.rand(n, device=DEV) < 0.5
    x = torch.where(f1[:, None, None, None], x.flip(3), x)
    x = torch.where(f2[:, None, None, None], x.flip(2), x)
    rgb = x[:, :3]
    rgb = (rgb + 0.5) * (0.88 + 0.24 * torch.rand(n, 1, 1, 1, device=DEV)) - 0.5
    rgb = rgb + 0.04 * (torch.rand(n, 3, 1, 1, device=DEV) - 0.5)
    return torch.cat([rgb, x[:, 3:]], 1)


def fit_predict(X, extra, Y, W, heads, tr, te, epochs, seed):
    """tr로 학습해 te의 확률을 돌려준다. Y: (N, H) int, W: (N,) 가중치"""
    torch.manual_seed(seed)
    np.random.seed(seed)
    hw = X.shape[1:3]
    net = Net(X.shape[3] + 1, hw, heads).to(DEV)
    # 드문 값에 가중치 (빈도의 -0.5승, 상한 20)
    cw = []
    for j, k in enumerate(heads):
        c = np.bincount(Y[tr, j], weights=W[tr], minlength=k) + 1
        w = (c.sum() / c) ** 0.25      # 너무 세면 드문 값을 과하게 예측함 (확신도 보정이 나빠짐)
        cw.append(torch.tensor(np.minimum(w / w.min(), 5), dtype=torch.float32, device=DEV))
    bs = 128
    steps = max(1, len(tr) // bs) * epochs
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=3e-3, total_steps=steps)
    Yt = torch.from_numpy(Y).to(DEV)
    Wt = torch.from_numpy(W.astype(np.float32)).to(DEV)
    net.train()
    step = 0
    while step < steps:
        perm = np.random.permutation(tr)
        for i in range(0, len(perm) - bs + 1, bs):
            b = perm[i:i + bs]
            x = augment(to_tensor(X[b], extra))
            out = net(x)
            loss = 0
            for j, o in enumerate(out):
                l = F.cross_entropy(o, Yt[b, j], weight=cw[j], reduction='none', label_smoothing=0.02)
                loss = loss + (l * Wt[b]).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            step += 1
            if step >= steps:
                break
    net.eval()
    probs = [np.zeros((len(te), k), np.float32) for k in heads]
    with torch.no_grad():
        for i in range(0, len(te), 512):
            b = te[i:i + 512]
            x = to_tensor(X[b], extra)
            outs = [net(x), net(x.flip(3)), net(x.flip(2))]          # 뒤집기 평균 (TTA)
            for j in range(len(heads)):
                p = sum(F.softmax(o[j], 1) for o in outs) / len(outs)
                probs[j][i:i + len(b)] = p.cpu().numpy()
    return probs, net


# ---------------- 라벨 ----------------
def labels(t, kind, ids, records, corr):
    heads = t.hex_heads if kind == 'hex' else t.side_heads
    names = list(heads)
    Y = np.zeros((len(ids), len(names)), np.int64)
    W = np.ones(len(ids))
    C = np.zeros(len(ids), bool)
    for i, k in enumerate(ids):
        r = records.get(k)
        if k in corr:
            c = corr[k]
            if kind == 'hex':
                r = {'terrains': c['terrains'], 'features': {'settlement': c.get('settlement')}}
            else:
                r = c
            W[i] = W_CORR
            C[i] = True
        elif r and r.get('review'):
            W[i] = W_REVIEW
        lab = t.hex_label(r or {}) if kind == 'hex' else t.side_label(r)
        Y[i] = [lab[n] for n in names]
    return names, [len(heads[n]) for n in names], Y, W, C


def folds_for(pts, K, R):
    """지역 블록(한 변 6R) 단위로 겹 배정 — 이웃 조각이 겹쳐 생기는 정답 유출을 막음"""
    out = np.zeros(len(pts), np.int64)
    for i, (x, y) in enumerate(pts):
        bx, by = int(x // (6 * R)), int(y // (6 * R))
        out[i] = zlib.crc32(f'{bx},{by}'.encode()) % K
    return out


def add_noise(t, kind, Y, names, rate, rng):
    """자동 판정이 흔히 틀리는 식으로 라벨을 망가뜨린다: 지형 하나 넣거나 빼기, 선 특징 켜기/끄기"""
    Y = Y.copy()
    hit = rng.random(len(Y)) < rate
    for i in np.where(hit)[0]:
        if kind == 'hex':
            land = [j for j, n in enumerate(names) if n.startswith('T:') and n not in ('T:sea', 'T:lake')]
            if Y[i, names.index('T:sea')]:
                hit[i] = False
                continue
            j = rng.choice(land)
            Y[i, j] ^= 1
            if not Y[i, land].any():
                Y[i, j] = 1
        else:
            j = rng.integers(len(names))
            Y[i, j] = 0 if Y[i, j] else 1
    return Y, hit


# ---------------- 평가 ----------------
def metrics(names, values, Y, P, mask):
    rep = {}
    for j, n in enumerate(names):
        y = Y[mask, j]
        p = P[j][mask].argmax(1)
        for v in range(1, len(values[n])):
            tp = int(((p == v) & (y == v)).sum())
            fp = int(((p == v) & (y != v)).sum())
            fn = int(((p != v) & (y == v)).sum())
            key = n if len(values[n]) == 2 else f'{n}={values[n][v]}'
            rep[key] = {'support': int((y == v).sum()), 'precision': round(tp / max(1, tp + fp), 3),
                        'recall': round(tp / max(1, tp + fn), 3), 'f1': round(2 * tp / max(1, 2 * tp + fp + fn), 3)}
        rep[n + ' (정확도)'] = round(float((p == y).mean()), 4)
    pred = np.stack([P[j].argmax(1) for j in range(len(names))], 1)
    rep['전체 일치 (모든 머리 정답)'] = round(float((pred[mask] == Y[mask]).all(1).mean()), 4)
    if 'T:sea' in names:
        tj = [j for j, n in enumerate(names) if n.startswith('T:')]
        land = mask & (Y[:, names.index('T:sea')] == 0)
        if 'T:lake' in names:
            land &= Y[:, names.index('T:lake')] == 0
        rep['육지 헥스 지형 조합 완전 일치'] = round(float((pred[land][:, tj] == Y[land][:, tj]).all(1).mean()), 4)
        mv = [j for j in tj]   # 이동 비용 = 목록 마지막(가장 험한) 지형
        last = lambda A: np.array([max([j for j in mv if a[j]] or [-1]) for a in A])
        rep['육지 헥스 가장 험한 지형 일치'] = round(float((last(pred[land]) == last(Y[land])).mean()), 4)
    return rep


def run(t, kind, K, epochs, noise, seed=0):
    d = np.load(t.work / 'patches.npz')
    corr_all = load_corrections(t)
    if kind == 'hex':
        ids = list(d['hex_ids'])
        X = d['hex']
        recs = {h['id']: h for h in t.load_hexes()}
        heads_def = t.hex_heads
        extra = hex_mask(X.shape[1], X.shape[1] / 2.2)
        pts = [(recs[k]['px']['x'], recs[k]['px']['y']) for k in ids]
        corr = corr_all['hexes']
    else:
        ids = list(d['edge_ids'])
        X = d['edge']
        recs = {s['id']: s for s in t.load_sides()}
        heads_def = t.side_heads
        extra = edge_mask(*X.shape[1:3])
        hx = {h['id']: h for h in t.load_hexes()}
        pts = [edge_geom(hx[a], hx[b])[0] for a, b in (k.split('~') for k in ids)]
        corr = corr_all['sides']
    names, ks, Y, W, C = labels(t, kind, ids, recs, corr)
    Ytrain, noisy = Y, np.zeros(len(Y), bool)
    if noise:
        Ytrain, noisy = add_noise(t, kind, Y, names, noise, np.random.default_rng(seed))
    fold = folds_for(pts, K, t.R)
    if epochs is None:
        epochs = int(np.clip(60000 / len(ids), 6, 30))
    P = [np.zeros((len(ids), k), np.float32) for k in ks]
    t0 = time.time()
    for f in range(K):
        tr, te = np.where(fold != f)[0], np.where(fold == f)[0]
        probs, _ = fit_predict(X, extra, Ytrain, W, ks, tr, te, epochs, seed + f)
        for j in range(len(ks)):
            P[j][te] = probs[j]
            for v in range(1, ks[j]):      # 학습 라벨에 한 번도 없는 값은 예측하지 않음 (예: 아직 아무도 표시 안 한 호수)
                if not (Ytrain[tr, j] == v).any():
                    P[j][te, v] = 0
            P[j][te] /= P[j][te].sum(1, keepdims=True)
        print(f'  {kind} fold {f + 1}/{K} ({len(te)}개) {time.time() - t0:.0f}s', flush=True)
    rep = {'n': len(ids), 'folds': K, 'epochs': epochs, 'corrections': int(C.sum())}
    rep['metrics'] = metrics(names, heads_def, Y, P, np.ones(len(ids), bool))
    if noise:
        pred = np.stack([p.argmax(1) for p in P], 1)
        flagged = (pred != Ytrain).any(1)
        rep['noise'] = {'rate': noise, 'corrupted': int(noisy.sum()),
                        '망가뜨린 라벨 중 예측이 원래 정답으로 되돌린 비율': round(float((pred[noisy] == Y[noisy]).all(1).mean()), 3),
                        '라벨과 다르다고 표시된 수': int(flagged.sum()),
                        '표시된 것 중 실제로 망가뜨린 것 (정밀도)': round(float(noisy[flagged].mean()), 3),
                        '망가뜨린 것 중 표시된 것 (재현율)': round(float(flagged[noisy].mean()), 3)}
    np.savez(t.work / (f'oof_{kind}_noise.npz' if noise else f'oof_{kind}.npz'), ids=np.array(ids), names=np.array(names), Y=Y, W=W, C=C,
             **{f'p{j}': P[j] for j in range(len(ks))})
    return rep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('title')
    ap.add_argument('--folds', type=int, default=5)
    ap.add_argument('--epochs', type=int)
    ap.add_argument('--noise', type=float, default=0)
    ap.add_argument('--only', choices=['hex', 'edge'])
    a = ap.parse_args()
    t = TITLES[a.title]
    name = 'report_noise.json' if a.noise else 'report.json'
    report = {}
    if a.only and (t.work / name).exists():
        report = json.load(open(t.work / name, encoding='utf-8'))
    report.update({'title': a.title, 'device': DEV, 'trainedAt': time.strftime('%Y-%m-%d %H:%M')})
    for kind in ('hex', 'edge'):
        if a.only and a.only != kind:
            continue
        report[kind] = run(t, kind, a.folds, a.epochs, a.noise)
        print(json.dumps(report[kind], ensure_ascii=False, indent=1))
    json.dump(report, open(t.work / name, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
