# Trains the small network that reads a handwritten digit (1 to 9), and writes it out
# for the plugin: src/ink/weights.ts, and tests/fixtures/digits.json to check that the
# plugin's own copy of the reader gives the same answers.
#
# Two kinds of handwriting go in: MNIST (scanned digits, many hands, mostly American) and
# the UCI "Pen-Based Recognition of Handwritten Digits" set (pen paths from a tablet, 44
# writers), drawn to pictures the same way the plugin draws what the Pencil wrote
# (src/ink/recognize.ts, `picture`; keep the two in step).
#
#   python -I train.py <data dir> <repo dir>
#
# The data dir holds the four MNIST idx .gz files and pen/pendigits-orig.tra and .tes.

import base64
import gzip
import json
import math
import os
import struct
import sys

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

DATA, REPO = sys.argv[1], sys.argv[2]
torch.manual_seed(7)
rng = np.random.default_rng(7)
torch.set_num_threads(8)

SIDE = 28
BOX = 20
RADIUS = 1.2


def read_idx(path):
    with gzip.open(path, 'rb') as f:
        _, kind, dims = struct.unpack('>HBB', f.read(4))
        shape = struct.unpack('>' + 'I' * dims, f.read(4 * dims))
        return np.frombuffer(f.read(), dtype=np.uint8).reshape(shape)


def read_pen(path):
    """Pen paths: a list of (digit, [stroke, ...]), each stroke an (n, 2) array, y down."""
    out, label, strokes, cur = [], None, [], None
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line.startswith('.SEGMENT'):
                if label is not None and strokes:
                    out.append((label, strokes))
                label, strokes, cur = int(line.split('"')[1]), [], None
            elif line.startswith('.PEN_DOWN'):
                cur = []
            elif line.startswith('.PEN_UP'):
                if cur:
                    strokes.append(np.array(cur, dtype=np.float64))
                cur = None
            elif cur is not None and line and not line.startswith('.'):
                x, y = line.split()
                cur.append((float(x), -float(y)))
    if label is not None and strokes:
        out.append((label, strokes))
    return out


PIX = np.stack(np.meshgrid(np.arange(SIDE) + 0.5, np.arange(SIDE) + 0.5, indexing='xy'), -1).reshape(-1, 2)


def draw(segs, radius):
    a, b, p = segs[:, None, :2], segs[:, None, 2:], PIX[None]
    ab = b - a
    t = np.clip(((p - a) * ab).sum(-1) / np.maximum((ab * ab).sum(-1), 1e-9), 0, 1)
    d = np.linalg.norm(p - (a + t[..., None] * ab), axis=-1).min(0)
    return np.clip(radius + 0.5 - d, 0, 1)


def picture(strokes, radius=RADIUS):
    """The same picture the plugin makes: fitted to a 20 px box, centred by weight in 28."""
    pts = np.concatenate(strokes)
    lo, hi = pts.min(0), pts.max(0)
    scale = BOX / max(float((hi - lo).max()), 1e-6)
    mid = (lo + hi) / 2
    segs = []
    for s in strokes:
        q = (s - mid) * scale + SIDE / 2
        if len(q) == 1:
            segs.append(np.concatenate([q[0], q[0]]))
        else:
            segs.extend(np.concatenate([q[:-1], q[1:]], 1))
    segs = np.array(segs)
    img = draw(segs, radius)
    m = img.sum()
    if m > 0:
        cx, cy = (img * PIX[:, 0]).sum() / m, (img * PIX[:, 1]).sum() / m
        segs = segs + np.array([SIDE / 2 - cx, SIDE / 2 - cy] * 2)
        img = draw(segs, radius)
    return img.reshape(SIDE, SIDE).astype(np.float32)


def vary(strokes):
    """The same digit as another hand might have written it: turned, leaned, squeezed."""
    th = rng.uniform(-0.22, 0.22)
    sh = rng.uniform(-0.25, 0.25)
    sx = rng.uniform(0.75, 1.3)
    rot = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
    m = rot @ np.array([[1, sh], [0, 1]]) @ np.array([[sx, 0], [0, 1]])
    return [s @ m.T for s in strokes]


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.c1 = nn.Conv2d(1, 8, 5)
        self.c2 = nn.Conv2d(8, 16, 5)
        self.f1 = nn.Linear(16 * 4 * 4, 64)
        self.f2 = nn.Linear(64, 9)
        self.drop = nn.Dropout(0.25)

    def forward(self, x):
        x = F.max_pool2d(F.relu(self.c1(x)), 2)
        x = F.max_pool2d(F.relu(self.c2(x)), 2)
        x = self.drop(x.flatten(1))
        x = self.drop(F.relu(self.f1(x)))
        return self.f2(x)


def warp(x):
    """Scanned digits, each turned, leaned, scaled and nudged a little."""
    n = x.shape[0]
    th = (torch.rand(n) - 0.5) * 0.35
    sc = 0.9 + torch.rand(n) * 0.25
    sh = (torch.rand(n) - 0.5) * 0.3
    tx, ty = (torch.rand(n) - 0.5) * 0.12, (torch.rand(n) - 0.5) * 0.12
    m = torch.zeros(n, 2, 3)
    m[:, 0, 0] = sc * torch.cos(th)
    m[:, 0, 1] = -sc * torch.sin(th) + sh
    m[:, 1, 0] = sc * torch.sin(th)
    m[:, 1, 1] = sc * torch.cos(th)
    m[:, 0, 2], m[:, 1, 2] = tx, ty
    grid = F.affine_grid(m, x.shape, align_corners=False)
    return F.grid_sample(x, grid, align_corners=False)


def keep_digits(x, y):
    sel = y > 0
    return x[sel].astype(np.float32) / 255, (y[sel] - 1).astype(np.int64)


