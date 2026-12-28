"""Unit tests for scripts/refresh.py — no network access (fetchers are never called for real).

Run:  python3 -m unittest discover -s tests -v     (also runs under pytest if installed)
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = REPO_ROOT / "scripts"
FIXTURES = Path(__file__).resolve().parent / "fixtures"
sys.path.insert(0, str(SCRIPTS))

import refresh  # noqa: E402  (path set above)

NOW = datetime(2026, 12, 27, 12, 0, 0, tzinfo=timezone.utc)

# Minimal pricing-markdown stub for the Google fetcher (fetchers hand raw text to the
# normaliser). Yields one model, google/gemini-e2e, at plain token prices.
GOOGLE_MD = """## Gemini E2E {#gemini-e2e}

*[`gemini-e2e`](/docs/models/gemini-e2e)*

Standard

<table>
<tbody>
<tr><th>Input price</th><th>Free of charge</th><th>$0.10</th></tr>
<tr><td>Output price</td><td>Free of charge</td><td>$0.40</td></tr>
</tbody>
</table>
"""


def envelope(minutes_ago: int, data: dict, ttl_hours: float) -> dict:
    fetched = NOW - timedelta(minutes=minutes_ago)
    return {
        "fetched_at": refresh.iso(fetched),
        "expires_at": refresh.iso(fetched + timedelta(hours=ttl_hours)),
        "count": len(data),
        "data": data,
    }


# --------------------------------------------------------------------- TTL / cache logic


class TtlSkipLogic(unittest.TestCase):
    def test_fresh_source_inside_ttl_is_skippable(self):
        env = envelope(minutes_ago=60, data={"a": {}}, ttl_hours=24)
        self.assertTrue(refresh.source_is_fresh(env, 24, NOW))

    def test_pricing_source_older_than_24h_is_not_fresh(self):
        env = envelope(minutes_ago=24 * 60 + 1, data={"a": {}}, ttl_hours=24)
        self.assertFalse(refresh.source_is_fresh(env, 24, NOW))

    def test_capability_source_within_7d_window_is_fresh(self):
        env = envelope(minutes_ago=6 * 24 * 60, data={"a": {}}, ttl_hours=168)
        self.assertTrue(refresh.source_is_fresh(env, 168, NOW))

    def test_capability_source_older_than_7d_is_stale(self):
        env = envelope(minutes_ago=7 * 24 * 60 + 5, data={"a": {}}, ttl_hours=168)
        self.assertFalse(refresh.source_is_fresh(env, 168, NOW))

    def test_expires_at_wins_over_fetched_at_ttl(self):
        # fetched long ago but explicitly kept alive -> fresh
        alive = {
            "fetched_at": refresh.iso(NOW - timedelta(days=30)),
            "expires_at": refresh.iso(NOW + timedelta(hours=1)),
            "count": 1,
            "data": {},
        }
        self.assertTrue(refresh.source_is_fresh(alive, 24, NOW))
        # fetched recently but explicitly expired -> stale
        dead = {
            "fetched_at": refresh.iso(NOW - timedelta(minutes=1)),
            "expires_at": refresh.iso(NOW - timedelta(seconds=1)),
            "count": 1,
            "data": {},
        }
        self.assertFalse(refresh.source_is_fresh(dead, 24, NOW))

    def test_falls_back_to_fetched_at_when_expires_at_missing(self):
        old = {
            "fetched_at": refresh.iso(NOW - timedelta(hours=25)),
            "count": 1,
            "data": {},
        }
        new = {
            "fetched_at": refresh.iso(NOW - timedelta(hours=23)),
            "count": 1,
            "data": {},
        }
        self.assertFalse(refresh.source_is_fresh(old, 24, NOW))
        self.assertTrue(refresh.source_is_fresh(new, 24, NOW))

    def test_missing_or_unparseable_metadata_is_stale(self):
        for bad in (
            None,
            [],
            {},
            {"data": {}},
            {"fetched_at": "not-a-date"},
            {"fetched_at": None, "expires_at": "???"},
        ):
            self.assertFalse(refresh.source_is_fresh(bad, 24, NOW), msg=repr(bad))

    def test_parse_timestamp_accepts_z_and_naive_stamps(self):
        for text in (
            "2026-12-27T12:00:00+00:00",
            "2026-12-27T12:00:00Z",
            "2026-12-27T12:00:00",
            "2026-12-27 12:00:00",
        ):
            parsed = refresh.parse_timestamp(text)
            self.assertIsNotNone(parsed, msg=text)
            self.assertEqual(parsed.utcoffset(), timedelta(0), msg=text)
        self.assertIsNone(refresh.parse_timestamp("2026-13-45"))
        self.assertIsNone(refresh.parse_timestamp(1798397455))


class SourceFileRoundTrip(unittest.TestCase):
    """refresh_source() skip/fetch decisions against on-disk cache files."""

    def setUp(self):
        self._saved = (
            refresh.SOURCES,
            refresh.SOURCES_BY_NAME,
            refresh.DATA_DIR,
            refresh.SOURCES_DIR,
            refresh.MODELS_PATH,
            refresh.MANIFEST_PATH,
            dict(refresh.FETCHERS),
        )
        self.tmp = Path(tempfile.mkdtemp(prefix="mve-refresh-test-"))
        refresh.apply_data_dir(self.tmp)

    def tearDown(self):
        (
            refresh.SOURCES,
            refresh.SOURCES_BY_NAME,
            refresh.DATA_DIR,
            refresh.SOURCES_DIR,
            refresh.MODELS_PATH,
            refresh.MANIFEST_PATH,
            refresh.FETCHERS,
        ) = (
            self._saved[0],
            self._saved[1],
            self._saved[2],
            self._saved[3],
            self._saved[4],
            self._saved[5],
            self._saved[6],
        )
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_old_timestamp_on_disk_is_refetched_and_rewritten(self):
        spec = refresh.SOURCES_BY_NAME["openrouter_pricing"]
        stale = {
            "fetched_at": refresh.iso(NOW - timedelta(hours=30)),
            "expires_at": refresh.iso(NOW - timedelta(hours=6)),
            "count": 1,
            "data": {"old/model": {"name": "Old"}},
        }
        refresh.write_json(spec.path, stale)
        calls = []
        refresh.FETCHERS["openrouter_pricing"] = lambda force: (
            calls.append(force)
            or [{"id": "new/model", "name": "New", "pricing": {"prompt": "0.000001"}}]
        )
        record = refresh.refresh_source(spec, force=False, now=NOW)
        self.assertEqual(record["action"], "refreshed")
        self.assertEqual(calls, [False])
        self.assertEqual(record["count"], 1)
        on_disk = json.loads(spec.path.read_text())
        self.assertEqual(on_disk["count"], 1)
        self.assertIn("new/model", on_disk["data"])
        self.assertEqual(
            refresh.parse_timestamp(on_disk["expires_at"]), NOW + timedelta(hours=24)
        )

    def test_fresh_source_on_disk_is_skipped_without_fetching(self):
        spec = refresh.SOURCES_BY_NAME["nous_pricing"]
        fresh = envelope(minutes_ago=120, data={"m": {"name": "M"}}, ttl_hours=24)
        refresh.write_json(spec.path, fresh)
        refresh.FETCHERS["nous_pricing"] = lambda force: (_ for _ in ()).throw(
            AssertionError("fetcher must not run when the cache is fresh")
        )
        record = refresh.refresh_source(spec, force=False, now=NOW)
        self.assertEqual(record["action"], "skipped")
        self.assertEqual(record["count"], 1)

    def test_force_bypasses_ttl_and_bumps_expiry(self):
        spec = refresh.SOURCES_BY_NAME["nous_pricing"]
        refresh.write_json(
            spec.path, envelope(minutes_ago=5, data={"m": {}}, ttl_hours=24)
        )
        refresh.FETCHERS["nous_pricing"] = lambda force: {"m2": {"name": "M2"}}
        record = refresh.refresh_source(spec, force=True, now=NOW)
        self.assertEqual(record["action"], "refreshed")
        self.assertEqual(
            refresh.parse_timestamp(record["expires_at"]), NOW + timedelta(hours=24)
        )

    def test_failed_fetch_keeps_previous_snapshot_and_expiry(self):
        spec = refresh.SOURCES_BY_NAME["nous_pricing"]
        previous = envelope(minutes_ago=60, data={"m": {"name": "M"}}, ttl_hours=24)
        refresh.write_json(spec.path, previous)

        def boom(force):
            raise RuntimeError("no nous API key in the local hermes auth store")

        refresh.FETCHERS["nous_pricing"] = boom
        record = refresh.refresh_source(spec, force=True, now=NOW)
        self.assertEqual(record["action"], "failed_kept_cache")
        self.assertEqual(record["count"], 1)
        self.assertIn("hermes auth store", record["error"])
        self.assertEqual(json.loads(spec.path.read_text()), previous)
        self.assertEqual(record["expires_at"], previous["expires_at"])

    def test_unreadable_count_does_not_stop_a_failed_fetch(self):
        spec = refresh.SOURCES_BY_NAME["nous_pricing"]
        previous = envelope(minutes_ago=60, data={"m": {"name": "M"}}, ttl_hours=24)
        refresh.write_json(spec.path, previous | {"count": "many"})

        def boom(force):
            raise RuntimeError("offline")

        refresh.FETCHERS["nous_pricing"] = boom
        record = refresh.refresh_source(spec, force=True, now=NOW)
        self.assertEqual(record["action"], "failed_kept_cache")
        self.assertEqual(record["count"], 0)

    def test_write_json_refuses_infinity_and_keeps_the_old_file(self):
        path = refresh.SOURCES_BY_NAME["nous_pricing"].path
        refresh.write_json(path, {"ok": 1.0})
        with self.assertRaises(ValueError):
            refresh.write_json(path, {"bad": float("inf")})
        self.assertEqual(json.loads(path.read_text()), {"ok": 1.0})

    def test_failed_fetch_without_snapshot_is_reported(self):
        spec = refresh.SOURCES_BY_NAME["aa_index"]
        refresh.FETCHERS["aa_index"] = lambda force: (_ for _ in ()).throw(
            RuntimeError("offline")
        )
        record = refresh.refresh_source(spec, force=True, now=NOW)
        self.assertEqual(record["action"], "failed_no_cache")
        self.assertFalse(spec.path.exists())


# --------------------------------------------------------------------- AA page parsing


class AaPageParsing(unittest.TestCase):
    def test_reads_max_across_effort_variants_of_own_slug(self):
        html = (FIXTURES / "aa_page_fixture.html").read_text(encoding="utf-8")
        entry = refresh.parse_aa_page(html, "gpt-turbo-5")
        self.assertEqual(entry["intelligence_index"], 51.25)  # 51.25 > 48.5 > 44.125
        self.assertEqual(entry["name"], "GPT-Turbo 5")
        self.assertEqual(entry["release_date"], "2026-11-01")

    def test_best_variant_wins_wherever_it_appears(self):
        html = "".join(
            '{"slug":"m","name":"M","intelligenceIndex":%s}' % score
            for score in (44.1, 51.2, 48.5)
        )
        self.assertEqual(refresh.parse_aa_page(html, "m")["intelligence_index"], 51.2)

    def test_neighbour_values_do_not_leak_into_this_models_score(self):
        html = (FIXTURES / "aa_page_fixture.html").read_text(encoding="utf-8")
        # other-model-9 (77.7) and another-model-3 (null) sit on the same page; neither may
        # contaminate gpt-turbo-5's own best effort variant.
        self.assertEqual(
            refresh.parse_aa_page(html, "gpt-turbo-5")["intelligence_index"], 51.25
        )
        self.assertEqual(
            refresh.parse_aa_page(html, "other-model-9")["intelligence_index"], 77.7
        )

    def test_slug_with_no_entry_on_the_page_raises(self):
        html = (FIXTURES / "aa_page_fixture.html").read_text(encoding="utf-8")
        with self.assertRaises(LookupError):
            refresh.parse_aa_page(html, "model-that-is-not-on-this-page")

    def test_requires_the_escaped_quote_unescape_step(self):
        html = (FIXTURES / "aa_page_fixture.html").read_text(encoding="utf-8")
        with self.assertRaises(LookupError):
            refresh.parse_aa_page(html.replace('\\"', "@@QUOTE@@"), "gpt-turbo-5")

    def test_null_index_is_recorded_as_none_not_zero(self):
        html = (FIXTURES / "aa_page_null_fixture.html").read_text(encoding="utf-8")
        entry = refresh.parse_aa_page(html, "legacy-model")
        self.assertIsNone(entry["intelligence_index"])

    def test_null_beats_nothing_but_number_beats_null(self):
        html = (FIXTURES / "aa_page_null_fixture.html").read_text(encoding="utf-8")
        # live-model appears once, numeric, on legacy-model's page
        self.assertEqual(
            refresh.parse_aa_page(html, "live-model")["intelligence_index"], 60.0
        )

    def test_index_far_from_slug_but_inside_the_entry_is_found(self):
        # Regression: a fixed character window lost 180 of 577 real pages because AA can put
        # ~1 KB of modelSpecs/benchmarks between the slug and its own intelligenceIndex.
        html = (FIXTURES / "aa_page_far_index_fixture.html").read_text(encoding="utf-8")
        entry = refresh.parse_aa_page(html, "far-index-model")
        self.assertEqual(entry["intelligence_index"], 42.5)
        self.assertEqual(entry["name"], "Far Index Model")
        self.assertEqual(entry["release_date"], "2026-09-09")
        self.assertNotEqual(
            entry["intelligence_index"], 99.9
        )  # next-door-model's score

    def test_slug_prefix_does_not_match_a_longer_slug(self):
        html = '{"slug":"dbrx-2","name":"D","intelligenceIndex":10.0}'
        with self.assertRaises(LookupError):
            refresh.parse_aa_page(html, "dbrx")

    def test_creator_object_without_a_score_is_not_an_entry(self):
        # The slug appears only as a creator (no intelligenceIndex of its own) -> no entry.
        html = '{"name":"M","creator":{"slug":"m","name":"M Labs","logo":"/img/logos/m.svg"}}'
        with self.assertRaises(LookupError):
            refresh.parse_aa_page(html, "m")

    def test_explicit_null_entry_is_recorded_as_none(self):
        html = (
            '{"slug":"m","name":"M","intelligenceIndex":null,'
            '"creator":{"slug":"m-labs","name":"M Labs"}}'
        )
        self.assertIsNone(refresh.parse_aa_page(html, "m")["intelligence_index"])

    def test_index_outside_the_entry_object_is_not_hallucinated(self):
        # AA_MAX_ENTRY_BYTES/brace matching: a score belonging to a *later* object is not this
        # model's, even when it is the nearest score in the document.
        html = (
            '{"slug":"lonely-model","name":"L","creator":{"slug":"lab"}}'
            + ("x" * 5000)
            + '{"slug":"other","intelligenceIndex":9.9}'
        )
        with self.assertRaises(LookupError):
            refresh.parse_aa_page(html, "lonely-model")

    def test_real_escaping_style_is_handled_inline(self):
        html = r"{\"slug\":\"m\",\"name\":\"M\",\"intelligenceIndex\":12.5}"
        self.assertEqual(refresh.parse_aa_page(html, "m")["intelligence_index"], 12.5)


# --------------------------------------------------------------------- Google pricing markdown

TODAY = date(2026, 12, 27)
LAST_PROMO_DAY = date(2026, 12, 31)
SWITCH_DAY = date(2027, 1, 1)


class GooglePricingParsing(unittest.TestCase):
    def setUp(self):
        self.md = (FIXTURES / "google_pricing_fixture.md").read_text(encoding="utf-8")
        self.out = refresh.normalise_google_pricing(self.md, TODAY)

    def test_clean_model_keeps_current_price_from_dated_list_and_stripped_storage(self):
        rec = self.out["google/gemini-test-pro"]
        self.assertEqual(rec["name"], "Gemini Test Pro")
        # the rate in effect on TODAY; storage clause must not shadow cache read
        self.assertEqual(
            rec["pricing"],
            {"prompt": 1.25, "completion": 10.0, "input_cache_read": 0.31},
        )

    def test_multimodal_input_label_is_a_plain_token_price_and_stays(self):
        rec = self.out["google/gemini-flash-test"]
        self.assertEqual(rec["name"], "Gemini Flash Test (Multimodal Input)")
        self.assertEqual(
            rec["pricing"],
            {"prompt": 0.25, "completion": 1.5, "input_cache_read": 0.025},
        )

    def test_per_minute_per_image_and_missing_output_models_are_dropped(self):
        # audio-by-minute, image-generation output, and an "output: Not available" model
        for dropped in (
            "google/gemini-live-test",
            "google/gemini-image-test",
            "google/gemini-free-only",
            "google/gemini-orphan",
        ):
            self.assertNotIn(dropped, self.out, msg=dropped)
        self.assertEqual(
            sorted(self.out),
            [
                "google/gemini-duo-a",
                "google/gemini-duo-b",
                "google/gemini-flash-test",
                "google/gemini-test-pro",
            ],
        )

    def test_shared_pricing_section_yields_every_linked_model_with_zipped_names(self):
        self.assertEqual(self.out["google/gemini-duo-a"]["name"], "Gemini Duo A")
        self.assertEqual(self.out["google/gemini-duo-b"]["name"], "Gemini Duo B")
        self.assertEqual(
            self.out["google/gemini-duo-b"]["pricing"],
            {"prompt": 1.0, "completion": 5.0},
        )

    def test_cell_price_edge_cases(self):
        def price(cell):
            return refresh._google_cell_price(cell, TODAY)

        self.assertIsNone(price("Not available***"))
        self.assertIsNone(price("Free of charge"))
        self.assertIsNone(price("$12.00 or $0.018/min (audio)"))
        self.assertIsNone(price("$60.00 (images)"))
        self.assertIsNone(price("$1.00 / 1,000,000 tokens per hour (storage price)"))
        self.assertIsNone(price("yes"))
        self.assertEqual(price("$1,234.50"), 1234.5)

    def assert_switches(self, cell, before, after):
        for day, expected in ((LAST_PROMO_DAY, before), (SWITCH_DAY, after)):
            self.assertEqual(
                refresh._google_cell_price(cell, day), expected, msg=(day, cell)
            )

    def test_dated_amounts_switch_on_the_boundary_day(self):
        self.assert_switches(
            "$0.75 through December 31, 2026.    $1.50 starting January 1, 2027.",
            0.75,
            1.5,
        )
        self.assert_switches(
            "$0.50 (text) through December 31, 2026. "
            "$1.00 (text) starting January 1, 2027.",
            0.5,
            1.0,
        )
        self.assert_switches(
            r"$2.50 through December 31, 2026. \\ $5.00 starting January 1, 2027.",
            2.5,
            5.0,
        )

    def test_storage_clause_takes_its_date_phrase_with_it(self):
        storage = (
            "$0.50 / 1,000,000 tokens per hour (storage price) through December 31, 2026. "
            "$1.00 / 1,000,000 tokens per hour (storage price) starting January 1, 2027."
        )
        self.assert_switches(
            "$0.075 through December 31, 2026. $0.15 starting January 1, 2027. "
            + storage,
            0.075,
            0.15,
        )
        self.assert_switches("$0.31 " + storage, 0.31, 0.31)

    def test_no_amount_in_effect_or_unreadable_date_is_none(self):
        for cell in (
            "$0.75 through December 31, 2025.",
            "$1.50 starting January 1, 2028.",
            "$0.75 through Decembre 31, 2026. $1.50 starting January 1, 2027.",
            "$0.75 through February 30, 2027.",
            "$0.75 through the end of the year.",
            "Starting January 1, 2027: $1.50",
        ):
            self.assertIsNone(refresh._google_cell_price(cell, TODAY), msg=cell)

    def test_a_date_worded_any_other_way_is_none(self):
        for cell in (
            "$1.50 after January 1, 2027.",
            "$0.75 until June 1, 2026.",
            "$0.75 through December 31, 2026. $1.50 from January 1, 2027.",
        ):
            self.assertIsNone(refresh._google_cell_price(cell, TODAY), msg=cell)

    def test_undated_amount_beside_a_dated_one_is_none(self):
        cell = "$0.50 (text) $1.00 (text) starting January 1, 2027."
        for day in (LAST_PROMO_DAY, SWITCH_DAY):
            self.assertIsNone(refresh._google_cell_price(cell, day), msg=day)

    def test_media_only_amounts_are_never_the_text_price(self):
        def price(cell):
            return refresh._google_cell_price(cell, TODAY)

        self.assertEqual(price("$3.00 (audio) $0.75 (text)"), 0.75)
        self.assertEqual(price("$0.25 (text / image / video) $0.50 (audio)"), 0.25)
        self.assertIsNone(price("$3.00 (audio)"))
        self.assertIsNone(price("$30.00 (video)"))

    def test_row_with_several_priced_columns_is_skipped(self):
        table = (
            "<tr><td>Input price</td><td>$0.10</td><td>$0.30</td></tr>"
            "<tr><td>Output price</td><td>Free of charge</td><td>$1.20</td></tr>"
        )
        self.assertEqual(
            refresh._google_table_prices(table, TODAY), {"completion": 1.2}
        )

    def test_tier_labels_survive_tag_stripping_and_give_the_base_price(self):
        cell = refresh._clean_google_cell(
            "$2.00, prompts <= 200k tokens<br>$4.00, prompts > 200k tokens"
        )
        self.assertEqual(
            cell, "$2.00, prompts <= 200k tokens $4.00, prompts > 200k tokens"
        )
        self.assertEqual(refresh._google_cell_price(cell, TODAY), 2.0)

    def test_any_non_text_output_amount_drops_the_model(self):
        rows = (
            "<tr><td>Input price</td><td>$0.25 (text / image / video) $0.50 (audio)</td></tr>"
            "<tr><td>Output price</td><td>{}</td></tr>"
        )
        for output in (
            "$2.00 (text) $12.00 (audio)",
            "$9.00 (text) $17.50 (video, audio included)*",
            "$20.00 (audio)",
        ):
            self.assertEqual(
                refresh._google_table_prices(rows.format(output), TODAY), {}, msg=output
            )
        self.assertEqual(
            refresh._google_table_prices(rows.format("$3 (text and thinking)"), TODAY),
            {"prompt": 0.25, "completion": 3.0},
        )

    def test_default_date_is_the_current_utc_day(self):
        with mock.patch.object(
            refresh, "utc_now", return_value=datetime(2027, 1, 1, tzinfo=timezone.utc)
        ):
            out = refresh.normalise_google_pricing(self.md)
        self.assertEqual(out["google/gemini-test-pro"]["pricing"]["prompt"], 2.5)

    def test_name_segments_strip_anchor_links_and_emoji(self):
        self.assertEqual(
            refresh._google_name_segments(
                "[Gemma 4](https://gemma.ai/x) 🍌 {#gemma-4}"
            ),
            ["Gemma 4"],
        )
        self.assertEqual(
            refresh._google_name_segments("A, B, and C {#abc}"), ["A", "B", "C"]
        )


# --------------------------------------------------------------------- slug -> model id


class SlugNormalisation(unittest.TestCase):
    def test_normalise_key_strips_punctuation_and_case(self):
        cases = {
            "QwQ-32B-Preview": "qwq32bpreview",
            "qwen2.5-32b-instruct": "qwen2532binstruct",
            "Gemini 3.5 Flash-Lite": "gemini35flashlite",
            "openai/gpt-5.2[2026-11-01]": "openaigpt5220261101",
            "": "",
            None: "",
        }
        for raw, expected in cases.items():
            self.assertEqual(refresh.normalise_key(raw), expected, msg=repr(raw))

    def test_model_part_splits_off_the_provider(self):
        self.assertEqual(
            refresh.model_part("anthropic/claude-opus-5.6"), "claude-opus-5.6"
        )
        self.assertEqual(refresh.model_part("no-provider-slug"), "no-provider-slug")

    def test_overrides_table_matches_the_known_cases(self):
        self.assertEqual(
            refresh.AA_SLUG_MODEL_OVERRIDES,
            {
                "mistral-5-0-flash": "mistralai/mistral-5-flash",
                "amazon-ergo": "amazon/ergo-1.0",
                "reflection-beam": "reflection/beam-1.0-501b-a23b",
                "tencent-hy4": "tencent/hy4",
                "tencent-hy4-flash": "tencent/hy4-flash",
                "mistral-5-0-nano": "mistralai/mistral-5-nano",
                "mistral-large-4": "mistralai/mistral-large-4-0",
                "ernie-5-5-flash": "baidu/ernie-5.5-flash-preview",
                "muse-glimmer": "meta/muse-glimmer-30b",
                "deepseek-v4-1-flash": "deepseek/deepseek-v4.1-flash-1214",
            },
        )

    def _deepseek_join(self, aa_name):
        price = {"pricing": {"prompt": 1.0, "completion": 2.0}}
        nous = {
            "deepseek/deepseek-v4.1-flash": {"name": "V4.1 Flash", **price},
            "deepseek/deepseek-v4.1-flash-1214": {"name": "V4.1 Flash 1214", **price},
        }
        aa = {"deepseek-v4-1-flash": {"intelligence_index": 39.5, "name": aa_name}}
        records, diagnostics = refresh.build_models(self._sources(nous=nous, aa=aa))
        return {r["id"]: r["aa_index"] for r in records}, diagnostics

    def test_undated_deepseek_page_scores_the_1214_build_only(self):
        scores, diagnostics = self._deepseek_join("DeepSeek V4.1 Flash 1214")
        self.assertEqual(
            scores,
            {
                "deepseek/deepseek-v4.1-flash": None,
                "deepseek/deepseek-v4.1-flash-1214": 39.5,
            },
        )
        self.assertEqual(diagnostics["aa_build_mismatches"], [])

    def test_override_left_behind_by_a_newer_build_is_flagged(self):
        _, diagnostics = self._deepseek_join("DeepSeek V4.1 Flash 0305")
        self.assertEqual(
            diagnostics["aa_build_mismatches"],
            [
                {
                    "slug": "deepseek-v4-1-flash",
                    "name": "DeepSeek V4.1 Flash 0305",
                    "id": "deepseek/deepseek-v4.1-flash-1214",
                }
            ],
        )

    def test_dated_score_on_an_undated_id_is_flagged(self):
        nous = {
            "acme/one": {"name": "One", "pricing": {"prompt": 1.0, "completion": 2.0}}
        }
        aa = {"one": {"intelligence_index": 20.0, "name": "Acme One 1130"}}
        _, diagnostics = refresh.build_models(self._sources(nous=nous, aa=aa))
        self.assertEqual(
            [m["id"] for m in diagnostics["aa_build_mismatches"]], ["acme/one"]
        )

    def test_overrides_are_applied_during_join(self):
        aa = {
            slug: {"intelligence_index": 30.0 + i}
            for i, slug in enumerate(sorted(refresh.AA_SLUG_MODEL_OVERRIDES))
        }
        aa["muse-wonder-full"] = {"intelligence_index": 46.0}
        nous = {
            model_id: {"name": model_id, "pricing": {"prompt": 1.0, "completion": 2.0}}
            for model_id in refresh.AA_SLUG_MODEL_OVERRIDES.values()
        }
        # Its normalised model part equals the skipped slug, so only the skip rule keeps this
        # model unscored — a strong test of the muse-wonder-full exclusion.
        nous["meta/muse-wonder-full"] = {
            "name": "Muse Wonder Full",
            "pricing": {"prompt": 1.0, "completion": 2.0},
        }
        records, diagnostics = refresh.build_models(self._sources(nous=nous, aa=aa))
        by_id = {r["id"]: r for r in records}
        for expected_index, slug in enumerate(sorted(refresh.AA_SLUG_MODEL_OVERRIDES)):
            model_id = refresh.AA_SLUG_MODEL_OVERRIDES[slug]
            self.assertEqual(
                by_id[model_id]["aa_index"], 30.0 + expected_index, msg=slug
            )
        # ambiguous slug must not attach anywhere
        self.assertIsNone(by_id["meta/muse-wonder-full"]["aa_index"])
        self.assertEqual(
            diagnostics["aa_override_hits"], sorted(refresh.AA_SLUG_MODEL_OVERRIDES)
        )
        self.assertEqual(diagnostics["aa_skipped_slugs"], ["muse-wonder-full"])

    def test_normalised_match_attaches_index_to_provider_id(self):
        nous = {
            "openai/gpt-turbo-5": {
                "name": "GPT-Turbo 5",
                "pricing": {"prompt": 1.25, "completion": 10.0},
            }
        }
        aa = {"gpt-turbo-5": {"intelligence_index": 51.25}}
        records, diagnostics = refresh.build_models(self._sources(nous=nous, aa=aa))
        self.assertEqual(records[0]["aa_index"], 51.25)
        self.assertEqual(diagnostics["aa_matched_slugs"], 1)

    def test_dotted_and_punctuated_slugs_match(self):
        openrouter = {
            "qwen/qwen2.5-32b-instruct": {
                "name": "Qwen2.5 32B Instruct",
                "pricing": {"prompt": 0.1, "completion": 0.2},
            }
        }
        aa = {"qwen2.5-32b-instruct": {"intelligence_index": 22.5}}
        records, _ = refresh.build_models(self._sources(openrouter=openrouter, aa=aa))
        self.assertEqual(records[0]["aa_index"], 22.5)

    def test_aa_slug_without_a_priced_counterpart_creates_no_record(self):
        nous = {
            "meta/llama-4": {
                "name": "Llama 4",
                "pricing": {"prompt": 0.2, "completion": 0.4},
            }
        }
        aa = {
            "some-uncatalogued-model": {"intelligence_index": 40.0},
            "llama-4": {"intelligence_index": 41.0},
        }
        records, diagnostics = refresh.build_models(self._sources(nous=nous, aa=aa))
        self.assertEqual([r["id"] for r in records], ["meta/llama-4"])
        self.assertEqual(records[0]["aa_index"], 41.0)
        self.assertEqual(diagnostics["aa_matched_slugs"], 1)

    def test_one_slug_matching_several_ids_is_flagged_and_shared(self):
        nous = {
            "acme/hybrid-1": {
                "name": "A",
                "pricing": {"prompt": 1.0, "completion": 1.0},
            }
        }
        openrouter = {
            "other/hybrid-1": {
                "name": "B",
                "pricing": {"prompt": 2.0, "completion": 2.0},
            }
        }
        aa = {"hybrid-1": {"intelligence_index": 33.0}}
        records, diagnostics = refresh.build_models(
            self._sources(nous=nous, openrouter=openrouter, aa=aa)
        )
        self.assertEqual([r["aa_index"] for r in records], [33.0, 33.0])
        self.assertEqual(len(diagnostics["aa_collisions"]), 1)

    @staticmethod
    def _sources(nous=None, openrouter=None, google=None, aa=None):
        return {
            "nous_pricing": envelope(0, nous or {}, 24),
            "openrouter_pricing": envelope(0, openrouter or {}, 24),
            "google_pricing": envelope(0, google or {}, 24),
            "aa_index": envelope(0, aa or {}, 168),
        }


# --------------------------------------------------------------------- null handling


class NullAndPricingHandling(unittest.TestCase):
    def test_absent_cache_price_stays_absent_not_zero(self):
        raw = {"prompt": "0.0000003", "completion": "0.0000012"}
        prices = refresh.clean_pricing(raw)
        self.assertEqual(set(prices), {"prompt", "completion"})
        self.assertNotIn("input_cache_read", prices)
        self.assertNotIn(0.0, prices.values())

    def test_present_cache_price_is_kept(self):
        prices = refresh.clean_pricing(
            {
                "prompt": "0.000001",
                "input_cache_read": "0.0000001",
                "input_cache_write": "0.00000125",
            }
        )
        self.assertEqual(prices["input_cache_read"], 0.1)
        self.assertEqual(prices["input_cache_write"], 1.25)

    def test_non_finite_prices_are_none(self):
        for raw in ("NaN", "Infinity", "1e309", "1e1000"):
            self.assertIsNone(refresh.per_million_price(raw), msg=raw)

    def test_prices_not_billed_by_token_are_left_out(self):
        raw = {"prompt": "0.000001", "image": "0.01", "request": "0.02"}
        self.assertEqual(refresh.clean_pricing(raw), {"prompt": 1.0})

    def test_per_token_strings_become_usd_per_million(self):
        self.assertEqual(refresh.per_million_price("0.0000003"), 0.3)
        self.assertEqual(refresh.per_million_price("0.0000000350"), 0.035)
        self.assertEqual(refresh.per_million_price("0.0000000060"), 0.006)
        self.assertEqual(refresh.per_million_price("0"), 0.0)
        for bad in (None, "", "  ", "n/a", "-0.000001", True, {}):
            self.assertIsNone(refresh.per_million_price(bad), msg=repr(bad))

    def test_priced_and_capability_only_models(self):
        nous = {
            "only/nous": {
                "name": "Only Nous",
                "pricing": {"prompt": 1.0, "completion": 2.0},
            }
        }
        openrouter = {
            "only/or": {
                "name": "Only OR",
                "pricing": {"prompt": 3.0, "completion": 4.0},
                "context_window": 262144,
                "modalities": ["text"],
            }
        }
        aa = {"unscored-model": {"intelligence_index": None}}
        openrouter["unscored-model"] = {
            "name": "Unscored",
            "pricing": {"prompt": 5.0, "completion": 6.0},
        }
        records, _ = refresh.build_models(
            SlugNormalisation._sources(nous=nous, openrouter=openrouter, aa=aa)
        )
        by_id = {r["id"]: r for r in records}
        self.assertEqual(by_id["only/nous"]["provider_pricing"]["openrouter"], None)
        self.assertEqual(by_id["only/or"]["provider_pricing"]["nous"], None)
        self.assertIsNone(by_id["only/nous"]["aa_index"])
        self.assertIsNone(by_id["unscored-model"]["aa_index"])
        self.assertIsNone(by_id["only/nous"]["context_window"])
        self.assertIsNone(by_id["only/nous"]["modalities"])
        self.assertEqual(by_id["only/or"]["context_window"], 262144)
        self.assertEqual(by_id["only/or"]["modalities"], ["text"])
        for record in records:
            self.assertEqual(
                set(record),
                {
                    "id",
                    "name",
                    "provider_pricing",
                    "aa_index",
                    "context_window",
                    "modalities",
                },
            )
            self.assertEqual(set(record["provider_pricing"]), set(refresh.PROVIDERS))

    def test_normalisers_drop_unusable_rows_but_keep_null_capability(self):
        nous = refresh.normalise_nous(
            {"a/b": {"prompt": "0.000001", "name": "A"}, "broken": "not-a-dict"}
        )
        self.assertEqual(list(nous), ["a/b"])
        self.assertEqual(nous["a/b"]["pricing"], {"prompt": 1.0})
        aa = refresh.normalise_aa(
            {"x": {"intelligence_index": None}, "y": {"intelligence_index": 9.0}}
        )
        self.assertIsNone(aa["x"]["intelligence_index"])
        self.assertEqual(aa["y"]["intelligence_index"], 9.0)
        self.assertEqual(
            list(
                refresh.normalise_openrouter(
                    [{"name": "no id"}, {"id": "p/q", "name": "Q"}]
                )
            ),
            ["p/q"],
        )


# --------------------------------------------------------------------- end-to-end (offline)


class PipelineEndToEnd(unittest.TestCase):
    """Whole main() run with fetchers stubbed: files, join, manifest, second-run skip."""

    # Raw upstream shapes on purpose: these are what the fetchers hand to the normalisers,
    # with USD-per-token decimal strings (NOT $/1M) so the unit conversion is covered.
    NOUS = {
        "alpha/model-a": {
            "name": "Alpha A",
            "prompt": "0.000002",
            "completion": "0.000008",
            "input_cache_read": "0.0000002",
        },
        "mistralai/mistral-5-flash": {
            "name": "Mistral 5 Flash",
            "prompt": "0.0000004",
            "completion": "0.0000016",
        },
    }
    OPENROUTER = [
        {
            "id": "alpha/model-a",
            "name": "Alpha A",
            "context_length": 1_000_000,
            "pricing": {"prompt": "0.0000025", "completion": "0.000009"},
            "architecture": {
                "input_modalities": ["text"],
                "output_modalities": ["text"],
            },
        },
        {
            "id": "beta/model-b",
            "name": "Beta B",
            "context_length": 131072,
            "pricing": {
                "prompt": "0.0000005",
                "completion": "0.0000015",
                "input_cache_read": "0.00000005",
            },
            "architecture": {
                "input_modalities": ["text", "image"],
                "output_modalities": ["text"],
            },
        },
    ]
    AA = {
        "model-a": {"intelligence_index": 65.2},
        "model-b": {"intelligence_index": None},
        "mistral-5-0-flash": {"intelligence_index": 36.7367742815907},
        # attaches to the google/gemini-e2e record via normalised model-part matching
        "gemini-e2e": {"intelligence_index": 71.5},
    }

    def setUp(self):
        self._saved = (
            refresh.SOURCES,
            refresh.SOURCES_BY_NAME,
            refresh.DATA_DIR,
            refresh.SOURCES_DIR,
            refresh.MODELS_PATH,
            refresh.MANIFEST_PATH,
            dict(refresh.FETCHERS),
        )
        self.tmp = Path(tempfile.mkdtemp(prefix="mve-refresh-e2e-"))
        refresh.apply_data_dir(self.tmp)
        self.calls = []
        refresh.FETCHERS["nous_pricing"] = self._stub("nous_pricing", self.NOUS)
        refresh.FETCHERS["openrouter_pricing"] = self._stub(
            "openrouter_pricing", self.OPENROUTER
        )
        refresh.FETCHERS["google_pricing"] = self._stub("google_pricing", GOOGLE_MD)
        refresh.FETCHERS["aa_index"] = self._stub("aa_index", self.AA)

    def tearDown(self):
        (
            refresh.SOURCES,
            refresh.SOURCES_BY_NAME,
            refresh.DATA_DIR,
            refresh.SOURCES_DIR,
            refresh.MODELS_PATH,
            refresh.MANIFEST_PATH,
            refresh.FETCHERS,
        ) = (
            self._saved[0],
            self._saved[1],
            self._saved[2],
            self._saved[3],
            self._saved[4],
            self._saved[5],
            self._saved[6],
        )
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _stub(self, name, payload):
        def fetch(force):
            self.calls.append((name, force))
            return payload

        return fetch

    def test_full_run_writes_all_artifacts_then_skips_on_second_run(self):
        self.assertEqual(refresh.main(["--force", "--json"]), 0)
        self.assertEqual(
            sorted(p.name for p in (self.tmp / "sources").iterdir()),
            [
                "aa_index.json",
                "google_pricing.json",
                "nous_pricing.json",
                "openrouter_pricing.json",
            ],
        )
        for name in (
            "nous_pricing",
            "openrouter_pricing",
            "google_pricing",
            "aa_index",
        ):
            spec = refresh.SOURCES_BY_NAME[name]
            env = json.loads(spec.path.read_text())
            self.assertEqual(set(env), {"fetched_at", "expires_at", "count", "data"})
            self.assertEqual(env["count"], len(env["data"]))

        models = json.loads(refresh.MODELS_PATH.read_text())
        self.assertIsInstance(models, list)
        by_id = {m["id"]: m for m in models}
        self.assertEqual(
            sorted(by_id),
            [
                "alpha/model-a",
                "beta/model-b",
                "google/gemini-e2e",
                "mistralai/mistral-5-flash",
            ],
        )
        self.assertEqual(by_id["alpha/model-a"]["aa_index"], 65.2)
        self.assertEqual(
            by_id["mistralai/mistral-5-flash"]["aa_index"], 36.736774
        )  # rounded
        # a model the new provider discovered, scored by AA through model-part matching
        self.assertEqual(by_id["google/gemini-e2e"]["aa_index"], 71.5)
        self.assertEqual(by_id["google/gemini-e2e"]["name"], "Gemini E2E")
        self.assertEqual(
            by_id["google/gemini-e2e"]["provider_pricing"]["google"],
            {"prompt": 0.1, "completion": 0.4},
        )
        self.assertIsNone(by_id["google/gemini-e2e"]["provider_pricing"]["nous"])
        self.assertIsNone(by_id["alpha/model-a"]["provider_pricing"]["google"])
        self.assertIsNone(by_id["beta/model-b"]["aa_index"])
        self.assertEqual(
            by_id["alpha/model-a"]["provider_pricing"]["nous"]["prompt"], 2.0
        )
        self.assertEqual(
            by_id["alpha/model-a"]["provider_pricing"]["nous"]["input_cache_read"], 0.2
        )
        self.assertEqual(
            by_id["alpha/model-a"]["provider_pricing"]["openrouter"]["prompt"], 2.5
        )
        # absent upstream key stays absent (no cache discount) rather than becoming 0
        self.assertNotIn(
            "input_cache_read", by_id["alpha/model-a"]["provider_pricing"]["openrouter"]
        )
        self.assertEqual(
            by_id["beta/model-b"]["provider_pricing"]["openrouter"]["input_cache_read"],
            0.05,
        )
        self.assertIsNone(by_id["beta/model-b"]["provider_pricing"]["nous"])
        self.assertEqual(by_id["alpha/model-a"]["context_window"], 1_000_000)
        self.assertEqual(by_id["beta/model-b"]["modalities"], ["image", "text"])
        self.assertIsNone(by_id["mistralai/mistral-5-flash"]["context_window"])

        manifest = json.loads(refresh.MANIFEST_PATH.read_text())
        self.assertEqual(manifest["pricing_unit"], refresh.PRICING_UNIT)
        self.assertEqual(manifest["model_count"], 4)
        self.assertEqual(manifest["sources"]["nous_pricing"]["ttl_hours"], 24.0)
        self.assertEqual(manifest["sources"]["google_pricing"]["ttl_hours"], 24.0)
        self.assertEqual(manifest["sources"]["aa_index"]["ttl_hours"], 168.0)
        self.assertEqual(manifest["sources"]["aa_index"]["with_numeric_index"], 3)
        for entry in manifest["sources"].values():
            self.assertEqual(entry["status"], "fresh")

        # second run inside the TTL window: every source skipped, nothing refetched
        before = {
            name: refresh.SOURCES_BY_NAME[name].path.stat().st_mtime_ns
            for name in refresh.SOURCES_BY_NAME
        }
        self.calls.clear()
        self.assertEqual(refresh.main(["--json"]), 0)
        self.assertEqual(self.calls, [])
        after = {
            name: refresh.SOURCES_BY_NAME[name].path.stat().st_mtime_ns
            for name in refresh.SOURCES_BY_NAME
        }
        self.assertEqual(before, after)

    def test_source_flag_refreshes_only_that_source(self):
        refresh.main(["--force"])
        self.calls.clear()
        self.assertEqual(refresh.main(["--source", "aa_index", "--force", "--json"]), 0)
        self.assertEqual(self.calls, [("aa_index", True)])
        self.calls.clear()
        self.assertEqual(
            refresh.main(
                ["--source", "nous_pricing", "--source", "openrouter_pricing", "--json"]
            ),
            0,
        )
        self.assertEqual(self.calls, [])  # both still inside TTL

    def test_manifest_records_missing_source_when_nothing_on_disk(self):
        refresh.main(["--force"])  # every source cached
        refresh.SOURCES_BY_NAME[
            "nous_pricing"
        ].path.unlink()  # snapshot lost (fresh clone)
        refresh.FETCHERS["nous_pricing"] = lambda force: (_ for _ in ()).throw(
            RuntimeError("no nous API key in the local hermes auth store")
        )
        self.assertEqual(
            refresh.main(["--force", "--source", "nous_pricing", "--json"]), 0
        )
        manifest = json.loads(refresh.MANIFEST_PATH.read_text())
        self.assertEqual(manifest["sources"]["nous_pricing"]["status"], "missing")
        self.assertEqual(manifest["sources"]["nous_pricing"]["count"], 0)
        self.assertIsNone(manifest["sources"]["nous_pricing"]["fetched_at"])
        self.assertEqual(manifest["sources"]["aa_index"]["status"], "fresh")
        # the other two came from disk, so models.json still joined with nous nulls
        models = json.loads(refresh.MODELS_PATH.read_text())
        self.assertTrue(all(m["provider_pricing"]["nous"] is None for m in models))
        self.assertTrue(any(m["provider_pricing"]["openrouter"] for m in models))
        self.assertEqual(manifest["model_count"], len(models))

    def test_manifest_marks_an_expired_source_stale(self):
        old = envelope(minutes_ago=25 * 60, data={"m": {}}, ttl_hours=24)
        sources = {spec.name: None for spec in refresh.SOURCES} | {"nous_pricing": old}
        _, diagnostics = refresh.build_models(sources)
        manifest = refresh.build_manifest(sources, [], diagnostics, NOW)
        self.assertEqual(manifest["sources"]["nous_pricing"]["status"], "stale")

    def test_all_sources_missing_exits_nonzero(self):
        for name in refresh.FETCHERS:
            refresh.FETCHERS[name] = lambda force: (_ for _ in ()).throw(
                RuntimeError("offline")
            )
        self.assertEqual(refresh.main(["--force", "--json"]), 1)
        self.assertFalse(refresh.MODELS_PATH.exists())


class DataDirFlag(unittest.TestCase):
    """--data-dir must actually redirect every write (review round 1 [MAJOR]).

    The module globals are first pointed at a guard dir; main() is then driven with
    --data-dir <alt>. Before the fix main() ignored the flag and wrote into the guard
    dir (or, from a plain CLI, into the repo's committed data/); after the fix every
    artifact lands under <alt> and the guard dir stays empty.
    """

    NOUS = {"x/model": {"name": "X", "prompt": "0.000001", "completion": "0.000002"}}
    OPENROUTER = [
        {
            "id": "x/model",
            "name": "X",
            "context_length": 1000,
            "pricing": {"prompt": "0.000001"},
        }
    ]
    AA = {"model": {"intelligence_index": 10.0}}

    def setUp(self):
        self._saved = (
            refresh.SOURCES,
            refresh.SOURCES_BY_NAME,
            refresh.DATA_DIR,
            refresh.SOURCES_DIR,
            refresh.MODELS_PATH,
            refresh.MANIFEST_PATH,
            dict(refresh.FETCHERS),
        )
        self.guard = Path(tempfile.mkdtemp(prefix="mve-refresh-guard-"))
        self.alt = Path(tempfile.mkdtemp(prefix="mve-refresh-alt-"))
        refresh.apply_data_dir(self.guard)
        refresh.FETCHERS["nous_pricing"] = lambda force: self.NOUS
        refresh.FETCHERS["openrouter_pricing"] = lambda force: self.OPENROUTER
        refresh.FETCHERS["google_pricing"] = lambda force: GOOGLE_MD
        refresh.FETCHERS["aa_index"] = lambda force: self.AA

    def tearDown(self):
        (
            refresh.SOURCES,
            refresh.SOURCES_BY_NAME,
            refresh.DATA_DIR,
            refresh.SOURCES_DIR,
            refresh.MODELS_PATH,
            refresh.MANIFEST_PATH,
            refresh.FETCHERS,
        ) = (
            self._saved[0],
            self._saved[1],
            self._saved[2],
            self._saved[3],
            self._saved[4],
            self._saved[5],
            self._saved[6],
        )
        shutil.rmtree(self.guard, ignore_errors=True)
        shutil.rmtree(self.alt, ignore_errors=True)

    def test_data_dir_flag_redirects_all_artifacts(self):
        self.assertEqual(
            refresh.main(["--force", "--data-dir", str(self.alt), "--json"]), 0
        )
        # every artifact under the requested dir ...
        self.assertEqual(
            sorted(p.name for p in (self.alt / "sources").iterdir()),
            [
                "aa_index.json",
                "google_pricing.json",
                "nous_pricing.json",
                "openrouter_pricing.json",
            ],
        )
        self.assertTrue((self.alt / "models.json").is_file())
        self.assertTrue((self.alt / "manifest.json").is_file())
        models = {
            m["id"]: m for m in json.loads((self.alt / "models.json").read_text())
        }
        self.assertEqual(sorted(models), ["google/gemini-e2e", "x/model"])
        self.assertEqual(models["x/model"]["aa_index"], 10.0)
        # ... and nothing written anywhere else
        self.assertFalse((self.guard / "models.json").exists())
        self.assertFalse((self.guard / "manifest.json").exists())
        self.assertFalse((self.guard / "sources").exists())

    def test_no_data_dir_flag_still_writes_to_the_default_dir(self):
        self.assertEqual(refresh.main(["--force", "--json"]), 0)
        self.assertTrue((self.guard / "models.json").is_file())
        self.assertTrue((self.guard / "manifest.json").is_file())
        self.assertEqual(
            sorted(p.name for p in (self.guard / "sources").iterdir()),
            [
                "aa_index.json",
                "google_pricing.json",
                "nous_pricing.json",
                "openrouter_pricing.json",
            ],
        )
        self.assertFalse((self.alt / "models.json").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
