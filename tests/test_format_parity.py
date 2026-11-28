"""The browser renderer (static/assets/formats.mjs) must produce what app/formats.py produces.

Both sides compare against tests/fixtures/formats/expected.json, generated from the Python renderer.
After a deliberate change to app/formats.py, regenerate it with:

    UPDATE_FORMAT_FIXTURES=1 python -m pytest tests/test_format_parity.py
"""
from __future__ import annotations

import io
import json
import os
from pathlib import Path
from typing import Any

from docx import Document

from app.formats import render, render_combined, safe_filename
from app.models import Segment, Transcript

FIXTURES = Path(__file__).parent / "fixtures" / "formats"


def _transcript(data: dict[str, Any]) -> Transcript:
    return Transcript(
        title=data["title"], source=data["source"], language=data["language"], duration_s=data["duration_s"],
        segments=[Segment(s["start"], s["end"], s["text"]) for s in data["segments"]],
    )


def _paragraphs(data: bytes) -> list[str]:
    return [p.text for p in Document(io.BytesIO(data)).paragraphs]


def outputs() -> dict[str, Any]:
    cases = json.loads((FIXTURES / "cases.json").read_text(encoding="utf-8"))
    transcripts = {name: _transcript(data) for name, data in cases["transcripts"].items()}
    out: dict[str, Any] = {}
    for name, t in transcripts.items():
        for timestamps in (True, False):
            mode = "ts" if timestamps else "plain"
            for fmt in ("txt", "md"):
                out[f"{name}.{fmt}.{mode}"] = render(t, fmt, timestamps).data.decode("utf-8")
            out[f"{name}.docx.{mode}"] = _paragraphs(render(t, "docx", timestamps).data)
        for fmt in ("srt", "vtt"):
            out[f"{name}.{fmt}"] = render(t, fmt, True).data.decode("utf-8")
        out[f"{name}.filename"] = render(t, "txt", True).filename
    combined = [transcripts[name] for name in cases["combined"]]
    for timestamps in (True, False):
        mode = "ts" if timestamps else "plain"
        for fmt in ("txt", "md"):
            out[f"combined.{fmt}.{mode}"] = render_combined(combined, fmt, timestamps).data.decode("utf-8")
        out[f"combined.docx.{mode}"] = _paragraphs(render_combined(combined, "docx", timestamps).data)
    for index, title in enumerate(cases["filenames"]):
        for ext in ("txt", "docx"):
            out[f"filename.{index}.{ext}"] = safe_filename(title, ext)
    return out


def test_python_renderer_matches_shared_fixtures() -> None:
    expected_path = FIXTURES / "expected.json"
    actual = outputs()
    if os.environ.get("UPDATE_FORMAT_FIXTURES"):
        expected_path.write_text(json.dumps(actual, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    expected = json.loads(expected_path.read_text(encoding="utf-8"))
    assert actual == expected
