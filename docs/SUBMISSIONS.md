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
   opened, edited or reopened. It reads the run code from the issue's current text, decodes and
   validates it with the game's own rules, and writes back:
   - one bot comment (edited in place on later runs): accepted, with the decks per floor and
     character, the display name and each deck's cards; or needs changes, with the reason;
   - one of two labels: **rival accepted for review** or **rival needs changes** (the other is removed).
3. You run **Collect rival submissions** (`.github/workflows/rival-collect.yml`) when you want to.
   It checks every open issue with the accepted label again, merges the valid decks into
   `content/rivals-contributed.json`, runs the type check, the tests and the build, pushes a branch
   `rival-contributions/run-<run id>-<attempt>`, and opens a pull request that closes those issues
   when merged. Its description gives each deck's strength next to the generated decks of the same
   floor and row, so an outlier stands out.
4. You review the pull request and merge it (or not). The next deploy ships the decks.

## The labels

| Label | Set by | Meaning |
| --- | --- | --- |
| rival submission | the issue form | This issue is a submission (the check also runs on issues titled `[Rival] …`). |
| rival accepted for review | the check | The run code is valid. The collection picks it up. |
| rival needs changes | the check | The run code is missing or invalid; the bot comment says why. |

The check creates the three labels the first time it runs. Only people with triage access can set
labels by hand, and the collection never trusts a label alone: it checks each issue's current text again.

## Once

- **Settings, Actions, General, Workflow permissions**: turn on **Allow GitHub Actions to create
  and approve pull requests**. Without it the collection still pushes its branch, and the job
  summary says how to open the pull request by hand: open the compare link it gives, use its title,
  and paste the description shown in the summary.
- Nothing else: both workflows use only the default token, with the permissions each job declares
  (the repository's default workflow permissions do not matter to them). The first check creates the labels.

## Each time

1. Glance at new submission issues and their bot comments if you like (nothing is needed from you).
2. Actions, **Collect rival submissions**, **Run workflow** on the default branch. The run is
   refused on any other branch.
3. Open the pull request it made (or open it by hand, as the job summary explains). Read the
   decks, the names and the strength column. To leave a deck out, delete its line from
   `content/rivals-contributed.json` in the pull request; if you leave out all of an issue's decks,
   remove its `Closes #n` line too (or close that issue yourself).
4. Merge. The issues close. Pull requests opened by a workflow do not start CI by themselves; the
   collection already ran the checks, and closing and reopening the pull request runs CI if you want it.

If a collection finds nothing new (every deck is already in the pool), it opens nothing and its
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
  always runs the default branch's code. One job, with `contents: read` and `issues: write`; no
  token kept on disk; packages installed without install scripts. One run per issue at a time
  (a newer edit cancels an older run). The issue text is never put in a command: the script fetches
  it from the GitHub API and only the run code is used. Bodies over 20,000 characters, codes over
  8,000 characters, more than one code, or more than 20 decks are refused before any other work.
  If the script itself fails, it posts a neutral comment (no error details, nothing from the issue),
  removes the accepted label, and the run shows as failed.
- **Collect rival submissions**: triggered only by hand (`workflow_dispatch`), and only from the
  default branch; one collection at a time. Two jobs: the first (`contents: read`, `issues: read`)
  installs packages, collects, merges and runs the checks, with no write access; the second
  (`contents: write`, `pull-requests: write`) runs only fixed git and gh commands: it commits the one
  file, pushes the fixed-prefix branch, and opens the pull request. It never pushes to the default
  branch, never merges, and reads at most 30 issues per run.
- Everything written back (comments, labels, pull request text, commit message, job summary) is
  built from validated data only. Display names are shown only inside code spans in Markdown (so
  they cannot mention anyone, reference issues, make links, images or HTML, or pass for the bot's
  status line) and with `@` and `#` replaced in commit messages (so they cannot add lines or
  trailers). The escaping is in `scripts/submissions/escape.ts`; the workflow files are checked by
  `tests/submissions/workflows.test.ts`.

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
- **A content change can invalidate contributed decks.** If a card or rule change makes an entry
  illegal, the game fails its checks until that entry is removed; the tests say which one.
- **Third-party code with a token.** Both workflows run the repository's npm dependencies. The job
  with write access does not; the check job holds an `issues: write` token while its dependencies
  run (without install scripts). Keep dependencies few and the lock file reviewed.
- **GitHub's own limits can move.** The address length limit was measured in December 2026; if
  GitHub lowers it, the button's prefilled page may fail for very large runs (the paste fallback
  covers anything over 6,000 characters).
