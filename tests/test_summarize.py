"""Tests for app.summarize and the summary quota in app.quota. No network: fake providers and
httpx.MockTransport."""
from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path

import httpx
import pytest

from app import quota
from app import summarize as sm
from app import transcribe as tr
from app.config import Settings
from app.models import AppError

SECRET = "TOP-SECRET-TRANSCRIPT-TEXT"


def make_settings(tmp_path: Path, **overrides) -> Settings:
    values = dict(data_dir=str(tmp_path), secret_key="s", hash_salt="h", groq_api_key="gk",
                  cf_account_id="acc", cf_api_token="ct")
    values.update(overrides)
    return Settings(**values)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    def apply(**overrides) -> Settings:
        current = make_settings(tmp_path, **overrides)
        monkeypatch.setattr(quota, "settings", current)
        monkeypatch.setattr(sm, "settings", current)
        return current

    apply()

    async def no_sleep(_seconds: float) -> None:
        return None

    monkeypatch.setattr(tr, "_sleep", no_sleep)
    return apply


def identity(name: str = "a") -> quota.Identity:
    return quota.Identity(f"cookie-{name}", f"fp-{name}", f"ip-{name}", "signed", False)


def words(count: int, word: str = "palabra") -> str:
    sentences = []
    for index in range(0, count, 10):
        sentences.append(" ".join([word] * min(10, count - index)) + ".")
    return " ".join(sentences)


class FakeProvider:
    def __init__(self, name: str, answers: list | None = None, rate: float = 1.0) -> None:
        self.name = name
        self.answers = list(answers or [])
        self.calls: list[tuple[str, str, int]] = []
        self.rate = rate

    def estimate(self, prompt_chars: int, max_tokens: int) -> float:
        return (prompt_chars / 3.5 + max_tokens) * self.rate

    def cost(self, completion: sm.Completion) -> float | None:
        total = completion.tokens_in + completion.tokens_out
        return total * self.rate if total else None

    async def complete(self, system: str, user: str, max_tokens: int) -> sm.Completion:
        self.calls.append((system, user, max_tokens))
        answer = self.answers.pop(0) if self.answers else FINAL
        if isinstance(answer, Exception):
            raise answer
        return answer


FINAL = sm.Completion("Tema: La cooperativa\n\nUn párrafo de resumen.\n\nPuntos clave:\n- Uno\n- Dos", 100, 50)


async def run_one(manager: sm.SummaryManager, user: quota.Identity, text: str, language: str = "es"):
    await manager.start()
    try:
        view = await manager.submit(user, text, language)
        for _ in range(200):
            snap = manager.snapshot(view["summary_id"], user)
            if snap["status"] not in {"queued", "running"}:
                return snap
            await asyncio.sleep(0.01)
        raise AssertionError("summary did not finish")
    finally:
        await manager.close()


# ---------------------------------------------------------------- text helpers

def test_split_text_respects_limit_and_sentences() -> None:
    text = " ".join(f"Frase número {i} con varias palabras." for i in range(200))
    chunks = sm.split_text(text, limit=500)
    assert all(len(chunk) <= 500 for chunk in chunks)
    assert " ".join(chunks) == text
    assert all(chunk.endswith(".") for chunk in chunks)


def test_split_text_without_punctuation_falls_back_to_words() -> None:
    text = " ".join(["palabra"] * 1000)
    chunks = sm.split_text(text, limit=300)
    assert len(chunks) > 1 and all(len(chunk) <= 300 for chunk in chunks)
    assert " ".join(chunks) == text


def test_split_text_short_text_is_one_chunk() -> None:
    assert sm.split_text("  Hola. Chau.  ") == ["Hola. Chau."]


def test_clean_output_removes_reasoning_markdown_and_normalizes_bullets() -> None:
    raw = "<think>pensando…</think>\n## **Tema:** Algo\n\n\n\nTexto **con** énfasis.\n* uno\n• dos\n– tres"
    assert sm.clean_output(raw) == "Tema: Algo\n\nTexto con énfasis.\n- uno\n- dos\n- tres"
    assert sm.clean_output("<think>never closed") == ""


def test_parse_summary_handles_labels() -> None:
    parsed = sm.parse_summary(sm.clean_output(FINAL.text))
    assert parsed == {"title": "La cooperativa", "paragraph": "Un párrafo de resumen.",
                      "points": ["Uno", "Dos"]}
    english = sm.parse_summary("Topic: Water\n\nSummary: It rains.\n\nKey points:\n- Wet")
    assert english == {"title": "Water", "paragraph": "It rains.", "points": ["Wet"]}


