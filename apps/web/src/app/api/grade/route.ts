import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { grade } from "@/lib/questions";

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
