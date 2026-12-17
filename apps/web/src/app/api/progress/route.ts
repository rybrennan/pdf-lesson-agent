import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getResults } from "@lesson/db";

export const runtime = "nodejs";

/** Per-objective progress for a plan, counted from recorded answers. */
export async function GET(req: NextRequest) {
  const planId = z.string().uuid().safeParse(req.nextUrl.searchParams.get("planId"));
  if (!planId.success) {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const results = await getResults(planId.data);
  return NextResponse.json({
    ok: true,
    objectives: results.map((r) => ({
      objectiveId: r.objectiveId,
      questions: r.questions,
      solved: r.solved,
    })),
  });
}
