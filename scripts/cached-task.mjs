#!/usr/bin/env node
// Content-Aware Local Task Cache shared across all LocalDm worktrees.
// Usage: node scripts/cached-task.mjs --key <task-name> --inputs <dir1,dir2> [--outputs <dir>] -- <cmd> [args...]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const sep = args.indexOf('--');
if (sep < 0) {
  console.error('Usage: node scripts/cached-task.mjs --key <name> --inputs <csv> [--outputs <dir>] -- <cmd> [args...]');
  process.exit(2);
}

const optArgs = args.slice(0, sep);
const cmdArgs = args.slice(sep + 1);
let taskKey = '';
let inputPaths = [];
let outputDir = '';
let forceRun = false;

for (let i = 0; i < optArgs.length; i++) {
  if (optArgs[i] === '--key') taskKey = optArgs[++i];
  else if (optArgs[i] === '--inputs') inputPaths = optArgs[++i].split(',').map((s) => s.trim()).filter(Boolean);
  else if (optArgs[i] === '--outputs') outputDir = optArgs[++i];
  else if (optArgs[i] === '--force') forceRun = true;
}

if (!taskKey || cmdArgs.length === 0) {
  console.error('Missing --key or command.');
  process.exit(2);
}

const repoRoot = process.cwd();
const cacheRoot = process.env.LOCALDM_TASK_CACHE_DIR
  || path.join(path.dirname(repoRoot), '.localdm-state', 'cache', 'tasks');

const IGNORE_DIRS = new Set(['node_modules', 'dist', '.expo', 'build', 'coverage', '.turbo', '.git']);

function collectFiles(absPath, out) {
  if (!fs.existsSync(absPath)) return;
  const st = fs.statSync(absPath);
  if (st.isFile()) {
    out.push(absPath);
    return;
  }
  if (!st.isDirectory()) return;
  for (const entry of fs.readdirSync(absPath, { withFileTypes: true })) {
    if (entry.isDirectory() && IGNORE_DIRS.has(entry.name)) continue;
    collectFiles(path.join(absPath, entry.name), out);
  }
}

const hash = crypto.createHash('sha256');
hash.update(`v1|${taskKey}|${cmdArgs.join(' ')}|node=${process.version}\n`);

const files = [];
for (const rel of ['pnpm-lock.yaml', ...inputPaths]) {
  collectFiles(path.resolve(repoRoot, rel), files);
}
files.sort();

for (const f of files) {
  const rel = path.relative(repoRoot, f).replace(/\\/g, '/');
  hash.update(`FILE:${rel}\n`);
  hash.update(fs.readFileSync(f));
  hash.update('\n');
}

const digest = hash.digest('hex').slice(0, 24);
const entryDir = path.join(cacheRoot, taskKey, digest);
const metaFile = path.join(entryDir, 'meta.json');
const logFile = path.join(entryDir, 'output.log');
const savedOutDir = path.join(entryDir, 'outputs');

if (!forceRun && fs.existsSync(metaFile)) {
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (meta.exitCode === 0) {
    if (outputDir && fs.existsSync(savedOutDir)) {
      const dst = path.resolve(repoRoot, outputDir);
      fs.rmSync(dst, { recursive: true, force: true });
      fs.cpSync(savedOutDir, dst, { recursive: true });
    }
    if (fs.existsSync(logFile)) {
      process.stdout.write(fs.readFileSync(logFile, 'utf8'));
    }
    console.log(`[task-cache] HIT ${taskKey} (${digest})`);
    process.exit(0);
  }
}

console.log(`[task-cache] MISS ${taskKey} (${digest}) -> running...`);
const res = spawnSync(cmdArgs[0], cmdArgs.slice(1), {
  cwd: repoRoot,
  encoding: 'utf8',
  shell: process.platform === 'win32',
});

const combined = `${res.stdout || ''}${res.stderr || ''}`;
if (combined) process.stdout.write(combined);

const code = res.status ?? 1;
if (code === 0) {
  fs.mkdirSync(entryDir, { recursive: true });
  fs.writeFileSync(logFile, combined, 'utf8');
  if (outputDir) {
    const src = path.resolve(repoRoot, outputDir);
    if (fs.existsSync(src)) {
      fs.rmSync(savedOutDir, { recursive: true, force: true });
      fs.cpSync(src, savedOutDir, { recursive: true });
    }
  }
  fs.writeFileSync(metaFile, JSON.stringify({ taskKey, digest, exitCode: 0, cachedAt: new Date().toISOString() }, null, 2));
}

process.exit(code);
