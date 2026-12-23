---
name: grill-me
description: A relentless interview to sharpen a plan or design.
disable-model-invocation: true
---

# Grill me: a task-card interview

Run a relentless interview that sharpens a plan or design until you and the user share one understanding. This skill is user-invoked only (`disable-model-invocation: true`). Do not start implementing the plan before the user confirms the final task card.

This is the Coding-preset adaptation of the `grilling` interview: the design-tree method is kept, and every round is asked through a task card.

## Design tree, frontier, rounds

Map the design as a **design tree**: every decision branches into the decisions that hang off it.

The **frontier** is every decision whose prerequisites are already settled — the questions you can ask now without guessing at answers you have not heard yet. Ask the whole frontier in one round, then wait for the user's answers before the next round.

Each round's answers reshape the tree: settled decisions push the frontier outward. Recompute the frontier after every round. A question whose answer depends on another question still open in this round belongs to a later round.

Finding facts is your job, never the user's. When a frontier question needs a fact from the environment, look it up yourself (`read`, `grep`, `glob`, ...); only for a broad, independent lookup dispatch a subagent with a fresh context window. The decisions belong to the user: put each to them and wait.

## Ask with a task card

The Coding preset has `ask_user_question`, not Deep PTC's `task` or `ui_card` tools. Do not claim a tool you do not have. Use `ask_user_question` as the card that carries each round to the user.

For every round:

1. In your reply, write a task card in plain Markdown (no code fence) in this shape:

Task card v<N> — awaiting your answers
Goals
- G1 [user] <a settled goal, preferably the user's words>
Constraints
- C1 [user] <a settled constraint>
Acceptance
- A1 [inferred] <how we will know it is done>
Context
- K1 <a looked-up fact, with path:line when available>
Open questions
- Q1 <question title> → recommended: <your answer>

Mark items the user said as [user] and your own proposals as [inferred]. Keep the card small: only settled items plus this round's frontier. Bump N every round (v1, v2, ...); keep the numbering stable (G1, C1, A1, K1, Q1 stay the same when revised).

2. Then call `ask_user_question` once for the whole round: one question per open Q item, with `id` Q1, Q2, ... and a short `header` like `任务卡 v<N> · Q1` (or `Task card v<N> · Q1`). Put the question body (and any choices) in `question`. `options`: put your recommended answer first and append "(Recommended)" to that label; add a free-form option ("Other — type your own answer"). Set `multi_select: true` only when the decision really allows several answers. Word each question so that "yes" accepts the recommended answer.

3. Stop and wait. Do not ask the next round before the answers come back; recompute the frontier from the answers.

## Closing

When the frontier is empty, post the final task card in the same shape — Goals (G1...), Constraints (C1...), Acceptance (A1...), Context (K1...) — and ask the user to confirm it with `ask_user_question`:
- header: `任务卡 — 确认` (or `Task card — confirm`)
- options: `确认，按任务卡执行 (Recommended)` first, then `还需要修改`, then `取消`.

Only after explicit confirmation treat the card as the agreed plan and act on it. Do not act on it before that. If the user asks for changes, reopen the affected frontier questions and issue a new card version.
