"""核对一份装箱结果。用法：verify.py <orders.json> <packing.json> [metrics.json]
packing.json：{"货单": [[第几只箱, x, y, z, 转不转], …]}，顺序和货单里的货物一致，长度单位厘米，箱号从 0 开始。
退出码：0 通过，1 不通过，2 没法判断。"""
import json
import sys


def bad(why):
    print(why)
    sys.exit(1)


def meets(a, b, i):  # 两件货在第 i 个方向上有没有重叠
    return a["at"][i] < b["to"][i] and b["at"][i] < a["to"][i]


def judge(name, order, rows, box):
    items = order["items"]
    if not isinstance(rows, list) or len(rows) != len(items):
        bad(f"货单 {name} 有 {len(items)} 件货，结果里要一件对一行。")
    bins = {}
    for n, (row, item) in enumerate(zip(rows, items)):
        if not (isinstance(row, list) and len(row) == 5 and all(type(v) is int and 0 <= v <= 10_000 for v in row) and row[4] in (0, 1)):
            bad(f"货单 {name} 第 {n} 件：应当是五个不小于 0 的整数，最后一个是 0 或 1。")
        l, w, h = item["size"]
        if row[4]:
            l, w = w, l
        at, to = row[1:4], [row[1] + l, row[2] + w, row[3] + h]
        if any(to[i] > box[i] for i in range(3)):
            bad(f"货单 {name} 第 {n} 件伸出了集装箱。")
        bins.setdefault(row[0], []).append({"n": n, "at": at, "to": to, "stop": item["stop"], "area": l * w, "volume": l * w * h})
    if sorted(bins) != list(range(len(bins))):
        bad(f"货单 {name} 的箱号要从 0 开始连续编。")
    for k, load in bins.items():
        for i, a in enumerate(load):
            for b in load[i + 1:]:
                if all(meets(a, b, d) for d in range(3)):
                    bad(f"货单 {name} 箱 {k}：第 {a['n']} 件和第 {b['n']} 件重叠。")
            if a["at"][2] > 0:
                held = sum((min(a["to"][0], b["to"][0]) - max(a["at"][0], b["at"][0])) * (min(a["to"][1], b["to"][1]) - max(a["at"][1], b["at"][1]))
                           for b in load if b["to"][2] == a["at"][2] and meets(a, b, 0) and meets(a, b, 1))
                if held * 10 < a["area"] * 8:
                    bad(f"货单 {name} 箱 {k}：第 {a['n']} 件的底面只有 {held * 100 // a['area']}% 有支撑。")
        left = list(load)
        for stop in range(1, order["stops"] + 1):
            while True:
                here = [a for a in left if a["stop"] == stop]
                free = next((a for a in here if not any(b is not a and (
                    (b["at"][0] >= a["to"][0] and meets(a, b, 1) and meets(a, b, 2)) or  # 挡在去箱门的路上
                    (b["at"][2] == a["to"][2] and meets(a, b, 0) and meets(a, b, 1)))    # 压在上面
                    for b in left)), None)
                if free is None:
                    break
                left.remove(free)
            if here:
                bad(f"货单 {name} 箱 {k}：到第 {stop} 站时，第 {here[0]['n']} 件搬不出来。")
    whole = box[0] * box[1] * box[2]
    return len(bins), len(bins) - 1 + min(sum(a["volume"] for a in load) for load in bins.values()) / whole


def main():
    orders = json.load(open(sys.argv[1]))
    try:
        said = json.loads(open(sys.argv[2], "rb").read(5_000_000))
    except (OSError, ValueError) as e:
        bad(f"读不出 packing.json：{e}")
    if not isinstance(said, dict) or set(said) != set(orders["orders"]):
        bad(f"packing.json 要写全这几张货单：{'、'.join(orders['orders'])}")
    rows = {k: judge(k, o, said[k], orders["box"]) for k, o in orders["orders"].items()}
    score = round(sum(s for _, s in rows.values()), 4)
    if len(sys.argv) > 3:
        json.dump({"score": score, "subtasks": {k: round(s, 4) for k, (_, s) in rows.items()}}, open(sys.argv[3], "w"))
    print("；".join(f"货单 {k} 用 {n} 只箱" for k, (n, _) in rows.items()))
    print(f"通过，得分 {score}，越小越好")


if __name__ == "__main__":
    main()
