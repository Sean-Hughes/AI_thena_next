# AI_thena Next

**A source-grounded Socratic assignment coach and formative-evidence prototype that separates AI support from independent learner performance.**

Most AI study tools treat learner difficulty as a cue to explain—optimizing the feeling of progress while masking whether the learner can actually reason without help. **AI_thena Next** explores the opposite design: keeping productive struggle intact during drafting, tracking what help was given, testing independent reasoning in a reduced-support follow-up, and presenting separate process and final-work evidence so instructors retain consequential judgment.

**Live demo (no sign-in required, use synthetic text):** [ai-thena-next.vercel.app/demo?view=learner](https://ai-thena-next.vercel.app/demo?view=learner)

---

## 60-Second Walkthrough

1. **Explore the assignment & coach:** Open the [learner demo](https://ai-thena-next.vercel.app/demo?view=learner) and review the configured complex-systems prompt and target learning outcomes. Ask the coach a question (text or voice) to see source-grounded Socratic prompting rather than direct answer generation.
2. **Draft & get progress feedback:** Enter a short synthetic draft response, save it, and request on-demand progress or draft feedback tied to your own text.
3. **Submit final work & reflection:** Submit a final response and brief reflection. Try the reduced-support follow-up to see how the workflow tests reasoning with less scaffolding.
4. **Inspect instructor evidence:** Switch to the instructor evidence view to compare **process evidence** (coaching turns and support state) separately from **final-work evidence** (provisional outcome judgments with cited excerpts and explicit limitations).

---

## Attribution

- **Product, pedagogical, and evaluation design:** Sean Hughes.
- **Implementation:** Built with AI coding agents (TypeScript, Next.js, Prisma, Vercel AI Gateway).

---

## Architecture & Key Design Decisions

- **Separation of learner work and AI support:** Student-authored messages, saved drafts, and final submissions are stored and evaluated separately from AI coaching context (`src/lib/demo/student-work.ts`, `src/lib/demo/learner-progress-review.ts`).
- **Process vs. final-work instructor views:** Provisional outcome interpretations distinguish what happened during coached drafting from what appears in the final artifact (`src/lib/demo/instructor-snapshot-generator.ts`, `src/lib/demo/snapshot-calibration.ts`, `src/lib/demo/final-product-review.ts`).
- **Text & two-way voice coaching with task-based routing:** Supports text chat and spoken conversation (speech-to-text and synthesized speech through Vercel AI Gateway), routing simpler turns to faster models and substantive reasoning to frontier models (`src/lib/models.ts`, `src/app/api/chat/route.ts`).
- **Source grounding & evidence checks:** Includes retrieval grounding against assignment materials, protected-assessment behavior, and evidence-reference validation (`src/lib/source-grounding.ts`, `src/lib/assessment-protection.ts`, `src/lib/demo/evidence-quote.ts`).

---

## What Is Tested vs. What Requires Learner Evaluation

**Prototype status:** Under internal testing and development. Not a scaled institutional deployment or validated automated grading system.

- **Mechanically verified:** Local automated test suite (`node --test tests/*.test.ts`) covering deterministic logic, database persistence, authorization, and source-structure assertions, plus live synthetic text walkthroughs.
- **Known implementation boundaries:**
  - Draft excerpt checks normalize whitespace; final-work quotation resolution also permits punctuation normalization and a sentence-similarity fallback (not guaranteed semantic proof).
  - Tutor grounding checks can log unsupported attribution after streaming rather than blocking every response pre-display.
  - Voice paths and protected owner/cohort views have separate scope from the no-login assignment demo.
- **What still requires empirical educational evaluation (not yet claimed):**
  1. *Scoring & evidence validity:* Blind comparison of provisional AI evidence against independent instructor judgments across real student artifacts.
  2. *Independent capability (near transfer):* Testing whether learners perform better on a novel, unassisted task after coached practice.
  3. *Durability:* Measuring retention over time rather than immediate in-session performance.

---

## Local Development

```bash
pnpm install
cp .env.example .env
# Populate model API keys and AI_THENA_NEXT_LOCAL_DATABASE_URL (see .env.example)
pnpm dev
```

Run the local test suite:

```bash
node --test tests/*.test.ts
```

For prototype architecture details and workflow contracts, see `docs/assignment-demo-mvp.md` and `docs/phase-1/`.
