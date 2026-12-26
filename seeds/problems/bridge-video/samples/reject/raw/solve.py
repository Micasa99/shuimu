"""看着像对、其实不对：直接把桥面点在画面里的移动当成桥的位移，主频取成镜头晃动的频率。"""
import json
import sys

d = json.load(sys.stdin)
y = [b[d["mid"]][1] for b in d["bridge"]]
m = sum(y) / len(y)
json.dump({"mm": [-(v - m) * d["mm_per_px"] for v in y], "hz": 0.2}, sys.stdout)
