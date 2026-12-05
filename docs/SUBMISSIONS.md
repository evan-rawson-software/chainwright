# Rival submissions through GitHub

How players' decks reach the game's bundled rivals (DESIGN.md 6.1, Part B), for the project owner.
Nothing a player submits reaches the game until you merge a pull request.

## The flow

1. At the end of a run, the share panel's **Submit my run on GitHub** button opens this
   repository's new-issue page in a new tab, with the rival submission form
   (`.github/ISSUE_TEMPLATE/rival-submission.yml`) filled in: the title `[Rival] Run submission, N decks`
   and the run code (the same `cw1.…` text a run link carries). The game sends nothing; the player
   decides on GitHub. If the address would be too long for GitHub (over 6,000 characters; a full
   run is about 1,300), the button opens the empty form and the panel shows the code to paste.
2. **Rival submission check** (`.github/workflows/rival-check.yml`) runs when such an issue is
   opened or reopened, or its text is edited (an edit of the title or labels alone does not run
   it), and only while the issue is open. The title prefix `[Rival]` and the label are recognised in
   any letter case, by the workflow and the script alike. It reads the run code from the issue's current text, decodes and
   validates it with the game's own rules, and writes back:
   - one bot comment (edited in place on later runs): accepted, with the decks per floor and
     character, the display name and each deck's cards; or needs changes, with the reason;
   - one of two labels: **rival accepted for review** or **rival needs changes** (the other is removed).
