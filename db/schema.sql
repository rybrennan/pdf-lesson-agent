-- Lesson agent schema. Apply with: psql "$DATABASE_URL" -f db/schema.sql
-- Postgres holds the lesson's source of truth. The browser never reads
-- answer keys from here; only server code does.

create table if not exists documents (
  id          uuid primary key default gen_random_uuid(),
  filename    text not null,
  page_count  integer not null,
  char_count  integer not null,
  content     text not null,
  created_at  timestamptz not null default now()
);

create table if not exists lesson_plans (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references documents(id) on delete cascade,
  title        text not null,
  objectives   jsonb not null,
  status       text not null default 'proposed'
                 check (status in ('proposed', 'approved', 'rejected')),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz
);

create index if not exists lesson_plans_document_idx on lesson_plans(document_id);

create table if not exists questions (
  id                 uuid primary key default gen_random_uuid(),
  plan_id            uuid not null references lesson_plans(id) on delete cascade,
  objective_id       text not null,
  position           integer not null,
  stem               text not null,
  choices            jsonb not null,           -- [{ "id": "a", "text": "..." }]
  correct_choice_id  text not null,            -- never sent to the browser before grading
  explanation        text not null,
  hints              jsonb not null,           -- progressively stronger, none names the answer
  source_quote       text not null,            -- verbatim passage the answer rests on
  created_at         timestamptz not null default now(),
  unique (plan_id, objective_id, position)
);

create table if not exists attempts (
  id           uuid primary key default gen_random_uuid(),
  question_id  uuid not null references questions(id) on delete cascade,
  choice_id    text not null,
  correct      boolean not null,
  attempt_no   integer not null,
  created_at   timestamptz not null default now()
);

create index if not exists questions_plan_idx on questions(plan_id);
create index if not exists attempts_question_idx on attempts(question_id);
