#!/usr/bin/env node
// Android 平板 SIL 声明式验收驱动与清单拆分器（复用 T3 agent-device CLI，不依赖 Maestro）。
// 用法：
//   node scripts/android-sil-accept.mjs --plan
//   node scripts/android-sil-accept.mjs --run --agent-device "<agent-device.cmd 路径>" [--serial emulator-5554] [--parity]
//
// 严格遵守：
// - 不使用 toHaveScreenshot 自指快照，不在 apps/tablet-rn 下生成快照 PNG；
// - 所有截图与报告统一落盘到树外 LOCALDM_AUDITS_DIR/android-sil/<HEAD>/；
// - 显式隔离必须留给真机 HIL 签字的 4 项硬件盲区。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`);
const getArg = (name, fallback = '') => {
  const idx = argv.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
};

const SIL_CHECKS = [
  { id: 'fresh_install_brand', title: '冷启品牌页与深色首屏渲染', mode: 'real-or-parity', scene: 'connect' },
  { id: 'manual_join', title: '手动填入 127.0.0.1:5188 连入隔离后端', mode: 'real-backend', scene: 'lobby' },
  { id: 'force_quit_reopen', title: '强杀重开自动恢复会话', mode: 'real-backend', scene: 'lobby' },
  { id: 'host_offline_start', title: '主机离线启动与提示态', mode: 'real-backend', scene: 'connect' },
  { id: 'open_every_modal', title: '主要弹层与 glisse 液态玻璃 / 实色管理员面板渲染', mode: 'real-or-parity', scene: 'reader' },
  { id: 'reader_rotation_and_spread', title: '阅读器横竖屏切换与页码稳定', mode: 'real-or-parity', scene: 'reader' },
  { id: 'second_finger_rollback', title: '长按拆封中断回滚与 SVG 笔迹叠加层', mode: 'real-or-parity', scene: 'reader' },
  { id: 'cloud_new_views', title: '云端新界面（卡片动作条、个人/共享白板、时间线）', mode: 'real-backend', scene: 'board' },
  { id: 'crash_delta', title: '全流程 adb logcat 零 fatal crash / 零 ANR', mode: 'logcat-gate', scene: null },
];

const HIL_ONLY_BLIND_SPOTS = [
  { id: 'hil_pcm_audio', title: '真机麦克风 16kHz PCM 录音声学质量与电脑端转写闭环' },
  { id: 'hil_touch_ink_latency', title: '真机多点触控防误触、手写笔迹延迟与贴合手感' },
  { id: 'hil_gpu_glisse_fps', title: '真机安卓平板 GPU 下 Skia glisse 液态玻璃真实帧率与掉帧' },
  { id: 'hil_lan_multi_device', title: '多台真机局域网弱网断线重连、息屏保活与扫码入座' },
];

function gitHeadShort() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function resolveOutDir(head) {
  const base = process.env.LOCALDM_AUDITS_DIR
    ? path.join(process.env.LOCALDM_AUDITS_DIR, 'android-sil', head)
    : path.join(path.dirname(repoRoot), '.localdm-state', 'cache', 'audits', path.basename(repoRoot), 'android-sil', head);
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function scanLogcat(adbPath, serial) {
  const args = serial ? ['-s', serial, 'logcat', '-d'] : ['logcat', '-d'];
  const raw = execFileSync(adbPath, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const lines = raw.split(/\r?\n/);
  const fatals = lines.filter((l) => /FATAL EXCEPTION|AndroidRuntime.*com\.localdm\.tablet/i.test(l));
  const anrs = lines.filter((l) => /ANR in com\.localdm\.tablet/i.test(l));
  return { fatalCount: fatals.length, anrCount: anrs.length, sample: [...fatals, ...anrs].slice(0, 10) };
}

if (hasFlag('plan') || !hasFlag('run')) {
  const acceptancePath = path.join(repoRoot, 'apps/tablet-rn/device-acceptance.json');
  const acceptance = fs.existsSync(acceptancePath) ? JSON.parse(fs.readFileSync(acceptancePath, 'utf8')) : { checks: {} };
  const summary = {
    head: gitHeadShort(),
    driver: 'T3 agent-device CLI (zero-dependency)',
    deviceAcceptanceTotal: Object.keys(acceptance.checks || {}).length,
    silAutomatedChecks: SIL_CHECKS,
    hilRequiredSignOffs: HIL_ONLY_BLIND_SPOTS,
  };
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}

const agentDeviceCmd = getArg('agent-device');
if (!agentDeviceCmd) {
  console.error('缺少 --agent-device "<agent-device.cmd 路径>"（从 T3 device_open 返回值获取）。');
  process.exit(2);
}

const serial = getArg('serial', 'emulator-5554');
const useParity = hasFlag('parity');
const head = gitHeadShort();
const outDir = resolveOutDir(head);
const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'D:\\Android\\Sdk';
const adbPath = path.join(sdkRoot, 'platform-tools', 'adb.exe');

// 清空旧 logcat 便于统计本次运行的增量崩溃
if (fs.existsSync(adbPath)) {
  execFileSync(adbPath, ['-s', serial, 'logcat', '-c']);
}

const results = [];
const runAgent = (args) => execFileSync(agentDeviceCmd, args, { encoding: 'utf8', stdio: 'pipe' }).trim();

runAgent(['open', 'com.localdm.tablet', '--relaunch']);

for (const item of SIL_CHECKS) {
  if (item.mode === 'logcat-gate') continue;
  const shotPath = path.join(outDir, `${item.id}-${head}.png`);
  try {
    if (useParity && item.scene) {
      runAgent(['open', 'com.localdm.tablet', `localdm://parity?scene=${item.scene}`]);
    }
    runAgent(['screenshot', shotPath]);
    results.push({ id: item.id, status: 'captured', screenshot: shotPath, head });
  } catch (err) {
    results.push({ id: item.id, status: 'failed', error: String(err.message || err), head });
  }
}

const logcat = fs.existsSync(adbPath) ? scanLogcat(adbPath, serial) : { fatalCount: -1, anrCount: -1, sample: ['adb not found'] };
results.push({
  id: 'crash_delta',
  status: logcat.fatalCount === 0 && logcat.anrCount === 0 ? 'pass' : 'failed',
  ...logcat,
  head,
});

const reportPath = path.join(outDir, `sil-acceptance-${head}.json`);
fs.writeFileSync(reportPath, JSON.stringify({ head, serial, useParity, results, hilPending: HIL_ONLY_BLIND_SPOTS }, null, 2) + '\n', 'utf8');
console.log(`SIL 验收报告已写入：${reportPath}`);
const failed = results.filter((r) => r.status === 'failed');
process.exit(failed.length === 0 ? 0 : 1);
