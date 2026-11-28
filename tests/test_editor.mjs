import assert from "node:assert/strict";
import test from "node:test";
import { editPatch, findMatches, History, replaceAll } from "../static/assets/editor.mjs";

const model = () => [
  { title: "A", segments: [{ start: 0, end: 1, text: "Hola Ana, ¿cómo está ANA?" }, { start: 1, end: 2, text: "Bien." }] },
  { title: "B", segments: [{ start: 0, end: 1, text: "ana (a.k.a. $1) dijo: ana*" }] },
];

test("search is literal, case-insensitive and counts every occurrence", () => {
  const transcripts = model();
  assert.deepEqual(findMatches(transcripts, "ana"), { segments: [{ t: 0, s: 0 }, { t: 1, s: 0 }], count: 4 });
  assert.equal(findMatches(transcripts, "a.k.a. $1").count, 1);
  assert.equal(findMatches(transcripts, "ana*").count, 1);
  assert.deepEqual(findMatches(transcripts, "   "), { segments: [], count: 0 });
  assert.equal(findMatches(transcripts, "CÓMO").count, 1);
});

test("replace all covers every transcript and takes the replacement literally", () => {
  const transcripts = model();
  const { patches, count } = replaceAll(transcripts, "ana", "Ana López ($&)");
  assert.equal(count, 4);
  assert.equal(patches.length, 2);
  const history = new History();
  assert.ok(history.commit(transcripts, patches));
  assert.equal(transcripts[0].segments[0].text, "Hola Ana López ($&), ¿cómo está Ana López ($&)?");
  assert.equal(transcripts[1].segments[0].text, "Ana López ($&) (a.k.a. $1) dijo: Ana López ($&)*");
  assert.equal(transcripts[0].segments[1].text, "Bien.");
});

test("undo restores edits and replacements in reverse order", () => {
  const transcripts = model();
  const history = new History();
  history.commit(transcripts, [editPatch(transcripts, 0, 1, "Muy bien.")]);
  history.commit(transcripts, replaceAll(transcripts, "bien", "mal").patches);
  assert.equal(transcripts[0].segments[1].text, "Muy mal.");
  assert.equal(history.size, 2);
  history.undo(transcripts);
  assert.equal(transcripts[0].segments[1].text, "Muy bien.");
  history.undo(transcripts);
  assert.equal(transcripts[0].segments[1].text, "Bien.");
  assert.equal(history.undo(transcripts), undefined);
  assert.equal(history.size, 0);
});

test("unchanged edits are not recorded and the history is bounded", () => {
  const transcripts = model();
  const history = new History(2);
  assert.equal(editPatch(transcripts, 0, 1, "Bien."), null);
  assert.equal(history.commit(transcripts, [editPatch(transcripts, 0, 1, "Bien.")]), false);
  for (const text of ["1", "2", "3"]) history.commit(transcripts, [editPatch(transcripts, 0, 1, text)]);
  assert.equal(history.size, 2);
  history.undo(transcripts);
  history.undo(transcripts);
  assert.equal(transcripts[0].segments[1].text, "1");
});
