import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { grade, solvedState } from "@/lib/questions";

export const runtime = "nodejs";

const Body = z.object({
  questionId: z.string().uuid(),
  choiceId: z.string().min(1).max(8),
});

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const result = await grade(parsed.data.questionId, parsed.data.choiceId);
  return NextResponse.json(result, { status: result.ok ? 200 : 404 });
}

/**
 * State of a question the learner has already finished, so a widget
 * restored after a page reload shows it as done. Returns nothing about the
 * answer until the question has been answered correctly.
 */
export async function GET(req: NextRequest) {
  const id = z.string().uuid().safeParse(req.nextUrl.searchParams.get("questionId"));
  if (!id.success) {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  return NextResponse.json({ ok: true, ...(await solvedState(id.data)) });
}
