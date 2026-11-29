"""Check a running instance; --public-audio and --summary explicitly use the real paid/quota APIs."""
from __future__ import annotations

import argparse
import hashlib
import io
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit

import httpx

PUBLIC_AUDIO = ("https://huggingface.co/datasets/Narsil/asr_dummy/resolve/"
                "8d141c84e3f84c54cd7bbaa851d24edd0f559734/1.flac")
PUBLIC_AUDIO_SHA256 = "30885601173f96b0d8ddd020dc959b055c6c1582b85a33e3fcab8c4b08ed94c2"
# An invented interview fragment: long enough to summarize, with nothing private in it.
SUMMARY_SAMPLE = (
    "Hoy conversamos con la coordinadora de una cooperativa de reciclaje de barrio. Contó que empezaron en "
    "2017, después del cierre de una fábrica, con once personas y un carro prestado. En 2020 firmaron un "
    "convenio con la municipalidad para recolectar residuos separados en tres barrios y compraron un camión "
    "usado. Hoy son treinta y cuatro asociados y procesan unas sesenta toneladas por mes, sobre todo cartón "
    "y botellas de plástico. Siete de cada diez pesos que ganan vienen de vender el material y el resto del "
    "pago municipal. Su próximo objetivo es una cinta de clasificación para que nadie tenga que separar "
    "agachado todo el día. Los mayores problemas son los precios, que cambian todo el tiempo porque hay "
    "pocos compradores, y el galpón alquilado, cuyo contrato vence pronto. Para quien quiera empezar algo "
    "parecido, recomendó juntarse con otras cooperativas y cuidar la asamblea mensual."
)


def check_summary(client: httpx.Client) -> None:
    """One real summary (uses a summary from the quota and provider tokens). Never prints its text."""
    response = client.post("/api/summaries", json={"text": SUMMARY_SAMPLE, "language": "es"})
    response.raise_for_status()
    summary_id = response.json()["summary_id"]
    deadline = time.monotonic() + 240
    while time.monotonic() < deadline:
        view = client.get(f"/api/summaries/{summary_id}").raise_for_status().json()
        if view["status"] not in {"queued", "running"}:
            break
        time.sleep(2)
    else:
        client.delete(f"/api/summaries/{summary_id}")
        raise TimeoutError("The summary did not finish within 240 seconds.")
    if view["status"] != "done":
        code = (view.get("error") or {}).get("code", "UNKNOWN")
        raise RuntimeError(f"Summary failed: {code}")
    result = view["result"]
    assert result["title"] and len(result["points"]) >= 3, "Summary is missing its parts"
    print(f"OK real summary; provider={result['provider']}; points={len(result['points'])}; "
          f"summaries_left={view['quota']['summaries_left']}")


