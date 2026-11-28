// Output formats rendered in the browser from the transcript model, for both modes.
//
// TXT, MD, SRT and VTT match app/formats.py byte for byte with the default options (the shared
// fixtures in tests/fixtures/formats are checked by pytest and node --test). Indexing works on
// code points and rounding follows Python's round() so both renderers cut at the same places.
//
// Model: { title, source, language, duration_s, segments: [{ start, end, text }] }

export const FORMATS = ["txt", "md", "docx", "pdf", "srt", "vtt", "csv", "json"];
export const COMBINABLE = ["txt", "md", "docx", "pdf", "csv", "json"];
export const SUBTITLES = ["srt", "vtt"];
export const MIME = {
  txt: "text/plain;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  srt: "application/x-subrip;charset=utf-8",
  vtt: "text/vtt;charset=utf-8",
  csv: "text/csv;charset=utf-8",
  json: "application/json;charset=utf-8",
  zip: "application/zip",
};

const PARAGRAPH_SEGMENTS = 5;
const PARAGRAPH_PAUSE_S = 2.0;
export const SUBTITLE_DEFAULTS = Object.freeze({ lineChars: 42, maxLines: 2, maxSeconds: 7, shift: 0 });
const MIN_PIECE_CHARS = 15;
const DEGENERATE_CUE_S = 0.5;
const FILENAME_MAX = 80;
const FILENAME_MAX_BYTES = 200;

// ---------------------------------------------------------------- text helpers

// Python's str.split() whitespace, so text is collapsed exactly like the server does.
const PY_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const SPACE_RUN = new RegExp(`[${PY_SPACE}]+`, "u");
// With the u flag the surrogate range only matches lone surrogates, as in Python.
const ILLEGAL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff￾￿]/gu;
const NO_SPACE = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/u;
const encoder = new TextEncoder();

function words(text) {
  return String(text ?? "").split(SPACE_RUN).filter(Boolean);
}