3. You run **Collect rival submissions** (`.github/workflows/rival-collect.yml`) when you want to.
   It checks every open issue with the accepted label again, merges the valid decks into
   `content/rivals-contributed.json`, runs the type check, the tests and the build, pushes a branch
   `rival-contributions/run-<run id>-<attempt>`, and opens a pull request that, when merged, closes
   the issues it added at least one deck from. Its description gives each deck's strength next to
   the generated decks of the same floor and row, so an outlier stands out (see "Reading the strength
   columns"). The same run also removes entries of the file the game no longer accepts (see "After a
   content change").
4. You review the pull request and merge it (or not). The next deploy ships the decks.

## The labels

| Label | Set by | Meaning |
| --- | --- | --- |
| rival submission | the issue form | This issue is a submission (the check also runs on issues titled `[Rival] …`). |
| rival accepted for review | the check | The run code is valid. The collection picks it up. |
| rival needs changes | the check | The run code is missing or invalid; the bot comment says why. |

The check does not touch the repository's labels on every run. The first time it tries to set
**rival accepted for review** or **rival needs changes** and GitHub refuses because the label does
not exist, it creates all three labels above that are missing (with their colours and
descriptions), then sets its label. Until then **rival submission** may not exist, and GitHub's form
may then drop it from new issues: that is why the fixed title prefix `[Rival]` also identifies a
submission, so the first issues are checked all the same. Create that label up front to avoid the
gap (see "Once").

Only people with triage access can set labels by hand, and the collection never trusts a label
alone: it checks each issue's current text again.

## Once

- **Settings, Actions, General, Workflow permissions**: turn on **Allow GitHub Actions to create
  and approve pull requests**. Without it the collection still pushes its branch, and the job
  summary says how to open the pull request by hand: open the compare link it gives, use its title,
  and paste the description shown in the summary.
- **Issues, Labels, New label**: create **rival submission** (any colour; the check uses `5319e7`
  and the description "A run's decks offered for the game's bundled rivals"), so the form can set
  it on the very first submissions. Optional: without it the title prefix identifies them, and the
  first check creates it along with the other two labels.
- Nothing else: both workflows use only the default token, with the permissions each job declares
  (the repository's default workflow permissions do not matter to them). The check creates the two
  result labels (and the submission label, if missing) the first time it needs one of them.

## Each time

1. Glance at new submission issues and their bot comments if you like (nothing is needed from you).
2. Actions, **Collect rival submissions**, **Run workflow** on the default branch. The run is
   refused on any other branch.
3. Open the pull request it made (or open it by hand, as the job summary explains). Read the
   decks, the names and the strength column. To leave a deck out, delete its line from
   `content/rivals-contributed.json` in the pull request; if you leave out all of an issue's decks,
   remove its `Closes #n` line too (or close that issue yourself). An issue none of whose decks was
   added (all duplicates, say) has no `Closes` line: its section says so, close it by hand.
4. Merge. The issues close. If you squash-merge, check the commit message GitHub proposes: it can
   default to the pull request description, and the one the workflow wrote is the safer choice. Pull requests opened by a workflow do not start CI by themselves; the
   collection already ran the checks, and closing and reopening the pull request runs CI if you want it.

The description's sections: one per issue, with its decks; **Not added** (incoming decks that were
duplicates, failed validation, or did not fit their slot); **Removed to make room** (decks merged
earlier that newer ones push out of their slot, at most 3 per slot); **Removed: no longer legal**
(see "After a content change").

If a collection finds nothing new (every deck is already in the pool) and nothing to remove, it opens nothing and its
summary lists the issues to close by hand. Merge or close one collection's pull request before
running the next, or the two will conflict.

## Rejecting a submission

Close the issue (and remove the **rival accepted for review** label if it has it). A closed issue is
never collected. To keep a deck that is already in an open collection pull request out, delete its
line there. For abuse, use GitHub's own tools: lock the issue, block the user, report the content.

## Removing a contributed deck later

Delete its entry from `content/rivals-contributed.json` (each entry starts with the issue number it
came from) and merge that change. The generated deck it displaced comes back by itself. Runs already
in progress keep their opponents (they are stored with the run).

## After a content change

A card removed or renamed, or a rule tightened, can make an entry of
`content/rivals-contributed.json` illegal. Then:

- **The game keeps working.** It reads the file tolerantly (`readContributedPool` in
  `src/run/rivals.ts`): an illegal entry is left out (its slot falls back to the generated decks)
  and listed in `contributedRivalsDropped`; nothing throws, and `npm run rivals:generate` still runs.
- **CI says which entry.** One test, `tests/submissions/contributed.test.ts`, "has no entry the game
  would leave out", fails and lists each such entry's index, issue, name and reason. It stays red
  until the entry is gone, so a deploy from CI waits for the fix.
- **The fix.** Run **Collect rival submissions**: it removes those entries (even with no new
  submission) and lists them under **Removed: no longer legal** in its pull request, whose title then
  says so. Or delete the lines by hand. The generated decks take their places again.

## Reading the strength columns

Each added deck gets two figures, both the health it takes on average from a panel: the generated
Kessa, Orrin and Nettle decks recorded at the same floor and row (the reference characters the
generator also measures every character's decks against, `REFERENCE_CHARACTERS` in
`scripts/lib/lethality.ts`), with the deck fighting as a rival at its floor's scoring health. Next to
each figure is the range of those generated decks there, each measured the same way against the
rest of the panel.

- **Lethality (of 48)**: the panel at 48 of 60 health, the measure the generator picks generated
  decks by. It cannot go above 48 (every panel deck killed). On the deeper floors many generated
  decks already reach 48, and the range then reads "(at the cap)": a deck at 48 there may be exactly
  as deadly as the best generated deck or far deadlier, and this column cannot tell.
- **Damage before falling (of 240)**: the same fights with the panel at 240 health, so the deck
  almost always falls first; the figure is the damage it does before it does. It does not reach its
  cap in practice (the generated decks stay below about 90), so it still separates decks that all
  read 48 above.

The verdict looks at both figures: **above** when either is above the generated range (even if the
other is below: a deck deadlier than every generated deck by any measure is what you need to see),
otherwise **below** when either is below, otherwise **within**. A pull request that only removes
entries lists no deck and leaves this explanation out.

Neither figure changes the game or `content/rivals.json`; they are only for your review.

## How contributed and generated decks share the pool

The bundled pool has at most 3 decks per character, floor and row, which is what
`npm run rivals:generate` keeps per slot. Contributed decks take a slot's places first, newest
first, and generated decks fill the places left. So each contribution is met as often as the deck it
displaces, the pool never grows, and the contributed file never holds more than 3 per slot: older
contributions drop out as newer ones are merged. `npm run rivals:generate` never reads or writes the
contributed file. Details: `combineRivalPools` in `src/run/README.md`.

## Trying it locally

- `npm run rivals:check-issue -- --dry-run scripts/submissions/samples/form-valid.md` prints the
  comment and labels the check would write for a saved issue body, through the same code path as
  the workflow. Other samples: `handwritten-valid.md`, `two-codes.md`, `no-code.md`, `damaged.md`,
  `hostile.md`.
- `npm run rivals:collect -- --dry-run [directory]` merges sample issues (files named
  `<issue number>-<anything>.md`, default `scripts/submissions/samples/collect/`) into a temporary
  copy of the contributed file and prints the pull request title, description, commit message and
  the by-hand summary. The real file is not touched.

## What the workflows can and cannot do

- **Rival submission check**: triggered only by `issues` events (opened, edited, reopened), so it
  always runs the default branch's code. The job runs only for open issues that are submissions,
  and for edits only when the text changed. One job, with `contents: read` and `issues: write`; no
  token kept on disk; packages installed without install scripts. One check per issue at a time
  (a newer check cancels an older one); the concurrency group is on the job, so an edit that skips
  the job (a title change, say) never cancels a check in progress. The issue text is never put in a command: the script fetches
  it from the GitHub API and only the run code is used. Bodies over 20,000 characters, codes over
  8,000 characters, more than one code, or more than 20 decks are refused before any other work.
  If the script itself fails, it posts a neutral comment (no error details, nothing from the issue),
  removes the accepted label, and the run shows as failed.
- **Collect rival submissions**: triggered only by hand (`workflow_dispatch`), and only from the
  default branch; one collection at a time. The first job's `changed` output (decks added plus
  entries removed as no longer legal) decides whether the second runs. Two jobs: the first (`contents: read`, `issues: read`)
  installs packages, collects, merges and runs the checks, with no write access; the second
  (`contents: write`, `pull-requests: write`) runs only fixed git and gh commands: it commits the one
  file, pushes the fixed-prefix branch, and opens the pull request. It never pushes to the default
  branch, never merges, and reads at most 30 issues per run.
