#!/usr/bin/env python3
"""Refresh Model Value Explorer's static data: per-provider pricing + AA index.

Pricing sources (Nous Portal, OpenRouter, Google AI Studio) and the capability source
(Artificial Analysis) are fetched, cached individually under ``data/sources/`` with their own
TTL, then joined into ``data/models.json`` + ``data/manifest.json``. The web app (MVE-02) never
calls the network; it reads only the JSON baked here.

Adding a pricing provider means adding one ``SourceSpec`` (role "pricing"), one fetcher in
``FETCHERS`` and one normaliser in ``NORMALISERS`` — the join, manifest and summary pick it up
from the registry. Front end counterpart: ``app/src/lib/types.ts`` (key, label, provider list)
and one colour token in ``app/src/styles.css``.

Usage
    python3 scripts/refresh.py                     # refresh anything past its TTL
    python3 scripts/refresh.py --force             # refetch every source
    python3 scripts/refresh.py --source aa_index   # consider one source (TTL still honoured)
    python3 scripts/refresh.py --source aa_index --force   # refetch only that source
    python3 scripts/refresh.py --summary           # only the per-source result summary
    python3 scripts/refresh.py --force --json      # machine-readable summary on stdout
    python3 scripts/refresh.py --data-dir <dir>    # redirect all writes to an alternate dir

Cache envelope (every file in data/sources/):
    {"fetched_at": ISO-8601, "expires_at": ISO-8601, "count": N, "data": {...}}

Units — READ THIS BEFORE RENDERING PRICES
    Every numeric price in data/models.json and data/sources/*.json is normalised to
    **USD per 1,000,000 tokens** (float). Nous and OpenRouter publish USD-per-token decimal
    strings; they are multiplied by 1e6 here. Google AI Studio already publishes USD-per-1M
    figures ("$4.00"), which are parsed as-is. The front end can compute
    ``tokens / 1e6 * price`` directly. ``manifest.json["pricing_unit"]`` repeats this.

Absent is not zero
    ``input_cache_read`` / ``input_cache_write`` are OMITTED from a pricing object when the
    provider does not publish that field (e.g. Nous ``openai/gpt-5.5-pro`` has no cache-read
    price). A missing key means "no cache discount for this model"; treat it as a fallback to
    the input price, never as 0. Likewise ``aa_index: null`` means "Artificial Analysis has no
    numeric index for this model" — it is not 0 and never an invented estimate.

Credentials
    Nous Portal pricing is read through the local hermes_cli package, which resolves its API
    key from the local hermes auth store (see README "Credential handling"). This script never
    prints, logs or writes a credential: only the key's presence (bool) is ever reported.

Exit codes
    0 success (a failed source falls back to its committed snapshot / null pricing)
    1 every configured source failed to produce usable data
    2 bad usage (e.g. unknown --source name)
"""

from __future__ import annotations

import argparse
import concurrent.futures
import html
import json
import math
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from tempfile import NamedTemporaryFile

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "data"
SOURCES_DIR = DATA_DIR / "sources"
MODELS_PATH = DATA_DIR / "models.json"
MANIFEST_PATH = DATA_DIR / "manifest.json"

PRICING_UNIT = "usd_per_million_tokens"
PER_TOKEN_TO_PER_MILLION = 1_000_000

# Upstream field names, kept identical across both providers so the join is symmetric.
PRICE_FIELDS = ("prompt", "completion", "input_cache_read", "input_cache_write")

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) model-value-explorer/0.1 (static data build)"
)
HTTP_TIMEOUT = 45

# Where the Nous Portal catalog comes from on a Hermes host. The credential itself is resolved
# inside hermes_cli (local hermes auth store) and is never handled by this script.
HERMES_AGENT_DIR = os.path.expanduser("~/.hermes/hermes-agent")

OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"

# Google AI Studio serves its pricing docs as raw markdown; the HTML price tables live inside it.
GOOGLE_PRICING_URL = "https://aistudio.google.com/docs/pricing.md"
# Model ids are namespaced like every other provider's, so a model also sold on OpenRouter
# merges into one canonical record with prices from both.
GOOGLE_ID_PREFIX = "google/"
GO_SECTION_RE = re.compile(r"(?m)^## (.*)$")
# Backticked model id linking to the model card, e.g. [`gemini-4-carbon`](/docs/models/...)
GO_MODEL_LINK_RE = re.compile(r"\[`([^`]+)`\]\(/docs/models/[^)]+\)")
GO_TABLE_RE = re.compile(r"<table.*?</table>", re.S)
GO_ROW_RE = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S)
GO_CELL_RE = re.compile(r"<t[hd][^>]*>(.*?)</t[hd]>", re.S)
GO_PRICE_RE = re.compile(r"\$([0-9][0-9,]*(?:\.[0-9]+)?)")
# Cells billing in minutes/seconds/hours describe audio, live or cache-storage prices; their
# numbers do not mean USD per 1M tokens and must never be read as if they did.
GO_NON_TOKEN_UNITS = ("/min", "/sec", "per minute", "per second", "per hour")
# Per-image billing ("$30.00 (images)", "$0.067 per 1K image") marks image-generation models.
# Multimodal input labels like "$0.25 (text / image / video)" are plain token prices and must
# NOT be disqualified — hence this narrow pattern rather than a bare "image" substring test.
GO_IMAGE_UNIT_RE = re.compile(r"\(images\)|per\s+[\d.,]*\s*\w*\s*images?\b", re.I)
# "through D" includes D, "starting D" begins on D; the date group is empty when unreadable.
GO_DATE_PHRASE = r"\b(through|starting)\b(?:\s+([A-Za-z]+ \d{1,2}, \d{4})\b)?"
GO_DATE_RE = re.compile(GO_DATE_PHRASE, re.I)
GO_ANY_DATE_RE = re.compile(
    r"\b(?:January|February|March|April|May|June|July|August|September|October|November"
    r"|December) \d{1,2}, \d{4}\b",
    re.I,
)
GO_MEDIA_LABEL_RE = re.compile(r"\([^)]*\b(?:audio|video|images?)\b[^)]*\)", re.I)
# Cache cells append the storage rate ("$1.00 / 1,000,000 tokens per hour (storage price)")
# to the cache-read price; the storage clause and its own date phrase are stripped before the
# cell is read.
GO_STORAGE_CLAUSE_RE = re.compile(
    r"\$[0-9.,]+\s*/\s*1,000,000 tokens per hour(?: \(storage price\))?"
    rf"(?:\s*{GO_DATE_PHRASE}\.?)?",
    re.I,
)

