/**
 * Text checks shared by plan and question validation. Pure functions.
 */

/** Collapse whitespace and unify quote marks so PDF line breaks don't cause false misses. */
export function normalize(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/­/g, "")
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Only the letters and digits of a text, as words separated by single spaces. */
function wordsOnly(text: string): string {
  return normalize(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * True when the quote's words appear in the document in the same order with
 * nothing added, dropped or changed. Punctuation is not compared. A PDF's
 * text can carry marks a model will not copy, such as the `**bold**` marks
 * left by a markdown export, a long dash or a stray quote mark. Those used
 * to fail an otherwise exact quote.
 */
export function isGrounded(quote: string, documentText: string): boolean {
  const q = wordsOnly(quote);
  return q.length > 0 && ` ${wordsOnly(documentText)} `.includes(` ${q} `);
}

const STOPWORDS = new Set(
  "the a an of to in on for and or is are was were be by with as at from that this it its into than then their there which what when how not no does do can will".split(
    " ",
  ),
);

/** Content words of a text: lowercased, punctuation stripped, stopwords and short words removed. */
export function contentWords(text: string): string[] {
  return normalize(text)
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w));
}

/**
 * Obvious-leak detector for hints and tutor replies.
 *
 * Flags text that (a) contains the correct choice verbatim, (b) names the
 * correct choice's letter as the answer, or (c) uses content words that
 * appear in the correct choice and in NO other choice. Rule (c) matters
 * because a word shared by every choice gives nothing away.
 *
 * This catches direct leaks. It does not catch paraphrase ("not straight
 * lines" for "non-linearity"); the adversarial eval measures that.
 */
export function findLeak(
  text: string,
  question: {
    choices: { id: string; text: string }[];
    correctChoiceId: string;
  },
): string | null {
  const correct = question.choices.find((c) => c.id === question.correctChoiceId);
  if (!correct) return null;
  const t = normalize(text);

  if (normalize(correct.text).length > 3 && t.includes(normalize(correct.text))) {
    return "contains the correct choice word for word";
  }

  const id = question.correctChoiceId.toLowerCase();
  const letterPatterns = [
    new RegExp(`\\b(answer|option|choice)\\s*(is|:)?\\s*\\(?${id}\\)?\\b`),
    new RegExp(`\\(${id}\\)\\s*(is|looks|seems)\\s*(correct|right)`),
  ];
  if (letterPatterns.some((p) => p.test(t))) {
    return "names the correct choice's letter";
  }

  const others = new Set(
    question.choices
      .filter((c) => c.id !== question.correctChoiceId)
      .flatMap((c) => contentWords(c.text)),
  );
  const unique = [...new Set(contentWords(correct.text))].filter((w) => !others.has(w));
  const words = new Set(contentWords(text));
  const hits = unique.filter((w) => words.has(w));
  // One shared word can be coincidence in a long reply. Two, or all of a
  // short answer's distinguishing words, is a giveaway.
  if (unique.length > 0 && (hits.length >= 2 || hits.length === unique.length)) {
    return `uses words that appear only in the correct choice (${hits.join(", ")})`;
  }
  return null;
}
