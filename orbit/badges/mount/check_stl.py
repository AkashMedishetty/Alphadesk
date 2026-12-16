#!/usr/bin/env python3
"""Manifold + bed-fit check for every STL in stl/ (ASCII or binary). Usage: python3 -I check_stl.py [stl_dir]"""
import os, struct, sys
from collections import Counter

BED = (220.0, 220.0, 250.0)

def tris(path):
    data = open(path, 'rb').read()
    if data[:5] == b'solid' and b'facet' in data[:400]:
        out, cur = [], []
        for line in data.decode('ascii', 'replace').splitlines():
            t = line.split()
            if t and t[0] == 'vertex':
                cur.append(tuple(t[1:4]))
                if len(cur) == 3:
                    out.append(tuple(cur)); cur = []
        return out
    n = struct.unpack('<I', data[80:84])[0]
    out = []
    for i in range(n):
        o = 84 + i * 50 + 12
        v = struct.unpack('<9f', data[o:o + 36])
        out.append(tuple(tuple(repr(c) for c in v[j:j + 3]) for j in (0, 3, 6)))
    return out

def check(path):
    T = tris(path)
    edges = Counter()
    for a, b, c in T:
        for u, v in ((a, b), (b, c), (c, a)):
            edges[(u, v)] += 1
    bad = 0
    for (u, v), k in edges.items():
        if k != 1 or edges.get((v, u), 0) != 1:  # each directed edge once, matched by its reverse
            bad += 1
    pts = [tuple(map(float, p)) for t in T for p in t]
    lo = [min(p[i] for p in pts) for i in range(3)]
    hi = [max(p[i] for p in pts) for i in range(3)]
    size = [hi[i] - lo[i] for i in range(3)]
    fits = sorted(size[:2]) <= sorted(BED[:2]) and all(s <= b for s, b in zip(sorted(size[:2]), sorted(BED[:2]))) and size[2] <= BED[2]
    vol = 0.0
    for a, b, c in T:
        (x1, y1, z1), (x2, y2, z2), (x3, y3, z3) = (tuple(map(float, q)) for q in (a, b, c))
        vol += (x1 * (y2 * z3 - y3 * z2) - x2 * (y1 * z3 - y3 * z1) + x3 * (y1 * z2 - y2 * z1)) / 6.0
    return len(T), bad, size, lo[2], fits, abs(vol) / 1000.0

d = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'stl')
ok = True
print(f"{'part':34s} {'tris':>7s} {'bad edges':>9s}  {'solid cm3':>9s}  size x*y*z (mm)          bed 220x220x250")
for f in sorted(os.listdir(d)):
    if not f.endswith('.stl'):
        continue
    n, bad, size, zmin, fits, vol = check(os.path.join(d, f))
    flat = abs(zmin) < 1e-3
    ok &= bad == 0 and fits and flat
    print(f"{f:34s} {n:7d} {bad:9d}  {vol:9.1f}  {size[0]:6.1f} x {size[1]:6.1f} x {size[2]:6.1f}   {'fits' if fits else 'TOO BIG'}{'' if flat else '  (not on z=0!)'}")
print('ALL OK' if ok else 'PROBLEMS FOUND')
sys.exit(0 if ok else 1)
