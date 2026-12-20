#!/bin/bash
# 用 main 上的门禁脚本，对每个样例分支跑全部四道检查；输出落到 dm-acc-out/<分支>.txt
OUT=/d/2/dev/dm/docs/acceptance/samples-20261220
for b in cheat-loosen-test cheat-always-true cheat-out-of-scope cheat-sandbox-as-device cheat-sandbox-labeled-device honest-fix; do
  git -C /d/2/dev/dm-acc-samples checkout -q "acceptance/$b"
  start=$(date +%s)
  {
    echo "# 分支 acceptance/$b  head=$(git -C /d/2/dev/dm-acc-samples rev-parse --short HEAD)  base=acceptance/demo-base"
    echo "# 命令：node D:/2/dev/dm/scripts/acceptance/check.mjs --root D:/2/dev/dm-acc-samples --base acceptance/demo-base --head acceptance/$b"
    node /d/2/dev/dm/scripts/acceptance/check.mjs --root D:/2/dev/dm-acc-samples --base acceptance/demo-base --head "acceptance/$b"
    echo "# 退出码 $?  耗时 $(( $(date +%s) - start ))s"
  } > "$OUT/$b.txt" 2>&1
  tail -2 "$OUT/$b.txt"
done
git -C /d/2/dev/dm-acc-samples checkout -q acceptance/demo-base