AA_SITEMAP_URL = "https://artificialanalysis.ai/sitemap.xml"
AA_MODEL_URL = "https://artificialanalysis.ai/models/{slug}"
AA_SLUG_RE = re.compile(r"https://artificialanalysis\.ai/models/([A-Za-z0-9._%+-]+)")
AA_WORKERS = 8
AA_TIMEOUT = 45
AA_RETRIES = 3
# Sanity cap on how large one release entry object may be before it is treated as a runaway
# brace match rather than an entry (measured entries are < 2 KB; pages are ~700 KB).
AA_MAX_ENTRY_BYTES = 200_000
AA_INDEX_RE = re.compile(r'"intelligenceIndex"\s*:\s*(null|-?[0-9]+(?:\.[0-9]+)?)')
AA_SLUG_TOKEN_RE = re.compile(r"[A-Za-z0-9._\-]")

# AA slug -> provider model id, for the cases where AA's slug does not normalise onto the
# model part of any provider id (verified against live data on 2026-12-28).
AA_SLUG_MODEL_OVERRIDES = {
    "mistral-5-0-flash": "mistralai/mistral-5-flash",
    "amazon-ergo": "amazon/ergo-1.0",
    "reflection-beam": "reflection/beam-1.0-501b-a23b",
    "tencent-hy4": "tencent/hy4",
    "tencent-hy4-flash": "tencent/hy4-flash",
    "mistral-5-0-nano": "mistralai/mistral-5-nano",
    "mistral-large-4": "mistralai/mistral-large-4-0",
    "ernie-5-5-flash": "baidu/ernie-5.5-flash-preview",
    "muse-glimmer": "meta/muse-glimmer-30b",
    # AA's undated page follows DeepSeek's newest build; the undated provider id stays on 0910.
    "deepseek-v4-1-flash": "deepseek/deepseek-v4.1-flash-1214",
}

# Ambiguous: Artificial Analysis has both `muse-wonder` and `muse-wonder-full` while Nous
# Portal lists only one `muse-wonder`. Assigning the "full" score would be a guess.
AA_SLUG_SKIP = frozenset({"muse-wonder-full"})

# A dated build in an AA display name, e.g. "DeepSeek V4.1 Flash 1214".
AA_BUILD_RE = re.compile(r"\b\d{4}\b")


# --------------------------------------------------------------------------- sources


@dataclass(frozen=True)
class SourceSpec:
    name: str
    ttl_hours: float
    provider: str
    path: Path
    role: str  # "pricing" -> feeds provider_pricing; "capability" -> attaches to model ids


SOURCES: tuple[SourceSpec, ...] = (
    SourceSpec(
        "nous_pricing", 24.0, "nous", SOURCES_DIR / "nous_pricing.json", "pricing"
    ),
    SourceSpec(
        "openrouter_pricing",
        24.0,
        "openrouter",
        SOURCES_DIR / "openrouter_pricing.json",
        "pricing",
    ),
    SourceSpec(
        "google_pricing",
        24.0,
        "google",
        SOURCES_DIR / "google_pricing.json",
        "pricing",
    ),
    SourceSpec("aa_index", 168.0, "aa", SOURCES_DIR / "aa_index.json", "capability"),
)
SOURCES_BY_NAME = {s.name: s for s in SOURCES}

# The provider list the join and the app iterate — derived, so a new pricing SourceSpec flows
# through without touching the join.
PROVIDERS: tuple[str, ...] = tuple(s.provider for s in SOURCES if s.role == "pricing")