def test_language_name() -> None:
    assert sm.language_name("es") == "Spanish"
    assert sm.language_name("pt-BR") == "Portuguese"
    assert sm.language_name("") == "the same language as the transcript"
    assert sm.language_name("xx") == "the same language as the transcript"


# ---------------------------------------------------------------- pacer

@pytest.mark.asyncio
async def test_pacer_waits_for_the_minute_window(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    sleeps: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    monkeypatch.setattr(sm, "_sleep", fake_sleep)
    pacer = sm.RatePacer(7500, clock=lambda: now[0])
    await pacer.acquire(6000)
    now[0] += 10
    await pacer.acquire(1000)
    assert sleeps == []
    await pacer.acquire(6000)  # would be 13,000 in the window: waits until the first call leaves it
    assert sleeps and now[0] >= 1060
    big = sm.RatePacer(100, clock=lambda: now[0])
    await big.acquire(500)  # larger than the limit: goes alone on an empty window
    sleeps.clear()
    await big.acquire(500)
    assert sum(sleeps) >= 59


# ---------------------------------------------------------------- quota

@pytest.mark.asyncio
async def test_summary_quota_counts_refunds_and_resets(env, monkeypatch) -> None:
    now = [1_800_000_000.0]
    monkeypatch.setattr(quota, "time", type("Clock", (), {"time": staticmethod(lambda: now[0])}))
    user = identity()
    assert (await quota.summary_view(user))["summaries_left"] == 2
    await quota.reserve_summary(user, "s1")
    now[0] += 100
    await quota.reserve_summary(user, "s2")
    with pytest.raises(AppError) as caught:
        await quota.reserve_summary(user, "s3")
    assert caught.value.code == "SUMMARY_QUOTA_EXCEEDED" and caught.value.http_status == 429
    assert caught.value.params["resets_in_s"] == 24 * 3600 - 100
    await quota.refund_summary("s2")
    assert (await quota.summary_view(user))["summaries_left"] == 1
    now[0] += 24 * 3600
    assert (await quota.summary_view(user))["summaries_left"] == 2


@pytest.mark.asyncio
async def test_summary_quota_shared_ip_allows_multiplier(env) -> None:
    shared = [quota.Identity(f"c{i}", f"f{i}", "same-ip", "s", False) for i in range(4)]
    for index, user in enumerate(shared[:3]):
        await quota.reserve_summary(user, f"a{index}")
        await quota.reserve_summary(user, f"b{index}")
    with pytest.raises(AppError):
        await quota.reserve_summary(shared[3], "x")  # IP limit is 2 x 3 = 6


@pytest.mark.asyncio
async def test_provider_budget_caps_and_adjusts(env) -> None:
    env(groq_summary_tokens_day=1000)
    assert await quota.reserve_provider("groq", 800)
    assert not await quota.reserve_provider("groq", 300)
    await quota.adjust_provider("groq", -500)
    assert await quota.provider_used("groq") == 300
    assert await quota.reserve_provider("groq", 700)
    await quota.adjust_provider("groq", -5000)
    assert await quota.provider_used("groq") == 0
    assert await quota.reserve_provider("groq", 10, day="2030-01-02")
    assert await quota.provider_used("groq", day="2030-01-02") == 10


# ---------------------------------------------------------------- manager

@pytest.mark.asyncio
async def test_single_part_summary(env) -> None:
    groq = FakeProvider("groq")
    manager = sm.SummaryManager(providers=lambda: [groq])
    snap = await run_one(manager, identity(), words(200))
    assert snap["status"] == "done" and snap["parts"] == 1
    assert snap["result"]["title"] == "La cooperativa"
    assert snap["result"]["points"] == ["Uno", "Dos"]
    assert snap["result"]["provider"] == "groq"
    system, user, max_tokens = groq.calls[0]
    assert "Spanish" in system and user.startswith("<material>") and max_tokens == sm.FINAL_MAX_TOKENS
    assert manager.tasks[snap["summary_id"]].text == ""


@pytest.mark.asyncio
async def test_multi_part_summary_uses_notes(env, monkeypatch) -> None:
    monkeypatch.setattr(sm, "CHUNK_CHARS", 400)
    text = words(300)
    expected_chunks = len(sm.split_text(text, 400))
    assert expected_chunks > 1
    notes = [sm.Completion(f"- nota {i}", 10, 5) for i in range(1, expected_chunks + 1)]
    groq = FakeProvider("groq", notes + [FINAL])
    manager = sm.SummaryManager(providers=lambda: [groq])
    snap = await run_one(manager, identity(), text)
    assert snap["status"] == "done"
    assert snap["parts"] == expected_chunks + 1 == len(groq.calls)
    final_user = groq.calls[-1][1]
    assert "Part 1:\n- nota 1" in final_user and f"part {expected_chunks} of {expected_chunks}" in groq.calls[expected_chunks - 1][0]


@pytest.mark.asyncio
async def test_falls_back_to_cloudflare_on_provider_error(env) -> None:
    groq = FakeProvider("groq", [AppError("PROVIDER_ERROR", "x", http_status=502)])
    cloudflare = FakeProvider("cloudflare")
    manager = sm.SummaryManager(providers=lambda: [groq, cloudflare])
    snap = await run_one(manager, identity(), words(200))
    assert snap["status"] == "done" and snap["result"]["provider"] == "cloudflare"
    assert await quota.provider_used("groq") == 0  # the failed call's estimate is returned
    assert await quota.provider_used("cloudflare") == 150


@pytest.mark.asyncio
async def test_falls_back_when_groq_answer_is_empty(env) -> None:
    groq = FakeProvider("groq", [sm.Completion("<think>only thinking</think>", 10, 10)])
    cloudflare = FakeProvider("cloudflare")
    manager = sm.SummaryManager(providers=lambda: [groq, cloudflare])
    snap = await run_one(manager, identity(), words(200))
    assert snap["result"]["provider"] == "cloudflare"


@pytest.mark.asyncio
async def test_exhausted_daily_cap_skips_provider(env) -> None:
    env(groq_summary_tokens_day=10)
    groq, cloudflare = FakeProvider("groq"), FakeProvider("cloudflare")
    manager = sm.SummaryManager(providers=lambda: [groq, cloudflare])
    snap = await run_one(manager, identity(), words(200))
    assert snap["result"]["provider"] == "cloudflare" and groq.calls == []


@pytest.mark.asyncio
async def test_no_provider_left_refunds_the_user(env) -> None:
    env(groq_summary_tokens_day=10, cf_summary_neurons_day=10)
    user = identity()
    manager = sm.SummaryManager(providers=lambda: [FakeProvider("groq"), FakeProvider("cloudflare")])
    snap = await run_one(manager, user, words(200))
    assert snap["status"] == "error" and snap["error"]["code"] == "SUMMARY_UNAVAILABLE"
    assert (await quota.summary_view(user))["summaries_left"] == 2


@pytest.mark.asyncio
async def test_submit_validation(env) -> None:
    manager = sm.SummaryManager(providers=lambda: [FakeProvider("groq")])
    user = identity()
    await manager.start()
    try:
        with pytest.raises(AppError) as caught:
            await manager.submit(user, words(20), "es")
        assert caught.value.code == "SUMMARY_TOO_SHORT"
        env(summary_max_chars=1000)
        with pytest.raises(AppError) as caught:
            await manager.submit(user, words(500), "es")
        assert caught.value.code == "SUMMARY_TOO_LONG" and caught.value.http_status == 413
        env(summary_enabled=False)
        with pytest.raises(AppError) as caught:
            await manager.submit(user, words(200), "es")
        assert caught.value.code == "SUMMARY_DISABLED"
    finally:
        await manager.close()
    assert (await quota.summary_view(user))["summaries_left"] == 2


@pytest.mark.asyncio
async def test_disabled_without_credentials(env) -> None:
    env(groq_api_key="", cf_account_id="", cf_api_token="")
    assert sm.configured_providers() == []
    assert not sm.SummaryManager().enabled()
    env(groq_api_key="", cf_api_token="")
    assert sm.configured_providers() == []
    env(groq_api_key="")
    assert [p.name for p in sm.configured_providers()] == ["cloudflare"]


@pytest.mark.asyncio
async def test_one_active_summary_per_user_and_owner_check(env) -> None:
    gate = asyncio.Event()

    class Slow(FakeProvider):
        async def complete(self, system, user, max_tokens):
            await gate.wait()
            return FINAL

    manager = sm.SummaryManager(providers=lambda: [Slow("groq")])
    user = identity()
    await manager.start()
    try:
        view = await manager.submit(user, words(200), "es")
        with pytest.raises(AppError) as caught:
            await manager.submit(user, words(200), "es")
        assert caught.value.code == "SUMMARY_ACTIVE"
        with pytest.raises(AppError) as caught:
            manager.snapshot(view["summary_id"], identity("other"))
        assert caught.value.code == "NOT_FOUND"
        gate.set()
        for _ in range(100):
            if manager.snapshot(view["summary_id"], user)["status"] == "done":
                break
            await asyncio.sleep(0.01)
        assert manager.snapshot(view["summary_id"], user)["status"] == "done"
    finally:
        await manager.close()


@pytest.mark.asyncio
async def test_cancel_queued_refunds_and_running_does_not(env) -> None:
    gate = asyncio.Event()

    class Slow(FakeProvider):
        async def complete(self, system, user, max_tokens):
            await gate.wait()
            return FINAL

    manager = sm.SummaryManager(providers=lambda: [Slow("groq")])
    first, second = identity("a"), identity("b")
    await manager.start()
    try:
        running = await manager.submit(first, words(200), "es")
        for _ in range(50):
            await asyncio.sleep(0.01)
        queued = await manager.submit(second, words(200), "es")
        assert manager.snapshot(queued["summary_id"], second)["queue_position"] == 1
        await manager.cancel(queued["summary_id"], second)
        assert manager.snapshot(queued["summary_id"], second)["status"] == "cancelled"
        assert (await quota.summary_view(second))["summaries_left"] == 2
        await manager.cancel(running["summary_id"], first)
        gate.set()
        for _ in range(100):
            await asyncio.sleep(0.01)
        snap = manager.snapshot(running["summary_id"], first)
        # The only call was already in flight: it finishes, no refund either way.
        assert snap["status"] in {"done", "cancelled"}
        assert (await quota.summary_view(first))["summaries_left"] == 1
    finally:
        await manager.close()


@pytest.mark.asyncio
async def test_results_expire(env) -> None:
    now = [0.0]
    manager = sm.SummaryManager(providers=lambda: [FakeProvider("groq")], clock=lambda: now[0])
    snap = await run_one(manager, identity(), words(200))
    now[0] += sm.RESULT_TTL_S + 1
    manager.sweep()
    assert snap["summary_id"] not in manager.tasks


@pytest.mark.asyncio
async def test_text_never_reaches_logs_or_disk(env, tmp_path, caplog) -> None:
    caplog.set_level(logging.DEBUG)
    groq = FakeProvider("groq", [AppError("PROVIDER_ERROR", "x", http_status=502)])
    manager = sm.SummaryManager(providers=lambda: [groq, FakeProvider("cloudflare")])
    await run_one(manager, identity(), words(200) + f" {SECRET}.")
    assert SECRET not in caplog.text
    for path in tmp_path.rglob("*"):
        if path.is_file():
            assert SECRET.encode() not in path.read_bytes()


# ---------------------------------------------------------------- HTTP providers

@pytest.mark.asyncio
async def test_groq_chat_request_and_usage(env) -> None:
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={
            "choices": [{"message": {"content": "Hola"}}],
            "usage": {"prompt_tokens": 120, "completion_tokens": 30},
        })

    provider = sm.GroqChat(transport=httpx.MockTransport(handler))
    completion = await provider.complete("sys", "user", 500)
    assert completion == sm.Completion("Hola", 120, 30)
    assert provider.cost(completion) == 150
    assert seen["url"] == sm.GROQ_CHAT_URL and seen["auth"] == "Bearer gk"
    body = seen["body"]
    assert body["model"] == "openai/gpt-oss-120b" and body["max_completion_tokens"] == 500
    assert body["reasoning_effort"] == "low" and body["include_reasoning"] is False
    assert body["messages"][0] == {"role": "system", "content": "sys"}


