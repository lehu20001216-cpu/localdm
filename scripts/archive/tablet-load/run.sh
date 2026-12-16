#!/usr/bin/env bash
# 平板服务压测：模拟 N 台平板同时进游戏，打印心跳 p50/p99、超时次数、卡图成功数（只打数字，不打剧本内容）。
#
# 用法：scripts/tablet-load/run.sh <LocalDm.Tablet.dll> <N> <old|main|gpt> <标签> [par]
#   old  11.15 客户端：进线索墙只拉可见 12 张
#   main 11-21～11-22 客户端：一进游戏并发拉全部正面，iPad 再拉一遍
#   gpt  9d8f1a6 起：每批 3 张
#   par  public/ui 两个心跳请求并行（9d8f1a6 起的客户端）
#
# 准备一个要测的服务端版本：
#   git worktree add --detach <目录> <提交>
#   python -X utf8 scripts/tablet-load/instrument.py <目录>   # 可选：记录读卡等锁/持锁耗时，只改这个临时副本
#   dotnet build <目录>/src/LocalDm.Tablet/LocalDm.Tablet.csproj -c Release -o <输出目录>
# 剧本包默认用 K16（pkg-40105da17fad），换包设 LOCALDM_TABLET_PACKAGE。第一次先在本目录 npm i。
# 2026-11-22 基线：修复前 main 心跳 p99 10.3 s，53a4ad6 修复后 53 ms（6 台，见该提交说明）。
set -u
here="$(cd "$(dirname "$0")" && pwd)"
dll=$1; N=$2; mode=$3; label=$4; par=${5:-}
port=5310
out="${TMPDIR:-/tmp}/tablet-load"; mkdir -p "$out"
pkg="${LOCALDM_TABLET_PACKAGE:-$LOCALAPPDATA/LocalDm/packages/pkg-40105da17fad-1.json}"
LOCALDM_TABLET_PACKAGE="$pkg" LOCKSTAT_FILE="$out/lock-$label.txt" \
  dotnet "$dll" --urls "http://127.0.0.1:$port" > "$out/srv-$label.log" 2>&1 &
pid=$!
for _ in $(seq 1 60); do
  node -e "fetch('http://127.0.0.1:$port/tablet/catalog').then(()=>process.exit(0),()=>process.exit(1))" && break
  sleep 0.5
done
node "$here/load.mjs" "http://127.0.0.1:$port" "$N" "$mode" 30 "$label" "$par"
kill $pid 2>/dev/null; taskkill //F //PID $pid >/dev/null 2>&1
if [ -s "$out/lock-$label.txt" ]; then node "$here/lockstat.mjs" "$out/lock-$label.txt" "$label"; fi
