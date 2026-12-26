"""按种子生成一段合成数据：桥面振动 + 镜头平移和转动 + 热浪 + 跟踪误差。make.py <种子> 输出带真实位移的一段。"""
import json
import math
import random
import sys

FPS, SECONDS, MID = 30, 20, 2


def wander(rng, n, size, hold):  # 缓慢、连续的随机起伏
    v, out, a = 0.0, [], 1 - 1 / (hold * FPS)
    for _ in range(n):
        v = a * v + rng.gauss(0, size * math.sqrt(1 - a * a))
        out.append(v)
    return out


def segment(seed):
    rng, n = random.Random(seed), FPS * SECONDS
    scale, main, amp = rng.uniform(2.5, 5), rng.uniform(0.6, 3.2), rng.uniform(2.5, 7)      # 毫米每像素、主频、毫米
    second, start = main * rng.uniform(2.3, 3.1), rng.uniform(2, 6)
    p1, p2, sag = rng.uniform(0, 6.28), rng.uniform(0, 6.28), rng.uniform(1, 4)
    along = [(i + 1) / 6 for i in range(5)]                                                  # 桥面各点在跨度上的位置
    bridge = [(500 + 1100 * s, 540 - 12 * math.sin(math.pi * s)) for s in along]
    fixed = [(rng.uniform(150, 380), rng.uniform(600, 760)), (rng.uniform(200, 420), rng.uniform(250, 420)), (rng.uniform(80, 300), rng.uniform(440, 580)), (rng.uniform(1700, 1850), rng.uniform(560, 760))]  # 三个在近岸，一个在对岸
    dx, dy, turn = wander(rng, n, 1.1, 0.7), wander(rng, n, 1.4, 0.6), wander(rng, n, 0.0016, 0.8)
    heat = [(wander(rng, n, 0.16, 0.25), wander(rng, n, 0.16, 0.25)) for _ in range(9)]
    out, truth = {"bridge": [], "fixed": []}, []
    for k in range(n):
        t, a = k / FPS, turn[k]
        load = 1 / (1 + math.exp(-(t - start) * 1.6)) * math.exp(-max(0, t - start - 6) / 6)  # 车上桥以后振起来，过后衰减
        move = [(-sag * load + amp * load * math.sin(2 * math.pi * main * t + p1)) * math.sin(math.pi * s) + 0.35 * amp * load * math.sin(2 * math.pi * second * t + p2) * math.sin(2 * math.pi * s) for s in along]
        truth.append(move[MID])
        seen = []
        for j, (x, y) in enumerate([(x, y - m / scale) for (x, y), m in zip(bridge, move)] + fixed):
            cx, cy = x - 960, y - 540
            seen.append([round(960 + cx * math.cos(a) - cy * math.sin(a) + dx[k] + heat[j][0][k] + rng.gauss(0, 0.05), 3),
                         round(540 + cx * math.sin(a) + cy * math.cos(a) + dy[k] + heat[j][1][k] + rng.gauss(0, 0.05), 3)])
        out["bridge"].append(seen[:5])
        out["fixed"].append(seen[5:])
    mean = sum(truth) / n
    return {"fps": FPS, "mm_per_px": round(scale, 4), "mid": MID, **out}, {"mm": [round(v - mean, 4) for v in truth], "hz": round(main, 4)}


if __name__ == "__main__":
    data, truth = segment(int(sys.argv[1]))
    json.dump({"data": data, "truth": truth}, sys.stdout, separators=(",", ":"))
