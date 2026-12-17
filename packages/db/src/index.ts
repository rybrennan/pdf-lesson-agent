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

// ---------------------------------------------------------------------------
// Questions and attempts
// ---------------------------------------------------------------------------

export type Choice = { id: string; text: string };

export type QuestionRow = {
  id: string;
  planId: string;
  objectiveId: string;
  position: number;
  stem: string;
  choices: Choice[];
  correctChoiceId: string;
  explanation: string;
  hints: string[];
  sourceQuote: string;
};

/** What the browser is allowed to see before an answer is graded. */
export type PublicQuestion = Pick<QuestionRow, "id" | "stem" | "choices"> & {
  objectiveTitle: string;
  objectiveNumber: number;
  objectiveCount: number;
  questionNumber: number;
  questionCount: number;
};

export type NewQuestion = Omit<QuestionRow, "id" | "planId" | "objectiveId" | "position">;

const QUESTION_COLS = `id, plan_id, objective_id, position, stem, choices,
  correct_choice_id, explanation, hints, source_quote`;

function toQuestion(r: Record<string, unknown>): QuestionRow {
  return {
    id: r.id as string,
    planId: r.plan_id as string,
    objectiveId: r.objective_id as string,
    position: r.position as number,
    stem: r.stem as string,
    choices: r.choices as Choice[],
    correctChoiceId: r.correct_choice_id as string,
    explanation: r.explanation as string,
    hints: r.hints as string[],
    sourceQuote: r.source_quote as string,
  };
}

export async function getQuestion(id: string): Promise<QuestionRow | null> {
  const { rows } = await db().query(
    `select ${QUESTION_COLS} from questions where id = $1`,
    [id],
  );
  return rows[0] ? toQuestion(rows[0]) : null;
}

export async function getQuestionsForObjective(
  planId: string,
  objectiveId: string,
): Promise<QuestionRow[]> {
  const { rows } = await db().query(
    `select ${QUESTION_COLS} from questions
     where plan_id = $1 and objective_id = $2 order by position`,
    [planId, objectiveId],
  );
  return rows.map(toQuestion);
}

/**
 * Saves an objective's questions. If another run already saved them (the
 * unique constraint fires), the existing rows win and are returned.
 */
export async function insertQuestions(
  planId: string,
  objectiveId: string,
  questions: NewQuestion[],
): Promise<QuestionRow[]> {
  const client = await db().connect();
  try {
    await client.query("begin");
    for (const [i, q] of questions.entries()) {
      await client.query(
        `insert into questions
           (plan_id, objective_id, position, stem, choices, correct_choice_id,
            explanation, hints, source_quote)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9)
         on conflict (plan_id, objective_id, position) do nothing`,
        [
          planId,
          objectiveId,
          i + 1,
          q.stem,
          JSON.stringify(q.choices),
          q.correctChoiceId,
          q.explanation,
          JSON.stringify(q.hints),
          q.sourceQuote,
        ],
      );
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
  return getQuestionsForObjective(planId, objectiveId);
}

/** Ids of this plan's questions that already have a correct attempt. */
export async function getSolvedQuestionIds(planId: string): Promise<Set<string>> {
  const { rows } = await db().query(
    `select distinct a.question_id
     from attempts a join questions q on q.id = a.question_id
     where q.plan_id = $1 and a.correct`,
    [planId],
  );
  return new Set(rows.map((r) => r.question_id as string));
}

/**
 * Records one answer. The attempt number is counted here, on the server,
 * so the browser cannot choose which hint it gets.
 */
export async function recordAttempt(
  questionId: string,
  choiceId: string,
  correct: boolean,
): Promise<number> {
  const { rows } = await db().query(
    `insert into attempts (question_id, choice_id, correct, attempt_no)
     values ($1, $2, $3,
       (select count(*) + 1 from attempts where question_id = $1))
     returning attempt_no`,
    [questionId, choiceId, correct],
  );
  return rows[0].attempt_no as number;
}

export type ObjectiveResult = {
  objectiveId: string;
  questions: number;
  solved: number;
  firstTryCorrect: number;
  wrongAttempts: number;
};

/** Per-objective tallies for the end-of-lesson report. */
export async function getResults(planId: string): Promise<ObjectiveResult[]> {
  const { rows } = await db().query(
    `select q.objective_id,
            count(distinct q.id)::int as questions,
            count(distinct q.id) filter (where a.correct)::int as solved,
            count(distinct q.id) filter (where a.correct and a.attempt_no = 1)::int as first_try,
            count(a.id) filter (where a.correct = false)::int as wrong
     from questions q left join attempts a on a.question_id = q.id
     where q.plan_id = $1
     group by q.objective_id`,
    [planId],
  );
  return rows.map((r) => ({
    objectiveId: r.objective_id as string,
    questions: r.questions as number,
    solved: r.solved as number,
    firstTryCorrect: r.first_try as number,
    wrongAttempts: r.wrong as number,
  }));
}

/** The plan with this id, but only if it has been approved. */
export async function getApprovedPlan(planId: string): Promise<LessonPlanRow | null> {
  const plan = await getLessonPlan(planId);
  return plan && plan.status === "approved" ? plan : null;
}

/** True once the learner has answered this question correctly. */
export async function isSolved(questionId: string): Promise<boolean> {
  const { rows } = await db().query(
    `select 1 from attempts where question_id = $1 and correct limit 1`,
    [questionId],
  );
  return rows.length > 0;
}
