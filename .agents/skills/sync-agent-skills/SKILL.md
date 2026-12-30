---
name: sync-agent-skills
description: Keep `.agents/skills` and `.claude/skills` identical. Use whenever you add, edit, rename, or delete a skill in either directory, when a user asks to share or sync skills between DSH and Claude Code, or before committing skill changes.
---

# Sync Agent Skills

DSH and other agent tools read `.agents/skills`. Claude Code reads
`.claude/skills`. Both directories must contain the **same skill files** (real
copies, never symlinks), so both tools load the same skills.

## Rule

Any time you add, change, rename, or remove a skill in either directory:

1. Run the sync script for the repository you are in:

   ```bash
   node scripts/sync-skills.js
   ```

2. Verify both trees match:

   ```bash
   node scripts/sync-skills.js --check
   ```

The script copies each skill to the other directory. When a skill exists in
both and the copies differ, the copy with the newer files wins and is written
over the older one. It is safe to re-run.

## Adding a skill

- Create the skill directory and `SKILL.md` under either `.agents/skills/<name>/`
  or `.claude/skills/<name>/`.
- Run `node scripts/sync-skills.js` so the other directory gets a copy.
- Commit **both** directories together.

## Editing a skill

- Edit the copy in either directory, then run `node scripts/sync-skills.js`.
- The edit propagates to the other copy. Do not edit one side and leave the
  other stale.

## Deleting a skill

- Remove the skill from both directories, or run
  `node scripts/sync-skills.js --prune` from the repository root.

## Where the script lives

- Workspace root: `scripts/sync-skills.js` (works on any repo root passed as an
  argument, or the current one by default).
- Repositories with `prepare:skills` also ship `scripts/sync-skills.js` and call
  it from `scripts/link-skills.js` (`.cjs` in ESM repositories), so
  `pnpm run prepare:skills` keeps the two trees in sync.
