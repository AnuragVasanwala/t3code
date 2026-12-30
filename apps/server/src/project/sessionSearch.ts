const SNIPPET_LENGTH = 240;
/** A title names the session, so a word there says more than one in the conversation. */
const TITLE_WEIGHT = 3;

/** Whether a session runs on the provider `wanted` names; people still say Gemini for Antigravity. */
export function isProvider(wanted: string | undefined, names: ReadonlyArray<string>): boolean {
  if (wanted === undefined) return true;
  const name = wanted.toLowerCase().replace(/[^a-z0-9]/g, "");
  const known = names.map((candidate) => candidate.toLowerCase().replace(/[^a-z0-9]/g, ""));
  if (known.includes("antigravity")) known.push("gemini");
  return known.some((candidate) => candidate.includes(name) || name.includes(candidate));
}

/** Words of a sentence that nearly every conversation holds, and words for a conversation itself. */
const FILLER_WORDS = new Set(
  "about again all also and any are ask asked been but can chat conversation could did does done for from had has have here how into its just last made make more need not nothing one our out please session sessions should some that the their them then there these they thing this thread threads was were what when where which who will with work worked would you your".split(
    " ",
  ),
);

/** The words of a query that can tell sessions apart, lowercased, once each. */
export function searchTerms(query: string): ReadonlyArray<string> {
  const words = query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_.#/-]*/gu) ?? [];
  const terms = [...new Set(words.map((word) => word.replace(/[.\-/]+$/, "")))];
  const telling = terms.filter((term) => term.length > 2 && !FILLER_WORDS.has(term));
  return telling.length > 0 ? telling : terms;
}

function snippetAround(text: string, terms: ReadonlyArray<string>): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET_LENGTH) return flat;
  const lower = flat.toLowerCase();
  const first = Math.min(
    ...terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0),
    flat.length,
  );
  const start = first === flat.length ? 0 : Math.max(0, first - 60);
  const cut = flat.slice(start, start + SNIPPET_LENGTH).trim();
  return `${start > 0 ? "…" : ""}${cut}${start + SNIPPET_LENGTH < flat.length ? "…" : ""}`;
}

/**
 * Scores a session by the words of the query it holds, or null when it holds fewer than half. A
 * session where one message holds several of them ranks above one where they are spread out.
 */
export function matchSession(input: {
  readonly terms: ReadonlyArray<string>;
  readonly title: string | null;
  readonly texts: ReadonlyArray<string>;
}): { readonly score: number; readonly snippet: string | null } | null {
  const { terms, texts } = input;
  const latest = texts.findLast((text) => text.trim() !== "");
  const latestSnippet = latest === undefined ? null : snippetAround(latest, []);
  if (terms.length === 0) return { score: 0, snippet: latestSnippet };

  const title = input.title?.toLowerCase() ?? "";
  const inTitle = terms.filter((term) => title.includes(term));
  const inTexts = new Set<string>();
  let best: { readonly text: string; readonly count: number } | null = null;
  // Newest last, and a later message with as many words replaces an earlier one.
  for (const text of texts) {
    const lower = text.toLowerCase();
    const held = terms.filter((term) => lower.includes(term));
    for (const term of held) inTexts.add(term);
    if (held.length > 0 && held.length >= (best?.count ?? 0)) best = { text, count: held.length };
  }
  const matched = new Set([...inTitle, ...inTexts]);
  if (matched.size * 2 < terms.length || matched.size === 0) return null;
  return {
    score: matched.size * 10 + inTitle.length * TITLE_WEIGHT + (best?.count ?? 0),
    snippet: best === null ? latestSnippet : snippetAround(best.text, terms),
  };
}
