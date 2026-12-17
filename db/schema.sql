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
