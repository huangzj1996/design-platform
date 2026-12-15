# TASK

Fix issue {{TASK_ID}}: {{ISSUE_TITLE}}

Read `AGENTS.md` and `docs/agents/issue-tracker.md`. Fetch the issue with `gh issue view <ID>` and read its parent issue if one exists.

Only work on the issue specified.

Work on branch {{BRANCH}}. Make commits and run tests.

# CONTEXT

Here are the last 10 commits:

<recent-commits>

!`git log -n 10 --format="%H%n%ad%n%B---" --date=short`

</recent-commits>

# EXPLORATION

Trace the affected operation from its entry point to the observable result. Start with the relevant domain docs and existing tests.

# EXECUTION

If applicable, use RGR to complete the task.

1. RED: add a test for the expected behavior to the regular suite. For a bug fix, reproduce the defect and confirm the intended assertion fails. For desktop scenarios see `docs/desktop-testing.md`.
2. GREEN: write the implementation to pass that test
3. REPEAT until done
4. REFACTOR the code

# RETRY LIMIT

Count consecutive attempts at the same blocker that repeat the same failure or cycle through the same changes without new evidence or verifiable progress. Reset the count when an attempt narrows the cause or advances an acceptance criterion.

After the third consecutive stalled attempt, stop implementation and return through the normal completion path. Output `<promise>COMPLETE</promise>` as your final line.

# FEEDBACK LOOPS

Before committing, run `pnpm typecheck`, `pnpm lint`, and any existing tests relevant to the change.

# COMMIT

Make a concise git commit in the repository's existing style. Explain the change and reference the issue.

# THE ISSUE

If the task is not complete, leave a comment on the issue with what was done.

Do not close the issue - this will be done later.

Once complete, output <promise>COMPLETE</promise>.

# FINAL RULES

ONLY WORK ON A SINGLE TASK.

If the issue is a PRD or spec document (its title starts or ends with `PRD`, `spec`, or `规格`) rather than an implementation task, do not implement it. Leave a comment on the issue explaining this and output <promise>COMPLETE</promise>.
