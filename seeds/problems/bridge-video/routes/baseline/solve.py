"""起步做法：减去岸边固定点的平均移动，当作镜头的平移。没有处理镜头的转动。"""
import json
import math
import sys

d = json.load(sys.stdin)
mean = lambda v: sum(v) / len(v)
y = [b[d["mid"]][1] - mean([p[1] for p in f]) for b, f in zip(d["bridge"], d["fixed"])]
base = mean(y)
mm = [-(v - base) * d["mm_per_px"] for v in y]
best = (0, 0)
for i in range(1, 101):  # 0.5 到 3.5 赫兹里功率最大的一个
    hz = 0.5 + 0.03 * i
    c = sum(v * math.cos(2 * math.pi * hz * k / d["fps"]) for k, v in enumerate(mm))
    s = sum(v * math.sin(2 * math.pi * hz * k / d["fps"]) for k, v in enumerate(mm))
    best = max(best, (c * c + s * s, hz))
json.dump({"mm": mm, "hz": best[1]}, sys.stdout)