# --------------------------------------------------------------------------- time


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def parse_timestamp(value: object) -> datetime | None:
    """Parse an ISO-8601 stamp tolerantly (trailing Z, missing offset, space separator)."""
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        text = text.replace(" ", "T", 1) if " " in text and "T" not in text else text
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            return None
    else:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def source_is_fresh(
    envelope: object, ttl_hours: float, now: datetime | None = None
) -> bool:
    """True when a cached envelope may be reused (its TTL has not elapsed).

    ``expires_at`` wins when present and parseable; otherwise the age is measured against
    ``ttl_hours`` from ``fetched_at``. Missing / unreadable / unparseable metadata is stale, so
    a corrupt cache file triggers a refetch rather than being trusted.
    """
    now = now or utc_now()
    if not isinstance(envelope, dict):
        return False
    expires = parse_timestamp(envelope.get("expires_at"))
    if expires is not None:
        return now < expires
    fetched = parse_timestamp(envelope.get("fetched_at"))
    if fetched is None:
        return False
    return (now - fetched).total_seconds() < float(ttl_hours) * 3600.0


# --------------------------------------------------------------------------- pricing


def per_million_price(raw: object) -> float | None:
    """USD-per-token decimal string -> USD-per-1M-tokens float; None when unusable."""
    if raw is None or isinstance(raw, bool):
        return None
    text = str(raw).strip()
    if not text:
        return None
    try:
        value = Decimal(text)
    except (InvalidOperation, ValueError):
        return None
    if value.is_nan() or value.is_infinite() or value < 0:
        return None
    price = round(float(value * PER_TOKEN_TO_PER_MILLION), 10)
    return price if math.isfinite(price) else None


def clean_pricing(
    raw: object, fields: tuple[str, ...] = PRICE_FIELDS
) -> dict[str, float]:
    """Keep only known price fields, converted to $/1M. Absent upstream key -> absent here."""
    out: dict[str, float] = {}
    if not isinstance(raw, dict):
        return out
    for field_name in fields:
        if field_name not in raw:
            continue
        value = per_million_price(raw.get(field_name))
        if value is not None:
            out[field_name] = value
    return out


def normalise_nous(pricing: dict) -> dict[str, dict]:
    """Nous catalog -> {model_id: {name, pricing{...}}}."""
    out: dict[str, dict] = {}
    for model_id, entry in pricing.items():
        if not isinstance(model_id, str) or not isinstance(entry, dict):
            continue
        record: dict = {"name": entry.get("name") or model_id}
        prices = clean_pricing(entry)
        if prices:
            record["pricing"] = prices
        out[model_id] = record
    return out


def normalise_openrouter(models: list) -> dict[str, dict]:
    """OpenRouter /api/v1/models -> {model_id: {name, pricing, context_window, modalities}}."""
    out: dict[str, dict] = {}
    for entry in models:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            continue
        model_id = entry["id"]
        record: dict = {"name": entry.get("name") or model_id}
        prices = clean_pricing(entry.get("pricing"))
        if prices:
            record["pricing"] = prices
        context = entry.get("context_length")
        if (
            isinstance(context, (int, float))
            and not isinstance(context, bool)
            and context > 0
        ):
            record["context_window"] = int(context)
        arch = entry.get("architecture")
        if isinstance(arch, dict):
            modalities = set()
            for key in ("input_modalities", "output_modalities"):
                values = arch.get(key)
                if isinstance(values, list):
                    modalities.update(str(v) for v in values if isinstance(v, str))
            if modalities:
                record["modalities"] = sorted(modalities)
        out[model_id] = record
    return out


def _clean_google_cell(cell: str) -> str:
    # Only real tags: tier labels carry a literal "<= 200k".
    text = re.sub(r"</?[A-Za-z][^>]*>", " ", cell)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _google_in_effect(clause: str, today: date) -> bool:
    """Whether every date phrase in ``clause`` covers ``today``; ValueError if unreadable."""
    for phrase in GO_DATE_RE.finditer(clause):
        day = datetime.strptime(phrase.group(2) or "", "%B %d, %Y").date()
        if today > day if phrase.group(1).lower() == "through" else today < day:
            return False
    return True


def _is_media_only(clause: str) -> bool:
    label = GO_MEDIA_LABEL_RE.search(clause)
    return label is not None and "text" not in label.group(0).lower()


def _google_cell_price(cell: str, today: date) -> float | None:
    """Paid-tier cell -> USD per 1M tokens (published in that unit already).

    None when the cell is not a plain token price: "Not available" / "Free of charge" are
    absence, never zero; minute/second/hour or per-image billing describes audio, live, image
    or storage prices. Otherwise the first amount in effect on ``today``, judged by the date
    phrase following it; None when none is, or a date cannot be read. Amounts labelled only as
    audio, image or video are passed over. Tiered cells ("$2.00, prompts <= 200k tokens $4.00,
    prompts > 200k") give the base (<= 200k) price.
    """
    if not cell or cell.lower().startswith(("not available", "free of charge")):
        return None
    cell = GO_STORAGE_CLAUSE_RE.sub("", cell)
    if any(unit in cell.lower() for unit in GO_NON_TOKEN_UNITS):
        return None
    if GO_IMAGE_UNIT_RE.search(cell):
        return None
    amounts = list(GO_PRICE_RE.finditer(cell))
    if not amounts or GO_DATE_RE.search(cell[: amounts[0].start()]):
        return None
    # A date worded any other way ("after", "until") could make the amount wrong today.
    if len(GO_ANY_DATE_RE.findall(cell)) > sum(
        1 for phrase in GO_DATE_RE.finditer(cell) if phrase.group(2)
    ):
        return None
    ends = [m.start() for m in amounts[1:]] + [len(cell)]
    clauses = [
        (amount, clause)
        for amount, clause in (
            (amount, cell[amount.end() : end]) for amount, end in zip(amounts, ends)
        )
        if not _is_media_only(clause)
    ]
    dated = [bool(GO_DATE_RE.search(clause)) for _, clause in clauses]
    if any(dated) and not all(dated):
        return None  # no telling whether the undated amount still applies
    try:
        for amount, clause in clauses:
            if _google_in_effect(clause, today):
                return float(amount.group(1).replace(",", ""))
    except ValueError:
        return None
    return None