def check(base_url: str, public_audio: bool = False, audio_file: Path | None = None,
          summary: bool = False) -> None:
    parsed = urlsplit(base_url)
    if (parsed.scheme not in {"http", "https"} or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or parsed.path not in {"", "/"} or parsed.query or parsed.fragment):
        raise ValueError("Use an http(s) base URL without credentials.")
    with httpx.Client(base_url=base_url.rstrip("/"), timeout=30, trust_env=False) as client:
        for path in ("/", "/privacidad/", "/terminos/", "/acerca-de/", "/contacto/",
                     "/youtube-a-texto/", "/video-a-texto/", "/audio-de-whatsapp-a-texto/", "/generar-subtitulos/", "/transcribir-entrevistas/", "/en/",
                     "/robots.txt", "/sitemap.xml", "/assets/fonts/InterVariable.ttf",
                     "/assets/formats.mjs", "/assets/editor.mjs",
                     "/assets/vendor/transformers.min.js",
                     "/assets/vendor/ort-wasm-simd-threaded.asyncify.wasm",
                     "/assets/vendor/ort-wasm-simd-threaded.wasm"):
            with client.stream("GET", path) as response:
                response.raise_for_status()
                assert next(response.iter_bytes(), b""), f"Empty resource: {path}"
            print(f"OK {path}")
        assert client.get("/api/health").raise_for_status().json()["ok"] is True
        config = client.get("/api/config").raise_for_status().json()
        assert set(config["formats"]) == {"txt", "md", "docx", "srt", "vtt"}
        before_response = client.get("/api/quota").raise_for_status()
        assert before_response.headers["cache-control"] == "no-store"
        before = before_response.json()
        assert {"limit_min", "used_min", "remaining_min", "resets_in_s"} <= before.keys()
        assert before["remaining_min"] >= 0 and client.cookies.get("tid")
        print(f"OK API and quota (remaining_min={before['remaining_min']:.3f})")
        assert isinstance(config.get("summaries"), bool), "Missing summary configuration"
        assert {"summaries_limit", "summaries_left", "summaries_resets_in_s"} <= before.keys()
        print(f"OK summaries available={config['summaries']} (summaries_left={before['summaries_left']})")
        if summary:
            if not config["summaries"]:
                raise RuntimeError("Summaries are disabled on this server.")
            check_summary(client)
        if not public_audio and audio_file is None:
            return
        if audio_file is not None:
            if audio_file.stat().st_size > 10 * 1024 * 1024:
                raise ValueError("The smoke fixture must be smaller than 10 MiB.")
            audio = audio_file.read_bytes()
            filename = audio_file.name
        else:
            # Download a bounded public fixture on the test client, then upload it normally.
            with httpx.stream("GET", PUBLIC_AUDIO, follow_redirects=True, timeout=60) as response:
                response.raise_for_status()
                data = bytearray()
                for block in response.iter_bytes():
                    data.extend(block)
                    if len(data) > 10 * 1024 * 1024:
                        raise ValueError("Public fixture exceeds 10 MiB.")
            audio, filename = bytes(data), "public-speech.flac"
            if hashlib.sha256(audio).hexdigest() != PUBLIC_AUDIO_SHA256:
                raise ValueError("Public fixture checksum mismatch.")
        print(f"Fixture bytes={len(audio)} sha256={hashlib.sha256(audio).hexdigest()}")
        response = client.post("/api/jobs", data={"format": "docx", "timestamps": "true",
                               "language": "auto"}, files={"files": (filename, audio)})
        response.raise_for_status()
        job_id = response.json()["job_id"]
        deadline = time.monotonic() + 600
        try:
            while time.monotonic() < deadline:
                result = client.get(f"/api/jobs/{job_id}").raise_for_status().json()
                if result["status"] in {"done", "error", "cancelled"}:
                    break
                time.sleep(3)
            else:
                raise TimeoutError("Transcription did not finish within 600 seconds.")
            if result["status"] != "done":
                code = (result.get("error") or {}).get("code", "UNKNOWN")
                raise RuntimeError(f"Server transcription failed: {code}")
            from docx import Document
            download_path = result["result"]["download_url"]
            if not download_path.startswith("/api/jobs/") or "://" in download_path:
                raise ValueError("Unexpected download URL.")
            document = client.get(download_path).raise_for_status().content
            paragraphs = Document(io.BytesIO(document)).paragraphs
            assert any(p.text.strip() for p in paragraphs[2:]), "DOCX has no transcript body"
            # The editor and browser-side formats read the same transcript as data.
            transcript_path = result["result"].get("transcript_url", "")
            if transcript_path != f"/api/jobs/{job_id}/transcript":
                raise ValueError("Unexpected transcript URL.")
            data = client.get(transcript_path).raise_for_status().json()
            segments = data["transcripts"][0]["segments"]
            assert segments and all(s["text"] and 0 <= s["start"] <= s["end"] for s in segments), "Bad transcript data"
            after = client.get("/api/quota").raise_for_status().json()
            assert after["used_min"] > before["used_min"], "Quota was not charged"
            assert result["items"][0]["duration_s"] > 0
            print(f"OK real transcription -> DOCX -> download; segments={len(segments)}; bytes={len(document)}; "
                  f"quota_delta_min={after['used_min'] - before['used_min']:.4f}")
        finally:
            # A completed result remains available for its normal TTL. Cancel unfinished work.
            snapshot = client.get(f"/api/jobs/{job_id}")
            if snapshot.is_success and snapshot.json()["status"] not in {"done", "error", "cancelled"}:
                client.delete(f"/api/jobs/{job_id}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    fixture = parser.add_mutually_exclusive_group()
    fixture.add_argument("--public-audio", action="store_true",
                         help="Use a public speech sample and consume real server quota/provider usage")
    fixture.add_argument("--audio-file", type=Path)
    parser.add_argument("--summary", action="store_true",
                        help="Make one real summary (uses one summary from the quota and provider tokens)")
    args = parser.parse_args()
    try:
        check(args.base_url, args.public_audio, args.audio_file, args.summary)
    except Exception as error:
        # Never expose exception payloads, response bodies, URLs or credentials.
        print(f"FAILED ({type(error).__name__}); check service configuration and health.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