- Everything written back (comments, labels, pull request text, commit message, job summary) is
  built from validated data only. Display names are shown only inside code spans in Markdown (so
  they cannot make links, images or HTML, or pass for the bot's status line). In the pull request
  description and the commit message, `@` and `#` in a name are also replaced by their full-width
  forms and `GH-1` style references broken, so a name cannot mention anyone or reference, close or
  link an issue, and a commit message line cannot add lines or trailers. The escaping is in `scripts/submissions/escape.ts`; the workflow files are checked by
  `tests/submissions/workflows.test.ts`, which also refuses, in every workflow, any expression in a
  `run:` block that can read the event payload or the head ref, in any spelling.

## Residual risks

- **Names and decks are public, and chosen by strangers.** The game's sanitising keeps a name to 20
  visible characters of plain text, but it can still be rude or impersonate someone. You are the
  filter: read the names in the pull request before merging.
- **A legal deck can still be unpleasant.** Validation keeps out decks no run could have built,
  not the strongest deck a run could build, nor a deliberately feeble one. The strength column flags
  outliers against the generated decks; the judgement is yours.
- **The text can change after the check.** A submitter can edit the issue after it was accepted.
  The collection checks the current text again, and the pull request shows exactly what is added,
  so review the pull request, not the issue.
- **Noise.** Anyone can open many submission issues or edit one repeatedly. Each check is small and
  bounded, and one issue has at most one run going, but a flood of issues means a flood of short
  runs and comments. GitHub's moderation tools (locking, blocking, limiting interactions) are the
  answer.
- **A content change can invalidate contributed decks.** The game leaves such an entry out and keeps
  working, but one test fails until it is removed (see "After a content change").
- **Third-party code with a token.** Both workflows run the repository's npm dependencies. The job
  with write access does not; the check job holds an `issues: write` token while its dependencies
  run (without install scripts). Keep dependencies few and the lock file reviewed.
- **GitHub's own limits can move.** The address length limit was measured in December 2026; if
  GitHub lowers it, the button's prefilled page may fail for very large runs (the paste fallback
  covers anything over 6,000 characters).