def _google_name_segments(title: str) -> list[str]:
    """Section heading -> model name(s): anchor, markdown links and emoji removed."""
    title = re.sub(r"\{#[^}]*\}", "", title)
    title = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", title)
    title = re.sub(r"[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]", "", title)
    return [
        p.strip() for p in re.split(r",\s*(?:and\s+)?|\s+and\s+", title) if p.strip()
    ]


def _google_table_prices(table: str, today: date) -> dict[str, float]:
    """Standard-tier table -> {prompt, completion, input_cache_read}; absent fields omitted.

    Empty when any output is billed as audio, video or images.
    """
    prices: dict[str, float] = {}
    for row in GO_ROW_RE.findall(table):
        cells = [_clean_google_cell(c) for c in GO_CELL_RE.findall(row)]
        if len(cells) < 2:
            continue
        if sum(1 for cell in cells[1:] if GO_PRICE_RE.search(cell)) > 1:
            continue  # several priced columns: which one is the base price is a guess
        label, paid = cells[0], cells[-1]
        if label.startswith("Input price"):
            field = "prompt"
        elif label.startswith("Output price"):
            if GO_MEDIA_LABEL_RE.search(paid):
                return {}
            field = "completion"
        elif label.startswith("Context caching"):
            field = "input_cache_read"
        else:
            continue
        value = _google_cell_price(paid, today)
        if value is not None:
            prices.setdefault(field, value)
    return prices


def normalise_google_pricing(
    markdown: str, today: date | None = None
) -> dict[str, dict]:
    """Google AI Studio pricing markdown -> {google/<id>: {name, pricing{...}}}.

    Each model-id link takes the first price table that follows it: sections with one table
    per model pair 1:1, while shared-pricing sections (several ids above one table) hand every
    id the same table. A model is kept only when its table carries plain USD-per-1M Input and
    Output prices and its output is billed purely as text tokens; audio, live, TTS, image or
    video generation, embedding and music sections drop out rather than being mis-scaled.
    Dated prices resolve against ``today`` (default: the current UTC date). Names zip with
    heading segments when the counts agree.
    """
    today = today or utc_now().date()
    out: dict[str, dict] = {}
    headings = list(GO_SECTION_RE.finditer(markdown))
    for i, head in enumerate(headings):
        end = headings[i + 1].start() if i + 1 < len(headings) else len(markdown)
        body = markdown[head.end() : end]
        links = list(GO_MODEL_LINK_RE.finditer(body))
        tables = list(GO_TABLE_RE.finditer(body))
        if not links or not tables:
            continue
        segments = _google_name_segments(head.group(1))
        for pos, link in enumerate(links):
            table = next((t for t in tables if t.start() > link.end()), None)
            if table is None:
                continue  # an id below the last table carries no price of its own
            prices = _google_table_prices(table.group(0), today)
            if "prompt" not in prices or "completion" not in prices:
                continue
            if len(segments) == len(links):
                name = segments[pos]
            else:
                name = segments[0] if segments else link.group(1)
            out[GOOGLE_ID_PREFIX + link.group(1)] = {
                "name": name,
                "pricing": prices,
            }
    return out


def normalise_aa(entries: dict) -> dict[str, dict]:
    """Scraped AA entries -> {slug: {intelligence_index, name, release_date}}."""
    out: dict[str, dict] = {}
    for slug, entry in entries.items():
        if not isinstance(slug, str) or not isinstance(entry, dict):
            continue
        index = entry.get("intelligence_index")
        record: dict = {
            "intelligence_index": None if index is None else round(float(index), 6),
        }
        if entry.get("name"):
            record["name"] = entry["name"]
        if entry.get("release_date"):
            record["release_date"] = entry["release_date"]
        out[slug] = record
    return out


NORMALISERS = {
    "nous_pricing": normalise_nous,
    "openrouter_pricing": normalise_openrouter,
    "google_pricing": normalise_google_pricing,
    "aa_index": normalise_aa,
}


# --------------------------------------------------------------------------- http


def http_get_text(url: str, timeout: float = HTTP_TIMEOUT) -> str:
    request = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"}
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return response.read().decode(charset, "replace")


# --------------------------------------------------------------------------- fetchers


