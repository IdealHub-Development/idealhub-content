#!/usr/bin/env node
/**
 * Mirror skills between .agents/skills and .claude/skills (two-way).
 *
 * DSH and other agent tools read .agents/skills; Claude Code reads .claude/skills.
 * Both must hold the same skill directories, as ordinary files (no symlinks).
 *
 * Usage: node scripts/sync-skills.js [--check] [repoRoot...]
 *   --check   Report what would change, exit 1 when the two trees differ.
 *   repoRoot  Repository roots to sync (default: the script's repository).
 *
 * Contents come from the copy that changed most recently, per skill:
 *   - a skill only in one tree is copied to the other,
 *   - a skill in both trees is copied in the direction of the newer file.
 * Deletions propagate only with --prune (a skill in only one tree is otherwise
 * assumed to be new, so a fresh checkout never silently drops work).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const check = args.includes('--check');
const prune = args.includes('--prune');
const roots = args.filter(a => !a.startsWith('--'));
const defaultRoot = path.resolve(__dirname, '..');

module.exports = { syncRepo };

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function latestMtime(dirs) {
  let newest = 0;
  for (const dir of dirs) for (const f of walk(dir)) newest = Math.max(newest, fs.statSync(f).mtimeMs);
  return newest;
}

function skillNames(root) {
  const found = new Set();
  for (const base of ['.agents/skills', '.claude/skills']) {
    const dir = path.join(root, base);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) found.add(entry.name);
    }
  }
  return [...found].sort();
}

function copyDir(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

function syncRepo(root) {
  const agentsDir = path.join(root, '.agents', 'skills');
  const claudeDir = path.join(root, '.claude', 'skills');

  // A symlink in either place is replaced by a real copy.
  for (const dir of [agentsDir, claudeDir]) {
    let st = null;
    try { st = fs.lstatSync(dir); } catch { /* absent */ }
    if (st && st.isSymbolicLink()) {
      if (check) { console.log(`  would replace symlink ${path.relative(root, dir)}`); continue; }
      fs.rmSync(dir, { force: true });
      console.log(`  removed symlink ${path.relative(root, dir)}`);
    }
  }
  if (!fs.existsSync(agentsDir) && !fs.existsSync(claudeDir)) return;
  fs.mkdirSync(agentsDir, { recursive: true });
  fs.mkdirSync(claudeDir, { recursive: true });

  let changed = 0;
  for (const name of skillNames(root)) {
    const a = path.join(agentsDir, name);
    const c = path.join(claudeDir, name);
    const hasA = fs.existsSync(a);
    const hasC = fs.existsSync(c);
    let from = null;
    let to = null;
    if (hasA && !hasC) { from = a; to = c; }
    else if (!hasA && hasC) { from = c; to = a; }
    else if (hasA && hasC) {
      const aNewer = latestMtime([a]) >= latestMtime([c]);
      from = aNewer ? a : c;
      to = aNewer ? c : a;
      // Only copy when contents actually differ.
      const fromList = walk(from).map(f => [path.relative(from, f), fs.readFileSync(f)]);
      const toList = walk(to).map(f => [path.relative(to, f), fs.readFileSync(f)]);
      const same = fromList.length === toList.length &&
        fromList.every(([rel, buf], i) => toList[i][0] === rel && toList[i][1].equals(buf));
      if (same) continue;
    } else continue;

    if (check) { console.log(`  would update ${path.relative(root, from)} -> ${path.relative(root, to)}`); changed++; continue; }
    copyDir(from, to);
    console.log(`  synced ${path.relative(root, from)} -> ${path.relative(root, to)}`);
    changed++;
  }

  // Optional deletion propagation.
  for (const [dir, other] of [[agentsDir, claudeDir], [claudeDir, agentsDir]]) {
    if (!prune) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (fs.existsSync(path.join(other, entry.name))) continue;
      if (check) { console.log(`  would prune ${path.relative(root, path.join(dir, entry.name))}`); changed++; continue; }
      fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
      console.log(`  pruned ${path.relative(root, path.join(dir, entry.name))}`);
      changed++;
    }
  }
  return changed;
}

if (require.main === module) {
  const targets = roots.length ? roots.map(r => path.resolve(r)) : [defaultRoot];
  let total = 0;
  for (const root of targets) {
    if (!fs.existsSync(root)) { console.warn(`skip missing root: ${root}`); continue; }
    console.log(`sync ${root}`);
    total += syncRepo(root) || 0;
  }
  console.log(check ? `\n${total} difference(s)` : `\n${total} change(s)`);
  process.exit(check && total ? 1 : 0);
}
