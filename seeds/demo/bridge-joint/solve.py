"""先用四个固定点扣掉镜头的平移和转动，再让桥面五个点一起出力：按简支梁的前两阶振型做最小二乘，跨中位移取第一阶的幅值。
热浪让每个点各自飘，五个点一起拟合能互相抵消一部分。假设：桥面的起伏以前两阶振型为主，各点在跨度上均匀分布。"""
import json
import math
import sys

d = json.load(sys.stdin)
n, mid = len(d["bridge"]), d["mid"]
rest = [[sum(f[j][i] for f in d["fixed"]) / n for i in (0, 1)] for j in range(len(d["fixed"][0]))]
cx, cy = (sum(r[i] for r in rest) / len(rest) for i in (0, 1))
size = sum((x - cx) ** 2 + (y - cy) ** 2 for x, y in rest)
points = len(d["bridge"][0])
at = [sum(b[j][0] for b in d["bridge"]) / n for j in range(points)]
moved = []
for b, f in zip(d["bridge"], d["fixed"]):
    fx, fy = (sum(p[i] for p in f) / len(f) for i in (0, 1))
    turn = sum((rx - cx) * (py - fy) - (ry - cy) * (px - fx) for (rx, ry), (px, py) in zip(rest, f)) / size
    moved.append([b[j][1] - fy - turn * (at[j] - cx) for j in range(points)])
base = [sum(m[j] for m in moved) / n for j in range(points)]
one, two = ([math.sin(k * math.pi * (j + 1) / (points + 1)) for j in range(points)] for k in (1, 2))
a, b_, c = sum(v * v for v in one), sum(u * v for u, v in zip(one, two)), sum(v * v for v in two)
mm = []
for m in moved:
    y = [m[j] - base[j] for j in range(points)]
    p, q = sum(u * v for u, v in zip(one, y)), sum(u * v for u, v in zip(two, y))
    first = (p * c - q * b_) / (a * c - b_ * b_)
    second = (q * a - p * b_) / (a * c - b_ * b_)
    mm.append(-(first * one[mid] + second * two[mid]) * d["mm_per_px"])
best = (0, 0)
for i in range(301):
    hz = 0.5 + 0.01 * i
    co = sum(v * math.cos(2 * math.pi * hz * k / d["fps"]) for k, v in enumerate(mm))
    si = sum(v * math.sin(2 * math.pi * hz * k / d["fps"]) for k, v in enumerate(mm))
    best = max(best, (co * co + si * si, hz))
json.dump({"mm": mm, "hz": best[1]}, sys.stdout)