print('reading')
mx, my = keep_digits(read_idx(f'{DATA}/train-images-idx3-ubyte.gz'), read_idx(f'{DATA}/train-labels-idx1-ubyte.gz'))
tx, ty = keep_digits(read_idx(f'{DATA}/t10k-images-idx3-ubyte.gz'), read_idx(f'{DATA}/t10k-labels-idx1-ubyte.gz'))
pen_train = [(d, s) for d, s in read_pen(f'{DATA}/pen/pendigits-orig.tra') if d > 0]
pen_test = [(d, s) for d, s in read_pen(f'{DATA}/pen/pendigits-orig.tes') if d > 0]
print(len(mx), 'scanned,', len(pen_train), 'pen paths to learn from;', len(tx), 'and', len(pen_test), 'to test on')

VARIANTS = 10
print('drawing pen paths')
px = np.stack([picture(s) for _, s in pen_train] + [picture(vary(s), rng.uniform(0.8, 1.8)) for _ in range(VARIANTS - 1) for _, s in pen_train])
py = np.array([d - 1 for d, _ in pen_train] * VARIANTS, dtype=np.int64)
qx = np.stack([picture(s) for _, s in pen_test])
qy = np.array([d - 1 for d, _ in pen_test], dtype=np.int64)

mx_t, my_t = torch.tensor(mx).unsqueeze(1), torch.tensor(my)
px_t, py_t = torch.tensor(px).unsqueeze(1), torch.tensor(py)
tx_t, ty_t = torch.tensor(tx).unsqueeze(1), torch.tensor(ty)
qx_t, qy_t = torch.tensor(qx).unsqueeze(1), torch.tensor(qy)


def score(net, x, y):
    net.eval()
    with torch.no_grad():
        return (net(x).argmax(1) == y).float().mean().item()


net = Net()
EPOCHS, BATCH = 14, 128
steps = EPOCHS * ((len(mx_t) + len(px_t)) // BATCH)
opt = torch.optim.AdamW(net.parameters(), lr=3e-3, weight_decay=1e-4)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=3e-3, total_steps=steps)
for epoch in range(EPOCHS):
    net.train()
    x = torch.cat([warp(mx_t), px_t])
    y = torch.cat([my_t, py_t])
    order = torch.randperm(len(x))
    for i in range(0, len(order) - BATCH + 1, BATCH):
        idx = order[i : i + BATCH]
        opt.zero_grad()
        F.cross_entropy(net(x[idx]), y[idx], label_smoothing=0.05).backward()
        opt.step()
        sched.step()
    print(f'epoch {epoch + 1}: scanned {score(net, tx_t, ty_t):.4f}  pen {score(net, qx_t, qy_t):.4f}', flush=True)

# Weights as whole numbers from -127 to 127 with one scale for each layer: a quarter the size.
packed = {}
state = net.state_dict()
for name in ['c1', 'c2', 'f1', 'f2']:
    w = state[f'{name}.weight']
    scale = w.abs().max().item() / 127
    q = torch.clamp(torch.round(w / scale), -127, 127)
    state[f'{name}.weight'] = q * scale
    packed[name] = {
        'scale': scale,
        'w': base64.b64encode(q.to(torch.int8).numpy().tobytes()).decode(),
        'b': [round(float(v), 6) for v in state[f'{name}.bias']],
    }
net.load_state_dict(state)
scanned, pen = score(net, tx_t, ty_t), score(net, qx_t, qy_t)
print(f'as packed: scanned {scanned:.4f}  pen {pen:.4f}')

with torch.no_grad():
    probs = F.softmax(net(qx_t), 1)
wrong = (probs.argmax(1) != qy_t).nonzero().flatten().tolist()
print('misread pen digits (wrote -> read):', sorted(f'{qy[i] + 1}->{probs[i].argmax().item() + 1}' for i in wrong))
sure = probs.max(1).values
for cut in (0.5, 0.6, 0.7, 0.8):
    kept = sure >= cut
    print(f'  sure >= {cut}: answers {kept.float().mean():.4f} of them, right {(probs.argmax(1)[kept] == qy_t[kept]).float().mean():.4f}')

os.makedirs(f'{REPO}/src/ink', exist_ok=True)
with open(f'{REPO}/src/ink/weights.ts', 'w') as f:
    f.write('// Written by dev/train/train.py. The network that reads a handwritten digit: two layers that\n')
    f.write('// look for strokes, two that decide. Each `w` is whole numbers (-127 to 127) in base64, times `scale`.\n')
    f.write(f'// On digits it had not seen: {scanned * 100:.2f}% of scanned ones (MNIST) and {pen * 100:.2f}% of pen paths\n')
    f.write('// from 14 writers it never met (UCI pen digits).\n\n')
    f.write('export interface Layer {\n\tscale: number;\n\tw: string;\n\tb: number[];\n}\n\n')
    f.write('export const WEIGHTS: Record<\'c1\' | \'c2\' | \'f1\' | \'f2\', Layer> = ' + json.dumps(packed, indent='\t') + ';\n')

# Some pen digits from the test writers, with what this network made of each, for tests/.
pick = rng.choice(len(pen_test), 450, replace=False)
samples = []
for i in pick:
    d, strokes = pen_test[i]
    samples.append({
        'digit': d,
        'read': int(probs[i].argmax()) + 1,
        'sure': round(float(sure[i]), 4),
        'strokes': [[int(v) for v in s.reshape(-1)] for s in strokes],
    })
os.makedirs(f'{REPO}/tests/fixtures', exist_ok=True)
with open(f'{REPO}/tests/fixtures/digits.json', 'w') as f:
    json.dump(samples, f, separators=(',', ':'))
print('written')