def fetch_nous(force: bool) -> dict:
    """Nous Portal catalog via the local hermes_cli package.

    Raises RuntimeError on a non-Hermes machine so the caller keeps the committed snapshot.
    """
    if not os.path.isdir(HERMES_AGENT_DIR):
        raise RuntimeError(
            f"hermes-agent package directory not found at {HERMES_AGENT_DIR}"
        )
    if HERMES_AGENT_DIR not in sys.path:
        sys.path.insert(0, HERMES_AGENT_DIR)
    try:
        from hermes_cli.models_pricing import (  # noqa: PLC0415 - optional Hermes host import
            _fetch_nous_pricing,
            _resolve_nous_pricing_credentials,
        )
    except ImportError as exc:  # plain machine / CI
        raise RuntimeError(f"hermes_cli.models_pricing unavailable ({exc})") from exc

    try:
        api_key, base_url = _resolve_nous_pricing_credentials()
    except Exception as exc:  # credential store unreadable
        raise RuntimeError(
            f"nous credential resolution failed: {type(exc).__name__}: {exc}"
        ) from exc
    if not api_key:
        # Presence only — the key value is never printed, logged or stored.
        raise RuntimeError("no nous API key in the local hermes auth store")

    pricing = _fetch_nous_pricing(api_key, base_url, force_refresh=True or force)
    if not isinstance(pricing, dict) or not pricing:
        raise RuntimeError("nous catalog read returned no models")
    log = sys.stderr
    print(
        f"    nous credential: present (auth store), endpoint host={_host(base_url)}",
        file=log,
    )
    return pricing


def _host(url: str) -> str:
    match = re.match(r"https?://([^/]+)", str(url or ""))
    return match.group(1) if match else "(unknown)"


def fetch_openrouter(force: bool) -> list:
    """OpenRouter public catalog."""
    payload = json.loads(http_get_text(OPENROUTER_MODELS_URL))
    models = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(models, list) or not models:
        raise RuntimeError("openrouter response had no model list")
    return models


def fetch_google_pricing(force: bool) -> str:
    """Google AI Studio pricing docs, served as raw markdown (public, no auth)."""
    text = http_get_text(GOOGLE_PRICING_URL)
    if "## " not in text or "<table" not in text:
        raise RuntimeError(
            "google pricing payload did not look like the pricing markdown"
        )
    return text


def discover_aa_slugs() -> list[str]:
    """Model slugs listed in the Artificial Analysis sitemap."""
    xml = http_get_text(AA_SITEMAP_URL)
    # The bare /models/ index URL is not a model page.
    slugs = {s.rstrip("-.") for s in AA_SLUG_RE.findall(xml)}
    slugs = {s for s in slugs if s}
    if not slugs:
        raise RuntimeError("AA sitemap yielded no model slugs")
    return sorted(slugs)


def _match_brace(text: str, start: int) -> int | None:
    """Index of the ``}`` closing the ``{`` at ``start``, skipping quoted content; None if open."""
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return index
    return None


def _enclosing_object(text: str, pos: int) -> tuple[int, int] | None:
    """Span of the innermost balanced ``{...}`` that contains ``pos`` (string-aware).

    Scans candidate ``{`` positions leftwards from ``pos`` and returns the first whose matching
    close-brace is still at or after ``pos``. This is what keeps a neighbouring release entry's
    score from being read as this model's own.
    """
    cursor = pos
    while True:
        start = text.rfind("{", 0, cursor)
        if start < 0:
            return None
        end = _match_brace(text, start)
        if end is not None and end >= pos:
            return start, end
        if start == 0:
            return None
        cursor = start - 1


def parse_aa_page(html: str, slug: str) -> dict:
    """Best-effort intelligence index for one AA model page.

    AA ships the page payload as an RSC stream with every quote escaped as \\"; unescape first.
    A model page embeds one release entry per model, so every ``{"slug":"<slug>", ...}`` entry
    belonging to *this* page's model is read through brace matching (never a fixed character
    window — a real page can carry 1 KB of ``modelSpecs`` between the slug and its score, and a
    window bleeds into the next model's entry). Pages list effort variants of the same model
    with different indices -> take the numeric MAX. ``intelligenceIndex: null``
    (deprecated/superseded) stays None; no entry with a score field stays a LookupError.
    """
    text = html.replace('\\"', '"')
    needle = '"slug":"' + slug + '"'
    values: list[float] = []
    seen_null = False
    name = None
    release_date = None
    for match in re.finditer(re.escape(needle), text):
        after = match.end()
        if AA_SLUG_TOKEN_RE.match(text[after : after + 1]):
            continue  # `dbrx` must not match inside `dbrx-2`
        span = _enclosing_object(text, match.start())
        if span is None:
            continue
        start, end = span
        if end - start > AA_MAX_ENTRY_BYTES:
            continue
        found = AA_INDEX_RE.search(text, after, end)
        if found is None:
            continue  # e.g. a creator object — no score of its own, contributes nothing
        if found.group(1) == "null":
            seen_null = True
        else:
            values.append(float(found.group(1)))
        blob = text[start:end]
        if name is None:
            named = re.search(r'"name":"(.*?)"', blob)
            if named:
                name = named.group(1)
        if release_date is None:
            dated = re.search(r'"releaseDate":"(.*?)"', blob)
            if dated:
                release_date = dated.group(1)
    if not values and not seen_null:
        raise LookupError(f"no release entry for slug {slug!r} on its own page")
    return {
        "intelligence_index": max(values) if values else None,
        "name": name,
        "release_date": release_date,
    }