/** One line of text: whitespace collapsed; control characters and lone surrogates removed. */
export function clean(text) {
  return words(words(text).join(" ").replace(ILLEGAL, "")).join(" ");
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/** Python's round(): halves go to the even neighbour. */
function pyRound(value) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

const chars = (text) => Array.from(text);
const length = (text) => chars(text).length;

function strip(text, set) {
  let start = 0;
  while (start < text.length && set.includes(text[start])) start += 1;
  return rstrip(text.slice(start), set);
}

function rstrip(text, set) {
  let end = text.length;
  while (end > 0 && set.includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

function title(t) {
  return clean(t.title) || "Transcript";
}

function join(a, b) {
  const last = chars(a).at(-1);
  return NO_SPACE.test(last) || NO_SPACE.test(chars(b)[0]) ? a + b : `${a} ${b}`;
}

/** Clean segments: blank ones dropped, times non-negative and never ending before they start. */
export function segments(t) {
  const out = [];
  for (const segment of t.segments ?? []) {
    const text = clean(segment.text);
    if (!text) continue;
    const start = finite(segment.start);
    out.push({ start, end: Math.max(finite(segment.end), start), text });
  }
  return out;
}

function stamp(seconds, hours) {
  const total = Math.floor(finite(seconds));
  const pad = (value) => String(value).padStart(2, "0");
  if (hours) return `${Math.floor(total / 3600)}:${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function clock(seconds) {
  const total = pyRound(finite(seconds));
  return stamp(total, total >= 3600);
}

function paragraphs(segs) {
  const out = [];
  let current = "";
  let count = 0;
  let prevEnd = 0;
  for (const seg of segs) {
    if (current && (count >= PARAGRAPH_SEGMENTS || seg.start - prevEnd > PARAGRAPH_PAUSE_S)) {
      out.push(current);
      current = "";
      count = 0;
    }
    current = current ? join(current, seg.text) : seg.text;
    count += 1;
    prevEnd = seg.end;
  }
  if (current) out.push(current);
  return out;
}

/** Blocks of text with their "mm:ss" mark: one per segment, or one per `interval` seconds. */
function blocks(t, timestamps, interval = 0) {
  const segs = segments(t);
  if (!timestamps) return paragraphs(segs).map((text) => ({ mark: "", text }));
  const hours = Math.max(finite(t.duration_s), ...segs.map((s) => s.start)) >= 3600;
  if (!(interval > 0)) return segs.map((s) => ({ mark: stamp(s.start, hours), text: s.text }));
  const out = [];
  for (const seg of segs) {
    const slot = Math.floor(seg.start / interval) * interval;
    const previous = out.at(-1);
    if (previous && previous.slot === slot) previous.text = join(previous.text, seg.text);
    else out.push({ slot, mark: stamp(slot, hours), text: seg.text });
  }
  return out.map(({ mark, text }) => ({ mark, text }));
}

const MD_SPECIAL = /([\\`*_[\]<>~])/g;

function mdEscape(text, blockStart = false) {
  let out = text.replace(MD_SPECIAL, "\\$1");
  if (blockStart) {
    if (/^(#{1,6}|[+-])(\s|$)/u.test(out)) out = `\\${out}`;
    else out = out.replace(/^(\p{Nd}+)([.)])(\s)/u, "$1\\$2$3");
  }
  return out;
}

function meta(t, md) {
  const parts = [];
  let source = clean(t.source);
  if (source) {
    if (md && /^https?:\/\/[^\s<>]+$/u.test(source)) source = `<${source}>`;
    else if (md) source = mdEscape(source);
    parts.push(`Source: ${source}`);
  }
  parts.push(`Duration: ${clock(t.duration_s)}`);
  const language = clean(t.language).toLowerCase();
  parts.push(`Language: ${language && language !== "und" ? language : "unknown"}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------- TXT / MD

function txtBody(t, timestamps, interval) {
  const list = blocks(t, timestamps, interval);
  if (timestamps) return list.map((b) => `[${b.mark}] ${b.text}`).join("\n");
  return list.map((b) => b.text).join("\n\n");
}

function txt(ts, timestamps, interval) {
  if (ts.length === 1) {
    const body = txtBody(ts[0], timestamps, interval);
    return body ? `${body}\n` : "";
  }
  const sections = ts.map((t) => {
    const heading = title(t);
    const section = `${heading}\n${"=".repeat(Math.min(length(heading), 72))}\n\n${txtBody(t, timestamps, interval)}`;
    return section.replace(/\n+$/, "");
  });
  return `${sections.join("\n\n\n")}\n`;
}

function mdSection(t, timestamps, interval) {
  const head = `# ${mdEscape(title(t))}\n\n${meta(t, true)}`;
  const list = blocks(t, timestamps, interval);
  const body = timestamps
    ? list.map((b) => `**[${b.mark}]** ${mdEscape(b.text)}`).join("\n\n")
    : list.map((b) => mdEscape(b.text, true)).join("\n\n");
  return body ? `${head}\n\n${body}` : head;
}

function md(ts, timestamps, interval) {
  return `${ts.map((t) => mdSection(t, timestamps, interval)).join("\n\n---\n\n")}\n`;
}

// ---------------------------------------------------------------- CSV / JSON

function csvTime(seconds) {
  return hms(seconds, ".");
}

function csvField(value) {
  let text = String(value);
  // A leading = + - @ (or tab/CR) would run as a formula in a spreadsheet.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csv(ts) {
  const many = ts.length > 1;
  const rows = [many ? ["file", "start", "end", "text"] : ["start", "end", "text"]];
  for (const t of ts) {
    for (const s of segments(t)) {
      const row = [csvTime(s.start), csvTime(s.end), s.text];
      rows.push(many ? [title(t), ...row] : row);
    }
  }
  // The BOM makes spreadsheet programs read the file as UTF-8.
  return `﻿${rows.map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;
}

function jsonDocument(ts) {
  const round = (value) => Math.round(finite(value) * 1000) / 1000;
  return `${JSON.stringify({
    version: 1,
    transcripts: ts.map((t) => ({
      title: title(t), source: clean(t.source), language: clean(t.language).toLowerCase() || "und",
      duration_s: round(t.duration_s),
      segments: segments(t).map((s) => ({ start: round(s.start), end: round(s.end), text: s.text })),
    })),
  }, null, 2)}\n`;
}

// ---------------------------------------------------------------- SRT / VTT

const BREAK_BONUS = {
  ".": 6, "?": 6, "!": 6, "…": 6, "。": 6, "！": 6, "？": 6,
  ",": 3, ";": 3, ":": 3, "，": 3, "、": 3, "；": 3, "：": 3,
};
const CJK_BREAKS = "。！？…，、；：";

/** Index near `target` where `text` (code points) is best cut: at a space or after CJK punctuation. */
function cutNear(text, target) {
  const last = text.length - 1;
  target = Math.min(Math.max(target, 1), last);
  const window = Math.max(10, Math.floor(text.length / 4));
  let best = target;
  let bestScore = Infinity;
  for (let i = Math.max(1, target - window); i <= Math.min(last, target + window); i += 1) {
    if (text[i] === " " || CJK_BREAKS.includes(text[i - 1])) {
      const score = Math.abs(i - target) - (BREAK_BONUS[text[i - 1]] ?? 0);
      if (score < bestScore) {
        best = i;
        bestScore = score;
      }
    }
  }
  return best;
}

const trimEnd = (text) => text.join("").replace(/[ ]+$/u, "");
const trimStart = (text) => text.join("").replace(/^[ ]+/u, "");

/** Split text into n balanced pieces. */
function split(text, n) {
  const list = chars(text);
  if (n <= 1 || list.length < 2) return [text];
  const left = Math.floor(n / 2);
  const i = cutNear(list, pyRound(list.length * left / n));
  return [...split(trimEnd(list.slice(0, i)), left), ...split(trimStart(list.slice(i)), n - left)];
}

/** At most `maxLines` balanced lines of about `lineChars` characters. */
function wrap(text, lineChars, maxLines) {
  const list = chars(text);
  if (maxLines < 2 || list.length <= lineChars) return [text];
  const i = cutNear(list, Math.floor(list.length / 2));
  return [trimEnd(list.slice(0, i)), trimStart(list.slice(i))];
}

function subtitleOptions(options = {}) {
  const pick = (value, fallback, min, max) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  };
  const lineChars = Math.round(pick(options.lineChars, SUBTITLE_DEFAULTS.lineChars, 16, 80));
  const maxLines = options.maxLines === 1 ? 1 : 2;
  return {
    lineChars, maxLines, cueChars: lineChars * maxLines,
    maxSeconds: pick(options.maxSeconds, SUBTITLE_DEFAULTS.maxSeconds, 1, 30),
    shift: pick(options.shift, 0, -86400, 86400),
  };
}

/** Subtitle cues: long segments are split, time shared in proportion to text length. */
export function cues(t, options) {
  const o = subtitleOptions(options);
  const out = [];
  for (const seg of segments(t)) {
    const text = seg.text.replaceAll("-->", "→");
    const count = length(text);
    const end = seg.end > seg.start ? seg.end : seg.start + DEGENERATE_CUE_S;
    const duration = end - seg.start;
    const byChars = Math.ceil(count / o.cueChars);
    const byTime = Math.ceil(duration / o.maxSeconds - 1e-6);
    const pieces = split(text, Math.max(byChars, Math.min(byTime, Math.floor(count / MIN_PIECE_CHARS)))).filter(Boolean);
    const total = pieces.reduce((sum, piece) => sum + length(piece), 0);
    let done = 0;
    for (const piece of pieces) {
      const a = seg.start + duration * done / total;
      done += length(piece);
      const b = seg.start + duration * done / total;
      out.push({ start: a, end: b, lines: wrap(piece, o.lineChars, o.maxLines) });
    }
  }
  if (!o.shift) return out;
  // Shifted cues that would start before zero are dropped or trimmed.
  return out.map((c) => ({ ...c, start: c.start + o.shift, end: c.end + o.shift }))
    .filter((c) => c.end > 0).map((c) => ({ ...c, start: Math.max(0, c.start) }));
}

function hms(seconds, separator) {
  const total = pyRound(finite(seconds) * 1000);
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor(total % 3600000 / 60000);
  const secs = Math.floor(total % 60000 / 1000);
  const millis = total % 1000;
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}${separator}${pad(millis, 3)}`;
}

function srt(t, options) {
  const list = cues(t, options).map((c, index) =>
    `${index + 1}\n${hms(c.start, ",")} --> ${hms(c.end, ",")}\n${c.lines.join("\n")}`);
  return list.length ? `${list.join("\n\n")}\n` : "";
}

const markup = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function vtt(t, options) {
  const list = cues(t, options).map((c) =>
    `${hms(c.start, ".")} --> ${hms(c.end, ".")}\n${c.lines.map(markup).join("\n")}`);
  return list.length ? `WEBVTT\n\n${list.join("\n\n")}\n` : "WEBVTT\n";
}

/** Reading speed warnings: cues above `limit` characters per second (1-based numbers). */
export function fastCues(t, options, limit = 17) {
  return cues(t, options).map((c, index) => {
    const seconds = c.end - c.start;
    const cps = seconds > 0 ? c.lines.reduce((sum, line) => sum + length(line), 0) / seconds : Infinity;
    return { number: index + 1, start: c.start, cps };
  }).filter((c) => c.cps > limit);
}

// ---------------------------------------------------------------- ZIP and DOCX

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit += 1) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  return c >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const bytes = (value) => (typeof value === "string" ? encoder.encode(value) : value);

/** An uncompressed ZIP archive: [{ name, data }] where data is a string or bytes. */
export function packZip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = bytes(file.data);
    const header = new Uint8Array(30);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true); // UTF-8 names
    view.setUint16(12, 0x21, true);
    view.setUint32(14, crc32(data), true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, name.length, true);
    local.push(header, name, data);
    const entry = new Uint8Array(46);
    const entryView = new DataView(entry.buffer);
    entryView.setUint32(0, 0x02014b50, true);
    entryView.setUint16(4, 20, true);
    entry.set(header.subarray(4, 30), 6);
    entryView.setUint32(42, offset, true);
    central.push(entry, name);
    directorySize += entry.length + name.length;
    offset += header.length + name.length + data.length;
  }
  const trailer = new Uint8Array(22);
  const end = new DataView(trailer.buffer);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  const zip = new Uint8Array(offset + directorySize + trailer.length);
  let position = 0;
  for (const part of [...local, ...central, trailer]) {
    zip.set(part, position);
    position += part.length;
  }
  return zip;
}