@pytest.mark.asyncio
async def test_groq_chat_error_is_provider_error(env) -> None:
    provider = sm.GroqChat(transport=httpx.MockTransport(lambda r: httpx.Response(400, json={})))
    with pytest.raises(AppError) as caught:
        await provider.complete("s", "u", 10)
    assert caught.value.code == "PROVIDER_ERROR"


@pytest.mark.asyncio
async def test_cloudflare_chat_formats_and_neurons(env) -> None:
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        if "choices" in seen:
            return httpx.Response(200, json={"success": True, "result": {
                "choices": [{"message": {"content": "Vía choices"}}]}})
        seen["choices"] = True
        return httpx.Response(200, json={"success": True, "result": {
            "response": "Hola", "usage": {"prompt_tokens": 1_000_000, "completion_tokens": 1_000_000}}})

    provider = sm.CloudflareChat(transport=httpx.MockTransport(handler))
    completion = await provider.complete("sys", "user", 300)
    assert completion.text == "Hola"
    assert provider.cost(completion) == pytest.approx(31_876 + 50_488)
    assert seen["url"].endswith("/accounts/acc/ai/run/@cf/mistralai/mistral-small-3.1-24b-instruct")
    assert seen["body"]["max_tokens"] == 300
    second = await provider.complete("sys", "user", 300)
    assert second.text == "Vía choices" and provider.cost(second) is None


