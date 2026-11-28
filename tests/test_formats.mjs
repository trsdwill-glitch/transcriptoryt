import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  cues, exportResult, fastCues, packZip, parseSubtitles, printDocument, render, renderCombined, safeFilename,
  whisperTranscript,
} from "../static/assets/formats.mjs";

const fixtures = new URL("./fixtures/formats/", import.meta.url);
const cases = JSON.parse(readFileSync(new URL("cases.json", fixtures), "utf8"));
const expected = JSON.parse(readFileSync(new URL("expected.json", fixtures), "utf8"));
const decoder = new TextDecoder();
const text = (data) => (typeof data === "string" ? data : decoder.decode(data));

// Read the stored (uncompressed) entries of a ZIP written by packZip.
function unzip(data) {
  const files = {};
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const name = decoder.decode(data.subarray(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength;
    files[name] = data.subarray(start, start + size);
    offset = start + size;
  }
  return files;
}

function docxParagraphs(data) {
  const xml = decoder.decode(unzip(data)["word/document.xml"]);
  const unescape = (value) => value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  return [...xml.matchAll(/<w:p>(.*?)<\/w:p>/g)].map(([, body]) =>
    [...body.matchAll(/<w:t[^>]*>(.*?)<\/w:t>/g)].map(([, value]) => unescape(value)).join(""));
}

function actual() {
  const out = {};
  for (const [name, t] of Object.entries(cases.transcripts)) {
    for (const timestamps of [true, false]) {
      const mode = timestamps ? "ts" : "plain";
      for (const format of ["txt", "md"]) out[`${name}.${format}.${mode}`] = text(render(t, format, { timestamps }).data);
      out[`${name}.docx.${mode}`] = docxParagraphs(render(t, "docx", { timestamps }).data);
    }
    for (const format of ["srt", "vtt"]) out[`${name}.${format}`] = text(render(t, format).data);
    out[`${name}.filename`] = render(t, "txt").filename;
  }
  const combined = cases.combined.map((name) => cases.transcripts[name]);
  for (const timestamps of [true, false]) {
    const mode = timestamps ? "ts" : "plain";
    for (const format of ["txt", "md"]) out[`combined.${format}.${mode}`] = text(renderCombined(combined, format, { timestamps }).data);
    out[`combined.docx.${mode}`] = docxParagraphs(renderCombined(combined, "docx", { timestamps }).data);
  }
  cases.filenames.forEach((title, index) => {
    for (const ext of ["txt", "docx"]) out[`filename.${index}.${ext}`] = safeFilename(title, ext);
  });
  return out;
}

test("browser renderer matches the Python renderer on every shared fixture", () => {
  const out = actual();
  assert.deepEqual(Object.keys(out).sort(), Object.keys(expected).sort());
  for (const key of Object.keys(expected)) assert.deepEqual(out[key], expected[key], key);
});

test("several transcripts download as one combined file or a ZIP with unique names", () => {
  const basic = cases.transcripts.basic;
  const zip = exportResult([basic, basic, { ...basic, title: "my talk" }], "srt", { combine: true });
  assert.equal(zip.filename, "transcripts.zip");
  assert.deepEqual(Object.keys(unzip(zip.data)), ["My Talk.srt", "My Talk (2).srt", "my talk (3).srt"]);
  assert.equal(text(unzip(zip.data)["My Talk.srt"]), expected["basic.srt"]);
  const combined = exportResult([basic, cases.transcripts.cjk], "txt", { combine: true });
  assert.equal(combined.filename, "transcripts.txt");
  const single = exportResult([basic], "vtt", { combine: true });
  assert.equal(single.filename, "My Talk.vtt");
  assert.throws(() => exportResult([basic], "doc"), /Unsupported/);
});

/** Check a PDF written by formats.mjs: every xref offset points at its object. */
function parsePdf(data) {
  const source = decoder.decode(data);
  assert.match(source, /^%PDF-1\.4\n/);
  assert.match(source, /%%EOF\n$/);
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(source)[1]);
  assert.equal(source.slice(xref, xref + 5), "xref\n");
  const [, count] = /^xref\n0 (\d+)\n/.exec(source.slice(xref));
  const entries = source.slice(xref).split("\n").slice(3, 2 + Number(count));
  entries.forEach((entry, index) => {
    assert.match(entry, /^\d{10} 00000 n $/);
    assert.equal(source.slice(Number(entry.slice(0, 10))).startsWith(`${index + 1} 0 obj\n`), true, `object ${index + 1}`);
  });
  for (const [, length, stream] of source.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) {
    assert.equal(stream.length, Number(length));
  }
  assert.ok([...data].every((byte) => byte < 0x80), "ASCII only");
  const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(source)[1]);
  return { source, pages };
}