const xml = (text) => markup(text).replaceAll('"', "&quot;");

function run({ text, bold, italic, size, color }) {
  const props = [
    bold ? "<w:b/>" : "", italic ? "<w:i/>" : "",
    color ? `<w:color w:val="${color}"/>` : "", size ? `<w:sz w:val="${size * 2}"/>` : "",
  ].join("");
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
}

/** A minimal Word document: paragraphs of runs, with optional spacing and page breaks. */
export function makeDocument(paragraphs, docTitle = "Transcript") {
  const body = paragraphs.map((paragraph) => {
    const list = Array.isArray(paragraph) ? { runs: paragraph } : typeof paragraph === "string" ? { runs: [{ text: paragraph }] } : paragraph;
    const props = [
      list.pageBreak ? "<w:pageBreakBefore/>" : "",
      list.after !== undefined ? `<w:spacing w:after="${list.after * 20}"/>` : "",
    ].join("");
    return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${list.runs.map(run).join("")}</w:p>`;
  }).join("");
  const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  return packZip([
    { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: "docProps/core.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(docTitle.slice(0, 255))}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
    { name: "word/document.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${w}"><w:body>${body}</w:body></w:document>` },
  ]);
}

function docxParagraphs(ts, timestamps, interval) {
  const out = [];
  ts.forEach((t, index) => {
    out.push({ pageBreak: index > 0, after: 6, runs: [{ text: title(t), bold: true, size: 16 }] });
    out.push({ runs: [{ text: meta(t, false), italic: true, size: 9, color: "595959" }] });
    for (const block of blocks(t, timestamps, interval)) {
      out.push(block.mark
        ? { after: 4, runs: [{ text: `[${block.mark}]`, bold: true }, { text: ` ${block.text}` }] }
        : { after: 8, runs: [{ text: block.text }] });
    }
  });
  return out;
}

