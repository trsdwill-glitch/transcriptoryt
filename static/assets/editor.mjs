// Transcript editing without the DOM: search, replace and undo over the model used by formats.mjs.
//
// A change is a list of patches { t, s, before, after }: transcript index, segment index and the
// segment text before and after. Undo applies the patches backwards.

const HISTORY_LIMIT = 100;

function pattern(query) {
  const value = String(query ?? "");
  if (!value.trim()) return null;
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
}

/** Segments whose text contains `query` (case-insensitive) and the total number of occurrences. */
export function findMatches(transcripts, query) {
  const regex = pattern(query);
  const segments = [];
  let count = 0;
  if (!regex) return { segments, count };
  transcripts.forEach((transcript, t) => {
    transcript.segments.forEach((segment, s) => {
      const found = String(segment.text).match(regex)?.length ?? 0;
      if (found) {
        segments.push({ t, s });
        count += found;
      }
    });
  });
  return { segments, count };
}

/** Patches that replace every occurrence of `query` with `replacement` (taken literally). */
export function replaceAll(transcripts, query, replacement) {
  const regex = pattern(query);
  const patches = [];
  let count = 0;
  if (!regex) return { patches, count };
  const literal = String(replacement ?? "");
  transcripts.forEach((transcript, t) => {
    transcript.segments.forEach((segment, s) => {
      const before = String(segment.text);
      const after = before.replace(regex, () => {
        count += 1;
        return literal;
      });
      if (after !== before) patches.push({ t, s, before, after });
    });
  });
  return { patches, count };
}

/** The patch for typing a new text into one segment, or null when nothing changed. */
export function editPatch(transcripts, t, s, after) {
  const before = String(transcripts[t]?.segments[s]?.text ?? "");
  return before === after ? null : { t, s, before, after: String(after) };
}

export function apply(transcripts, patches, undo = false) {
  const ordered = undo ? [...patches].reverse() : patches;
  for (const patch of ordered) {
    const segment = transcripts[patch.t]?.segments[patch.s];
    if (segment) segment.text = undo ? patch.before : patch.after;
  }
}

/** Applied changes, newest last; the oldest are dropped past the limit. */
export class History {
  constructor(limit = HISTORY_LIMIT) {
    this.limit = limit;
    this.changes = [];
  }

  get size() {
    return this.changes.length;
  }

  /** Apply and remember a change; empty changes are ignored. Returns whether it applied. */
  commit(transcripts, patches) {
    const list = patches.filter(Boolean);
    if (!list.length) return false;
    apply(transcripts, list);
    this.changes.push(list);
    if (this.changes.length > this.limit) this.changes.shift();
    return true;
  }

  /** Revert the last change and return its patches, or undefined when there is none. */
  undo(transcripts) {
    const last = this.changes.pop();
    if (last) apply(transcripts, last, true);
    return last;
  }
}