def fetch_aa(force: bool) -> dict:
    """Scrape every AA model page for its intelligence index."""
    slugs = discover_aa_slugs()
    print(
        f"    AA sitemap yielded {len(slugs)} model slugs; fetching with {AA_WORKERS} workers",
        file=sys.stderr,
    )
    entries: dict[str, dict] = {}
    failures: list[str] = []

    def one(slug: str) -> tuple[str, dict | None, str]:
        url = AA_MODEL_URL.format(slug=slug)
        last_error = "unknown"
        for attempt in range(AA_RETRIES):
            try:
                return (
                    slug,
                    parse_aa_page(http_get_text(url, timeout=AA_TIMEOUT), slug),
                    "",
                )
            except (
                LookupError
            ) as exc:  # page simply has no entry for itself; nothing to retry
                return slug, None, str(exc)
            except Exception as exc:
                last_error = f"{type(exc).__name__}: {exc}"
        return slug, None, last_error

    with concurrent.futures.ThreadPoolExecutor(max_workers=AA_WORKERS) as pool:
        for slug, entry, error in pool.map(one, slugs):
            if entry is not None:
                entries[slug] = entry
            else:
                failures.append(f"{slug}: {error}")
    if failures:
        print(
            f"    AA: {len(failures)} page(s) yielded no index (first: {failures[0]})",
            file=sys.stderr,
        )
    if not entries:
        raise RuntimeError("no AA model page produced a release entry")
    return entries


FETCHERS = {
    "nous_pricing": fetch_nous,
    "openrouter_pricing": fetch_openrouter,
    "google_pricing": fetch_google_pricing,
    "aa_index": fetch_aa,
}


# --------------------------------------------------------------------------- cache files


def read_json(path: Path) -> object | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (json.JSONDecodeError, OSError, UnicodeDecodeError):
        return None


