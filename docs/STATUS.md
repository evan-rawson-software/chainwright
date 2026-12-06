# Chainwright — status and handover

Written 2026-12-06, at the end of the long build session, for whoever picks the work up next.
The plan is in [DESIGN.md](DESIGN.md) section 7; working conventions are in
[../CLAUDE.md](../CLAUDE.md). Outstanding work is tracked in GitHub issues; this page is the map.

## What is live

`main` is deployed to https://evan-rawson-software.github.io/chainwright/ and contains Stages 1
to 6: the full three-floor run, six classes (Kessa, Orrin, Nettle, Vex, Brakka, Odalys), 180 cards
with upgrades, 36 enemies, 18 events, 270 bundled rival decks, Rival nodes, run links, submissions
through GitHub, Training, tips and How to play.

## Work in progress

Nothing below is on `main`. Each row is a draft pull request with its tracking issue.

| Stage | Pull request | Branch | State | Issue |
|---|---|---|---|---|
| 7 — finish the new classes | [15](https://github.com/evan-rawson-software/chainwright/pull/15) | `claude/pensive-fermat-01yifg` | Events and tooling done and reviewed. Tuning disputed; **balance paused by the owner.** | [18](https://github.com/evan-rawson-software/chainwright/issues/18) |
| 8A — placeholder art and UI pass | [17](https://github.com/evan-rawson-software/chainwright/pull/17) (first four commits) | `claude/ui-art-pass` | Built; checks pass. Review cut short: provisional approve with fixes recommended. | [19](https://github.com/evan-rawson-software/chainwright/issues/19) |
| 8B — motion outside fights | [17](https://github.com/evan-rawson-software/chainwright/pull/17) (last commit) | `claude/ui-art-pass` | Unfinished, unverified, unreviewed. | [20](https://github.com/evan-rawson-software/chainwright/issues/20) |
| 9 — Godot rules | [16](https://github.com/evan-rawson-software/chainwright/pull/16) | `claude/godot-port` | Built with parity tests. Review asked for changes; fixes made and all checks pass; needs a second review. | [21](https://github.com/evan-rawson-software/chainwright/issues/21) |
| 10 — Godot screens | [16](https://github.com/evan-rawson-software/chainwright/pull/16) | `claude/godot-port` | 10A (a whole run) built, unreviewed. 10B (the rest) partly built. | [22](https://github.com/evan-rawson-software/chainwright/issues/22) |
| 11 — Steam | none | none | Not started. Needs the owner for anything on Steamworks. | [23](https://github.com/evan-rawson-software/chainwright/issues/23) |
| 12 — multiplayer over Steam | none | none | Not started. | [24](https://github.com/evan-rawson-software/chainwright/issues/24) |

Other issues: [25](https://github.com/evan-rawson-software/chainwright/issues/25) (open design questions for the owner), [26](https://github.com/evan-rawson-software/chainwright/issues/26) (known small issues on the live site).

## Decisions waiting for the owner

1. **Brakka's balance standard** ([issue 18](https://github.com/evan-rawson-software/chainwright/issues/18)). Played the same way as everyone else, Brakka is too
   strong for a player who uses her health mechanics well and about right for one who ignores
   them. No version tried was equally hard for both. The design proposes "inside the first three
   classes' range for the careful player, at most 8 points harder for the plain player". The 8 is
   a proposal.
2. **Shared-draft leagues** ([issue 24](https://github.com/evan-rawson-software/chainwright/issues/24)) need a server; Steam alone cannot settle who picked first.
3. The older questions in [issue 25](https://github.com/evan-rawson-software/chainwright/issues/25): a reduced-stake duel for Rival fights, bigger combat effects,
   Stage 3 leftovers, and whether industrial-sounding names (Circuit, Engine, The Dead Substation,
   the foundry floor) should change now that the art direction is minimalist fantasy.

## Things to know before continuing

- **DESIGN.md on `main` is ahead of the code in three places.** Sections 10 (look and feel) and 11
  (Godot and Steam) and stages 7 to 12 of section 7 describe work that is still on branches.
  Section 7 points to a section 4.10, which exists only on the Stage 7 branch.
- **The three branches were all cut from the same `main` commit and do not contain each other.**
  Expect small merge conflicts: `README.md` and `package.json` (the Godot branch adds a section
  and scripts), and `docs/DESIGN.md` (the Stage 7 branch carries the same sections 10 and 11 that
  are now on `main`, plus sections 4.5 to 4.10). The Godot branch's copy of the content must be
  refreshed with `npm run godot:sync` whenever content changes, Stage 7 included.
- **Suggested order:** 8A fixes and merge (small, self-contained) → 9 verification and merge →
  10 → 8B → 11 → 12. Stage 7 waits on the owner. If the pause is long, the six events and the
  measurement tooling can be split out of [pull request 15](https://github.com/evan-rawson-software/chainwright/pull/15) and merged without the card numbers.
- **Stage 9's checks pass at the branch head**: type check, web tests (55 files, 1,658 tests), the
  Godot smoke check, golden generation, the full parity run (22,128 cases, 0 failed) and the UI
  play-through. What is still missing is a proof from a genuinely fresh clone, a re-run of the
  reviewer's planted-bug test, a first run of the `godot` CI job on GitHub, and a second review.
  [Issue 21](https://github.com/evan-rawson-software/chainwright/issues/21) lists them.
- **Scratch files are gone.** Review probes, screenshots and the exact card numbers of the Brakka
  experiments lived in the session's scratch folder. What mattered is recorded in the issues.
- The scheduled hourly check-in used during the session has been deleted, and no pull request is
  being watched.

## Stage 7 measurements, for reference

Three sets of 1,000 runs pooled; win / reached floor 2 / reached floor 3, in percent. Content as in
[pull request 15](https://github.com/evan-rawson-software/chainwright/pull/15). "Plain" and "careful" are the two automated players (CLAUDE.md, last section).

| Class | Plain player | Careful player |
|---|---|---|
| Kessa | 12.3 / 60.4 / 33.2 | 15.8 / 59.8 / 37.2 |
| Orrin | 17.3 / 63.4 / 34.0 | 18.0 / 63.2 / 33.4 |
| Nettle | 16.3 / 62.1 / 45.5 | 20.4 / 61.5 / 50.0 |
| Range of those three | 12.3–17.3 / 60.4–63.4 / 33.2–45.5 | 15.8–20.4 / 59.8–63.2 / 33.4–50.0 |
| Vex | 14.5 / 61.6 / 34.6 | 16.3 / 61.5 / 38.7 |
| Odalys | 13.4 / 61.9 / 36.8 | 15.0 / 61.3 / 38.7 |
| Brakka | 13.2 / 63.2 / 34.0 | about 23 / 77.5 / 46–50 |

The careful player's figures are approximate (Brakka's third set was disturbed by a content change
while it ran, so her figure is from two sets) and must be re-measured before they are used to judge
anything.
The table of ten Brakka experiments is in [issue 18](https://github.com/evan-rawson-software/chainwright/issues/18).

## Only the owner can do

- Decide the questions above.
- Steamworks: account and app fee, app id, depots, Cloud settings, achievements, store page,
  uploading builds; running the Steam features on a machine with Steam (DESIGN.md 11.4, 11.6).
- Delete the stale remote branch `rival-contributions/run-47264168974-1`.
- Merge rival-contribution pull requests (docs/SUBMISSIONS.md).
