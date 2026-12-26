#!/bin/bash
#SBATCH --job-name=verify
#SBATCH --cpus-per-task=1
#SBATCH --mem=1G
#SBATCH --time=05:00
# 货单和核对程序用获批的版本，只有 packing.json 来自交上来的提交
file="$SS_INPUT/$SS_ROUTE_DIR/packing.json"
[ -f "$file" ] || { echo "还没有 packing.json，没有可以检验的结果"; exit 0; }
orders=data/orders.json
[ -f "$SS_INPUT/$SS_ROUTE_DIR/orders.json" ] && [ "${SS_ROUTE_DIR#samples/}" != "$SS_ROUTE_DIR" ] && orders="$SS_INPUT/$SS_ROUTE_DIR/orders.json"
exec python3 -I checks/verify.py "$orders" "$file" metrics.json