test("PDF is a real, valid file with Latin text encoded for Helvetica", () => {
  const t = { title: "Charla: ¿qué es (esto)?", source: "audio.mp3", language: "es", duration_s: 70, segments: [
    { start: 0, end: 4, text: "Acentos áéíóú ñ ü € – “comillas” y \\ barra (paréntesis)." },
    { start: 65, end: 69, text: "Un emoji 😀 se omite → flecha." },
  ] };
  const file = render(t, "pdf");
  assert.equal(file.filename, "Charla ¿qué es (esto).pdf");
  assert.equal(file.mime, "application/pdf");
  const { source, pages } = parsePdf(file.data);
  assert.equal(pages, 1);
  assert.match(source, /\(\[00:00\]\) Tj/);
  assert.match(source, /Acentos \\341\\351\\355\\363\\372 \\361 \\374 \\200 \\226 \\223comillas\\224 y \\\\ barra \\\(par\\351ntesis\\\)\./);
  assert.match(source, /\(Un emoji se omite -> flecha\.\) Tj/);
  assert.match(source, /\/Title <FEFF0043/);
  assert.match(source, /\(1 \/ 1\) Tj/);
});

test("PDF wraps long text inside the margins and continues on new pages", () => {
  const sentence = "Esta frase bastante larga se repite para llenar varias páginas del documento PDF.";
  const t = { title: "Largo", source: "", language: "es", duration_s: 4000, segments:
    Array.from({ length: 220 }, (_, i) => ({ start: i * 18, end: i * 18 + 17, text: `${sentence} ${sentence}` })) };
  const { source, pages } = parsePdf(render(t, "pdf").data);
  assert.ok(pages >= 6, `pages=${pages}`);
  assert.match(source, new RegExp(`\\(${pages} / ${pages}\\) Tj`));
  // Every line starts inside the page and none starts below the bottom margin.
  for (const [, x, y] of source.matchAll(/ g ([\d.]+) ([\d.]+) Td/g)) {
    assert.ok(Number(x) >= 56.69 && Number(x) < 540, `x=${x}`);
    assert.ok(Number(y) === 30 || Number(y) >= 62 - 0.01, `y=${y}`);
  }
  assert.match(source, /\[1:01:12\]/);
  const words = parsePdf(render({ ...t, segments: [{ start: 0, end: 1, text: "x".repeat(400) }] }, "pdf").data).source;
  assert.ok(words.match(/\(x+\) Tj/g).length >= 4, "a word longer than a line is cut");
});

test("combined PDF starts each transcript on a new page; other scripts are refused", () => {
  const basic = cases.transcripts.basic;
  const combined = exportResult([basic, { ...basic, title: "Otra" }], "pdf", { combine: true });
  assert.equal(combined.filename, "transcripts.pdf");
  assert.equal(parsePdf(combined.data).pages, 2);
  const zip = exportResult([basic, basic], "pdf", { combine: false });
  assert.deepEqual(Object.keys(unzip(zip.data)), ["My Talk.pdf", "My Talk (2).pdf"]);
  assert.throws(() => render(cases.transcripts.cjk, "pdf"), { code: "pdfUnsupported" });
  assert.throws(() => render({ ...basic, segments: [{ start: 0, end: 1, text: "Привет" }] }, "pdf"), { code: "pdfUnsupported" });
});

