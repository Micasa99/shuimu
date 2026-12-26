"""起步做法：最后一站的货最先装，每件放在能放的最里面、最低、最靠边的位置。用法：python3 pack.py ../../data/orders.json > packing.json"""
import json
import sys

spec = json.load(open(sys.argv[1]))
L, W, H = spec["box"]


def fits(load, x, y, z, l, w, h):
    if x + l > L or y + w > W or z + h > H:
        return False
    held = 0
    for a, b, c, d, e, f in load:
        if x < d and a < x + l and y < e and b < y + w and z < f and c < z + h:
            return False                                      # 重叠
        if a >= x + l and y < e and b < y + w and z < f and c < z + h:
            return False                                      # 先放的货挡在它和箱门之间
        if c == z + h and x < d and a < x + l and y < e and b < y + w:
            return False                                      # 塞到先放的货底下，卸的时候会压住
        if f == z:
            held += max(0, min(x + l, d) - max(x, a)) * max(0, min(y + w, e) - max(y, b))
    return z == 0 or held * 10 >= l * w * 8


out = {}
for name, order in spec["orders"].items():
    items, bins, rows = order["items"], [], [None] * len(order["items"])
    for n in sorted(range(len(items)), key=lambda n: (-items[n]["stop"], -items[n]["size"][0] * items[n]["size"][1], -items[n]["size"][2])):
        l, w, h = items[n]["size"]
        for k in range(len(bins) + 1):
            if k == len(bins):
                bins.append([])
            load = bins[k]
            xs, ys, zs = ({0} | {b[i] for b in load} for i in (3, 4, 5))
            best = min(((x, z, y, r) for x in xs for z in zs for y in ys for r, (a, b) in enumerate(((l, w), (w, l))) if fits(load, x, y, z, a, b, h)), default=None)
            if best:
                x, z, y, r = best
                a, b = (w, l) if r else (l, w)
                load.append((x, y, z, x + a, y + b, z + h))
                rows[n] = [k, x, y, z, r]
                break
    out[name] = rows
    print(name, len(bins), "只箱", file=sys.stderr)
json.dump(out, sys.stdout, separators=(",", ":"))
