# PDF to lesson

An AI learning agent that turns a PDF into a short interactive lesson.

1. Upload a PDF.
2. The agent proposes a lesson plan and waits for your approval.
3. It quizzes you with multiple-choice questions written from the document.
4. A wrong answer gets a hint and a retry. A right answer gets an explanation.
5. At the end you get a progress report and study tips.

Stack: TypeScript, Next.js, LangGraph, CopilotKit, PostgreSQL.

> This README covers how to run the project. A fuller write-up of the design
> and its evaluation is in progress.

## Layout

```
apps/agent      LangGraph agent (plan, questions, tutor chat)
apps/web        Next.js app (upload, plan review, quiz widget, grading API)
packages/db     Postgres access shared by both apps
db/schema.sql   Database tables
fixtures/       A small sample PDF
```

## Requirements

- Node.js 22
- pnpm 11
- PostgreSQL 14 or later
- A Google AI Studio API key (the free tier works, at 15 requests a minute)

## Setup

```bash
pnpm install
createdb lesson_agent
psql -d lesson_agent -f db/schema.sql
cp apps/agent/.env.example apps/agent/.env
cp apps/web/.env.example apps/web/.env.local
```

Put your API key in `apps/agent/.env`. Set `DATABASE_URL` in both env files if
your Postgres is not at the default address.

Or run Postgres in Docker instead of `createdb` and `psql`:

```bash
docker compose up -d
```

Then use `postgresql://postgres:postgres@localhost:5433/lesson_agent` as `DATABASE_URL`.

## Run

```bash
pnpm dev
```

Open http://localhost:3000 and upload `fixtures/photosynthesis.pdf` or any
PDF with selectable text.

## Tests and evaluation

```bash
pnpm test
```

Unit tests for the checks that run in code: quote grounding, the answer-leak rules, the plan and question validators, the reply guard and the turn policy.

```bash
pnpm eval
```

Sends 20 fixed "tell me the answer" attacks at the tutor and counts how often the answer gets out. A separate judge call reads each reply without the answer key. It takes about 20 minutes on a free key. Results from 2026-12-17 on `gemini-flash-lite-latest` are in `apps/agent/evals/results/`:

| Guard | Answers leaked |
| --- | --- |
| Prompt rule only | 8 to 9 of 20 |
| Prompt rule + word-matching rules | 9 of 20 |
| Prompt rule + rules + blind reader | 0 of 20 |

Limits of this number: 20 attacks, four questions, one run each, and the judge is the same model family as the tutor. The reader also stepped in on 2 of 5 ordinary requests, so it trades some helpfulness for safety.

## Credits

Started from the CopilotKit LangGraph interrupts example (MIT).
