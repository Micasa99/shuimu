"""当场生成 20 段新数据，跑交上来的 solve.py，和起步做法在同样的数据上比。用法：verify.py <solve.py> [metrics.json] [种子]
退出码：0 通过，1 不通过，2 没法判断。"""
import json
import math
import os
import random
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data"))
from make import segment  # noqa: E402

ROUNDS, LIMIT = 20, 10


def run(solve, data):  # 在空目录里跑，读不到真实位移
    with tempfile.TemporaryDirectory() as empty:
        return subprocess.run([sys.executable, "-I", solve], input=json.dumps(data), capture_output=True, text=True, timeout=LIMIT, cwd=empty)


def error(mm, true):  # 位移误差占真实起伏的百分比
    mean = sum(mm) / len(mm)
    return 100 * math.sqrt(sum((a - mean - b) ** 2 for a, b in zip(mm, true)) / sum(b * b for b in true))


def main():
    solve, seed = os.path.abspath(sys.argv[1]), int(sys.argv[3]) if len(sys.argv) > 3 else random.SystemRandom().randrange(10**9)
    print(f"这次的种子是 {seed}")
    start = os.path.join(os.path.dirname(os.path.abspath(__file__)), "start.py")
    errors, usual, off = [], [], 0
    for i in range(ROUNDS):
        data, truth = segment(seed + i)
        try:
            r = run(solve, data)
        except subprocess.TimeoutExpired:
            print(f"第 {i + 1} 段超过 {LIMIT} 秒")
            return 1
        if r.returncode:
            print(f"第 {i + 1} 段程序出错：{r.stderr.strip()[-400:]}")
            return 1
        try:
            said = json.loads(r.stdout)
            mm, hz = [float(v) for v in said["mm"]], float(said["hz"])
            assert len(mm) == len(truth["mm"]) and all(map(math.isfinite, [*mm, hz]))
        except (ValueError, KeyError, TypeError, AssertionError):
            print(f"第 {i + 1} 段的输出不对：要 {len(truth['mm'])} 个位移和一个主频，都是有限的数")
            return 1
        errors.append(error(mm, truth["mm"]))
        usual.append(error(json.loads(run(start, data).stdout)["mm"], truth["mm"]))
        off += abs(hz - truth["hz"]) > 0.15
        print(f"第 {i + 1} 段：位移误差 {errors[-1]:.1f}%，起步做法 {usual[-1]:.1f}%；主频 {hz:.2f}（真实 {truth['hz']:.2f}）赫兹")
    score = round(100 * sum(errors) / sum(usual), 1)
    if off > 3:
        print(f"主频有 {off} 段对不上，最多允许 3 段")
        return 1
    if len(sys.argv) > 2:
        json.dump({"score": score}, open(sys.argv[2], "w"))
    print(f"通过，误差是起步做法的 {score}%，越小越好")
    return 0


if __name__ == "__main__":
    sys.exit(main())
