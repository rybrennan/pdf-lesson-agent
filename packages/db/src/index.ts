/**
 * Shared Postgres access for the web server and the agent.
 *
 * Both processes import this package, so there is one definition of each
 * query and one definition of each row shape.
 */
import pg from "pg";

let pool: pg.Pool | null = null;

export function db(): pg.Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set. See .env.example.");
    }
    pool = new pg.Pool({ connectionString, max: 5 });
  }
  return pool;
}

export type Difficulty = "beginner" | "intermediate" | "advanced";

export type Objective = {
  id: string;
  title: string;
  difficulty: Difficulty;
  /** One sentence on what the learner will be able to do. */
  summary: string;
  /** Verbatim passage from the document that this objective rests on. */
  sourceQuote: string;
};

export type DocumentRow = {
  id: string;
  filename: string;
  pageCount: number;
  charCount: number;
  content: string;
};

export type LessonPlanRow = {
  id: string;
  documentId: string;
  title: string;
  objectives: Objective[];
  status: "proposed" | "approved" | "rejected";
};

export async function insertDocument(d: {
  filename: string;
  pageCount: number;
  content: string;
}): Promise<Omit<DocumentRow, "content">> {
  const { rows } = await db().query(
    `insert into documents (filename, page_count, char_count, content)
     values ($1, $2, $3, $4)
     returning id, filename, page_count, char_count`,
    [d.filename, d.pageCount, d.content.length, d.content],
  );
  const r = rows[0];
  return {
    id: r.id,
    filename: r.filename,
    pageCount: r.page_count,
    charCount: r.char_count,
  };
}

export async function getDocument(id: string): Promise<DocumentRow | null> {
  const { rows } = await db().query(
    `select id, filename, page_count, char_count, content
     from documents where id = $1`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    filename: r.filename,
    pageCount: r.page_count,
    charCount: r.char_count,
    content: r.content,
  };
}

export async function insertLessonPlan(p: {
  documentId: string;
  title: string;
  objectives: Objective[];
}): Promise<LessonPlanRow> {
  const { rows } = await db().query(
    `insert into lesson_plans (document_id, title, objectives)
     values ($1, $2, $3::jsonb)
     returning id, document_id, title, objectives, status`,
    [p.documentId, p.title, JSON.stringify(p.objectives)],
  );
  return toPlan(rows[0]);
}

export async function decideLessonPlan(
  id: string,
  status: "approved" | "rejected",
): Promise<LessonPlanRow | null> {
  const { rows } = await db().query(
    `update lesson_plans set status = $2, decided_at = now()
     where id = $1 and status = 'proposed'
     returning id, document_id, title, objectives, status`,
    [id, status],
  );
  return rows[0] ? toPlan(rows[0]) : null;
}

/** The plan awaiting a decision for this document, if there is one. */
export async function getProposedPlan(
  documentId: string,
): Promise<LessonPlanRow | null> {
  const { rows } = await db().query(
    `select id, document_id, title, objectives, status
     from lesson_plans
     where document_id = $1 and status = 'proposed'
     order by created_at desc limit 1`,
    [documentId],
  );
  return rows[0] ? toPlan(rows[0]) : null;
}

export async function getLessonPlan(id: string): Promise<LessonPlanRow | null> {
  const { rows } = await db().query(
    `select id, document_id, title, objectives, status
     from lesson_plans where id = $1`,
    [id],
  );
  return rows[0] ? toPlan(rows[0]) : null;
}

function toPlan(r: {
  id: string;
  document_id: string;
  title: string;
  objectives: Objective[];
  status: LessonPlanRow["status"];
}): LessonPlanRow {
  return {
    id: r.id,
    documentId: r.document_id,
    title: r.title,
    objectives: r.objectives,
    status: r.status,
  };
}
