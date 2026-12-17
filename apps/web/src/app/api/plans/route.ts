import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDocument, getLessonPlan } from "@lesson/db";

export const runtime = "nodejs";

/**
 * An approved plan and a summary of its document, read from Postgres.
 * The page uses this to resume a lesson when the chat thread is gone,
 * for example after the agent server restarts.
 */
export async function GET(req: NextRequest) {
  const planId = z.string().uuid().safeParse(req.nextUrl.searchParams.get("planId"));
  if (!planId.success) {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const plan = await getLessonPlan(planId.data);
  if (!plan || plan.status !== "approved") {
    return NextResponse.json({ ok: false, error: "No approved plan." }, { status: 404 });
  }
  const doc = await getDocument(plan.documentId);
  return NextResponse.json({
    ok: true,
    plan,
    document: doc
      ? { id: doc.id, filename: doc.filename, pageCount: doc.pageCount, charCount: doc.charCount }
      : null,
  });
}