function docx(ts, timestamps, interval, docTitle) {
  return makeDocument(docxParagraphs(ts, timestamps, interval), docTitle);
}

// ---------------------------------------------------------------- PDF

// A real PDF without libraries: the standard Helvetica fonts every reader has, WinAnsi encoded.
// That covers Latin-script languages; other scripts throw code "pdfUnsupported" so the caller
// can fall back to the browser's print view.

// Helvetica advance widths (1/1000 em) from its AFM, indexed by WinAnsi code.
const HELVETICA = (() => {
  const widths = new Array(256).fill(556);
  const ascii = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  ascii.forEach((width, index) => { widths[32 + index] = width; });
  const high = { 0x80: 556, 0x82: 222, 0x83: 556, 0x84: 333, 0x85: 1000, 0x86: 556, 0x87: 556, 0x88: 333,
    0x89: 1000, 0x8a: 667, 0x8b: 333, 0x8c: 1000, 0x8e: 611, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333,
    0x95: 350, 0x96: 556, 0x97: 1000, 0x98: 333, 0x99: 1000, 0x9a: 500, 0x9b: 333, 0x9c: 944, 0x9e: 500, 0x9f: 667 };
  for (const [code, width] of Object.entries(high)) widths[code] = width;
  const latin1 = [278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
  latin1.forEach((width, index) => { widths[0xa0 + index] = width; });
  return widths;
})();
const WIN_ANSI = new Map(Object.entries({
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89,
  "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95,
  "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
  "‐": 0x2d, "‑": 0x2d, "‒": 0x2d, "−": 0x2d,
}));

/** Text as WinAnsi codes. Unsupported letters throw; other unsupported symbols (emoji) are dropped. */
function winAnsi(text) {
  const codes = [];
  for (const char of String(text).normalize("NFC")) {
    const code = char.codePointAt(0);
    if (char === "→") codes.push(0x2d, 0x3e);
    else if (WIN_ANSI.has(char)) codes.push(WIN_ANSI.get(char));
    else if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff)) codes.push(code);
    else if (/\p{L}/u.test(char)) {
      const error = new Error("This text needs a font the PDF writer does not have.");
      error.code = "pdfUnsupported";
      throw error;
    }
  }
  return codes;
}

