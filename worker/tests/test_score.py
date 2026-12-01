"""The scoring script compares a JSON Lines output against ground truth."""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
from types import ModuleType
from typing import Any

from conftest import GROUND_TRUTH

SCRIPT = Path(__file__).parents[1] / "scripts" / "score.py"


def load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("score", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


score = load_script()


def record(file: str, total_ms: float = 100.0, **fields: Any) -> dict[str, Any]:
    """An output record as the CLI writes it, reduced to what scoring reads."""
    return {"file": file, "engine": "test", "timings": {"total": total_ms}, **fields}


def card(item: str | None, price: int | None, **fields: Any) -> dict[str, Any]:
    return {"item_matched": item, "price": price, **fields}


def run(
    tmp_path: Path, records: list[dict[str, Any] | str], truth: list[dict[str, Any]]
) -> tuple[dict[str, Any], str]:
    """Write the inputs, run the script, return the JSON summary and the printed text.

    A record given as a string is written as that line, unchanged.
    """
    results = tmp_path / "results.jsonl"
    lines = (r if isinstance(r, str) else json.dumps(r) for r in records)
    results.write_text("".join(line + "\n" for line in lines), encoding="utf-8")
    truth_dir = tmp_path / "truth"
    truth_dir.mkdir()
    for item in truth:
        (truth_dir / f"{Path(item['file']).stem}.json").write_text(json.dumps(item), encoding="utf-8")
    summary = tmp_path / "summary.json"
    stdout = io.StringIO()
    with contextlib.redirect_stdout(stdout):
        code = score.main([str(results), "--ground-truth", str(truth_dir), "--json", str(summary)])
    assert code == 0
    data: dict[str, Any] = json.loads(summary.read_text(encoding="utf-8"))
    return data, stdout.getvalue()


def test_image_fields_are_scored_and_mismatches_listed(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [
            record("imgs/a.png", screen="purchase", city_matched="Boston"),
            record("imgs/b.png", screen="sell", city_raw="Cape Tvvn", city_matched=None),
        ],
        [
            {"file": "a.png", "screen": "purchase", "city_matched": "Boston"},
            {"file": "b.png", "screen": "sell", "city_matched": "Cape Town"},
        ],
    )

    assert summary["image_fields"] == {
        "screen": {"correct": 2, "total": 2, "accuracy": 1.0},
        "city_matched": {"correct": 1, "total": 2, "accuracy": 0.5},
    }
    assert summary["per_image"] == {
        "a.png": [],
        # A wrong match shows what was read.
        "b.png": [{"field": "city_matched", "expected": "Cape Town", "actual": None, "raw": "Cape Tvvn"}],
    }


def test_cards_are_paired_by_matched_item_name(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [record("a.png", cards=[card("Dye", 277), card("Tin", 330, item_raw="Tln")])],
        [{"file": "a.png", "cards": [card("Tin", 331), card("Dye", 277), card("Gold", 900)]}],
    )

    assert summary["cards"] == {"expected": 3, "found": 2, "missed": 1, "spurious": 0}
    # A missed card's fields count as wrong.
    assert summary["card_fields"] == {
        "item_matched": {"correct": 2, "total": 3, "accuracy": 2 / 3},
        "price": {"correct": 1, "total": 3, "accuracy": 1 / 3},
    }
    assert summary["per_image"]["a.png"] == [
        {"card": 1, "item": "Tin", "field": "price", "expected": 331, "actual": 330},
        {"card": 3, "item": "Gold", "missed": True},
    ]


def test_cards_without_a_name_fall_back_to_their_position(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [
            record(
                "a.png",
                cards=[card(None, 101, item_raw=""), card("Tin", 331), card(None, 500, item_raw="Clth"), card("Gold", 900)],
            )
        ],
        [{"file": "a.png", "cards": [card(None, 100), card("Tin", 331), card("Cloth", 500), card("Dye", 277)]}],
    )

    # Two differently named cards are never paired, even at the same position.
    assert summary["cards"] == {"expected": 4, "found": 3, "missed": 1, "spurious": 1}
    assert summary["per_image"]["a.png"] == [
        {"card": 1, "item": None, "field": "price", "expected": 100, "actual": 101},
        {"card": 3, "item": "Cloth", "field": "item_matched", "expected": "Cloth", "actual": None, "raw": "Clth"},
        {"card": 4, "item": "Dye", "missed": True},
        {"output_card": 4, "item": "Gold", "spurious": True},
    ]


def test_position_fallback_counts_from_the_nearest_named_card(tmp_path: Path) -> None:
    # The top card is cut off and missed; the output's first unnamed card is
    # the ground truth's second one, as seen from Agate below it.
    summary, _ = run(
        tmp_path,
        [record("a.png", cards=[card(None, 51), card("Agate", 938), card(None, 7), card("Tin", 331)])],
        [
            {
                "file": "a.png",
                "cards": [card(None, 1222), card(None, 51), card("Agate", 938), card(None, 7), card("Tin", 331)],
            }
        ],
    )

    assert summary["cards"] == {"expected": 5, "found": 4, "missed": 1, "spurious": 0}
    assert summary["per_image"]["a.png"] == [{"card": 1, "item": None, "missed": True}]


def test_any_card_field_in_ground_truth_is_scored(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [record("a.png", cards=[card("Tin", 331, stock=1200, sold_out=False, weight=25)])],
        [{"file": "a.png", "cards": [card("Tin", 331, stock=1250, sold_out=False)]}],
    )

    # stock and sold_out are labelled, so scored; weight isn't, so it isn't.
    assert set(summary["card_fields"]) == {"item_matched", "price", "stock", "sold_out"}
    assert summary["card_fields"]["stock"] == {"correct": 0, "total": 1, "accuracy": 0.0}
    assert summary["card_fields"]["sold_out"] == {"correct": 1, "total": 1, "accuracy": 1.0}


def city_row(city: str | None, *goods: dict[str, Any], partial: bool = False, **fields: Any) -> dict[str, Any]:
    return {"city_matched": city, "partial": partial, "goods": list(goods), **fields}


def good(item: str | None, price: int | None, price_pct: int | None = None, **fields: Any) -> dict[str, Any]:
    return {"item_matched": item, "price": price, "price_pct": price_pct, **fields}


def test_popup_city_rows_and_their_goods_are_scored(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [
            record(
                "p.jpg",
                screen="products_info",
                city_rows=[
                    city_row("Manila", good("Leather", 214, 107), good("Meat", 69, 107)),
                    city_row(None, city_raw="Bostn"),
                    city_row("Jamaica", good("Tin", 330, 99), partial=True),
                ],
            )
        ],
        [
            {
                "file": "p.jpg",
                "screen": "products_info",
                "city_rows": [
                    city_row("Manila", good("Leather", 214, 107), good("Meat", 96, 107)),
                    city_row("Boston"),
                    city_row("Jamaica", partial=True),
                ],
            }
        ],
    )

    # Rows pair by city, falling back to position like cards; goods pair by item within a row.
    assert summary["city_rows"] == {"expected": 3, "found": 3, "missed": 0, "spurious": 0}
    assert summary["city_row_fields"] == {
        "city_matched": {"correct": 2, "total": 3, "accuracy": 2 / 3},
        "partial": {"correct": 3, "total": 3, "accuracy": 1.0},
    }
    assert summary["goods"] == {"expected": 2, "found": 2, "missed": 0, "spurious": 1}
    assert summary["goods_fields"] == {
        "item_matched": {"correct": 2, "total": 2, "accuracy": 1.0},
        "price": {"correct": 1, "total": 2, "accuracy": 0.5},
        "price_pct": {"correct": 2, "total": 2, "accuracy": 1.0},
    }
    # Popup images don't touch the market card tallies.
    assert summary["card_fields"] == {}
    assert summary["cards"] == {"expected": 0, "found": 0, "missed": 0, "spurious": 0}
    assert summary["per_image"]["p.jpg"] == [
        {"city_row": 1, "city": "Manila", "good": 2, "item": "Meat", "field": "price", "expected": 96, "actual": 69},
        {"city_row": 2, "city": "Boston", "field": "city_matched", "expected": "Boston", "actual": None, "raw": "Bostn"},
        {"city_row": 3, "city": "Jamaica", "output_good": 1, "item": "Tin", "spurious": True},
    ]


def test_a_missed_city_row_misses_its_goods(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [record("p.jpg", city_rows=[city_row("Boston"), city_row("Lisbon")])],
        [
            {
                "file": "p.jpg",
                "city_rows": [city_row("Manila", good("Leather", 214, 107), good("Meat", 96, 107)), city_row("Boston")],
            }
        ],
    )

    assert summary["city_rows"] == {"expected": 2, "found": 1, "missed": 1, "spurious": 1}
    assert summary["city_row_fields"]["city_matched"] == {"correct": 1, "total": 2, "accuracy": 0.5}
    assert summary["goods"] == {"expected": 2, "found": 0, "missed": 2, "spurious": 0}
    assert summary["goods_fields"]["price"] == {"correct": 0, "total": 2, "accuracy": 0.0}
    assert summary["per_image"]["p.jpg"] == [
        {"city_row": 1, "city": "Manila", "missed": True},
        {"output_city_row": 2, "city": "Lisbon", "spurious": True},
    ]


def test_prints_popup_scores(tmp_path: Path) -> None:
    _, text = run(
        tmp_path,
        [record("p.jpg", city_rows=[city_row("Manila", good("Leather", 214, 107)), city_row("Lisbon")])],
        [
            {
                "file": "p.jpg",
                "city_rows": [city_row("Manila", good("Leather", 214, 107), good("Meat", 96, 107)), city_row("Boston")],
            }
        ],
    )
    lines = [" ".join(line.split()) for line in text.splitlines()]

    assert "City rows: 2 expected, 1 found, 1 missed, 1 spurious" in lines
    assert "Priced goods: 2 expected, 1 found, 1 missed, 0 spurious" in lines
    assert "city_matched 1/2 50.0%" in lines
    assert "price_pct 1/2 50.0%" in lines
    assert "city row 1 (Manila) good 2 (Meat): missed" in lines
    assert "city row 2 (Boston): missed" in lines
    assert "output city row 2 (Lisbon): spurious" in lines


def test_market_only_scores_print_no_popup_lines(tmp_path: Path) -> None:
    _, text = run(tmp_path, [record("a.png", cards=[card("Tin", 331)])], [{"file": "a.png", "cards": [card("Tin", 331)]}])

    assert "City rows" not in text and "Priced goods" not in text


def test_images_missing_from_either_side_are_reported(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [record("a.png", screen="sell"), record("new.png", screen="sell")],
        [{"file": "a.png", "screen": "sell"}, {"file": "b.png", "screen": "purchase"}],
    )

    assert summary["images"] == {
        "scored": ["a.png"],
        "missing_from_output": ["b.png"],
        "without_ground_truth": ["new.png"],
    }
    assert summary["image_fields"] == {"screen": {"correct": 1, "total": 1, "accuracy": 1.0}}


def test_a_videos_ground_truth_is_not_an_image(tmp_path: Path) -> None:
    # A video's ground truth lists its (city, good) readings; tests/test_video.py scores it.
    summary, text = run(
        tmp_path,
        [record("a.png", screen="sell")],
        [{"file": "a.png", "screen": "sell"}, {"file": "rec.mp4", "kind": "video", "readings": []}],
    )

    assert summary["images"] == {"scored": ["a.png"], "missing_from_output": [], "without_ground_truth": []}
    assert "rec.mp4" not in text


def test_unreadable_lines_and_duplicate_records_are_reported_and_skipped(tmp_path: Path) -> None:
    summary, text = run(
        tmp_path,
        [record("a.png", screen="sell"), "{not json", record("a.png", screen="purchase")],
        [{"file": "a.png", "screen": "sell"}],
    )

    assert summary["problems"] == [
        "line 2: not a JSON object",
        "a.png: more than one record, scored the first",
    ]
    assert summary["image_fields"] == {"screen": {"correct": 1, "total": 1, "accuracy": 1.0}}
    assert "Problem: line 2: not a JSON object" in text.splitlines()


def test_timing_covers_every_record_in_the_output(tmp_path: Path) -> None:
    summary, _ = run(
        tmp_path,
        [
            record("a.png", total_ms=100),
            record("b.png", total_ms=300),
            record("c.png", total_ms=200),
            record("unlabelled.png", total_ms=1000),
        ],
        [{"file": name, "screen": "unknown"} for name in ("a.png", "b.png", "c.png")],
    )

    assert summary["timing_ms"] == {"images": 4, "mean": 400.0, "median": 250.0, "max": 1000.0}


def test_prints_a_readable_summary(tmp_path: Path) -> None:
    _, text = run(
        tmp_path,
        [
            record(
                "a.png",
                total_ms=150,
                screen="purchase",
                city_raw="Bostn",
                city_matched=None,
                cards=[card("Tin", 330), card("Gold", 900)],
            ),
            record("new.png", total_ms=250, screen="sell"),
        ],
        [
            {
                "file": "a.png",
                "screen": "purchase",
                "city_matched": "Boston",
                "cards": [card("Tin", 331), card("Dye", 277)],
            },
            {"file": "b.png", "screen": "sell"},
        ],
    )
    lines = [" ".join(line.split()) for line in text.splitlines()]

    assert "Missing from output: b.png" in lines
    assert "No ground truth: new.png" in lines
    assert "screen 1/1 100.0%" in lines
    assert "price 0/2 0.0%" in lines
    assert "Cards: 2 expected, 1 found, 1 missed, 1 spurious" in lines
    assert "Time per image (ms, 2 images): mean 200, median 200, max 250" in lines
    assert "card 1 (Tin) price: expected 331, got 330" in lines
    assert "card 2 (Dye): missed" in lines
    assert 'city_matched: expected "Boston", got null (read "Bostn")' in lines
    assert "output card 2 (Gold): spurious" in lines


def test_tracked_ground_truth_scores_perfectly_against_itself(tmp_path: Path) -> None:
    labelled = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(GROUND_TRUTH.glob("*.json"))]
    labelled = [t for t in labelled if t.get("kind") != "video"]
    results = tmp_path / "results.jsonl"
    records = [record(**{**t, "file": f"tests/imgs/{t['file']}"}) for t in labelled]
    results.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
    summary = tmp_path / "summary.json"

    with contextlib.redirect_stdout(io.StringIO()):
        assert score.main([str(results), "--json", str(summary)]) == 0  # default ground-truth folder
    data = json.loads(summary.read_text(encoding="utf-8"))

    assert len(data["images"]["scored"]) == len(labelled)
    assert data["images"]["missing_from_output"] == []
    assert {"screen", "city_matched"} <= set(data["image_fields"])
    assert {"item_matched", "price", "price_pct", "weight"} <= set(data["card_fields"])
    assert {"city_matched", "partial"} <= set(data["city_row_fields"])
    assert {"item_matched", "price", "price_pct"} <= set(data["goods_fields"])
    fields = ("image_fields", "card_fields", "city_row_fields", "goods_fields")
    for tally in [tally for name in fields for tally in data[name].values()]:
        assert tally["accuracy"] == 1.0
    for counts in ("cards", "city_rows", "goods"):
        assert data[counts]["missed"] == data[counts]["spurious"] == 0
    assert all(found == [] for found in data["per_image"].values())


def test_a_missing_results_file_is_an_error(tmp_path: Path) -> None:
    stderr = io.StringIO()
    with contextlib.redirect_stderr(stderr):
        assert score.main([str(tmp_path / "absent.jsonl")]) == 2
    assert "absent.jsonl is not a file" in stderr.getvalue()


def test_an_engine_with_a_fallback_is_named_with_it(tmp_path: Path) -> None:
    records: list[dict[str, Any] | str] = [
        record("a.png", engine="tessdata_fast", fallback_engine="rapidocr"),
        record("b.png", engine="rapidocr"),
    ]

    summary, text = run(tmp_path, records, [])

    assert summary["engines"] == ["rapidocr", "tessdata_fast+rapidocr"]
    assert "Engine: rapidocr, tessdata_fast+rapidocr" in text.splitlines()
