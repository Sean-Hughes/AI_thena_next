# AI_thena Next: separate formative-assessment prototype

This folder is a copy of `../AI_thena`, not a replacement for it. The existing
version remains where it was and can still be run or deployed independently.
This copy has its own private GitHub repository, Vercel project, and Turso
database. Its local SQLite database is `next.db`, separate from the original
data.

- Online demo: https://ai-thena-next.vercel.app/demo
- Owner workspace: https://ai-thena-next.vercel.app/demo/workspace
- Private repository: https://github.com/shughes-mp/AI_thena_next
- Vercel project: `shughes-6828s-projects/ai-thena-next`
- Turso database: `shughes-mp/ai-thena-next` (EU West)

## Run and compare

1. In this folder, run `pnpm install --frozen-lockfile`, then
   `pnpm exec prisma db push` and `pnpm dev -- -p 3002`.
2. Open `http://localhost:3002/demo` for the new prototype and
   `http://localhost:3002/demo/workspace` for its owner workspace.
3. The local workspace uses the passcode in this copy's ignored `.env.local`.
   The online workspace uses a separate Vercel secret; keep it out of Git and
   share it only with people who need owner access. The workspace can add three
   clearly labeled prepared cohort examples; they do not appear in a
   colleague's fresh run.
4. To return to the original experience, open the original deployment or run
   `../AI_thena` separately. No migration or rollback of original data is
   required.

The local copy needs its own ignored `.env.local` with an `ANTHROPIC_API_KEY`
for live coaching, draft AI feedback, and AI-proposed final skill scores.
The online Vercel project already has the existing Anthropic key configured;
usage of that key is shared with the original deployment. Do not commit any
keys. Never copy the original app's database URL into this version.

## What this prototype adds

- A learner revision explanation alongside saved draft versions.
- A distinct final-work step, with versioned submission, student reflection,
  and a proposed, skill-by-skill AI review that a human instructor must check.
- An instructor view comparing process evidence and the final product, with
  recorded approve/revise/reject decisions and check-in actions.
- Structured “opportunity to show the skill” and “application observed” fields
  so missing evidence is not treated as poor performance. Past assessment rows
  are retained instead of overwritten.
- An owner-only cohort view with denominators and prepared early/stuck/advancing
  examples, plus a route back to each learner's evidence.
- A current-stage skill priority and more cautious check-in language.

These are **provisional formative signals**, not grades or claims of durable
mastery. The assignment and four outcomes are still the configured Systems &
Society demonstration. The data model makes the evidence boundaries explicit,
but this is not yet an arbitrary-assignment authoring system or a production
cohort roster.

## Isolated deployment

The separate Vercel project has `AI_THENA_NEXT_TURSO_DATABASE_URL`,
`AI_THENA_NEXT_TURSO_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, and
`DEMO_WORKSPACE_PASSCODE` configured for Production and Preview. The Turso
read/write token is scoped to the new database and expires after one year.
Production intentionally refuses to start without the separate Next database
URL; it never falls back to the original app's `TURSO_DATABASE_URL` or
`DATABASE_URL`. GitHub pushes to this repository deploy this prototype, not
the original. Review access, retention, and costs before inviting testers.

## Known limits and next validation

- The online learner start, live AI reply, and one-message instructor snapshot
  have been smoke-tested. Test draft feedback, final scoring, and failure/retry
  with realistic work before sharing this prototype as a finished flow.
- Compare AI suggestions with instructor judgments on several assignments;
  do not infer score validity from the prepared examples.
- The final-work scratch text stays in the current browser until shared; the
  submitted version is stored on the server. Cross-device continuation of
  unsubmitted final-work text is not implemented.
- Instructor and cohort aggregation still use the demo assignment. General
  assignment/rubric authoring, institutional roles, a real cohort roster,
  other artifact types, and summative grading workflows remain future work.
