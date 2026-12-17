import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { grade } from "@/lib/questions";

const Body = z.object({
  questionId: z.string().min(1),
  choiceId: z.string().min(1),
  attempt: z.number().int().min(1).default(1),
});

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Bad request." },
      { status: 400 },
    );
  }
  const { questionId, choiceId, attempt } = parsed.data;
  const result = grade(questionId, choiceId, attempt);
  return NextResponse.json(result, { status: result.ok ? 200 : 404 });
}