test("CSV is spreadsheet-safe and JSON keeps the model", () => {
  const t = { title: "Hoja", source: "", language: "es", duration_s: 5, segments: [
    { start: 0, end: 1.5, text: '=HYPERLINK("x") dice "hola", y más' },
    { start: 3661.25, end: 3662, text: "-1 punto" },
  ] };
  const csv = text(render(t, "csv").data);
  assert.equal(csv, '﻿start,end,text\r\n00:00:00.000,00:00:01.500,"\'=HYPERLINK(""x"") dice ""hola"", y más"\r\n'
    + "01:01:01.250,01:01:02.000,'-1 punto\r\n");
  const many = text(renderCombined([t, { ...t, title: "Otra" }], "csv").data);
  assert.match(many, /^﻿file,start,end,text\r\nHoja,00:00:00.000/);
  const json = JSON.parse(text(render(t, "json").data));
  assert.deepEqual(json.transcripts[0].segments[1], { start: 3661.25, end: 3662, text: "-1 punto" });
  assert.equal(json.version, 1);
});

test("text marks every N seconds group the segments of each interval", () => {
  const t = { title: "T", source: "", language: "es", duration_s: 100, segments: [
    { start: 1, end: 5, text: "Uno." }, { start: 20, end: 29, text: "Dos." },
    { start: 31, end: 40, text: "Tres." }, { start: 95, end: 99, text: "Cuatro." },
  ] };
  assert.equal(text(render(t, "txt", { timestamps: true, interval: 30 }).data),
    "[00:00] Uno. Dos.\n[00:30] Tres.\n[01:30] Cuatro.\n");
});

test("subtitle options change line length, line count and shift times", () => {
  const t = cases.transcripts.spanish_long;
  const oneLine = cues(t, { lineChars: 32, maxLines: 1 });
  assert.ok(oneLine.every((c) => c.lines.length === 1 && Array.from(c.lines[0]).length <= 40));
  assert.ok(oneLine.length > cues(t).length);
  const shifted = text(render(cases.transcripts.basic, "srt", { subtitles: { shift: -1 } }).data);
  assert.match(shifted, /^1\n00:00:00,000 --> 00:00:02,200\nHello there\.\n\n2\n00:00:02,200 --> 00:00:06,000/);
  const late = cues(cases.transcripts.basic, { shift: 2.5 });
  assert.equal(late[0].start, 2.5);
  const fast = fastCues({ title: "", source: "", language: "", duration_s: 1, segments: [
    { start: 0, end: 1, text: "Una frase demasiado larga para un segundo." },
  ] });
  assert.equal(fast.length, 1);
  assert.ok(fast[0].cps > 17);
});

test("the print view escapes text and starts each transcript on a new page", () => {
  const html = printDocument([{ ...cases.transcripts.basic, title: "<script>x</script>" }, cases.transcripts.cjk]);
  assert.ok(!html.includes("<script>x"));
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(html, /<section class="next">/);
});

test("packZip writes valid CRCs that unzip reads back", () => {
  const zip = packZip([{ name: "a.txt", data: "hola ñ" }, { name: "b/c.txt", data: new Uint8Array([1, 2, 3]) }]);
  const files = unzip(zip);
  assert.equal(text(files["a.txt"]), "hola ñ");
  assert.deepEqual([...files["b/c.txt"]], [1, 2, 3]);
  // CRC-32 of "hola ñ" (UTF-8), checked against zlib.crc32.
  assert.equal(new DataView(zip.buffer).getUint32(14, true), 0x67332b2e);
});

