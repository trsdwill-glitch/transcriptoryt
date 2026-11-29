(() => {
"use strict";

const storageKey = "transcriptor.preferences";
const defaults = { language: "auto" };
const query = new URLSearchParams(location.search);
const mock = query.get("mock") === "1";
const apiFetch = mock ? createMockApi() : (path, options) => fetch(path, options);
const fingerprint = clientFingerprint();
const jobStages = {
  submitting: "submitting", queued: "stageQueued", checking: "stageChecking",
  downloading: "stageDownloading", transcribing: "stageTranscribing", formatting: "stageFormatting",
  localReading: "localReading", localFetching: "localFetching", localLoading: "localLoading", localInitializing: "localInitializing",
  done: "stageDone", error: "stageError", cancelled: "stageCancelled",
};
const itemStages = {
  pending: "itemPending", downloading: "itemDownloading", transcribing: "itemTranscribing",
  done: "itemDone", error: "itemError",
};
const activeStages = new Set(["submitting", "queued", "checking", "downloading", "transcribing", "formatting", "localFetching", "localReading", "localLoading", "localInitializing"]);
const subtitleFormats = new Set(["srt", "vtt"]);
// The page's ?v= for app.js also covers the modules it loads (see scripts/build-tool-pages.mjs).
const assetVersion = new URL(document.currentScript?.src || location.href).searchParams.get("v");
const versioned = (path) => (assetVersion ? `${path}?v=${encodeURIComponent(assetVersion)}` : path);
let formats;
let editing;
let formatsLoading;
const editorPage = 100; // sentences rendered at a time in the editor
const $ = (id) => document.getElementById(id);
const form = $("job-form");
const localForm = $("local-form");
const localFileInput = $("local-file");
const localUrlInput = $("local-url");
const localLanguageInput = $("local-language");
const localSubmitButton = $("local-submit");
const modeButtons = [...document.querySelectorAll("[data-mode]")];
// iPadOS can report the desktop Mac user agent.
const compactDevice = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))
  || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4);
const mobileMaxSeconds = 10 * 60;
const mobileMaxBytes = 24 * 1024 * 1024;
const interruptedKey = "transcriptoryt.local-in-progress";
if (compactDevice) $("local-help").dataset.i18n = "localMobileHelp";
const localSupported = isSecureContext && location.protocol !== "file:" && typeof Worker === "function"
  && typeof OfflineAudioContext === "function";
const linkEntries = $("link-entries");
const fileInput = $("file-input");
const dropArea = $("drop-area");
const languageInput = $("language");
const submitButton = $("submit-button");
const fileList = $("file-list");
const cancelButton = $("cancel");
const downloadButton = $("download");
const copyButton = $("copy");
const previewText = $("preview-text");
const exportFormatInput = $("export-format");
const exportMarksInput = $("export-marks");
const exportOutputInput = $("export-output");
const previewLimit = 300000; // characters shown in the preview box
const files = [];
const saved = readPreferences();
// Older versions stored the former "separate" default even when nobody picked it.
if (saved.outputChosen !== true) delete saved.output;
const preferences = { ...defaults, ...saved };
const pageKind = document.documentElement.dataset.tool;
const uiLanguage = document.documentElement.lang;
const labels = toolCopy(pageKind, uiLanguage);
let config;
let quota;
let quotaLoading = true;
let notice;
let currentJob;
let pollTimer;
let polling = false;
let nextLinkId = 2;
let mode = !mock && query.get("mode") === "local" ? "local" : "server";
let worker;
let configLoading;
let localClock;

function readPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function savePreferences() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // Options remain available for the current page.
  }
}