const PAGE = { width: 595.28, height: 841.89, margin: 56.69, top: 62, bottom: 62 };
const STYLE = {
  title: { font: "F2", size: 16, leading: 20, gray: 0 },
  meta: { font: "F3", size: 9, leading: 12, gray: 0.35 },
  body: { font: "F1", size: 11, leading: 15.5, gray: 0 },
  mark: { font: "F2", size: 9.5, gray: 0.27 },
};

function measure(codes, style) {
  // Bold glyphs run slightly wider than the regular widths used here.
  const factor = style.font === "F2" ? 1.06 : 1;
  return codes.reduce((sum, code) => sum + HELVETICA[code], 0) * style.size / 1000 * factor;
}

/** Greedy word wrap; `firstIndent` leaves room for a timestamp on the first line. */
function wrapCodes(codes, style, width, firstIndent = 0) {
  const words = [];
  let current = [];
  for (const code of codes) {
    if (code === 0x20) {
      if (current.length) words.push(current);
      current = [];
    } else current.push(code);
  }
  if (current.length) words.push(current);
  const space = measure([0x20], style);
  const lines = [];
  let line = [];
  let lineWidth = 0;
  const limit = () => width - (lines.length ? 0 : firstIndent);
  for (let word of words) {
    let wordWidth = measure(word, style);
    if (line.length && lineWidth + space + wordWidth > limit()) {
      lines.push(line);
      line = [];
      lineWidth = 0;
    }
    // A word longer than a whole line is cut by characters.
    while (wordWidth > limit() && word.length > 1) {
      let cut = word.length - 1;
      while (cut > 1 && measure(word.slice(0, cut), style) > limit() - (line.length ? lineWidth + space : 0)) cut -= 1;
      lines.push(line.length ? [...line, 0x20, ...word.slice(0, cut)] : word.slice(0, cut));
      line = [];
      lineWidth = 0;
      word = word.slice(cut);
      wordWidth = measure(word, style);
    }
    line = line.length ? [...line, 0x20, ...word] : word;
    lineWidth = measure(line, style);
  }
  if (line.length || !lines.length) lines.push(line);
  return lines;
}

