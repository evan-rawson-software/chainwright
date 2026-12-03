// Submitting a run's decks to the bundled rival pool through GitHub (DESIGN.md 6.1, Part B;
// docs/SUBMISSIONS.md). The fixed names shared by the game's "Submit my run" button
// (src/ui/submitUrl.ts), the issue form (.github/ISSUE_TEMPLATE/rival-submission.yml) and the
// scripts the workflows run (scripts/submissions/). tests/submissions/workflows.test.ts checks that
// the form and the workflows use these same names. Nothing here is derived from user input.

/** The GitHub repository submissions go to. The only place its owner and name are written in the game. */
export const GITHUB_REPOSITORY = { owner: 'evan-rawson-software', name: 'chainwright' } as const;

/** The issue form's file name in .github/ISSUE_TEMPLATE/. */
export const SUBMISSION_TEMPLATE = 'rival-submission.yml';

/** The id of the issue form's one field, which holds the run code (also its URL prefill parameter). */
export const SUBMISSION_FIELD = 'run-code';

/** Every submission issue's title starts with this (the form sets it; the check also runs on hand-written issues titled so). */
export const SUBMISSION_TITLE_PREFIX = '[Rival]';

/** The label the issue form puts on every submission. */
export const SUBMISSION_LABEL = 'rival submission';