test("on-device Whisper output becomes the model, filling missing ends", () => {
  const { transcript, untimed } = whisperTranscript({
    source: "AC/DC en vivo 2.0.mp3", duration: 10, language: "es", text: "ignored",
    segments: [
      { start: 0, end: null, text: " Uno " }, { start: 2.5, end: null, text: "Dos" },
      { start: null, end: null, text: "Tres" }, { start: 9, end: 12, text: "Cuatro" },
      { start: 11, end: 12, text: "fuera" }, { start: 3, end: 4, text: "   " },
    ],
  });
  assert.equal(untimed, false);
  assert.equal(transcript.title, "AC/DC en vivo 2.0");
  assert.deepEqual(transcript.segments, [
    { start: 0, end: 2.5, text: " Uno " }, { start: 2.5, end: 9, text: "Dos" },
    { start: 9, end: 10, text: "Tres" }, { start: 9, end: 10, text: "Cuatro" },
  ]);
  const srt = text(render(transcript, "srt").data);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:02,500\nUno\n/);
});

test("Whisper output without any timing is one untimed segment", () => {
  const { transcript, untimed } = whisperTranscript({
    source: "nota.m4a", duration: 3.5, text: "  Hola, ¿qué tal? Todo bien. ",
    segments: [{ start: null, end: null, text: "Hola" }],
  });
  assert.equal(untimed, true);
  assert.deepEqual(transcript.segments, [{ start: 0, end: 3.5, text: "Hola, ¿qué tal? Todo bien." }]);
  assert.equal(text(render(transcript, "txt", { timestamps: false }).data), "Hola, ¿qué tal? Todo bien.\n");
  assert.equal(render(transcript, "txt").filename, "nota.txt");
});

test("SRT files are read with CRLF, BOM, markup and multi-line cues", () => {
  const srt = "﻿1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hola</i> {\\an8}mundo &amp; más\r\n<font color=\"red\">segunda línea</font>\r\n\r\n"
    + "2\r\n00:01:02,05 --> 00:01:04,250\r\n\r\n\r\n3\r\n01:00:00,000 --> 01:00:01,000\r\nFin.\r\n";
  const t = parseSubtitles(srt, "Episodio 3.srt");
  assert.equal(t.title, "Episodio 3");
  assert.equal(t.duration_s, 3601);
  assert.deepEqual(t.segments, [
    { start: 1.5, end: 3, text: "Hola mundo & más segunda línea" },
    { start: 3600, end: 3601, text: "Fin." },
  ]);
});

test("WebVTT files skip the header, notes and styles and accept short times and settings", () => {
  const vtt = "WEBVTT - Charla\nKind: captions\n\nNOTE\nEsto es una nota --> no es un subtítulo\n\nSTYLE\n::cue { color: red }\n\n"
    + "intro\n00:05.000 --> 00:07.250 align:start position:10%\n<v Ana>Buenos días</v>, <c.yellow>&lt;todos&gt;</c>&#33;\n\n"
    + "00:00:01.000 --> 00:00:02.000\nPrimero &#x2014; antes\n";
  const t = parseSubtitles(vtt, "charla.vtt");
  assert.deepEqual(t.segments, [
    { start: 1, end: 2, text: "Primero — antes" },
    { start: 5, end: 7.25, text: "Buenos días, <todos>!" },
  ]);
});

test("a re-read subtitle file renders back to the same SRT and can be converted", () => {
  const original = expected["basic.srt"];
  const t = parseSubtitles(original, "My Talk.srt");
  assert.equal(text(render(t, "srt").data), original);
  assert.match(text(render(t, "vtt").data), /^WEBVTT\n\n00:00:00\.000 --> 00:00:03\.200\nHello there\./);
  assert.equal(text(render(t, "txt", { timestamps: false }).data), "Hello there. General Kenobi.\n\nLater.\n");
});

test("a file without cues is rejected", () => {
  assert.throws(() => parseSubtitles("Hola, esto no son subtítulos.\n\nNi esto."), { code: "noCues" });
  assert.throws(() => parseSubtitles("WEBVTT\n\n"), { code: "noCues" });
});
