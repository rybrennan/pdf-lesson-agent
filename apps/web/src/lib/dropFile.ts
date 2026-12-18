/**
 * Choosing the one PDF out of whatever was dropped on the page. The file
 * picker filters by type on its own. A drop does not, so this does it. The
 * upload route still checks the real bytes.
 */
type Named = { name: string; type: string };

export type DropResult<T> = { ok: true; file: T } | { ok: false; error: string };

export function isPdf(file: Named): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

export function pickPdf<T extends Named>(files: ArrayLike<T>): DropResult<T> {
  if (files.length === 0) return { ok: false, error: "Drop a PDF file to upload it." };
  if (files.length > 1) return { ok: false, error: "Drop one PDF at a time." };
  const file = files[0];
  if (!isPdf(file)) return { ok: false, error: `"${file.name}" is not a PDF.` };
  return { ok: true, file };
}