function pdfString(codes) {
  let out = "(";
  for (const code of codes) {
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code < 0x20 || code > 0x7e) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(code);
  }
  return `${out})`;
}

function pdfTextString(text) {
  // Document info strings: UTF-16BE with a byte order mark, written as hex.
  let hex = "FEFF";
  for (let i = 0; i < text.length; i += 1) hex += text.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

const fixed = (value) => (Math.round(value * 100) / 100).toString();

/** Lay out the transcripts on A4 pages and write the PDF bytes. */
function pdf(ts, timestamps, interval, docTitle) {
  const width = PAGE.width - 2 * PAGE.margin;
  const pages = [];
  let ops = null;
  let y = 0;
  const newPage = () => {
    ops = [];
    pages.push(ops);
    y = PAGE.height - PAGE.top;
  };
  const room = (height) => {
    if (y - height < PAGE.bottom) newPage();
  };
  const text = (codes, style, x) => {
    ops.push(`BT /${style.font} ${style.size} Tf ${style.gray} g ${fixed(x)} ${fixed(y)} Td ${pdfString(codes)} Tj ET`);
  };
  ts.forEach((t) => {
    newPage();
    for (const line of wrapCodes(winAnsi(title(t)), STYLE.title, width)) {
      room(STYLE.title.leading);
      y -= STYLE.title.size;
      text(line, STYLE.title, PAGE.margin);
      y -= STYLE.title.leading - STYLE.title.size;
    }
    y -= 2;
    for (const line of wrapCodes(winAnsi(meta(t, false)), STYLE.meta, width)) {
      room(STYLE.meta.leading);
      y -= STYLE.meta.leading;
      text(line, STYLE.meta, PAGE.margin);
    }
    y -= 12;
    for (const block of blocks(t, timestamps, interval)) {
      const mark = block.mark ? winAnsi(`[${block.mark}]`) : [];
      const indent = mark.length ? measure(mark, STYLE.mark) + measure([0x20], STYLE.body) : 0;
      const lines = wrapCodes(winAnsi(block.text), STYLE.body, width, indent);
      lines.forEach((line, index) => {
        room(STYLE.body.leading);
        y -= STYLE.body.leading;
        if (index === 0 && mark.length) text(mark, STYLE.mark, PAGE.margin);
        text(line, STYLE.body, PAGE.margin + (index === 0 ? indent : 0));
      });
      y -= block.mark ? 3 : 7;
    }
  });
  const total = pages.length;
  pages.forEach((page, index) => {
    const label = winAnsi(`${index + 1} / ${total}`);
    const style = { font: "F1", size: 8.5, gray: 0.45 };
    page.push(`BT /F1 8.5 Tf 0.45 g ${fixed((PAGE.width - measure(label, style)) / 2)} 30 Td ${pdfString(label)} Tj ET`);
  });

  const objects = [];
  const add = (body) => {
    objects.push(body);
    return objects.length; // the object number
  };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // the page tree, filled in once the page numbers are known
  const fonts = ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique"]
    .map((name) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`));
  const info = add(`<< /Title ${pdfTextString(docTitle)} /Producer (transcriptoryt) >>`);
  const kids = pages.map((page) => {
    const stream = page.join("\n");
    const contents = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] `
      + `/Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >> >> /Contents ${contents} 0 R >>`);
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  // Every byte is ASCII, so string offsets are byte offsets.
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const offset = out.length;
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return encoder.encode(out);
}

// ---------------------------------------------------------------- file names

const RESERVED = new Set(["con", "prn", "aux", "nul",
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`)]);

/** A file name that is safe on Windows, macOS and Linux (same rules as app/formats.py). */
export function safeFilename(name, ext) {
  ext = String(ext).toLowerCase().replace(/[^a-z0-9]/g, "") || "txt";
  let value = words(String(name ?? "").normalize("NFC")).join(" ");
  value = value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "");
  value = value.replaceAll("/", "-").replaceAll("\\", "-").replace(/[<>:"|?*]/g, "");
  let stem = strip(words(value).join(" "), " .-");
  if (RESERVED.has(stem.split(".")[0].toLowerCase())) stem = `_${stem}`;
  stem = rstrip(chars(stem).slice(0, FILENAME_MAX - ext.length - 1).join(""), " .-");
  while (encoder.encode(stem).length > FILENAME_MAX_BYTES) stem = rstrip(chars(stem).slice(0, -1).join(""), " .-");
  return `${stem || "transcript"}.${ext}`;
}

function uniqueNames(names) {
  const seen = new Set();
  return names.map((name) => {
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot === -1 ? ["", name] : [name.slice(0, dot), name.slice(dot)];
    let candidate = name;
    for (let n = 2; seen.has(candidate.toLowerCase()); n += 1) candidate = `${stem} (${n})${ext}`;
    seen.add(candidate.toLowerCase());
    return candidate;
  });
}

// ---------------------------------------------------------------- browser Whisper output

/**
 * On-device Whisper output as the model. Missing ends come from the next start or the duration;
 * without any start the text becomes one untimed segment (no subtitles or timestamps then).
 */
export function whisperTranscript({ source = "", duration, language = "und", text = "", segments: raw = [] }) {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const list = raw.filter((segment) => String(segment.text ?? "").trim());
  const timed = list.some((segment) => Number.isFinite(segment.start));
  const out = [];
  if (timed) {
    let previousEnd = 0;
    list.forEach((segment, index) => {
      const start = Number.isFinite(segment.start) ? segment.start : previousEnd;
      if (total && start >= total) return;
      const next = list.slice(index + 1).find((item) => Number.isFinite(item.start) && item.start > start)?.start;
      let end = Number.isFinite(segment.end) && segment.end > start ? segment.end : next ?? (total > start ? total : start + DEGENERATE_CUE_S);
      if (total) end = Math.min(end, total);
      out.push({ start, end, text: segment.text });
      previousEnd = end;
    });
  } else {
    out.push({ start: 0, end: total, text: String(text).trim() || list.map((segment) => segment.text).join(" ") });
  }
  // Browser file names carry no folders; a link's audio is named "<video title>.mp3".
  return {
    transcript: { title: String(source).replace(/\.[^.]+$/, "") || "audio", source, language, duration_s: total, segments: out },
    untimed: !timed,
  };
}

// ---------------------------------------------------------------- reading SRT / VTT

export const SUBTITLE_MAX_BYTES = 5 * 1024 * 1024;
const CUE_TIME = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})/;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lrm: "", rlm: "" };

function cueSeconds(value) {
  const [clock, fraction] = value.split(/[.,]/);
  const parts = clock.split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [hours, minutes, seconds] = parts;
  return hours * 3600 + minutes * 60 + seconds + Number(`0.${fraction.padEnd(3, "0")}`);
}

function cueText(lines) {
  return lines.join(" ")
    .replace(/\{\\[^}]*\}/g, "") // ASS overrides such as {\an8}
    .replace(/<[^>]*>/g, "") // <i>, <font …>, <v Speaker>, <00:00:01.000>
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
      if (name[0] === "#") {
        const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      }
      return ENTITIES[name.toLowerCase()] ?? match;
    });
}

/**
 * An SRT or WebVTT file as the transcript model: one segment per cue, markup removed.
 * Throws an Error with code "noCues" when the text has no usable cue.
 */
export function parseSubtitles(content, name = "subtitles") {
  const blocks = String(content).replace(/^﻿/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/);
  const segments = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((line, index, all) => line.trim() || index < all.length - 1);
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0]?.trim() ?? "")) continue;
    const at = lines.findIndex((line) => CUE_TIME.test(line));
    if (at === -1) continue;
    const [, from, to] = CUE_TIME.exec(lines[at]);
    const text = clean(cueText(lines.slice(at + 1)));
    const start = cueSeconds(from);
    const end = cueSeconds(to);
    if (text && Number.isFinite(start)) segments.push({ start, end: Math.max(end, start), text });
  }
  if (!segments.length) {
    const error = new Error("No subtitle cues were found.");
    error.code = "noCues";
    throw error;
  }
  segments.sort((a, b) => a.start - b.start);
  const title = String(name).replace(/\.[^.]+$/, "") || "subtitles";
  return { title, source: String(name), language: "und", duration_s: Math.max(...segments.map((s) => s.end)), segments };
}

// ---------------------------------------------------------------- public API

function renderOne(ts, format, options, docTitle) {
  const { timestamps = true, interval = 0, subtitles } = options;
  switch (format) {
    case "txt": return txt(ts, timestamps, interval);
    case "md": return md(ts, timestamps, interval);
    case "docx": return docx(ts, timestamps, interval, docTitle);
    case "pdf": return pdf(ts, timestamps, interval, docTitle);
    case "csv": return csv(ts);
    case "json": return jsonDocument(ts);
    case "srt": return srt(ts[0], subtitles);
    case "vtt": return vtt(ts[0], subtitles);
    default: throw new Error("Unsupported format.");
  }
}

/** One transcript in one format: { filename, mime, data } (data is a string or bytes). */
export function render(t, format, options = {}) {
  return { filename: safeFilename(t.title, format), mime: MIME[format], data: renderOne([t], format, options, title(t)) };
}

/** Several transcripts in one file (combinable formats only). */
export function renderCombined(ts, format, options = {}) {
  if (!COMBINABLE.includes(format)) throw new Error("This format cannot be combined into a single file.");
  if (!ts.length) throw new Error("There are no transcripts to combine.");
  return { filename: `transcripts.${format}`, mime: MIME[format], data: renderOne(ts, format, options, "Transcripts") };
}

/** One file per transcript inside transcripts.zip. */
export function renderZip(ts, format, options = {}) {
  const files = ts.map((t) => render(t, format, options));
  const names = uniqueNames(files.map((f) => f.filename));
  return { filename: "transcripts.zip", mime: MIME.zip, data: packZip(files.map((f, i) => ({ name: names[i], data: f.data }))) };
}

/** The download for a result: one file, a combined file or a ZIP, like the server. */
export function exportResult(ts, format, options = {}) {
  if (!FORMATS.includes(format)) throw new Error("Unsupported format.");
  if (ts.length === 1) return render(ts[0], format, options);
  if (options.combine && COMBINABLE.includes(format)) return renderCombined(ts, format, options);
  return renderZip(ts, format, options);
}

// ---------------------------------------------------------------- print view (PDF)

/** A standalone HTML document for "Save as PDF" from the browser's print dialog. */
export function printDocument(ts, options = {}) {
  const { timestamps = true, interval = 0, lang = "es" } = options;
  const sections = ts.map((t, index) => {
    const list = blocks(t, timestamps, interval).map((b) =>
      `<p>${b.mark ? `<b>[${markup(b.mark)}]</b> ` : ""}${markup(b.text)}</p>`).join("");
    return `<section${index ? ' class="next"' : ""}><h1>${markup(title(t))}</h1><p class="meta">${markup(meta(t, false))}</p>${list}</section>`;
  }).join("");
  const docTitle = ts.length === 1 ? title(ts[0]) : "Transcripts";
  return `<!doctype html><html lang="${markup(lang)}"><head><meta charset="utf-8"><title>${markup(docTitle)}</title><style>
@page { margin: 18mm 16mm; }
body { font: 11.5pt/1.5 Georgia, "Times New Roman", serif; color: #111; margin: 0; }
h1 { font: 700 17pt/1.25 system-ui, sans-serif; margin: 0 0 4pt; }
.meta { font: italic 9pt/1.4 system-ui, sans-serif; color: #595959; margin: 0 0 12pt; }
p { margin: 0 0 6pt; orphans: 2; widows: 2; }
b { font-family: system-ui, sans-serif; font-size: 9.5pt; color: #444; }
.next { break-before: page; }
</style></head><body>${sections}</body></html>`;
}