@pytest.mark.asyncio
async def test_cloudflare_chat_success_false(env) -> None:
    provider = sm.CloudflareChat(transport=httpx.MockTransport(
        lambda r: httpx.Response(200, json={"success": False, "errors": [{"message": SECRET}]})))
    with pytest.raises(AppError) as caught:
        await provider.complete("s", "u", 10)
    assert caught.value.code == "PROVIDER_ERROR" and SECRET not in caught.value.message


def test_parse_summary_strips_echoed_numbering() -> None:
    parsed = sm.parse_summary("1. El agua\n\n2. Llueve mucho.\n\n- Mojado")
    assert parsed == {"title": "El agua", "paragraph": "Llueve mucho.", "points": ["Mojado"]}


@pytest.mark.asyncio
async def test_shutdown_refunds_running_and_queued(env) -> None:
    class Hang(FakeProvider):
        async def complete(self, system, user, max_tokens):
            await asyncio.Event().wait()

    manager = sm.SummaryManager(providers=lambda: [Hang("groq")])
    first, second = identity("a"), identity("b")
    await manager.start()
    running = await manager.submit(first, words(200), "es")
    for _ in range(50):
        await asyncio.sleep(0.01)
    queued = await manager.submit(second, words(200), "es")
    await manager.close()
    for user, view in ((first, running), (second, queued)):
        assert manager.snapshot(view["summary_id"], user)["status"] == "cancelled"
        assert (await quota.summary_view(user))["summaries_left"] == 2


