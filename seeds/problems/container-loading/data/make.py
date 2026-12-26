"""生成五张货单。固定随机种子，任何人重跑得到同一份 orders.json。"""
import json
import random
from pathlib import Path

BOX = [589, 235, 239]
SIZES = [(80, 60, 50), (120, 80, 60), (100, 60, 80), (120, 100, 90), (110, 110, 70), (70, 60, 65), (150, 80, 100), (90, 90, 90)]
rng = random.Random(20261224)
orders = {}
for name, stops, volume in [("A", 2, 1.7), ("B", 3, 1.8), ("C", 3, 2.6), ("D", 4, 2.7), ("E", 5, 3.4)]:
    items, filled, whole = [], 0, BOX[0] * BOX[1] * BOX[2]
    while filled < volume * whole:
        size = [max(20, s + rng.randint(-8, 8)) for s in rng.choice(SIZES)]
        items.append({"size": size, "stop": rng.randint(1, stops)})
        filled += size[0] * size[1] * size[2]
    orders[name] = {"stops": stops, "items": items}
Path(__file__).with_name("orders.json").write_text(json.dumps({"box": BOX, "orders": orders}, separators=(",", ":")) + "\n")
print({k: len(v["items"]) for k, v in orders.items()})