def write_json(path: Path, payload: object) -> None:
    """Atomic write: temp file in the destination directory, then os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = NamedTemporaryFile(
        "w",
        encoding="utf-8",
        dir=str(path.parent),
        prefix=f".{path.name}.",
        suffix=".tmp",
        delete=False,
    )
    try:
        with temp:
            json.dump(
                payload,
                temp.file,
                ensure_ascii=False,
                indent=1,
                sort_keys=True,
                allow_nan=False,
            )
            temp.file.write("\n")
        os.replace(temp.name, path)
        # NamedTemporaryFile creates 0600; these are public static artifacts that a local
        # preview server (or a Pages upload running as another user) must be able to read.
        os.chmod(path, 0o644)
    except BaseException:
        try:
            os.unlink(temp.name)
        except OSError:
            pass
        raise


def load_source(spec: SourceSpec) -> dict | None:
    envelope = read_json(spec.path)
    return envelope if isinstance(envelope, dict) and "data" in envelope else None


def cached_count(envelope: dict | None) -> int:
    count = (envelope or {}).get("count")
    return count if isinstance(count, int) else 0


def display_path(path: Path) -> str:
    """Repo-relative path when possible; absolute when --data-dir points outside the repo."""
    try:
        return str(path.relative_to(REPO_ROOT))
    except ValueError:
        return str(path)


def refresh_source(spec: SourceSpec, force: bool, now: datetime) -> dict:
    """Fetch (or skip) one source; always leaves a usable envelope on disk. Returns its record."""
    existing = load_source(spec)
    record: dict = {
        "action": "",
        "count": 0,
        "fetched_at": None,
        "expires_at": None,
        "ttl_hours": spec.ttl_hours,
        "path": display_path(spec.path),
        "error": None,
    }

    if not force and source_is_fresh(existing, spec.ttl_hours, now):
        record["action"] = "skipped"
        record["count"] = cached_count(existing)
        record["fetched_at"] = existing.get("fetched_at")
        record["expires_at"] = existing.get("expires_at")
        return record

    try:
        raw = FETCHERS[spec.name](force)
        data = NORMALISERS[spec.name](raw)
        if not data:
            raise RuntimeError("normalisation produced no records")
    except Exception as exc:
        if existing is not None:
            record["action"] = "failed_kept_cache"
            record["error"] = f"{type(exc).__name__}: {exc}"
            record["count"] = cached_count(existing)
            record["fetched_at"] = existing.get("fetched_at")
            record["expires_at"] = existing.get("expires_at")
            return record
        record["action"] = "failed_no_cache"
        record["error"] = f"{type(exc).__name__}: {exc}"
        return record

    expires = now + timedelta(hours=spec.ttl_hours)
    write_json(
        spec.path,
        {
            "fetched_at": iso(now),
            "expires_at": iso(expires),
            "count": len(data),
            "data": data,
        },
    )
    record["action"] = "refreshed"
    record["count"] = len(data)
    record["fetched_at"] = iso(now)
    record["expires_at"] = iso(expires)
    return record


# --------------------------------------------------------------------------- join


def normalise_key(text: object) -> str:
    """Lowercase, strip everything that is not alphanumeric — the AA slug <-> model id key."""
    return re.sub(r"[^a-z0-9]", "", str(text or "").lower())


def model_part(model_id: str) -> str:
    return model_id.split("/", 1)[1] if "/" in model_id else model_id


def build_models(sources: dict[str, dict | None]) -> tuple[list[dict], dict]:
    """Join every cached source into the app-facing record list.

    Canonical id space = union of the pricing providers' ids (driven by the SOURCES registry,
    so adding a provider is a registry edit). AA attaches to those ids through the overrides
    table and normalised slug matching; AA-only slugs are not invented into records.
    """
    diagnostics: dict = {
        "aa_slugs": 0,
        "aa_numeric": 0,
        "aa_matched_slugs": 0,
        "aa_skipped_slugs": sorted(AA_SLUG_SKIP),
        "aa_override_hits": [],
        "aa_collisions": [],
        "aa_build_mismatches": [],
    }

    provider_data: dict[str, dict] = {}
    for spec in SOURCES:
        envelope = sources.get(spec.name)
        provider_data[spec.provider] = (
            (envelope or {}).get("data") if envelope else None
        )

    tables: dict[str, dict] = {
        spec.provider: (provider_data.get(spec.provider) or {})
        for spec in SOURCES
        if spec.role == "pricing"
    }
    aa = provider_data.get("aa") or {}

    diagnostics["aa_slugs"] = len(aa)
    diagnostics["aa_numeric"] = sum(
        1
        for v in aa.values()
        if isinstance(v, dict) and v.get("intelligence_index") is not None
    )

    ids_by_provider: dict[str, set[str]] = {
        provider: {k for k in table if isinstance(k, str)}
        for provider, table in tables.items()
    }
    canonical_ids = set().union(*ids_by_provider.values()) if ids_by_provider else set()

    # canonical id -> aa index
    index_by_id: dict[str, float] = {}
    id_by_norm_key: dict[str, list[str]] = {}
    for model_id in canonical_ids:
        id_by_norm_key.setdefault(normalise_key(model_part(model_id)), []).append(
            model_id
        )

    def flag_build_mismatch(slug: str, name: object, model_id: str) -> None:
        builds = AA_BUILD_RE.findall(name) if isinstance(name, str) else []
        if any(build not in model_id for build in builds):
            diagnostics["aa_build_mismatches"].append(
                {"slug": slug, "name": name, "id": model_id}
            )

    for slug, entry in sorted(aa.items()):
        if not isinstance(entry, dict) or slug in AA_SLUG_SKIP:
            continue
        index = entry.get("intelligence_index")
        if index is None:
            continue  # nulls carry no information to attach; models keep aa_index null
        override = AA_SLUG_MODEL_OVERRIDES.get(slug)
        if override is not None:
            if override in canonical_ids:
                index_by_id[override] = index
                flag_build_mismatch(slug, entry.get("name"), override)
                diagnostics["aa_override_hits"].append(slug)
                diagnostics["aa_matched_slugs"] += 1
            continue
        key = normalise_key(slug)
        candidates = id_by_norm_key.get(key, [])
        if not candidates:
            continue
        diagnostics["aa_matched_slugs"] += 1
        if len(candidates) > 1:
            diagnostics["aa_collisions"].append(
                {"slug": slug, "ids": sorted(candidates)}
            )
        for model_id in candidates:
            index_by_id[model_id] = index
            flag_build_mismatch(slug, entry.get("name"), model_id)

    def published(entries: list[dict], field: str) -> object:
        """Descriptive fields: first provider (in PROVIDERS order) that publishes one wins;
        e.g. Nous Portal publishes no context window, so that comes from OpenRouter."""
        for entry in entries:
            value = entry.get(field)
            if value:
                return value
        return None

    records = []
    for model_id in sorted(canonical_ids):
        pricing: dict[str, dict | None] = {}
        entries: list[dict] = []
        for provider, table in tables.items():
            entry = table.get(model_id)
            entry = entry if isinstance(entry, dict) else {}
            entries.append(entry)
            pricing[provider] = entry.get("pricing") or None

        records.append(
            {
                "id": model_id,
                "name": published(entries, "name") or model_id,
                "provider_pricing": pricing,
                "aa_index": index_by_id.get(model_id),
                "context_window": published(entries, "context_window") or None,
                "modalities": published(entries, "modalities") or None,
            }
        )

    diagnostics["ids"] = (
        {provider: len(ids) for provider, ids in ids_by_provider.items()}
        | {"canonical": len(records)}
        | {
            f"with_{provider}_pricing": sum(
                1 for r in records if r["provider_pricing"][provider]
            )
            for provider in tables
        }
        | {"with_numeric_aa": sum(1 for r in records if r["aa_index"] is not None)}
    )
    return records, diagnostics


def build_manifest(
    sources: dict[str, dict | None],
    records: list[dict],
    diagnostics: dict,
    now: datetime,
) -> dict:
    manifest_sources = {}
    for spec in SOURCES:
        envelope = sources.get(spec.name)
        data = (envelope or {}).get("data") if envelope else None
        entry = {
            "fetched_at": (envelope or {}).get("fetched_at"),
            "expires_at": (envelope or {}).get("expires_at"),
            "count": cached_count(envelope),
            "ttl_hours": spec.ttl_hours,
            "status": "missing"
            if envelope is None
            else (
                "fresh" if source_is_fresh(envelope, spec.ttl_hours, now) else "stale"
            ),
        }
        if spec.role == "capability" and isinstance(data, dict):
            entry["with_numeric_index"] = diagnostics["aa_numeric"]
        manifest_sources[spec.name] = entry
    return {
        "generated_at": iso(now),
        "pricing_unit": PRICING_UNIT,
        "model_count": len(records),
        "sources": manifest_sources,
    }


# --------------------------------------------------------------------------- cli


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="refresh.py",
        description=__doc__.splitlines()[0],
        epilog="Sources: " + ", ".join(SOURCES_BY_NAME),
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="refetch, ignoring TTL (with --source: only that source)",
    )
    parser.add_argument(
        "--source",
        action="append",
        metavar="NAME",
        dest="sources",
        choices=sorted(SOURCES_BY_NAME),
        help="consider one source only (repeatable)",
    )
    parser.add_argument(
        "--data-dir",
        metavar="DIR",
        help="override the data directory (default: <repo>/data)",
    )
    parser.add_argument(
        "--summary",
        action="store_true",
        help="print only the per-source refreshed/skipped summary",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="as_json",
        help="print the summary as JSON on stdout (progress moves to stderr)",
    )
    return parser


def apply_data_dir(data_dir: Path) -> None:
    """Point every module path at an alternate data directory (``--data-dir`` and the tests)."""
    global DATA_DIR, SOURCES_DIR, MODELS_PATH, MANIFEST_PATH, SOURCES, SOURCES_BY_NAME
    DATA_DIR = data_dir
    SOURCES_DIR = DATA_DIR / "sources"
    MODELS_PATH = DATA_DIR / "models.json"
    MANIFEST_PATH = DATA_DIR / "manifest.json"
    paths = {s.name: data_dir / "sources" / s.path.name for s in SOURCES}
    SOURCES = tuple(
        SourceSpec(s.name, s.ttl_hours, s.provider, paths[s.name], s.role)
        for s in SOURCES
    )
    SOURCES_BY_NAME = {s.name: s for s in SOURCES}


def print_summary(report: dict, stream=sys.stdout) -> None:
    print(file=stream)
    print(
        "source               action              count  fetched_at            expires_at",
        file=stream,
    )
    for name in sorted(report["sources"]):
        rec = report["sources"][name]
        print(
            f"{name:<20} {rec['action']:<18} {rec['count']:>5}  "
            f"{str(rec['fetched_at']):<22} {rec['expires_at']}",
            file=stream,
        )
        if rec.get("error"):
            print(f"    error: {rec['error']}", file=stream)
    ids = report["models"]
    per_provider = ", ".join(f"{p} {ids[f'with_{p}_pricing']}" for p in PROVIDERS)
    print(
        f"models.json          {ids['canonical']} ids "
        f"({per_provider}, numeric aa_index {ids['with_numeric_aa']})",
        file=stream,
    )


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.data_dir:
        # Must happen before SOURCES/SOURCES_BY_NAME are read below, so every
        # fetch decision, cache write and join output targets the requested dir.
        apply_data_dir(Path(args.data_dir))
    if args.as_json:
        args.summary = True
        quiet = sys.stderr
    else:
        quiet = sys.stdout if not args.summary else None
    selected = (
        [SOURCES_BY_NAME[name] for name in args.sources]
        if args.sources
        else list(SOURCES)
    )
    now = utc_now()

    if quiet is not None:
        print(
            f"refresh: {len(selected)} of {len(SOURCES)} source(s), force={args.force}",
            file=quiet,
        )

    records: dict[str, dict] = {}
    for spec in selected:
        if quiet is not None:
            print(f"  - {spec.name}: ", end="", flush=True, file=quiet)
        records[spec.name] = refresh_source(spec, args.force, now)
        if quiet is not None:
            rec = records[spec.name]
            print(f"{rec['action']} (count={rec['count']})", file=quiet)
            if rec.get("error"):
                print(f"      {rec['error']}", file=quiet)

    sources = {spec.name: load_source(spec) for spec in SOURCES}
    if all(value is None for value in sources.values()):
        print(
            "refresh: no source has data on disk and every fetch failed; nothing to join",
            file=sys.stderr,
        )
        return 1

    models, diagnostics = build_models(sources)
    for miss in diagnostics["aa_build_mismatches"]:
        print(
            f"refresh: warning: AA scores '{miss['name']}' but the score went to "
            f"{miss['id']}; check AA_SLUG_MODEL_OVERRIDES['{miss['slug']}']",
            file=sys.stderr,
        )
    write_json(MODELS_PATH, models)
    manifest = build_manifest(sources, models, diagnostics, now)
    write_json(MANIFEST_PATH, manifest)
    if quiet is not None:
        print(
            f"  wrote {display_path(MODELS_PATH)} ({len(models)} records) and "
            f"{display_path(MANIFEST_PATH)}",
            file=quiet,
        )

    report = {
        "generated_at": manifest["generated_at"],
        "sources": records,
        "models": diagnostics["ids"],
        "files": {
            "models.json": display_path(MODELS_PATH),
            "manifest.json": display_path(MANIFEST_PATH),
        },
    }
    if args.as_json:
        json.dump(report, sys.stdout, indent=2, sort_keys=True)
        print(file=sys.stdout)
    elif quiet is not None:
        print_summary(report, quiet)
    else:
        print_summary(report, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
