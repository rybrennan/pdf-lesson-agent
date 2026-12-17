import { NextRequest, NextResponse } from "next/server";
import { insertDocument } from "@lesson/db";
import { extractPdf, MAX_PDF_BYTES, MIN_TEXT_CHARS } from "@/lib/pdf";

export const runtime = "nodejs";

function fail(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

/** Accepts one PDF as multipart field "file", extracts its text and stores it. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return fail("Attach a PDF file.", 400);
  if (file.size === 0) return fail("That file is empty.", 400);
  if (file.size > MAX_PDF_BYTES) return fail("PDF is larger than 15 MB.", 413);

  const bytes = new Uint8Array(await file.arrayBuffer());
  // Trust the file's magic bytes, not its name or declared type.
  const header = new TextDecoder().decode(bytes.slice(0, 5));
  if (header !== "%PDF-") return fail("That file is not a PDF.", 415);

  let extracted;
  try {
    extracted = await extractPdf(bytes);
  } catch (err) {
    console.error("[documents] PDF extraction failed:", err);
    return fail("Could not read that PDF.", 422);
  }
  if (extracted.content.length < MIN_TEXT_CHARS) {
    return fail(
      "No readable text found. Scanned PDFs without a text layer are not supported.",
      422,
    );
  }

  const doc = await insertDocument({
    filename: file.name.slice(0, 200) || "document.pdf",
    pageCount: extracted.pageCount,
    content: extracted.content,
  });
  return NextResponse.json({ ok: true, document: doc });
}