function t(key, values = {}) {
  return labels[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function localNumber(value) {
  return new Intl.NumberFormat(uiLanguage, { maximumFractionDigits: 2 }).format(value);
}

function waitTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return t("waitFallback");
  const total = Math.ceil(seconds / 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return t("waitMinutes", { minutes });
  return t(minutes ? "waitHoursMinutes" : "waitHours", { hours, minutes });
}

function errorText(error) {
  const p = error.params ?? {};
  if (!Object.hasOwn(labels, error.code)) return error.message || t("INTERNAL");
  return t(error.code, {
    maxItems: p.max_items ?? config?.max_items ?? 5,
    maxMb: p.max_mb ?? config?.max_upload_mb ?? 500,
    maxMin: p.max_min ?? config?.max_file_min ?? 120,
    remaining: localNumber(p.remaining_min ?? quota?.remaining_min ?? 0),
    wait: waitTime(p.resets_in_s),
    minWords: p.min_words ?? config?.summary_min_words ?? 80,
    maxChars: localNumber(p.max_chars ?? config?.summary_max_chars ?? 120000),
  });
}

function showNotice(value) {
  notice = value;
  renderNotice();
}

function renderNotice() {
  const element = $("notice");
  element.hidden = !notice;
  setText(element, notice ? typeof notice === "string" ? t(notice) : errorText(notice) : "");
}

function renderQuota() {
  if (mode === "local") {
    setText($("quota"), t("localQuota"));
    return;
  }
  const value = quota?.remaining_min;
  setText($("quota"), Number.isFinite(value)
    ? t("quotaRemaining", { minutes: localNumber(value) })
    : t(quotaLoading ? "quotaLoading" : "quotaUnavailable"));
}

function populateSelect(select, values, chosen, labelFor) {
  select.replaceChildren(...values.map((value) => new Option(labelFor(value), value)));
  if (values.includes(chosen)) select.value = chosen;
}

function renderAudioLanguages() {
  if (!config) {
    languageInput.options[0].textContent = t("auto");
    return;
  }
  const names = new Intl.DisplayNames([uiLanguage], { type: "language" });
  populateSelect(languageInput, config.languages, preferences.language, (code) => {
    if (code === "auto") return t("auto");
    if (code === "ba") return t("bashkir");
    if (code === "bo") return t("tibetan");
    // Whisper uses its own code for Javanese.
    return names.of(code === "jw" ? "jv" : code) || code;
  });
}

function translate() {
  for (const element of document.querySelectorAll("[data-i18n]")) {
    setText(element, t(element.dataset.i18n));
  }
  for (const element of document.querySelectorAll("[data-i18n-label]")) {
    element.setAttribute("aria-label", t(element.dataset.i18nLabel));
  }
  for (const element of document.querySelectorAll("[data-i18n-placeholder]")) {
    element.placeholder = t(element.dataset.i18nPlaceholder);
  }
  const theme = $("theme-toggle");
  theme.dataset.switchDark = t("themeToggleDark");
  theme.dataset.switchLight = t("themeToggleLight");
  document.dispatchEvent(new Event("languagechange"));
  renderAudioLanguages();
  renderLinks();
  renderFiles();
  renderForm();
  renderNotice();
  renderQuota();
  renderJob();
}

async function clientFingerprint() {
  const input = [navigator.userAgent, navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone,
    `${screen.width}x${screen.height}`, screen.colorDepth, navigator.hardwareConcurrency].join(" | ");
  if (globalThis.crypto?.subtle) {
    try {
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch {
      // Use the same fallback as an insecure browser context.
    }
  }
  return Array.from({ length: 8 }, (_, index) => {
    let hash = 2166136261 ^ index;
    for (let i = 0; i < input.length; i += 1) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16).padStart(8, "0");
  }).join("");
}

class ApiError extends Error {
  constructor(detail) {
    super(detail.message || detail.code);
    this.detail = detail;
  }
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("X-Client-Fp", await fingerprint);
  const response = await apiFetch(path, {
    credentials: "same-origin", cache: "no-store", ...options, headers,
    signal: options.signal ?? (options.method === "POST" ? undefined : AbortSignal.timeout(20000)),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(body.error ?? { code: response.status === 413 ? "TOO_LARGE" : "INTERNAL" });
  }
  return response;
}

async function json(path, options) {
  return (await request(path, options)).json();
}

function urlInputs() {
  return Array.from(linkEntries.querySelectorAll("input"));
}

function filledLinks() {
  return urlInputs().filter((input) => input.value.trim());
}

function isBusy() {
  return activeStages.has(currentJob?.status);
}

function renderLinks() {
  const rows = Array.from(linkEntries.children);
  for (const [index, row] of rows.entries()) {
    const number = index + 1;
    row.querySelector("label").textContent = t(index === 0 ? "sourceLabel" : "extraSourceLabel", { number });
    row.querySelector("input").placeholder = t("sourcePlaceholder");
    row.querySelector("button[type=button]")?.setAttribute("aria-label", t("removeLink", { number }));
  }
  // One link keeps the button beside it; with more, new links stack directly below the first one.
  const submitRow = $("submit-row");
  const target = rows.length > 1 ? submitRow : rows[0].querySelector(".input-line");
  if (submitButton.parentElement !== target) target.append(submitButton);
  submitRow.hidden = rows.length < 2;
}

function addLink() {
  if (!config || isBusy() || urlInputs().length + files.length >= config.max_items) return;
  const row = $("link-template").content.firstElementChild.cloneNode(true);
  const input = row.querySelector("input");
  input.id = `source-${nextLinkId++}`;
  row.querySelector("label").htmlFor = input.id;
  row.querySelector("button").addEventListener("click", () => {
    const previous = row.previousElementSibling.querySelector("input");
    row.remove();
    inputsChanged();
    renderLinks();
    previous.focus();
  });
  linkEntries.append(row);
  renderLinks();
  inputsChanged();
  input.focus();
}

function receiveFiles(incoming) {
  if (!config || isBusy()) return;
  const limit = config.max_upload_mb * 1024 * 1024;
  const selected = Array.from(incoming);
  if (!selected.length) return;
  let problem;
  for (const file of selected) {
    if (file.size > limit) {
      problem ??= { code: "TOO_LARGE" };
    } else if (filledLinks().length + files.length >= config.max_items) {
      problem ??= { code: "BATCH_TOO_LARGE" };
    } else {
      files.push(file);
    }
  }
  renderFiles();
  renderForm();
  showNotice(problem);
}

function renderFiles() {
  fileList.replaceChildren(...files.map((file, index) => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = file.name;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-button remove-button";
    button.textContent = "×";
    button.setAttribute("aria-label", t("removeFile", { name: file.name }));
    button.addEventListener("click", () => {
      files.splice(index, 1);
      renderFiles();
      inputsChanged();
      const sibling = fileList.children[Math.min(index, files.length - 1)];
      (sibling?.querySelector("button") ?? $("choose-files")).focus();
    });
    row.append(name, button);
    return row;
  }));
  fileList.hidden = files.length === 0;
}

function renderForm() {
  const busy = isBusy();
  form.hidden = mode !== "server";
  localForm.hidden = mode !== "local";
  for (const button of modeButtons) {
    button.disabled = busy;
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  $("open-subtitles").disabled = busy;
  const localLocked = busy || !localSupported;
  localFileInput.disabled = localUrlInput.disabled = localLanguageInput.disabled = localLocked;
  localSubmitButton.disabled = busy || !localSupported || (!localFileInput.files.length && !localUrlInput.value.trim());
  const locked = busy || !config;
  const count = filledLinks().length + files.length;
  const tooMany = config && count > config.max_items;
  const full = config && count >= config.max_items;
  for (const element of form.querySelectorAll("input, select, button")) element.disabled = locked;
  // The first field can be filled while the configuration is loading.
  $("source-1").disabled = busy;
  $("add-link").disabled = locked || urlInputs().length + files.length >= config.max_items;
  $("upload-button").disabled = $("choose-files").disabled = fileInput.disabled = locked || full;
  submitButton.disabled = locked || Boolean(tooMany);
  setText($("upload-help"), t("uploadHelp", {
    maxItems: config?.max_items ?? 5, maxMb: config?.max_upload_mb ?? 500, maxMin: config?.max_file_min ?? 120,
  }));
}

function inputsChanged() {
  const overLimit = config && filledLinks().length + files.length > config.max_items;
  showNotice(overLimit ? { code: "BATCH_TOO_LARGE" } : undefined);
  renderForm();
}

function basePath(job) {
  return `/api/jobs/${encodeURIComponent(job.id)}`;
}

function visibleJob() {
  return currentJob?.mode === mode ? currentJob : undefined;
}

function showLocalTiming(job) {
  const element = $("local-timing");
  element.hidden = job?.mode !== "local" || (!isBusy() && job.status !== "done");
  if (element.hidden) return;
  const now = performance.now();
  const elapsed = Math.floor(((job.finishedAt ?? now) - job.startedAt) / 1000);
  const minutes = Math.floor(elapsed / 60);
  const seconds = String(elapsed % 60).padStart(2, "0");
  const details = [t(job.status === "done" ? "localFinished" : "localElapsed", { time: `${minutes}:${seconds}` })];
  if (job.completed >= 3 && job.completed < job.total) {
    const secondsPerSection = (job.lastSectionAt - job.firstSectionAt) / 1000 / (job.completed - 1);
    const remaining = secondsPerSection * (job.total - job.completed);
    if (remaining > 0 && now - job.lastSectionAt < Math.max(30000, secondsPerSection * 3000)) {
      details.push(t("localRemaining", { time: waitTime(remaining) }));
    }
  } else if (job.duration >= 600 && job.completed < 3) {
    details.push(t("localLongAudio"));
  }
  setText(element, details.join(" · "));
}

function renderJob() {
  const job = visibleJob();
  // Opened subtitle files have no transcription progress to show.
  $("job-panel").hidden = !job || job.kind === "subtitles";
  $("result-panel").hidden = !job?.result;
  showLocalTiming(job);
  if (!job) return;
  const queued = job.status === "queued" && job.queuePosition > 0;
  const stage = job.mode === "local" && job.status === "transcribing"
    ? job.engine === "wasm" ? "localTranscribingWasm" : "localTranscribing"
    : jobStages[job.status] ?? "stageError";
  let stageText = queued ? t("stageQueuePosition", { position: job.queuePosition }) : t(stage);
  if (job.status === "transcribing" && job.mode === "local" && job.total > 1) {
    stageText += ` · ${t("localChunks", { completed: job.completed, total: job.total })}`;
  }
  setText($("job-stage"), stageText);
  const progress = $("progress");
  if (job.mode === "local" && isBusy() && !Number.isFinite(job.progress)) {
    progress.removeAttribute("value");
    setText($("progress-percent"), "");
  } else {
    progress.value = job.progress ?? 0;
    setText($("progress-percent"), t("statusPercent", { percent: Math.round(progress.value * 100) }));
  }
  cancelButton.hidden = !isBusy();
  cancelButton.disabled = job.cancelRequested;
  setText(cancelButton, t(job.cancelRequested ? "cancelling" : "cancel"));
  const items = $("job-items");
  items.hidden = job.items.length === 0;
  items.replaceChildren(...job.items.map((item) => {
    const row = document.createElement("li");
    const line = document.createElement("div");
    line.className = "item-line";
    const name = document.createElement("span");
    name.className = "item-name";
    name.textContent = item.title || item.source || t("itemFallback", { number: item.index + 1 });
    const status = document.createElement("span");
    status.className = "item-state";
    status.textContent = t(itemStages[item.status] ?? "itemPending");
    line.append(name, status);
    row.append(line);
    if (item.error) {
      const detail = document.createElement("p");
      detail.className = "item-error";
      detail.textContent = errorText(item.error);
      row.append(detail);
    }
    return row;
  }));
  const failures = job.items.filter((item) => item.error).length;
  const partial = Boolean(job.result && failures);
  $("partial").hidden = !partial;
  setText($("partial"), partial ? t("partial", { count: failures }) : "");
  if (job.result) renderResult(job);
}

function loadFormats() {
  formatsLoading ??= Promise.all([import(versioned("./formats.mjs")), import(versioned("./editor.mjs"))]).then(([module, editorModule]) => {
    editing = editorModule;
    formats = module;
    return module;
  }, (error) => {
    formatsLoading = undefined;
    throw error;
  });
  return formatsLoading;
}

function modelled(job) {
  return Boolean(job?.transcripts && formats);
}

/**
 * The last format, timestamps and output chosen when downloading. Choices saved by older versions
 * of the form (format, timestamps, output) are carried over.
 */
function exportPreferences() {
  const saved = preferences.export ?? {};
  const format = saved.format ?? preferences.format;
  return {
    format: typeof format === "string" ? format : "txt",
    marks: ["none", "segment", "30", "60"].includes(saved.marks) ? saved.marks : preferences.timestamps === false ? "none" : "segment",
    output: saved.output ?? (preferences.outputChosen && preferences.output === "separate" ? "separate" : "combined"),
  };
}

function saveExportPreferences(job) {
  preferences.export = { format: job.exportFormat, marks: job.exportMarks, output: job.exportOutput };
  savePreferences();
}

/** Keep the transcript as data so any format can be downloaded after transcribing. */
function setModel(job, transcripts, { format, untimed = false } = {}) {
  const chosen = exportPreferences();
  job.transcripts = transcripts;
  job.untimed = untimed;
  // Unavailable choices (subtitles without timing, a removed format) fall back in renderExport.
  // The subtitles page starts from subtitles unless the saved choice already is one.
  const pageFormat = pageKind === "subtitles" && !subtitleFormats.has(chosen.format) ? "srt" : chosen.format;
  job.exportFormat = format ?? pageFormat;
  job.exportMarks = untimed ? "none" : chosen.marks;
  // Interviews start as a Word document with a mark every minute, until the user picks something else.
  if (pageKind === "interviews" && !preferences.export && !format) {
    job.exportFormat = "docx";
    job.exportMarks = untimed ? "none" : "60";
  }
  job.exportOutput = chosen.output;
  job.exportSubtitles = subtitlePreferences();
  job.exportKey = undefined;
  job.history = new editing.History();
  job.revision = 0;
  job.savedRevision = 0;
  job.editorFile = 0;
  job.editorShown = editorPage;
  job.editorQuery = "";
  job.editorStatus = "";
  job.editorListKey = undefined;
}

function unsavedEdits(job = currentJob) {
  return Boolean(job?.transcripts && job.revision !== job.savedRevision);
}

function edited(job) {
  job.revision += 1;
  clearTimeout(job.previewTimer);
  // Typing is not slowed down by re-rendering long transcripts on every key.
  job.previewTimer = setTimeout(() => {
    if (visibleJob() === job) renderResult(job);
  }, 400);
}

function timeLabel(seconds, hours) {
  const total = Math.floor(Math.max(0, seconds || 0));
  const pad = (value) => String(value).padStart(2, "0");
  return hours ? `${Math.floor(total / 3600)}:${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`
    : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function fitHeight(textarea) {
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight + 2}px`;
}

/** The sentences shown for the chosen file: all of them, or only those matching the search. */
function editorRows(job) {
  const transcript = job.transcripts[job.editorFile];
  const matches = job.editorQuery.trim() ? editing.findMatches([transcript], job.editorQuery).segments.map(({ s }) => s) : null;
  return matches ?? transcript.segments.map((_, s) => s);
}

function renderEditorList(job) {
  // Rebuilt only on explicit actions, never while typing: a rebuild would move the focus.
  const key = [job.editorFile, job.editorQuery, job.editorShown, job.editorEpoch ?? 0, uiLanguage].join("|");
  if (job.editorListKey === key) return;
  job.editorListKey = key;
  const rows = editorRows(job);
  const transcript = job.transcripts[job.editorFile];
  const hours = Math.max(transcript.duration_s || 0, ...transcript.segments.map((segment) => segment.start || 0)) >= 3600;
  const list = $("segment-list");
  list.replaceChildren(...rows.slice(0, job.editorShown).map((s) => {
    const segment = transcript.segments[s];
    const item = document.createElement("li");
    item.className = "segment";
    const time = document.createElement("span");
    time.className = "segment-time";
    time.textContent = job.untimed ? "" : timeLabel(segment.start, hours);
    const text = document.createElement("textarea");
    text.className = "segment-text";
    text.rows = 1;
    text.dataset.segment = String(s);
    text.value = segment.text;
    text.setAttribute("aria-label", t("editorSegment", { time: time.textContent || "—" }));
    item.append(time, text);
    return item;
  }));
  // Heights are known only once the rows are in the document.
  requestAnimationFrame(() => list.querySelectorAll("textarea").forEach(fitHeight));
  const more = Math.min(editorPage, rows.length - job.editorShown);
  $("editor-more").hidden = more <= 0;
  if (more > 0) setText($("editor-more"), t("editorMore", { count: more }));
}

function renderEditor(job) {
  const editor = $("editor");
  editor.hidden = false;
  const many = job.transcripts.length > 1;
  $("editor-file-option").hidden = !many;
  const fileSelect = $("editor-file");
  const names = job.transcripts.map((transcript, index) => transcript.title || t("itemFallback", { number: index + 1 }));
  if (fileSelect.dataset.names !== names.join("\n")) {
    fileSelect.replaceChildren(...names.map((name, index) => new Option(name, String(index))));
    fileSelect.dataset.names = names.join("\n");
  }
  fileSelect.value = String(job.editorFile);
  const findInput = $("editor-find");
  if (findInput.value !== job.editorQuery) findInput.value = job.editorQuery;
  const { count } = editing.findMatches(job.transcripts, job.editorQuery);
  $("editor-replace-all").disabled = count === 0;
  $("editor-undo").disabled = job.history.size === 0;
  const status = job.editorStatus || (!job.editorQuery.trim() ? ""
    : count === 0 ? t("editorNoMatches") : count === 1 ? t("editorMatch") : t("editorMatches", { count }));
  setText($("editor-status"), status);
  if (editor.open) renderEditorList(job);
}

const subtitleChoices = { lineChars: [32, 37, 42], maxLines: [1, 2], maxSeconds: [5, 7, 10] };

/** The saved subtitle options, or the defaults (the same as the server's subtitles). */
function subtitlePreferences() {
  const saved = preferences.subtitles ?? {};
  const pick = (name, fallback) => (subtitleChoices[name].includes(saved[name]) ? saved[name] : fallback);
  return { lineChars: pick("lineChars", 42), maxLines: pick("maxLines", 2), maxSeconds: pick("maxSeconds", 7), shift: 0 };
}

function exportChoices(job) {
  return formats.FORMATS.filter((format) => !job.untimed || !subtitleFormats.has(format));
}

function exportOptions(job) {
  const marks = job.untimed ? "none" : job.exportMarks;
  return {
    timestamps: marks !== "none", interval: Number(marks) || 0, combine: job.exportOutput === "combined",
    lang: uiLanguage, subtitles: job.exportSubtitles,
  };
}

function exportFile(job) {
  const key = [job.exportFormat, job.exportMarks, job.exportOutput, job.revision ?? 0, JSON.stringify(job.exportSubtitles)].join("|");
  if (job.exportKey !== key) {
    job.exportKey = key;
    job.pdfFallback = false;
    try {
      job.export = formats.exportResult(job.transcripts, job.exportFormat, exportOptions(job));
    } catch (error) {
      // Scripts outside Helvetica (Chinese, Cyrillic...) are printed to PDF by the browser instead.
      if (error.code !== "pdfUnsupported") throw error;
      job.export = undefined;
      job.pdfFallback = true;
    }
    // Text formats preview as themselves; DOCX, PDF and ZIP downloads preview as plain text.
    const shown = job.export && typeof job.export.data === "string" ? job.export
      : formats.exportResult(job.transcripts, "txt", { ...exportOptions(job), combine: true });
    job.preview = shown.data.replace(/^﻿/, "");
  }
  return job.export;
}

function renderSubtitleOptions(job, subtitles) {
  $("subtitle-options").hidden = !subtitles;
  const warning = $("subtitle-warning");
  if (!subtitles) {
    warning.hidden = true;
    return;
  }
  const options = job.exportSubtitles;
  $("sub-line-chars").value = String(options.lineChars);
  $("sub-max-lines").value = String(options.maxLines);
  $("sub-max-seconds").value = String(options.maxSeconds);
  const shift = $("sub-shift");
  if (document.activeElement !== shift && Number(shift.value) !== options.shift) shift.value = String(options.shift);
  const key = [job.revision, JSON.stringify(options)].join("|");
  if (job.fastKey !== key) {
    job.fastKey = key;
    job.fast = job.transcripts.flatMap((transcript) => formats.fastCues(transcript, options));
  }
  warning.hidden = job.fast.length === 0;
  if (job.fast.length) {
    const start = Math.min(...job.fast.map((cue) => cue.start));
    const time = timeLabel(start, start >= 3600);
    setText(warning, job.fast.length === 1 ? t("subFastOne", { time }) : t("subFast", { count: job.fast.length, time }));
  }
}

function renderExport(job) {
  const choices = exportChoices(job);
  if (!choices.includes(job.exportFormat)) job.exportFormat = choices[0];
  const key = `${uiLanguage}|${choices.join()}`;
  if (exportFormatInput.dataset.choices !== key) {
    populateSelect(exportFormatInput, choices, job.exportFormat, (value) => value.toUpperCase());
    exportFormatInput.dataset.choices = key;
  }
  exportFormatInput.value = job.exportFormat;
  exportMarksInput.value = job.exportMarks;
  exportOutputInput.value = job.exportOutput;
  const subtitles = subtitleFormats.has(job.exportFormat);
  const many = job.transcripts.length > 1;
  const canCombine = formats.COMBINABLE.includes(job.exportFormat);
  $("export-marks-option").hidden = job.untimed || subtitles || ["csv", "json"].includes(job.exportFormat);
  $("export-output-option").hidden = !many || !canCombine;
  renderSubtitleOptions(job, subtitles);
  const file = exportFile(job);
  const hint = job.untimed ? "exportUntimed" : many && !canCombine ? "combineHint" : job.pdfFallback ? "pdfFallbackHint" : "";
  $("export-hint").hidden = !hint;
  setText($("export-hint"), hint ? t(hint) : "");
  const extension = file ? file.filename.split(".").pop() : "pdf";
  setText(downloadButton, t("download", { format: extension.toUpperCase() }));
}

function renderResult(job) {
  setText($("result-heading"), t(job.kind === "subtitles" ? "subtitlesLoaded" : "resultTitle"));
  const model = modelled(job);
  $("export-options").hidden = !model;
  if (model) {
    renderExport(job);
    renderEditor(job);
  } else {
    $("editor").hidden = true;
    $("export-hint").hidden = true;
    const extension = job.result.filename.split(".").pop().toLowerCase();
    setText(downloadButton, t("download", { format: extension.toUpperCase() }));
  }
  downloadButton.disabled = Boolean(job.downloading || job.modelLoading);
  $("inapp-hint").hidden = !inAppBrowser;
  const showPreview = job.preview !== undefined || (!model && /\.(txt|md)$/i.test(job.result.filename ?? ""));
  $("preview").hidden = !showPreview;
  copyButton.hidden = job.preview === undefined;
  const preview = (job.preview ?? "").slice(0, previewLimit);
  if (previewText.value !== preview) previewText.value = preview;
  setText($("result-feedback"), job.feedback ? t(job.feedback) : "");
  renderSummary(job);
}

// ---------------------------------------------------------------- AI summary

const summaryPollMs = 2000;
let summaryConfigRequested = false;
const summaryBusy = new Set(["submitting", "queued", "running"]);
// Server codes that mean "not your fault, try again" or "gone": shown with summary wording.
const summaryGeneric = {
  NOT_FOUND: "summaryLost", RESULT_EXPIRED: "summaryLost", CANCELLED: "summaryCancelled",
  PROVIDER_ERROR: "summaryFailed", INTERNAL: "summaryFailed", TIMEOUT: "summaryFailed", UNAVAILABLE: "summaryFailed",
};

function summaryChoices(job) {
  return job.transcripts.length > 1 ? ["all", ...job.transcripts.map((_, index) => String(index))] : ["0"];
}

function transcriptName(job, index) {
  return job.transcripts[index].title || t("itemFallback", { number: index + 1 });
}

/** The text sent for summarizing: the chosen file (or all of them, with their names) as edited. */
function summarySource(job) {
  const choices = summaryChoices(job);
  if (!choices.includes(job.summaryFile)) job.summaryFile = choices[0];
  const indexes = job.summaryFile === "all" ? job.transcripts.map((_, index) => index) : [Number(job.summaryFile)];
  const bodies = indexes.map((index) => {
    const body = job.transcripts[index].segments.map((segment) => segment.text.trim()).filter(Boolean).join(" ");
    return indexes.length > 1 ? `${transcriptName(job, index)}\n${body}` : body;
  });
  const spoken = indexes.map((index) => job.transcripts[index].language).find((code) => code && code !== "und");
  return {
    text: bodies.join("\n\n"), language: spoken ?? "",
    title: indexes.length === 1 ? job.transcripts[indexes[0]].title || "" : "",
    key: `${job.summaryFile}|${job.revision ?? 0}`,
  };
}

function summaryErrorText(error) {
  if (summaryGeneric[error.code]) return t(summaryGeneric[error.code]);
  if (error.code === "connectionError") return t("connectionError");
  return errorText(error);
}

function summaryQuotaText() {
  const left = quota?.summaries_left;
  if (!Number.isFinite(left)) return "";
  if (left <= 0) return t("summaryNoneLeft", { wait: waitTime(quota.summaries_resets_in_s) });
  return left === 1 ? t("summaryLeftOne") : t("summaryLeft", { count: left });
}

function summaryProgress(summary) {
  if (summary.status === "queued" && summary.position > 1) return t("summaryQueued", { count: summary.position - 1 });
  if (summary.status !== "running") return t("summaryStarting");
  return summary.parts > 1 && summary.part > 0
    ? t("summaryWorkingPart", { part: summary.part, parts: summary.parts }) : t("summaryWorking");
}

function renderSummaryResult(summary) {
  const box = $("summary-result");
  const result = summary?.status === "done" ? summary.result : undefined;
  box.hidden = !result;
  if (!result || box.dataset.summary === summary.id) return;
  box.dataset.summary = summary.id;
  $("summary-name").hidden = !result.title;
  setText($("summary-name"), result.title);
  // An answer that could not be split into parts is still shown whole.
  const paragraph = result.paragraph || (result.points.length ? "" : result.text);
  $("summary-paragraph").hidden = !paragraph;
  setText($("summary-paragraph"), paragraph);
  $("summary-points").replaceChildren(...result.points.map((point) => {
    const item = document.createElement("li");
    item.textContent = point;
    return item;
  }));
}

function renderSummary(job) {
  const available = Boolean(config?.summaries) && modelled(job);
  $("summary").hidden = !available;
  if (!modelled(job)) return;
  // On-device results need the server's settings to know whether summaries exist (asked once:
  // offline, the editor re-renders often and must not retry on every keystroke).
  if (!config && !summaryConfigRequested && !mock && location.protocol !== "file:") {
    summaryConfigRequested = true;
    loadServerConfig();
  }
  if (!available) return;
  const summary = job.summary;
  const busy = summaryBusy.has(summary?.status);
  // Opened subtitle files have no audio: only on-device transcriptions get the stronger notice.
  const onDevice = job.mode === "local" && job.kind !== "subtitles";
  setText($("summary-privacy"), t(onDevice ? "summaryPrivacyLocal" : "summaryPrivacy"));
  const choices = summaryChoices(job);
  const source = summarySource(job);
  const select = $("summary-file");
  const names = choices.map((choice) => choice === "all" ? t("summaryAll") : transcriptName(job, Number(choice)));
  if (select.dataset.names !== names.join("\n")) {
    select.replaceChildren(...choices.map((choice, index) => new Option(names[index], choice)));
    select.dataset.names = names.join("\n");
  }
  select.value = job.summaryFile;
  select.disabled = busy;
  $("summary-file-option").hidden = choices.length < 2;

  const done = summary?.status === "done";
  const fresh = done && summary.key === source.key;
  const words = source.text.split(/\s+/).filter(Boolean).length;
  const precheck = words < (config.summary_min_words ?? 80) ? { code: "SUMMARY_TOO_SHORT" }
    : source.text.length > (config.summary_max_chars ?? 120000) ? { code: "SUMMARY_TOO_LONG" } : undefined;
  const noneLeft = quota?.summaries_left === 0;
  let status;
  if (busy) status = summaryProgress(summary);
  else if (fresh) status = summaryQuotaText();
  else if (precheck) status = errorText(precheck);
  else if (summary?.error && summary.key === source.key) status = summaryErrorText(summary.error);
  else if (done) status = [t("summaryStale"), summaryQuotaText()].filter(Boolean).join(" ");
  else status = summaryQuotaText();
  setText($("summary-status"), status);

  const start = $("summary-start");
  start.hidden = busy || fresh;
  start.disabled = Boolean(precheck) || noneLeft;
  setText(start, t(done ? "summaryAgain" : "summaryStart"));
  const cancel = $("summary-cancel");
  cancel.hidden = !summary?.id || !busy;
  cancel.disabled = Boolean(summary?.cancelRequested);
  renderSummaryResult(summary);
  setText($("summary-feedback"), done && summary.feedback ? t(summary.feedback) : "");
}

function applySummary(job, summary, view) {
  summary.id = view.summary_id ?? summary.id;
  summary.status = view.status;
  summary.part = view.part;
  summary.parts = view.parts;
  summary.position = view.queue_position;
  summary.result = view.result ?? undefined;
  summary.error = view.error ?? undefined;
  if (view.quota) quota = { ...quota, ...view.quota };
}

function scheduleSummaryPoll(job, summary) {
  clearTimeout(summary.timer);
  if (summary.status === "queued" || summary.status === "running") {
    summary.timer = setTimeout(() => void pollSummary(job, summary), summaryPollMs);
  }
}

async function pollSummary(job, summary) {
  // A newer transcription replaced this one: stop asking; the server lets the result expire.
  if (job.summary !== summary || visibleJob() !== job) return;
  try {
    applySummary(job, summary, await json(`/api/summaries/${encodeURIComponent(summary.id)}`));
  } catch (error) {
    // A network blip keeps polling; a server answer (expired, restarted) ends it.
    if (error instanceof ApiError) {
      summary.status = "error";
      summary.error = error.detail;
    }
  }
  if (job.summary !== summary) return;
  if (visibleJob() === job) renderResult(job);
  scheduleSummaryPoll(job, summary);
}

async function startSummary() {
  const job = visibleJob();
  if (!modelled(job) || !config?.summaries || summaryBusy.has(job.summary?.status)) return;
  const source = summarySource(job);
  const summary = { status: "submitting", key: source.key, title: source.title };
  job.summary = summary;
  renderResult(job);
  try {
    applySummary(job, summary, await json("/api/summaries", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: source.text, language: source.language }),
    }));
  } catch (error) {
    summary.status = "error";
    summary.error = error instanceof ApiError ? error.detail : { code: "connectionError" };
    if (summary.error.code === "SUMMARY_QUOTA_EXCEEDED") await refreshQuota();
  }
  if (visibleJob() === job) renderResult(job);
  scheduleSummaryPoll(job, summary);
}

async function cancelSummary() {
  const job = visibleJob();
  const summary = job?.summary;
  if (!summary?.id || !summaryBusy.has(summary.status) || summary.cancelRequested) return;
  summary.cancelRequested = true;
  renderResult(job);
  try {
    await json(`/api/summaries/${encodeURIComponent(summary.id)}`, { method: "DELETE" });
  } catch {
    // The next poll shows whatever state the server kept.
  }
  clearTimeout(summary.timer);
  await pollSummary(job, summary);
}

function summaryText(summary) {
  const { title, paragraph, points, text } = summary.result;
  const lines = [];
  if (title) lines.push(title, "");
  if (paragraph) lines.push(paragraph, "");
  if (points.length) lines.push(...points.map((point) => `- ${point}`), "");
  if (!paragraph && !points.length) lines.push(text, "");
  lines.push(t("summaryNote"));
  return lines.join("\n");
}

async function copySummary() {
  const job = visibleJob();
  const summary = job?.summary;
  if (summary?.status !== "done") return;
  const text = summaryText(summary);
  try {
    await navigator.clipboard.writeText(text);
    summary.feedback = "copied";
  } catch {
    // Older in-app browsers: copy through a temporary field.
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    try {
      summary.feedback = document.execCommand("copy") ? "copied" : "summaryCopyFailed";
    } catch {
      summary.feedback = "summaryCopyFailed";
    }
    field.remove();
    if (summary.feedback !== "copied") {
      // Leave the summary selected so it can be copied by hand.
      const range = document.createRange();
      range.setStartBefore($("summary-name"));
      range.setEndAfter($("summary-points"));
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }
  }
  if (visibleJob() === job) renderResult(job);
}

function downloadSummary() {
  const job = visibleJob();
  const summary = job?.summary;
  if (summary?.status !== "done" || !formats) return;
  const base = summary.title || job.transcripts[0]?.title || "";
  const filename = formats.safeFilename(base ? `${base} - ${t("summaryFileName")}` : t("summaryFileName"), "txt");
  // Built and handed over before any await, so mobile browsers keep the download.
  deliverFile({ filename, mime: "text/plain;charset=utf-8", data: summaryText(summary) }, job);
}

$("summary-start").addEventListener("click", () => void startSummary());
$("summary-cancel").addEventListener("click", () => void cancelSummary());
$("summary-copy").addEventListener("click", () => void copySummary());
$("summary-download").addEventListener("click", downloadSummary);
$("summary-file").addEventListener("change", () => {
  const job = visibleJob();
  if (!modelled(job) || summaryBusy.has(job.summary?.status)) return;
  job.summaryFile = $("summary-file").value;
  renderResult(job);
});

function transcriptPath(job) {
  const expected = `${basePath(job)}/transcript`;
  if (job.result.transcript_url !== expected) throw new ApiError({ code: "NOT_FOUND" });
  return expected;
}

// Servers before the transcript endpoint only offer the rendered file: keep that path working.
async function loadTranscripts(job) {
  if (job.modelLoading || job.transcripts) return;
  job.modelLoading = true;
  job.feedback = "previewLoading";
  renderResult(job);
  try {
    const [data] = await Promise.all([json(transcriptPath(job)), loadFormats()]);
    if (!Array.isArray(data?.transcripts) || !data.transcripts.length) throw new Error("No transcripts");
    setModel(job, data.transcripts);
    job.feedback = undefined;
  } catch {
    job.feedback = undefined;
    if (/\.(txt|md)$/i.test(job.result.filename)) {
      job.modelLoading = false;
      await loadPreview(job);
    }
  } finally {
    job.modelLoading = false;
  }
  if (visibleJob() === job) renderResult(job);
}

function printTranscript(job) {
  const html = formats.printDocument(job.transcripts, exportOptions(job));
  if (compactDevice) {
    // Mobile browsers print the whole page from an iframe; a tab with the document works everywhere.
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const opened = window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return opened ? "pdfMobileHint" : "pdfBlocked";
  }
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  frame.addEventListener("load", () => {
    const view = frame.contentWindow;
    view.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 0));
    setTimeout(() => frame.remove(), 600000);
    view.focus();
    view.print();
  }, { once: true });
  frame.srcdoc = html;
  document.body.append(frame);
  return "pdfHint";
}

function schedulePoll(job) {
  clearTimeout(pollTimer);
  if (currentJob === job && job?.id && isBusy() && !polling && !job.cancelling) {
    pollTimer = setTimeout(() => poll(job), document.hidden ? 2500 : 1500);
  }
}

function updateJob(job, snapshot) {
  Object.assign(job, {
    status: snapshot.status, items: snapshot.items, progress: snapshot.progress,
    queuePosition: snapshot.queue_position, result: snapshot.result,
  });
  quota = snapshot.quota ?? quota;
  renderQuota();
  if (!isBusy()) {
    job.cancelRequested = false;
    showNotice(snapshot.status === "error" ? snapshot.error ?? { code: "INTERNAL" } : undefined);
    if (snapshot.status === "done" && !snapshot.result) showNotice({ code: "RESULT_EXPIRED" });
    void refreshQuota();
    if (job.result) void loadTranscripts(job);
  } else if (notice === "connectionError") {
    showNotice();
  }
  renderForm();
  renderJob();
}

async function poll(job) {
  if (currentJob !== job || !isBusy() || polling || job.cancelling) return;
  polling = true;
  try {
    const snapshot = await json(basePath(job));
    if (!job.cancelling && currentJob === job && isBusy()) updateJob(job, snapshot);
  } catch (error) {
    if (!job.cancelling && currentJob === job && isBusy()) {
      showNotice(error instanceof ApiError ? error.detail : "connectionError");
      if (error.detail?.code === "NOT_FOUND") {
        job.status = "error";
        renderForm();
        renderJob();
        void refreshQuota();
      }
    }
  } finally {
    polling = false;
    schedulePoll(currentJob);
  }
}

async function refreshQuota() {
  try {
    quota = await json("/api/quota");
  } catch {
    // Preserve the last available quota from the job response.
  } finally {
    quotaLoading = false;
    renderQuota();
  }
}

async function submit(event) {
  event.preventDefault();
  if (mode !== "server" || !config || isBusy()) return;
  const inputs = filledLinks();
  const urls = inputs.map((input) => input.value.trim());
  const badLink = urls.findIndex((value) => {
    try {
      return !/^https?:\/\//i.test(value) || !new URL(value).hostname;
    } catch {
      return true;
    }
  });
  if (badLink !== -1) {
    showNotice({ code: "URL_INVALID" });
    inputs[badLink].focus();
    return;
  }
  const count = urls.length + files.length;
  if (count > config.max_items || !count) {
    showNotice({ code: count ? "BATCH_TOO_LARGE" : "NO_INPUT" });
    return;
  }
  if (unsavedEdits() && !confirm(t("unsavedConfirm"))) return;
  const data = new FormData();
  data.set("urls", JSON.stringify(urls));
  for (const file of files) data.append("files", file, file.name);
  // The server still renders one file for clients without the transcript endpoint.
  const chosen = exportPreferences();
  const serverFormat = config.formats.includes(chosen.format) ? chosen.format : "txt";
  data.set("format", serverFormat);
  data.set("language", languageInput.value);
  data.set("timestamps", String(chosen.marks !== "none"));
  data.set("combine", String(count > 1 && chosen.output === "combined" && config.combinable.includes(serverFormat)));
  const job = {
    mode: "server", status: "submitting", items: [], cancelRequested: false,
  };
  currentJob = job;
  showNotice();
  renderForm();
  renderJob();
  try {
    const created = await json("/api/jobs", { method: "POST", body: data });
    job.id = created.job_id;
    job.items = created.items;
    job.status = "queued";
    renderJob();
    if (job.cancelRequested) await sendCancellation(job);
    else schedulePoll(job);
  } catch (error) {
    job.status = "error";
    showNotice(error instanceof ApiError ? error.detail : "connectionError");
    void refreshQuota();
    renderForm();
    renderJob();
  }
}

async function sendCancellation(job) {
  clearTimeout(pollTimer);
  job.cancelling = true;
  try {
    await json(basePath(job), { method: "DELETE" });
    // The job may have finished just before the server handled the cancellation.
    updateJob(job, await json(basePath(job)));
  } catch (error) {
    showNotice(error instanceof ApiError ? error.detail : "connectionError");
  } finally {
    job.cancelling = false;
    job.cancelRequested = false;
    renderJob();
    schedulePoll(job);
  }
}

function downloadPath(job) {
  const expected = `${basePath(job)}/download`;
  if (job.result.download_url !== expected) throw new ApiError({ code: "NOT_FOUND" });
  return expected;
}

async function loadPreview(job) {
  job.feedback = "previewLoading";
  renderResult(job);
  try {
    job.preview = await (await request(downloadPath(job))).text();
    job.feedback = undefined;
  } catch {
    job.feedback = "previewFailed";
  }
  if (visibleJob() === job) renderResult(job);
}

// iPhone and iPad, including the in-app browsers of Google, Instagram and others (all WebKit).
const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const inAppBrowser = /GSA\/|FBAN|FBAV|FB_IAB|Instagram|Line\/|LinkedInApp|Twitter|Snapchat|Pinterest|MicroMessenger|; wv\)/.test(navigator.userAgent);

function saveDataUrl(file, type) {
  const bytes = typeof file.data === "string" ? new TextEncoder().encode(file.data) : file.data;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const anchor = document.createElement("a");
  anchor.href = `data:${type};base64,${btoa(binary)}`;
  anchor.download = file.filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Hand a built file to the user. iOS in-app browsers ignore blob: downloads, so on iPhone and iPad
 * the share sheet offers "Save to Files", Drive or Mail; without it, a data: URL is tried instead.
 * Must run before any await: sharing and downloading need the tap that started them.
 */
function deliverFile(file, job) {
  const type = file.mime.split(";")[0];
  const blob = new Blob([file.data], { type: file.mime });
  if (appleMobile) {
    let shared;
    try {
      shared = new File([blob], file.filename, { type });
    } catch {
      shared = undefined;
    }
    if (shared && navigator.canShare?.({ files: [shared] })) {
      navigator.share({ files: [shared] }).catch((error) => {
        if (error?.name === "AbortError" || visibleJob() !== job) return; // closed by the user
        job.feedback = "inAppHint";
        renderResult(job);
      });
      return;
    }
    saveDataUrl(file, type);
    return;
  }
  saveBlob(blob, file.filename);
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Mobile download managers read the blob after the click returns; one second was too short.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function downloadResult() {
  const job = visibleJob();
  if (!job?.result || job.downloading || job.modelLoading) return;
  if (modelled(job)) {
    // Built here and saved before any await, so mobile browsers keep the download.
    try {
      const file = exportFile(job);
      if (file) {
        job.feedback = undefined;
        deliverFile(file, job);
      } else {
        job.feedback = printTranscript(job);
      }
      job.savedRevision = job.revision;
    } catch {
      job.feedback = "localFormatFailed";
    }
    renderResult(job);
    return;
  }
  job.downloading = true;
  renderResult(job);
  try {
    // Mobile browsers drop a blob download started after an await, so let the browser fetch the
    // attachment itself. The status check first keeps an expired result from opening a JSON page.
    const snapshot = await json(basePath(job));
    if (!snapshot.result) throw new ApiError({ code: "RESULT_EXPIRED" });
    if (mock) saveBlob(await (await request(downloadPath(job))).blob(), job.result.filename);
    else location.assign(downloadPath(job));
  } catch (error) {
    if (visibleJob() === job) showNotice(error instanceof ApiError ? error.detail : "connectionError");
  } finally {
    job.downloading = false;
    if (visibleJob() === job) renderResult(job);
  }
}

async function copyPreview() {
  const job = visibleJob();
  if (job?.preview === undefined) return;
  try {
    await navigator.clipboard.writeText(job.preview);
    job.feedback = "copied";
    job.savedRevision = job.revision;
  } catch {
    previewText.focus();
    previewText.select();
    try {
      job.feedback = document.execCommand("copy") ? "copied" : "copyFailed";
    } catch {
      job.feedback = "copyFailed";
    }
  }
  if (visibleJob() === job) renderResult(job);
}

function getWorker() {
  if (worker) return worker;
  const instance = new Worker(versioned("/assets/local-whisper-worker.js"), { type: "module" });
  instance.addEventListener("message", ({ data }) => {
    const job = currentJob;
    if (instance !== worker || job?.mode !== "local" || !isBusy()) return;
    switch (data.stage) {
      case "loading":
        job.status = "localLoading";
        job.progress = data.progress;
        break;
      case "initializing":
        job.status = "localInitializing";
        job.progress = undefined;
        break;
      case "ready":
        void decodeAndSend(job);
        return;
      case "transcribing":
        job.status = "transcribing";
        job.engine = data.engine;
        job.completed = data.completed;
        job.total = data.total;
        if (data.completed > 0) {
          job.lastSectionAt = performance.now();
          job.firstSectionAt ??= job.lastSectionAt;
        }
        job.progress = data.completed > 0 ? Math.min(0.99, data.completed / data.total) : undefined;
        break;
      case "done":
        void completeLocalJob(job, data);
        return;
      case "fallback":
        stopWorker();
        job.status = "localLoading";
        job.progress = undefined;
        job.completed = 0;
        job.firstSectionAt = undefined;
        try {
          sendLocalAudio(job, data.audio, "wasm");
        } catch {
          finishLocalJob(job, "error", "localFailed");
          return;
        }
        break;
      case "error":
        finishLocalJob(job, "error", data.reason === "empty" ? "localNoSpeech"
          : data.reason === "runtime" ? "localRuntimeMissing" : "localFailed");
        return;
      default:
        return;
    }
    renderJob();
  });
  instance.addEventListener("error", (event) => {
    event.preventDefault();
    if (instance === worker && currentJob?.mode === "local" && isBusy()) {
      finishLocalJob(currentJob, "error", "localFailed");
    }
  });
  worker = instance;
  return instance;
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
}

function sendLocalAudio(job, audio, device) {
  // Always ask for timing so subtitles and timestamps can be chosen after transcribing.
  getWorker().postMessage({ audio, ...job.options, timestamps: true, device, compact: compactDevice }, [audio.buffer]);
}

async function completeLocalJob(job, data) {
  job.status = "formatting";
  renderJob();
  try {
    await loadFormats();
    if (currentJob !== job || job.status !== "formatting") return;
    const { transcript, untimed } = formats.whisperTranscript({
      ...data, source: job.source, duration: job.duration,
      language: data.language || (job.options.language === "auto" ? "und" : job.options.language),
    });
    setModel(job, [transcript], { untimed });
    exportFile(job);
    job.result = { local: true };
    job.progress = 1;
    finishLocalJob(job, "done");
  } catch (error) {
    if (currentJob === job && job.status === "formatting") {
      finishLocalJob(job, "error", "localFormatFailed");
    }
  }
}

function finishLocalJob(job, status, error) {
  clearInterval(localClock);
  job.abort?.abort();
  if (compactDevice || status !== "done") stopWorker();
  if (compactDevice) {
    try { sessionStorage.removeItem(interruptedKey); } catch { /* Storage is optional. */ }
  }
  job.file = undefined;
  job.finishedAt = performance.now();
  job.status = status;
  showNotice(error);
  renderForm();
  renderJob();
}

async function readLocalAudio(file) {
  const sampleRate = 16000;
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const decoded = await context.decodeAudioData(await file.arrayBuffer());
  const channels = decoded.numberOfChannels;
  if (!decoded.length || !channels) throw new Error("Empty audio");
  const audio = decoded.getChannelData(0);
  if (channels === 1) return audio;
  // Mix in place to avoid another full-size PCM allocation for long files.
  for (let i = 0; i < audio.length; i += 1) audio[i] /= channels;
  for (let channel = 1; channel < channels; channel += 1) {
    const samples = decoded.getChannelData(channel);
    for (let i = 0; i < samples.length; i += 1) audio[i] += samples[i] / channels;
  }
  return audio;
}

async function checkMobileAudio(file) {
  if (file.size > mobileMaxBytes) return "localMobileLimit";
  const media = document.createElement("audio");
  const url = URL.createObjectURL(file);
  try {
    const duration = await new Promise((resolve) => {
      const timer = setTimeout(() => finish(NaN), 5000);
      function finish(value) {
        clearTimeout(timer);
        resolve(value);
      }
      media.onloadedmetadata = () => finish(media.duration);
      media.onerror = () => finish(NaN);
      media.preload = "metadata";
      media.src = url;
    });
    if (Number.isFinite(duration) && duration > 0) return duration > mobileMaxSeconds ? "localMobileLimit" : undefined;
    // Some short MediaRecorder clips do not carry a duration in their header.
    return file.size <= 1024 * 1024 ? undefined : "localDurationUnknown";
  } finally {
    media.onerror = media.onloadedmetadata = null;
    media.removeAttribute("src");
    media.load();
    URL.revokeObjectURL(url);
  }
}

function validLink(value) {
  try {
    return /^https?:\/\//i.test(value) && Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

// The server downloads the link and returns 16 kHz mono MP3; Whisper then runs here as for a file.
async function fetchLinkAudio(job, link) {
  job.abort = new AbortController();
  const response = await request("/api/browser-audio", {
    method: "POST", signal: job.abort.signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify(compactDevice ? { url: link, max_s: mobileMaxSeconds } : { url: link }),
  });
  const blob = await response.blob();
  job.abort = undefined;
  let title = "audio";
  try {
    title = decodeURIComponent(response.headers.get("X-Audio-Title") || "") || title;
  } catch {
    // Keep the generic name for a malformed header.
  }
  return new File([blob], `${title}.mp3`, { type: "audio/mpeg" });
}

async function submitLocal(event) {
  event.preventDefault();
  const link = localUrlInput.value.trim();
  const picked = localFileInput.files[0];
  if (mode !== "local" || (!picked && !link) || isBusy() || !localSupported) return;
  if (link && !validLink(link)) {
    showNotice({ code: "URL_INVALID" });
    localUrlInput.focus();
    return;
  }
  if (unsavedEdits() && !confirm(t("unsavedConfirm"))) return;
  const job = {
    mode: "local", source: link || picked.name, file: link ? undefined : picked,
    status: link ? "localFetching" : "localReading", items: [], startedAt: performance.now(), completed: 0,
    options: { language: localLanguageInput.value },
  };
  currentJob = job;
  showNotice();
  renderForm();
  renderJob();
  localClock = setInterval(() => showLocalTiming(visibleJob()), 1000);
  if (link) {
    try {
      job.file = await fetchLinkAudio(job, link);
    } catch (error) {
      if (currentJob !== job || !isBusy()) return;
      const detail = error instanceof ApiError ? error.detail : "connectionError";
      finishLocalJob(job, "error", compactDevice && detail.code === "TOO_LONG" ? "localMobileLimit" : detail);
      return;
    }
    if (currentJob !== job || !isBusy()) return;
    job.source = job.file.name;
  }
  const file = job.file;
  if (compactDevice) {
    try { sessionStorage.setItem(interruptedKey, "1"); } catch { /* Storage is optional. */ }
    try {
      const problem = await checkMobileAudio(file);
      if (currentJob !== job || !isBusy()) return;
      if (problem) {
        finishLocalJob(job, "error", problem);
        return;
      }
      // Initialize first so decoded PCM is not resident during model allocation.
      job.status = "localLoading";
      renderJob();
      getWorker().postMessage({ prepare: true, compact: true, device: "wasm" });
    } catch {
      if (currentJob === job && isBusy()) finishLocalJob(job, "error", "localFailed");
    }
    return;
  }
  await decodeAndSend(job);
}

async function decodeAndSend(job) {
  job.status = "localReading";
  renderJob();
  let audio;
  try {
    audio = await readLocalAudio(job.file);
  } catch {
    if (currentJob === job && isBusy()) finishLocalJob(job, "error", "localDecodeFailed");
    return;
  }
  if (currentJob !== job || !isBusy()) return;
  job.duration = audio.length / 16000;
  if (compactDevice && job.duration > mobileMaxSeconds) {
    finishLocalJob(job, "error", "localMobileLimit");
    return;
  }
  job.status = compactDevice ? "transcribing" : "localLoading";
  renderJob();
  try {
    sendLocalAudio(job, audio, query.get("engine") === "wasm" ? "wasm" : "auto");
  } catch {
    finishLocalJob(job, "error", "localFailed");
  }
}

function loadServerConfig() {
  if (configLoading || config) return;
  if (location.protocol === "file:" && !mock) {
    quotaLoading = false;
    renderQuota();
    showNotice("insecureFileMode");
    return;
  }
  configLoading = true;
  void (async () => {
    try {
      const loaded = await json("/api/config");
      // Establish the cookie before enabling job submission.
      await refreshQuota();
      config = loaded;
      renderAudioLanguages();
      renderForm();
      const shown = visibleJob();
      if (shown?.result) renderResult(shown);
    } catch {
      config = undefined;
      quotaLoading = false;
      renderQuota();
      if (mode === "server") showNotice("loadConfigFailed");
    } finally {
      configLoading = false;
    }
  })();
}

function chooseMode(value) {
  if (isBusy()) return;
  mode = value;
  showNotice(mode === "local" && !localSupported ? "localUnsupported" : undefined);
  renderQuota();
  renderForm();
  renderJob();
  if (mode === "server") loadServerConfig();
}

form.addEventListener("submit", submit);
localForm.addEventListener("submit", submitLocal);
localUrlInput.addEventListener("input", renderForm);
localFileInput.addEventListener("change", () => {
  showNotice();
  renderForm();
});
for (const button of modeButtons) {
  button.addEventListener("click", () => chooseMode(button.dataset.mode));
}
linkEntries.addEventListener("input", inputsChanged);
$("add-link").addEventListener("click", addLink);
for (const button of [$("upload-button"), $("choose-files")]) {
  button.addEventListener("click", () => fileInput.click());
}
fileInput.addEventListener("change", () => {
  receiveFiles(fileInput.files);
  fileInput.value = "";
});
dropArea.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  if (!isBusy() && config) dropArea.classList.add("is-dragging");
});
dropArea.addEventListener("dragleave", (event) => {
  if (!dropArea.contains(event.relatedTarget)) dropArea.classList.remove("is-dragging");
});
dropArea.addEventListener("drop", (event) => {
  event.preventDefault();
  dropArea.classList.remove("is-dragging");
  receiveFiles(event.dataTransfer.files);
});
languageInput.addEventListener("change", () => {
  preferences.language = languageInput.value;
  savePreferences();
  renderForm();
});
cancelButton.addEventListener("click", () => {
  const job = currentJob;
  if (!isBusy() || job.cancelRequested) return;
  if (job.mode === "local") {
    finishLocalJob(job, "cancelled");
    return;
  }
  job.cancelRequested = true;
  renderJob();
  if (job.id) void sendCancellation(job);
});
for (const [input, field] of [[exportFormatInput, "exportFormat"], [exportMarksInput, "exportMarks"], [exportOutputInput, "exportOutput"]]) {
  input.addEventListener("change", () => {
    const job = visibleJob();
    if (!modelled(job)) return;
    job[field] = input.value;
    job.feedback = undefined;
    // Opened subtitle files start from the other subtitle format: that is not the user's usual choice.
    if (job.kind !== "subtitles" || field !== "exportFormat") saveExportPreferences(job);
    renderResult(job);
  });
}
function subtitleChanged(name, value) {
  const job = visibleJob();
  if (!modelled(job)) return;
  job.exportSubtitles = { ...job.exportSubtitles, [name]: value };
  if (name !== "shift") {
    const { shift, ...kept } = job.exportSubtitles;
    preferences.subtitles = kept;
    savePreferences();
  }
  job.feedback = undefined;
  renderResult(job);
}

for (const [id, name] of [["sub-line-chars", "lineChars"], ["sub-max-lines", "maxLines"], ["sub-max-seconds", "maxSeconds"]]) {
  $(id).addEventListener("change", () => subtitleChanged(name, Number($(id).value)));
}
let shiftTimer;
$("sub-shift").addEventListener("input", () => {
  clearTimeout(shiftTimer);
  shiftTimer = setTimeout(() => {
    const value = Number($("sub-shift").value);
    subtitleChanged("shift", Number.isFinite(value) ? Math.max(-3600, Math.min(3600, value)) : 0);
  }, 300);
});

/** Open an SRT or VTT file in the result panel: it never leaves the browser. */
async function openSubtitles(file) {
  if (!file || isBusy()) return;
  if (unsavedEdits() && !confirm(t("unsavedConfirm"))) return;
  if (file.size > 5 * 1024 * 1024) {
    showNotice("subtitleTooLarge");
    return;
  }
  let transcript;
  try {
    const [content] = await Promise.all([file.text(), loadFormats()]);
    transcript = formats.parseSubtitles(content, file.name);
  } catch {
    showNotice("subtitleInvalid");
    return;
  }
  const job = { mode, kind: "subtitles", status: "done", items: [], source: file.name, result: { local: true } };
  // Converting is the usual reason to open a subtitle file: start from the other subtitle format.
  setModel(job, [transcript], { format: /\.vtt$/i.test(file.name) ? "srt" : "vtt" });
  currentJob = job;
  showNotice();
  renderForm();
  renderJob();
  $("result-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  $("result-heading").focus({ preventScroll: true });
}

$("open-subtitles").addEventListener("click", () => $("subtitle-file").click());
$("subtitle-file").addEventListener("change", () => {
  const file = $("subtitle-file").files[0];
  $("subtitle-file").value = "";
  void openSubtitles(file);
});

function editorJob() {
  const job = visibleJob();
  return modelled(job) ? job : undefined;
}

function rebuildEditor(job, status = "") {
  job.editorEpoch = (job.editorEpoch ?? 0) + 1;
  job.editorStatus = status;
  renderResult(job);
}

$("editor").addEventListener("toggle", () => {
  const job = editorJob();
  if (job && $("editor").open) renderEditorList(job);
});
$("editor-file").addEventListener("change", () => {
  const job = editorJob();
  if (!job) return;
  job.editorFile = Number($("editor-file").value) || 0;
  job.editorShown = editorPage;
  rebuildEditor(job);
});
let findTimer;
$("editor-find").addEventListener("input", () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => {
    const job = editorJob();
    if (!job) return;
    job.editorQuery = $("editor-find").value;
    job.editorShown = editorPage;
    rebuildEditor(job);
  }, 200);
});
$("editor-replace-all").addEventListener("click", () => {
  const job = editorJob();
  if (!job) return;
  const { patches, count } = editing.replaceAll(job.transcripts, $("editor-find").value, $("editor-replace").value);
  if (!job.history.commit(job.transcripts, patches)) return;
  edited(job);
  rebuildEditor(job, count === 1 ? t("editorReplacedOne") : t("editorReplaced", { count }));
});
$("editor-undo").addEventListener("click", () => {
  const job = editorJob();
  if (!job || !job.history.undo(job.transcripts)) return;
  edited(job);
  rebuildEditor(job, t("editorUndone"));
});
$("editor-more").addEventListener("click", () => {
  const job = editorJob();
  if (!job) return;
  job.editorShown += editorPage;
  renderEditorList(job);
});
const segmentList = $("segment-list");
segmentList.addEventListener("focusin", ({ target }) => {
  if (target.matches(".segment-text")) target.dataset.before = target.value;
});
segmentList.addEventListener("input", ({ target }) => {
  const job = editorJob();
  if (!job || !target.matches(".segment-text")) return;
  fitHeight(target);
  // Live text for the preview; the change is recorded for undo when the field loses focus.
  job.transcripts[job.editorFile].segments[Number(target.dataset.segment)].text = target.value;
  job.editorStatus = "";
  edited(job);
});
segmentList.addEventListener("change", ({ target }) => {
  const job = editorJob();
  if (!job || !target.matches(".segment-text")) return;
  const s = Number(target.dataset.segment);
  const segment = job.transcripts[job.editorFile].segments[s];
  segment.text = target.dataset.before ?? segment.text;
  job.history.commit(job.transcripts, [editing.editPatch(job.transcripts, job.editorFile, s, target.value)]);
  target.dataset.before = target.value;
  $("editor-undo").disabled = job.history.size === 0;
});
let fitTimer;
addEventListener("resize", () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => segmentList.querySelectorAll("textarea").forEach(fitHeight), 150);
});
addEventListener("beforeunload", (event) => {
  if (unsavedEdits()) event.preventDefault();
});
downloadButton.addEventListener("click", downloadResult);
copyButton.addEventListener("click", copyPreview);
document.addEventListener("visibilitychange", () => schedulePoll(currentJob));
$("local-language").value = ["auto", "en", "es", "pt"].includes(preferences.language) ? preferences.language : "auto";
document.querySelector(".mode-switch").hidden = mock || location.protocol === "file:";
translate();
chooseMode(mode);
if (pageKind === "youtube" && mode === "server" && !location.hash) {
  $("source-1").focus({ preventScroll: true });
}
if (compactDevice) {
  try {
    if (sessionStorage.getItem(interruptedKey)) {
      sessionStorage.removeItem(interruptedKey);
      showNotice("localInterrupted");
    }
  } catch { /* Storage is optional. */ }
}

function createMockApi() {
    const mime = {
        txt: "text/plain",
        md: "text/markdown",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        srt: "application/x-subrip",
        vtt: "text/vtt",
        zip: "application/zip",
    };
    const config = {
        formats: ["txt", "md", "docx", "srt", "vtt"],
        combinable: ["txt", "md", "docx"],
        max_items: 5,
        max_file_min: 120,
        max_upload_mb: 500,
        languages: ("auto en es pt fr de it hi af am ar as az ba be bg bn bo br bs ca cs cy da " +
            "el et eu fa fi fo gl gu ha haw he hr ht hu hy id is ja jw ka kk km kn ko la lb ln " +
            "lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps ro ru sa sd si sk sl " +
            "sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh").split(" "),
    };
    const phases = ["queued", "checking", "downloading", "transcribing", "formatting", "done"];
    const progress = [0, 0.05, 0.24, 0.66, 0.93, 1];
    const duration = 12;
    const resets = 18720;
    const jobs = new Map();
    const encode = new TextEncoder();
    let sequence = 0;
    let active = null;
    let usedSeconds = 0;
    const json = (value, status = 200) => new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
    });
    const error = (code, params = {}) => ({ code, message: code, params });
    const fail = (code, status, params) => json({ error: error(code, params) }, status);
    const quota = () => ({
        limit_min: 120,
        used_min: usedSeconds / 60,
        remaining_min: Math.max(0, 120 - usedSeconds / 60),
        resets_in_s: usedSeconds > 0 ? resets : 0,
    });

    function sample(job, index, source) {
        const spanish = job.language === "es";
        const lines = spanish
            ? ["Esta es una transcripción de ejemplo.", "Puedes elegir el formato después de transcribir.",
               "Los subtítulos se dividen en frases cortas y equilibradas para que se lean con comodidad."]
            : ["This is a sample transcript.", "You can choose the format after transcribing.",
               "Subtitles are split into short, balanced sentences so they are comfortable to read."];
        return {
            title: `${spanish ? "Ejemplo" : "Sample"} ${index + 1}`, source, language: job.language === "auto" ? "en" : job.language,
            duration_s: duration, segments: lines.map((text, i) => ({ start: i * 4, end: i * 4 + 4, text })),
        };
    }

    function render(job, items) {
        const words = job.language === "es"
            ? "Esta es una transcripción de ejemplo. Puedes copiarla o descargarla."
            : "This is a sample transcript. You can copy or download it.";
        if (job.format === "srt") return encode.encode(`1\n00:00:00,000 --> 00:00:12,000\n${words}\n`);
        if (job.format === "vtt") return encode.encode(`WEBVTT\n\n00:00:00.000 --> 00:00:12.000\n${words}\n`);

        const content = `${job.timestamps ? "[00:00] " : ""}${words}`;
        const headings = items.map(({ index }) => `${job.language === "es" ? "Ejemplo" : "Sample"} ${index + 1}`);
        if (job.format === "docx") {
            return formats.makeDocument(headings.flatMap((heading) => [heading, content]));
        }
        const prefix = job.format === "md" ? "## " : "";
        return encode.encode(headings.map((heading) => `${prefix}${heading}\n\n${content}\n`).join("\n"));
    }

    function finish(job) {
        const successes = job.items.filter((item) => !job.failed.has(item.index));
        job.completed = Date.now();
        active = null;
        if (!successes.length) {
            job.error = error("UNAVAILABLE");
            return;
        }

        const zipped = successes.length > 1 && !job.combine;
        const extension = zipped ? "zip" : job.format;
        const filename = `sample-transcript.${extension}`;
        if (zipped) {
            const files = successes.map((item) => ({
                name: `sample-${item.index + 1}.${job.format}`,
                data: render(job, [item]),
            }));
            job.file = formats.packZip(files);
        } else {
            job.file = render(job, successes);
        }
        usedSeconds += duration * successes.length;
        job.result = {
            filename, mime: mime[extension], size: job.file.length, download_url: `/api/jobs/${job.id}/download`,
            transcript_url: `/api/jobs/${job.id}/transcript`,
        };
        job.transcripts = successes.map(({ index, source }) => sample(job, index, source));
    }

    function create(form) {
        if (active) return fail("JOB_ACTIVE", 409);
        const urls = JSON.parse(form.get("urls") || "[]");
        const files = form.getAll("files");
        const format = form.get("format") || "txt";
        if (urls.some((url) => url.toLowerCase().includes("quota"))) {
            return fail("QUOTA_EXCEEDED", 429, { remaining_min: 0, resets_in_s: resets });
        }
        if (!config.formats.includes(format)) return fail("BAD_FORMAT", 400);
        const sources = urls.concat(files.map((file) => file.name));
        if (!sources.length) return fail("NO_INPUT", 400);
        if (sources.length > config.max_items) return fail("BATCH_TOO_LARGE", 400, { max_items: config.max_items });
        if (files.some((file) => file.size > config.max_upload_mb * 1024 * 1024)) {
            return fail("TOO_LARGE", 413, { max_mb: config.max_upload_mb });
        }
        if (usedSeconds + duration * sources.length > 120 * 60) {
            return fail("QUOTA_EXCEEDED", 429, { remaining_min: quota().remaining_min, resets_in_s: resets });
        }

        const id = `mock-job-${++sequence}`;
        const items = sources.map((source, index) => ({
            index, source, title: null, duration_s: null, status: "pending", error: null,
        }));
        const failed = new Set();
        urls.forEach((url, index) => {
            if (url.toLowerCase().includes("unavailable")) failed.add(index);
        });
        jobs.set(id, {
            id, items, failed, format, phase: 0, completed: 0, error: null, result: null, file: null,
            cancelled: false,
            combine: form.get("combine") === "true" && config.combinable.includes(format),
            timestamps: form.get("timestamps") === "true",
            language: form.get("language"),
        });
        active = id;
        return json({ job_id: id, items }, 202);
    }

    function snapshot(job) {
        const phase = job.phase;
        if (!job.cancelled && phase === phases.length - 1 && !job.completed) finish(job);
        const status = job.cancelled ? "cancelled" : job.error ? "error" : phases[phase];
        const items = job.items.map((item) => {
            const unavailable = phase >= 2 && job.failed.has(item.index);
            const itemStatus = ["pending", "pending", "downloading", "transcribing", "done", "done"][phase];
            return {
                ...item,
                duration_s: phase > 1 && !unavailable ? duration : null,
                status: unavailable || job.cancelled ? "error" : itemStatus,
                error: unavailable ? error("UNAVAILABLE") : job.cancelled ? error("CANCELLED") : null,
            };
        });
        if (!job.cancelled && phase < phases.length - 1) job.phase += 1;
        return json({
            status, progress: progress[phase], queue_position: status === "queued" ? 1 : 0,
            items, result: job.result, error: job.cancelled ? error("CANCELLED") : job.error, quota: quota(),
        });
    }

    return async function mockApi(path, options = {}) {
        options.signal?.throwIfAborted();
        const method = options.method || "GET";
        if (path === "/api/health" && method === "GET") return json({ ok: true, version: "1" });
        if (path === "/api/config" && method === "GET") return json(config);
        if (path === "/api/quota" && method === "GET") return json(quota());
        if (path === "/api/jobs" && method === "POST") return create(options.body);

        await loadFormats();
        const route = /^\/api\/jobs\/(mock-job-\d+)(\/download|\/transcript)?$/.exec(path);
        const job = route && jobs.get(route[1]);
        if (!job) return fail("NOT_FOUND", 404);
        if (route[2] && method === "GET") {
            if (!job.result) return fail("NOT_FOUND", 404);
            if (Date.now() - job.completed >= 3600000) return fail("RESULT_EXPIRED", 404);
            if (route[2] === "/transcript") return json({ version: 1, transcripts: job.transcripts });
            return new Response(job.file, { headers: {
                "Content-Type": job.result.mime,
                "Content-Disposition": `attachment; filename="${job.result.filename}"`,
            } });
        }
        if (!route[2] && method === "DELETE") {
            if (active === job.id) {
                job.cancelled = true;
                active = null;
            }
            return json({ ok: true });
        }
        if (!route[2] && method === "GET") return snapshot(job);
        return fail("NOT_FOUND", 404);
    };
}
})();