@pytest.mark.asyncio
async def test_unexpected_provider_exception_falls_back(env) -> None:
    groq = FakeProvider("groq", [ValueError("boom")])
    manager = sm.SummaryManager(providers=lambda: [groq, FakeProvider("cloudflare")])
    snap = await run_one(manager, identity(), words(200))
    assert snap["result"]["provider"] == "cloudflare"
    assert await quota.provider_used("groq") == 0


@pytest.mark.parametrize(("text", "code"), [
    ("Hoy hablamos con Marta, que coordina la cooperativa de reciclaje en el barrio. Todo empezó cuando "
     "cerró una fábrica y quedaron sin trabajo unas cuarenta personas, pero no se rindieron y con los "
     "vecinos armaron un grupo que hoy es muy conocido en la ciudad.", "es"),
    ("Today we talk with Marta, who coordinates the recycling cooperative La Esquina in San Vicente. It "
     "all began when a factory closed and about forty people lost their jobs, but they did not give up "
     "and with their neighbors they built a group that is now well known in the city.", "en"),
    ("Hoje falamos com a Marta, que coordena a cooperativa de reciclagem do bairro. Tudo começou quando "
     "uma fábrica fechou e cerca de quarenta pessoas ficaram sem trabalho, mas elas não desistiram e com "
     "os vizinhos montaram um grupo que hoje é muito conhecido na cidade.", "pt"),
    ("Marta Ibarra La Esquina San Vicente 2017 2020", ""),
])
def test_guess_language(text: str, code: str) -> None:
    assert sm.guess_language(text) == code


@pytest.mark.asyncio
async def test_unknown_language_is_guessed_for_the_prompt(env) -> None:
    groq = FakeProvider("groq")
    manager = sm.SummaryManager(providers=lambda: [groq])
    english = " ".join(["The city asked them to run the collection and they bought their first truck."] * 12)
    await run_one(manager, identity(), english, language="")
    assert "Write in English" in groq.calls[0][0]
