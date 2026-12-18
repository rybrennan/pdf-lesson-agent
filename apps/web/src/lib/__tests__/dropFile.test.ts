import { describe, expect, it } from "vitest";
import { isPdf, pickPdf } from "../dropFile";

const pdf = { name: "blood.pdf", type: "application/pdf" };

describe("pickPdf", () => {
  it("accepts one PDF", () => {
    expect(pickPdf([pdf])).toEqual({ ok: true, file: pdf });
  });

  it("accepts a PDF the browser gave no type for", () => {
    const untyped = { name: "Blood.PDF", type: "" };
    expect(pickPdf([untyped])).toEqual({ ok: true, file: untyped });
  });

  it("refuses an empty drop", () => {
    expect(pickPdf([])).toEqual({ ok: false, error: "Drop a PDF file to upload it." });
  });

  it("refuses more than one file", () => {
    expect(pickPdf([pdf, pdf])).toEqual({ ok: false, error: "Drop one PDF at a time." });
  });

  it("refuses a file that is not a PDF and names it", () => {
    const result = pickPdf([{ name: "notes.txt", type: "text/plain" }]);
    expect(result).toEqual({ ok: false, error: '"notes.txt" is not a PDF.' });
  });
});

describe("isPdf", () => {
  it("does not trust a pdf-looking word inside the name", () => {
    expect(isPdf({ name: "pdf-notes.docx", type: "" })).toBe(false);
  });
});
