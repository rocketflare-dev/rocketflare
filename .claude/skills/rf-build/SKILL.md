---
name: rf-build
description: Builds a stage of the app's design, a feature or a change, step by step with `pnpm map`, which holds the order, the person's rules and each subagent's brief. Use when someone asks for something to be built or changed in this app ("add expense approvals", "build Stage 1", "let people upload receipts", "change how bookings are approved"), not when they only ask how it would be done (that is `/rf-how-do-i`).
argument-hint: "[Stage <n> | what to build]"
---

# Build it

> **This app's additions.** If `docs/app/skills/rf-build.md` exists, read it first. It may add steps and narrow this skill, never relax one: the person's words are recorded as they said them, and the build ends only when `pnpm map check` passes or they choose to stop.

`$ARGUMENTS` is what to build. Empty: ask what, in one question.

1. **A build already open?** `pnpm map next` says so. Ask whether to carry on with it or close it
   (`pnpm map stop "<their reason>"`).
2. **Open the build**: `pnpm map start "<what done looks like, in one line>"`, with the person's request
   on stdin, word for word. "Stage N" of a design: `pnpm map start --stage N`.
3. **Run `pnpm map next` and do what it prints**, again and again: it asks you to record the person's
   rules, to ask them what the design leaves open, to name the features, and then hands you each ticket's
   brief for a subagent. Ask with `AskUserQuestion`, one question at a time, and record every answer that
   states a rule with `pnpm map said` and `pnpm map rule`.
4. **Stop** when `pnpm map check` passes, with the report `pnpm map next` prints. If the person wants to
   stop early, `pnpm map stop "<their reason>"`.

Read nothing `pnpm map next` does not name: each subagent reads the rules for its own files.
