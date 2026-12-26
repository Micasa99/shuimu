#!/bin/bash
#SBATCH --job-name=verify
#SBATCH --cpus-per-task=1
#SBATCH --mem=1G
#SBATCH --time=06:00
# 数据生成和核对用获批的版本，只有 solve.py 来自交上来的提交
file="$SS_INPUT/$SS_ROUTE_DIR/solve.py"
[ -f "$file" ] || { echo "还没有 solve.py，没有可以检验的结果"; exit 0; }
exec python3 checks/verify.py "$file" metrics.json
