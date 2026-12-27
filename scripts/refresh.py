#!/usr/bin/env python3
"""Refresh Model Value Explorer's static data: Nous Portal + OpenRouter pricing + AA index.

Three public/authenticated sources are fetched, cached individually under ``data/sources/``
with their own TTL, then joined into ``data/models.json`` + ``data/manifest.json``. The web app
(MVE-02) never calls the network; it reads only the JSON baked here.

Usage
    python3 scripts/refresh.py                     # refresh anything past its TTL
    python3 scripts/refresh.py --force             # refetch all three sources
    python3 scripts/refresh.py --source aa_index   # consider one source (TTL still honoured)
    python3 scripts/refresh.py --source aa_index --force   # refetch only that source
    python3 scripts/refresh.py --summary           # only the per-source result summary
    python3 scripts/refresh.py --force --json      # machine-readable summary on stdout
    python3 scripts/refresh.py --data-dir <dir>    # redirect all writes to an alternate dir

Cache envelope (every file in data/sources/):
    {"fetched_at": ISO-8601, "expires_at": ISO-8601, "count": N, "data": {...}}

Units — READ THIS BEFORE RENDERING PRICES
    Every numeric price in data/models.json and data/sources/*.json is normalised to
    **USD per 1,000,000 tokens** (float). Both upstreams publish USD-per-token decimal
    strings; they are multiplied by 1e6 here so the front end can compute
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
import json
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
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

USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) model-value-explorer/0.1 (static data build)"
HTTP_TIMEOUT = 45

# Where the Nous Portal catalog comes from on a Hermes host. The credential itself is resolved
# inside hermes_cli (local hermes auth store) and is never handled by this script.
HERMES_AGENT_DIR = os.path.expanduser("~/.hermes/hermes-agent")

OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"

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
# model part of any provider id (verified against live data on 2026-12-27).
AA_SLUG_MODEL_OVERRIDES = {
    "mistral-5-0-flash": "mistralai/mistral-5-flash",
    "amazon-ergo": "amazon/ergo-1.0",
    "reflection-beam": "reflection/beam-1.0-501b-a23b",
    "tencent-hy4": "tencent/hy4",
}

# Ambiguous: Artificial Analysis has both `muse-wonder` and `muse-wonder-full` while Nous
# Portal lists only one `muse-wonder`. Assigning the "full" score would be a guess.
AA_SLUG_SKIP = frozenset({"muse-wonder-full"})

PROVIDERS = ("nous", "openrouter")


# --------------------------------------------------------------------------- sources

@dataclass(frozen=True)
class SourceSpec:
    name: str
    ttl_hours: float
    provider: str
    path: Path


SOURCES: tuple[SourceSpec, ...] = (
    SourceSpec("nous_pricing", 24.0, "nous", SOURCES_DIR / "nous_pricing.json"),
    SourceSpec("openrouter_pricing", 24.0, "openrouter", SOURCES_DIR / "openrouter_pricing.json"),
    SourceSpec("aa_index", 168.0, "aa", SOURCES_DIR / "aa_index.json"),
)
SOURCES_BY_NAME = {s.name: s for s in SOURCES}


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


def source_is_fresh(envelope: object, ttl_hours: float, now: datetime | None = None) -> bool:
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
    return round(float(value * PER_TOKEN_TO_PER_MILLION), 10)


def clean_pricing(raw: object, fields: tuple[str, ...] = PRICE_FIELDS) -> dict[str, float]:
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
        if isinstance(context, (int, float)) and not isinstance(context, bool) and context > 0:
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
    "aa_index": normalise_aa,
}


# --------------------------------------------------------------------------- http

def http_get_text(url: str, timeout: float = HTTP_TIMEOUT) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return response.read().decode(charset, "replace")


# --------------------------------------------------------------------------- fetchers

def fetch_nous(force: bool) -> dict:
    """Nous Portal catalog via the local hermes_cli package.

    Raises RuntimeError on a non-Hermes machine so the caller keeps the committed snapshot.
    """
    if not os.path.isdir(HERMES_AGENT_DIR):
        raise RuntimeError(f"hermes-agent package directory not found at {HERMES_AGENT_DIR}")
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
        raise RuntimeError(f"nous credential resolution failed: {type(exc).__name__}: {exc}") from exc
    if not api_key:
        # Presence only — the key value is never printed, logged or stored.
        raise RuntimeError("no nous API key in the local hermes auth store")

    pricing = _fetch_nous_pricing(api_key, base_url, force_refresh=True or force)
    if not isinstance(pricing, dict) or not pricing:
        raise RuntimeError("nous catalog read returned no models")
    log = sys.stderr
    print(f"    nous credential: present (auth store), endpoint host={_host(base_url)}", file=log)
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
        if AA_SLUG_TOKEN_RE.match(text[after:after + 1]):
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
    print(f"    AA sitemap yielded {len(slugs)} model slugs; fetching with {AA_WORKERS} workers",
          file=sys.stderr)
    entries: dict[str, dict] = {}
    failures: list[str] = []

    def one(slug: str) -> tuple[str, dict | None, str]:
        url = AA_MODEL_URL.format(slug=slug)
        last_error = "unknown"
        for attempt in range(AA_RETRIES):
            try:
                return slug, parse_aa_page(http_get_text(url, timeout=AA_TIMEOUT), slug), ""
            except LookupError as exc:  # page simply has no entry for itself; nothing to retry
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
        print(f"    AA: {len(failures)} page(s) yielded no index "
              f"(first: {failures[0]})", file=sys.stderr)
    if not entries:
        raise RuntimeError("no AA model page produced a release entry")
    return entries


FETCHERS = {
    "nous_pricing": fetch_nous,
    "openrouter_pricing": fetch_openrouter,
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
    temp = NamedTemporaryFile("w", encoding="utf-8", dir=str(path.parent),
                              prefix=f".{path.name}.", suffix=".tmp", delete=False)
    try:
        with temp:
            json.dump(payload, temp.file, ensure_ascii=False, indent=1, sort_keys=True)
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


def display_path(path: Path) -> str:
    """Repo-relative path when possible; absolute when --data-dir points outside the repo."""
    try:
        return str(path.relative_to(REPO_ROOT))
    except ValueError:
        return str(path)


def refresh_source(spec: SourceSpec, force: bool, now: datetime) -> dict:
    """Fetch (or skip) one source; always leaves a usable envelope on disk. Returns its record."""
    existing = load_source(spec)
    record: dict = {"action": "", "count": 0, "fetched_at": None, "expires_at": None,
                    "ttl_hours": spec.ttl_hours, "path": display_path(spec.path),
                    "error": None}

    if not force and source_is_fresh(existing, spec.ttl_hours, now):
        record["action"] = "skipped"
        record["count"] = int(existing.get("count") or 0)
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
            record["count"] = int(existing.get("count") or 0)
            record["fetched_at"] = existing.get("fetched_at")
            record["expires_at"] = existing.get("expires_at")
            return record
        record["action"] = "failed_no_cache"
        record["error"] = f"{type(exc).__name__}: {exc}"
        return record

    expires = now + timedelta(hours=spec.ttl_hours)
    write_json(spec.path, {"fetched_at": iso(now), "expires_at": iso(expires),
                           "count": len(data), "data": data})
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
    """Join the three cached sources into the app-facing record list.

    Canonical id space = Nous ids ∪ OpenRouter ids. AA attaches to those ids through the
    overrides table and normalised slug matching; AA-only slugs are not invented into records.
    """
    diagnostics: dict = {"aa_slugs": 0, "aa_numeric": 0, "aa_matched_slugs": 0,
                         "aa_skipped_slugs": sorted(AA_SLUG_SKIP),
                         "aa_override_hits": [], "aa_collisions": []}

    provider_data: dict[str, dict] = {}
    for spec in SOURCES:
        envelope = sources.get(spec.name)
        provider_data[spec.provider] = (envelope or {}).get("data") if envelope else None

    nous = provider_data["nous"] or {}
    openrouter = provider_data["openrouter"] or {}
    aa = provider_data["aa"] or {}

    diagnostics["aa_slugs"] = len(aa)
    diagnostics["aa_numeric"] = sum(1 for v in aa.values()
                                    if isinstance(v, dict) and v.get("intelligence_index") is not None)

    ids_by_provider: dict[str, set[str]] = {"nous": {k for k in nous if isinstance(k, str)},
                                           "openrouter": {k for k in openrouter if isinstance(k, str)}}
    canonical_ids = ids_by_provider["nous"] | ids_by_provider["openrouter"]

    # canonical id -> aa index
    index_by_id: dict[str, float] = {}
    id_by_norm_key: dict[str, list[str]] = {}
    for model_id in canonical_ids:
        id_by_norm_key.setdefault(normalise_key(model_part(model_id)), []).append(model_id)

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
                diagnostics["aa_override_hits"].append(slug)
                diagnostics["aa_matched_slugs"] += 1
            continue
        key = normalise_key(slug)
        candidates = id_by_norm_key.get(key, [])
        if not candidates:
            continue
        diagnostics["aa_matched_slugs"] += 1
        if len(candidates) > 1:
            diagnostics["aa_collisions"].append({"slug": slug, "ids": sorted(candidates)})
        for model_id in candidates:
            index_by_id[model_id] = index

    records = []
    for model_id in sorted(canonical_ids):
        pricing: dict[str, dict | None] = {}
        for provider, table in (("nous", nous), ("openrouter", openrouter)):
            entry = table.get(model_id)
            prices = entry.get("pricing") if isinstance(entry, dict) else None
            pricing[provider] = prices or None
        nous_entry = nous.get(model_id) if isinstance(nous.get(model_id), dict) else {}
        or_entry = openrouter.get(model_id) if isinstance(openrouter.get(model_id), dict) else {}
        # Nous Portal publishes no context window or modality list, so those come from
        # OpenRouter when a model is present on both; either way absent stays null.
        name = nous_entry.get("name") or or_entry.get("name") or model_id
        context = nous_entry.get("context_window") or or_entry.get("context_window") or None
        modalities = nous_entry.get("modalities") or or_entry.get("modalities") or None
        records.append({
            "id": model_id,
            "name": name,
            "provider_pricing": pricing,
            "aa_index": index_by_id.get(model_id),
            "context_window": context,
            "modalities": modalities,
        })

    diagnostics["ids"] = {
        "nous": len(ids_by_provider["nous"]),
        "openrouter": len(ids_by_provider["openrouter"]),
        "canonical": len(records),
        "with_nous_pricing": sum(1 for r in records if r["provider_pricing"]["nous"]),
        "with_openrouter_pricing": sum(1 for r in records if r["provider_pricing"]["openrouter"]),
        "with_numeric_aa": sum(1 for r in records if r["aa_index"] is not None),
    }
    return records, diagnostics


def build_manifest(sources: dict[str, dict | None], records: list[dict],
                   diagnostics: dict, now: datetime) -> dict:
    manifest_sources = {}
    for spec in SOURCES:
        envelope = sources.get(spec.name)
        data = (envelope or {}).get("data") if envelope else None
        entry = {
            "fetched_at": (envelope or {}).get("fetched_at"),
            "expires_at": (envelope or {}).get("expires_at"),
            "count": int((envelope or {}).get("count") or 0),
            "ttl_hours": spec.ttl_hours,
            "status": "missing" if envelope is None else ("fresh" if source_is_fresh(envelope, spec.ttl_hours, now) else "stale"),
        }
        if spec.name == "aa_index" and isinstance(data, dict):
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
        prog="refresh.py", description=__doc__.splitlines()[0],
        epilog="Sources: " + ", ".join(SOURCES_BY_NAME))
    parser.add_argument("--force", action="store_true",
                        help="refetch, ignoring TTL (with --source: only that source)")
    parser.add_argument("--source", action="append", metavar="NAME", dest="sources",
                        choices=sorted(SOURCES_BY_NAME), help="consider one source only (repeatable)")
    parser.add_argument("--data-dir", metavar="DIR",
                        help="override the data directory (default: <repo>/data)")
    parser.add_argument("--summary", action="store_true",
                        help="print only the per-source refreshed/skipped summary")
    parser.add_argument("--json", action="store_true", dest="as_json",
                        help="print the summary as JSON on stdout (progress moves to stderr)")
    return parser


def apply_data_dir(data_dir: Path) -> None:
    """Point every module path at an alternate data directory (``--data-dir`` and the tests)."""
    global DATA_DIR, SOURCES_DIR, MODELS_PATH, MANIFEST_PATH, SOURCES, SOURCES_BY_NAME
    DATA_DIR = data_dir
    SOURCES_DIR = DATA_DIR / "sources"
    MODELS_PATH = DATA_DIR / "models.json"
    MANIFEST_PATH = DATA_DIR / "manifest.json"
    paths = {s.name: data_dir / "sources" / s.path.name for s in SOURCES}
    SOURCES = tuple(SourceSpec(s.name, s.ttl_hours, s.provider, paths[s.name]) for s in SOURCES)
    SOURCES_BY_NAME = {s.name: s for s in SOURCES}


def print_summary(report: dict, stream=sys.stdout) -> None:
    print(file=stream)
    print("source               action              count  fetched_at            expires_at",
          file=stream)
    for name in sorted(report["sources"]):
        rec = report["sources"][name]
        print(f"{name:<20} {rec['action']:<18} {rec['count']:>5}  "
              f"{str(rec['fetched_at']):<22} {rec['expires_at']}", file=stream)
        if rec.get("error"):
            print(f"    error: {rec['error']}", file=stream)
    ids = report["models"]
    print(f"models.json          {ids['canonical']} ids "
          f"(nous {ids['with_nous_pricing']}, openrouter {ids['with_openrouter_pricing']}, "
          f"numeric aa_index {ids['with_numeric_aa']})", file=stream)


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
    selected = [SOURCES_BY_NAME[name] for name in args.sources] if args.sources else list(SOURCES)
    now = utc_now()

    if quiet is not None:
        print(f"refresh: {len(selected)} of {len(SOURCES)} source(s), force={args.force}", file=quiet)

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
        print("refresh: no source has data on disk and every fetch failed; nothing to join",
              file=sys.stderr)
        return 1

    models, diagnostics = build_models(sources)
    write_json(MODELS_PATH, models)
    manifest = build_manifest(sources, models, diagnostics, now)
    write_json(MANIFEST_PATH, manifest)
    if quiet is not None:
        print(f"  wrote {display_path(MODELS_PATH)} ({len(models)} records) and "
              f"{display_path(MANIFEST_PATH)}", file=quiet)

    report = {"generated_at": manifest["generated_at"], "sources": records,
              "models": diagnostics["ids"],
              "files": {"models.json": display_path(MODELS_PATH),
                        "manifest.json": display_path(MANIFEST_PATH)}}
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
