---
name: code-implement
description: Use for implementation work (fix a bug, add or change behavior) in a single agent or as the lead of a small team. Drives root-cause localization, interface and caller impact, state-machine invariants, a reproducing regression case, reuse of the project build entry, a real diff review, and post-fix usage accounting. Pairs with code-review for the audit and team-coding for multi-writer splits. For STM32 build/flash load stm32-workflow as needed. Loading it grants no permission to bypass the user's constraints.
---

# Code implement (single-agent default; lead of a small team when scopes are independent)

Goal: ship the smallest complete change that satisfies the user's intent, verified by real evidence, without losing the thread on long tasks. Read-only audits belong to `code-review`; this skill edits code and leaves it verified.

## Working state and continuity (v7.32)
- Maintain the compact `work-state` block (goal / hard constraints / confirmed facts with source file / open todos) per `../code-review/references/work-state.md`. It survives compaction; update it at phase changes, after confirming a fact, and after each edit.
- When starting from a review, consume the review->implementation handoff (`../code-review/references/handoff.md`) instead of re-reading the whole review. Re-read the actual source about to be edited plus necessary direct callers; do NOT re-read all unchanged files.
- Reuse confirmed facts; do not re-derive them. If the prompt shows a stagnation nudge, switch method (test a boundary, build, or read a caller) or conclude.

## Workflow (7 phases)
1. **Understand** — restate the behavior the user actually wants and the acceptance check. Keep explicit user constraints in the work-state; they outrank defaults.
2. **Locate** — find the implementation entry, its callers, the relevant tests, and the project's real source tree / build entry / artifact path. Confirm you are editing the tree that is actually built (avoid editing a copy while building another). For firmware/IDE projects, check which tree the IDE or build command compiles (e.g. STM32CubeIDE project `D:\ST32_MX\000` vs workspace copy `motor_control`): compare candidate `main.c` sizes/line counts and mtimes from tool reads BEFORE choosing one to edit.
3. **Design** — identify the root cause (not the symptom), the minimal fix, and the invariants that must hold (state transitions, concurrency boundaries, fail-safe behavior). For a bug, prefer a reproducing failing case first.
4. **Implement** — smallest complete diff; no drive-by refactors. When changing an interface, check every affected caller. For a state machine, check the before/after transitions, not just the edited branch. Build `apply_patch` hunks from the exact lines you just read; every hunk -/+ line must equal one whole file line (never a prefix or fragment). For a single-line file (e.g. `.rsp`), use `edit` with a unique substring, or include the whole line. If a hunk is rejected (`does not match`), re-read the current lines and rebuild the patch — never retry the same hunk blind.
5. **Verify** — run the targeted regression case, the project build, and the boundary conditions the change touches. Reuse the existing build script/entry; do not rewrite the toolchain or re-search for it each time. Check `$LASTEXITCODE` (or run `build.ps1` directly): `Build OK` text with a non-zero process exit is NOT a pass, so do not report it as passed and do not hide it behind `2>&1 | Select-Object`. A passing build is necessary, not sufficient — check the behavior matches the original intent.
6. **Review the diff** — read the real `git diff` (or backup/hash compare) yourself; check scope compliance, minimality, and side effects. Then run the `code-review` fix-verify / diff review path on the changed hunks (not a full-tree re-read).
7. **Deliver** — report what changed, the actual verification commands and results, and what remains unverified. Every reported number (line counts, byte sizes, hashes) must come from a tool read taken AFTER the final edit — never hand-copy an earlier count or mental arithmetic. Re-collect team-usage as the last accounting step so the reported total is the final one, not a pre-edit snapshot. If work continues after it, re-collect again and label the snapshot with its call count/time. The host turn-stopping gate (v7.52) steers you back to finish missing diff review / post-edit team-usage before the turn can close.

## Single agent vs team
- Default to a single agent. Use `team-coding` only when there are >=2 independent, well-defined write scopes and parallel help actually shortens the critical path. The lead writes the brief, owns shared files, reads every diff, runs the acceptance build/tests, and integrates.
- Subagents solve independent verification or disjoint implementation, not headcount. Give each a self-contained brief (goal / write scope / non-goals / acceptance / budget / deliver format). Two failed attempts on the same blocker -> stop and report.

## Evidence and safety
- Never claim a build/test passed without running it. Distinguish verified from inferred; label unverified items.
- Respect the user's source-of-truth, backup, and flash/verify requirements (e.g. firmware snapshot before edits, sync + flash + verify to close a firmware change). Do not skip them to save steps.
- **Snapshot BEFORE editing (v7.35, hard):** before the first edit take a restorable pre-change snapshot (the project backup script, or a manual copy/hash record if the script fails). If the backup tool fails, copy the files manually BEFORE editing — never take an after-edit copy and rename it `post-*`/`pre-*` as a pre-change snapshot. A post-edit copy is not a rollback point. The host guard (v7.52) BLOCKS source edits and `Remove-Item` deletions until a snapshot command (`backup.cmd snapshot ...` or `Copy-Item` into `backups/`) has run.
- No commit/push/GitHub, no DSH profile/config changes, no destructive actions without asking. Keep edits inside the requested scope.
- For STM32 build/flash, load `stm32-workflow` as needed; a pure read-only review does not load it.
