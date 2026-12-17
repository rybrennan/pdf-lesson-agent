import "server-only";
import { extractText, getDocumentProxy } from "unpdf";

export const MAX_PDF_BYTES = 15 * 1024 * 1024;
/** Below this many characters we assume a scanned PDF with no text layer. */
export const MIN_TEXT_CHARS = 200;

export type ExtractedPdf = { pageCount: number; content: string };

/** Pull the text layer out of a PDF. Pages are joined with a form feed. */
export async function extractPdf(bytes: Uint8Array): Promise<ExtractedPdf> {
  const pdf = await getDocumentProxy(bytes);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const pages = (Array.isArray(text) ? text : [text]).map((p) => p.trim());
  return { pageCount: totalPages, content: pages.join("\n\f\n").trim() };
}
