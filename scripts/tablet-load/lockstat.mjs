// 汇总 instrument.py 打点：每行「等锁 持锁 总耗时」毫秒。
import { readFileSync } from 'node:fs';

const [file, label] = process.argv.slice(2);
const rows = readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => line.split(' ').map(Number));
const pct = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q / 100 * sorted.length))].toFixed(0);
};
console.log(JSON.stringify({
  label,
  reads: rows.length,
  wait_p50: pct(rows.map(r => r[0]), 50),
  wait_p99: pct(rows.map(r => r[0]), 99),
  hold_p99: pct(rows.map(r => r[1]), 99),
}));
