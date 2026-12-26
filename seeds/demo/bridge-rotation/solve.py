"""用四个固定点估计每一帧镜头的平移和转动，从桥面点里一起扣掉。"""
import json
import math
import sys

d = json.load(sys.stdin)
n, mid = len(d["bridge"]), d["mid"]
rest = [[sum(f[j][i] for f in d["fixed"]) / n for i in (0, 1)] for j in range(len(d["fixed"][0]))]  # 固定点各自的平均位置当作不动时的位置
cx, cy = (sum(r[i] for r in rest) / len(rest) for i in (0, 1))
size = sum((x - cx) ** 2 + (y - cy) ** 2 for x, y in rest)
at = [sum(b[mid][i] for b in d["bridge"]) / n for i in (0, 1)]
y = []
for b, f in zip(d["bridge"], d["fixed"]):
    fx, fy = (sum(p[i] for p in f) / len(f) for i in (0, 1))
    turn = sum((rx - cx) * (py - fy) - (ry - cy) * (px - fx) for (rx, ry), (px, py) in zip(rest, f)) / size
    y.append(b[mid][1] - fy - turn * (at[0] - cx))
base = sum(y) / n
mm = [-(v - base) * d["mm_per_px"] for v in y]
best = (0, 0)
for i in range(301):
    hz = 0.5 + 0.01 * i
    c = sum(v * math.cos(2 * math.pi * hz * k / d["fps"]) for k, v in enumerate(mm))
    s = sum(v * math.sin(2 * math.pi * hz * k / d["fps"]) for k, v in enumerate(mm))
    best = max(best, (c * c + s * s, hz))
json.dump({"mm": mm, "hz": best[1]}, sys.stdout)
