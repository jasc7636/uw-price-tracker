"""Score a JSON Lines output of the CLI against the hand-labelled ground truth.

Run the CLI once per engine with ``-o``, then score each file:

    python scripts/score.py results-rapidocr.jsonl [--ground-truth tests/ground_truth] [--json summary.json]

Every field present in a ground-truth file is compared with the record for the
same image: image fields (screen, city_matched, ...), for each market card every
card field (item_matched, price, ...), and for each Products Info city row its
fields (city_matched, partial) and those of its priced goods. So newly labelled
fields are scored without changing this script. See the README ("Comparing engines").
"""

import argparse
import io
import json
import re
import statistics
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

DEFAULT_GROUND_TRUTH = Path(__file__).parents[1] / "tests" / "ground_truth"

PAIR_KEY = "item_matched"
"""The field that market cards, and the goods of a popup city row, are paired by."""
CITY_PAIR_KEY = "city_matched"
"""The field that popup city rows are paired by."""

Json = dict[str, Any]


@dataclass
class Tally:
    correct: int = 0
    total: int = 0

    def add(self, ok: bool) -> None:
        self.correct += ok
        self.total += 1

    @property
    def accuracy(self) -> float:
        return self.correct / self.total

    def to_json(self) -> Json:
        return {"correct": self.correct, "total": self.total, "accuracy": self.accuracy}


@dataclass
class Counts:
    """How many cards, city rows or goods were expected, found, missed and spurious."""

    expected: int = 0
    found: int = 0
    missed: int = 0
    spurious: int = 0

    def add(self, expected: int, actual: int, found: int) -> None:
        self.expected += expected
        self.found += found
        self.missed += expected - found
        self.spurious += actual - found


@dataclass
class Coverage:
    """Which images were scored, and which were on one side only."""

    scored: list[str] = field(default_factory=list)
    missing_from_output: list[str] = field(default_factory=list)
    """Labelled images that the output has no record for."""
    without_ground_truth: list[str] = field(default_factory=list)
    """Records for images that aren't labelled."""


@dataclass
class Summary:
    problems: list[str] = field(default_factory=list)
    """Input that couldn't be scored: unreadable lines or files, duplicates."""
    engines: list[str] = field(default_factory=list)
    images: Coverage = field(default_factory=Coverage)
    image_fields: dict[str, Tally] = field(default_factory=dict)
    card_fields: dict[str, Tally] = field(default_factory=dict)
    cards: Counts = field(default_factory=Counts)
    city_row_fields: dict[str, Tally] = field(default_factory=dict)
    city_rows: Counts = field(default_factory=Counts)
    goods_fields: dict[str, Tally] = field(default_factory=dict)
    """The priced goods inside popup city rows."""
    goods: Counts = field(default_factory=Counts)
    total_ms: list[float] = field(default_factory=list)
    """Total time per image in the output, labelled or not (the first record per image)."""
    per_image: dict[str, list[Json]] = field(default_factory=dict)
    """Mismatches per scored image, in ground-truth order."""

    def timing_json(self) -> Json | None:
        if not self.total_ms:
            return None
        return {
            "images": len(self.total_ms),
            "mean": statistics.fmean(self.total_ms),
            "median": statistics.median(self.total_ms),
            "max": max(self.total_ms),
        }

    def to_json(self) -> Json:
        return {
            "problems": self.problems,
            "engines": self.engines,
            "images": vars(self.images),
            "image_fields": {name: t.to_json() for name, t in self.image_fields.items()},
            "card_fields": {name: t.to_json() for name, t in self.card_fields.items()},
            "cards": vars(self.cards),
            "city_row_fields": {name: t.to_json() for name, t in self.city_row_fields.items()},
            "city_rows": vars(self.city_rows),
            "goods_fields": {name: t.to_json() for name, t in self.goods_fields.items()},
            "goods": vars(self.goods),
            "timing_ms": self.timing_json(),
            "per_image": self.per_image,
        }


def _image_name(file: str) -> str:
    """The file name of a path, whichever OS wrote it."""
    return re.split(r"[\\/]", file)[-1]


def _pair(expected: list[Json], actual: list[Json], key: str) -> dict[int, int]:
    """Pair ground-truth cards with output cards, as {ground-truth index: output index}.

    Cards with the same matched name (``key``) pair up first, each with the first
    unpaired card of that name. Popup city rows and their goods pair the same way. The name-paired cards in reading order then
    split both lists into gaps, and the leftover cards of each gap pair up by
    position within it: counted back from the named card below in the top gap
    (where cards are cut off by the header), else from the named card above.
    A positional pair needs at least one of the two cards to have no name, so
    two differently named cards never pair.
    """
    pairs: dict[int, int] = {}
    unused = set(range(len(actual)))
    for i, want in enumerate(expected):
        if (name := want.get(key)) is None:
            continue
        j = next((j for j in sorted(unused) if actual[j].get(key) == name), None)
        if j is not None:
            pairs[i] = j
            unused.discard(j)

    # Anchors: name pairs in reading order on both sides (crossing pairs are skipped).
    anchors: list[tuple[int, int]] = []
    for i, j in sorted(pairs.items()):
        if not anchors or j > anchors[-1][1]:
            anchors.append((i, j))
    bounds = [(-1, -1), *anchors, (len(expected), len(actual))]
    for gap, ((i0, j0), (i1, j1)) in enumerate(zip(bounds, bounds[1:])):
        left = [i for i in range(i0 + 1, i1) if i not in pairs]
        right = [j for j in range(j0 + 1, j1) if j in unused]
        if gap == 0 and anchors:
            left, right = left[::-1], right[::-1]
        for i, j in zip(left, right):
            if expected[i].get(key) is None or actual[j].get(key) is None:
                pairs[i] = j
                unused.discard(j)
    return pairs


def _compare(key: str, expected: Any, actual: Json) -> Json | None:
    """None if actual has the expected value at key, else the mismatch.

    A wrong ``<name>_matched`` also shows the ``<name>_raw`` text that was read.
    """
    got = actual.get(key)
    if got == expected:
        return None
    mismatch = {"field": key, "expected": expected, "actual": got}
    raw_key = key.removesuffix("_matched") + "_raw"
    if key.endswith("_matched") and raw_key in actual:
        mismatch["raw"] = actual[raw_key]
    return mismatch


def _score_fields(tallies: dict[str, Tally], expected: Json, actual: Json, label: Json) -> list[Json]:
    """Tally every field of expected against actual; return the mismatches, labelled."""
    mismatches = []
    for key, value in expected.items():
        mismatch = _compare(key, value, actual)
        tallies.setdefault(key, Tally()).add(mismatch is None)
        if mismatch:
            mismatches.append({**label, **mismatch})
    return mismatches


def _list_of_objects(value: Any) -> list[Json]:
    """The list of objects in an output field; anything else counts as an empty list."""
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _all_wrong(tallies: dict[str, Tally], expected: Json) -> None:
    """A missed entry is wrong in every field."""
    for key in expected:
        tallies.setdefault(key, Tally()).add(False)


def _score_entries(
    tallies: dict[str, Tally],
    counts: Counts,
    expected: list[Json],
    actual: list[Json],
    noun: str,
    context: Json | None = None,
) -> list[Json]:
    """Pair and score a list of cards or goods (paired by ``PAIR_KEY``); return the mismatches.

    Mismatches are labelled ``{noun: n, "item": ...}`` (``output_<noun>`` when spurious),
    after the ``context`` they are in (the city row of a good).
    """
    context = context or {}
    pairs = _pair(expected, actual, PAIR_KEY)
    counts.add(len(expected), len(actual), len(pairs))
    mismatches = []
    for i, want in enumerate(expected):
        label = {**context, noun: i + 1, "item": want.get(PAIR_KEY)}
        if (j := pairs.get(i)) is not None:
            mismatches += _score_fields(tallies, want, actual[j], label)
        else:
            _all_wrong(tallies, want)
            mismatches.append({**label, "missed": True})
    for j in sorted(set(range(len(actual))) - set(pairs.values())):
        item = actual[j].get(PAIR_KEY) or actual[j].get("item_raw")
        mismatches.append({**context, f"output_{noun}": j + 1, "item": item, "spurious": True})
    return mismatches


def _score_city_rows(summary: Summary, expected: list[Json], actual: list[Json]) -> list[Json]:
    """Pair popup city rows by city, score their fields and, within each pair, their goods.

    A missed row misses its goods too; a spurious row's goods are spurious.
    """
    pairs = _pair(expected, actual, CITY_PAIR_KEY)
    summary.city_rows.add(len(expected), len(actual), len(pairs))
    mismatches = []
    for i, want in enumerate(expected):
        label = {"city_row": i + 1, "city": want.get(CITY_PAIR_KEY)}
        row_fields = {k: v for k, v in want.items() if k != "goods"}
        goods = _list_of_objects(want.get("goods"))
        if (j := pairs.get(i)) is not None:
            mismatches += _score_fields(summary.city_row_fields, row_fields, actual[j], label)
            got = _list_of_objects(actual[j].get("goods"))
            mismatches += _score_entries(summary.goods_fields, summary.goods, goods, got, "good", label)
        else:
            _all_wrong(summary.city_row_fields, row_fields)
            summary.goods.add(len(goods), 0, 0)
            for missed in goods:
                _all_wrong(summary.goods_fields, missed)
            mismatches.append({**label, "missed": True})
    for j in sorted(set(range(len(actual))) - set(pairs.values())):
        summary.goods.add(0, len(_list_of_objects(actual[j].get("goods"))), 0)
        city = actual[j].get(CITY_PAIR_KEY) or actual[j].get("city_raw")
        mismatches.append({"output_city_row": j + 1, "city": city, "spurious": True})
    return mismatches


def _engine(record: Json) -> str:
    """The record's engine, followed by its fallback engine if it had one: "tessdata_fast+rapidocr"."""
    fallback = record.get("fallback_engine")
    return str(record["engine"]) + (f"+{fallback}" if fallback else "")


def score(records: list[Json], truth: dict[str, Json]) -> Summary:
    """Score output records (each with a "file") against ground truth keyed by image file name."""
    summary = Summary()
    summary.engines = sorted({_engine(rec) for rec in records if rec.get("engine") is not None})
    seen: set[str] = set()
    for rec in records:
        name = _image_name(rec["file"])
        if name in seen:
            summary.problems.append(f"{name}: more than one record, scored the first")
            continue
        seen.add(name)
        timings = rec.get("timings")
        total = timings.get("total") if isinstance(timings, dict) else None
        if isinstance(total, (int, float)):
            summary.total_ms.append(float(total))
        expected = truth.get(name)
        if expected is None:
            summary.images.without_ground_truth.append(name)
            continue
        summary.images.scored.append(name)
        image_fields = {k: v for k, v in expected.items() if k not in ("file", "cards", "city_rows")}
        mismatches = _score_fields(summary.image_fields, image_fields, rec, {})
        if "cards" in expected:
            cards = _list_of_objects(rec.get("cards"))
            mismatches += _score_entries(summary.card_fields, summary.cards, expected["cards"], cards, "card")
        if "city_rows" in expected:
            rows = _list_of_objects(rec.get("city_rows"))
            mismatches += _score_city_rows(summary, expected["city_rows"], rows)
        summary.per_image[name] = mismatches
    summary.images.missing_from_output = sorted(set(truth) - seen)
    return summary


def _show(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


_WHERE: tuple[tuple[str, str, str], ...] = (
    ("card", "card", "item"),
    ("output_card", "output card", "item"),
    ("city_row", "city row", "city"),
    ("output_city_row", "output city row", "city"),
    ("good", "good", "item"),
    ("output_good", "output good", "item"),
)
"""Per mismatch key: how it reads, and the key of the name shown with it."""


def _describe(mismatch: Json) -> str:
    where = " ".join(
        f"{text} {mismatch[key]} ({mismatch[name]})" for key, text, name in _WHERE if key in mismatch
    )
    if mismatch.get("spurious"):
        return f"{where}: spurious"
    if mismatch.get("missed"):
        return f"{where}: missed"
    what = f"{where} {mismatch['field']}".strip()
    read = f" (read {_show(mismatch['raw'])})" if "raw" in mismatch else ""
    return f"{what}: expected {_show(mismatch['expected'])}, got {_show(mismatch['actual'])}{read}"


def _field_table(title: str, tallies: dict[str, Tally]) -> list[str]:
    if not tallies:
        return []
    width = max(len(name) for name in tallies)
    lines = [title]
    for name, t in tallies.items():
        lines.append(f"  {name:<{width}}  {t.correct:>4}/{t.total:<4} {100 * t.accuracy:6.1f}%")
    return lines + [""]


def render(summary: Summary) -> str:
    """The summary as text for a terminal."""
    images = summary.images
    labelled = len(images.scored) + len(images.missing_from_output)
    lines = [f"Engine: {', '.join(summary.engines) or 'unknown'}"]
    lines += [f"Problem: {problem}" for problem in summary.problems]
    lines.append(f"Scored {len(images.scored)} of {labelled} labelled images")
    if images.missing_from_output:
        lines.append(f"Missing from output: {', '.join(images.missing_from_output)}")
    if images.without_ground_truth:
        lines.append(f"No ground truth: {', '.join(images.without_ground_truth)}")
    lines.append("")
    lines += _field_table("Image fields", summary.image_fields)
    lines += _field_table("Card fields (a missed card counts as wrong in each)", summary.card_fields)
    lines += _field_table("City row fields (a missed row counts as wrong in each)", summary.city_row_fields)
    lines += _field_table("Priced goods fields (a missed good counts as wrong in each)", summary.goods_fields)
    for title, c in (("Cards", summary.cards), ("City rows", summary.city_rows), ("Priced goods", summary.goods)):
        if c.expected or c.spurious:
            lines.append(f"{title}: {c.expected} expected, {c.found} found, {c.missed} missed, {c.spurious} spurious")
    if timing := summary.timing_json():
        lines.append(
            f"Time per image (ms, {timing['images']} images): "
            f"mean {timing['mean']:.0f}, median {timing['median']:.0f}, max {timing['max']:.0f}"
        )
    with_mismatches = {name: found for name, found in summary.per_image.items() if found}
    if with_mismatches:
        lines += ["", "Mismatches"]
        for name, mismatches in with_mismatches.items():
            lines.append(f"  {name}")
            lines += [f"    {_describe(m)}" for m in mismatches]
    return "\n".join(lines) + "\n"


def _parse_object(text: str) -> Json | None:
    """The JSON object in text if it has a string "file", else None."""
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("file"), str):
        return None
    return data


def _load_records(path: Path, problems: list[str]) -> list[Json]:
    """The records of a JSON Lines file; unreadable lines are skipped and added to problems."""
    records = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        if (data := _parse_object(line)) is None:
            problems.append(f"line {number}: not a JSON object")
        else:
            records.append(data)
    return records


def _load_ground_truth(folder: Path, problems: list[str]) -> dict[str, Json]:
    """Ground truth by image file name; unreadable or duplicate files are skipped and added to problems.

    A video's ground truth (``"kind": "video"``) lists its readings, not an image's, and is
    left out: ``tests/test_video.py`` scores it.
    """
    truth: dict[str, Json] = {}
    for path in sorted(folder.glob("*.json")):
        if (data := _parse_object(path.read_text(encoding="utf-8"))) is None:
            problems.append(f"{path.name}: not a ground-truth object with a file name")
            continue
        if data.get("kind") == "video":
            continue
        name = _image_name(data["file"])
        if name in truth:
            problems.append(f"{path.name}: another ground-truth file is also for {name}, skipped")
            continue
        truth[name] = data
    return truth


def main(argv: Sequence[str] | None = None) -> int:
    """Print the score; returns 0, or 2 if the results file or ground-truth folder doesn't exist."""
    parser = argparse.ArgumentParser(description="Score CLI output (JSON Lines) against ground truth.")
    parser.add_argument("results", type=Path, help="JSON Lines file written by the CLI with -o")
    parser.add_argument("--ground-truth", type=Path, default=DEFAULT_GROUND_TRUTH, help="ground-truth folder")
    parser.add_argument("--json", type=Path, help="also write a machine-readable summary here")
    args = parser.parse_args(argv)
    if not args.results.is_file():
        print(f"error: {args.results} is not a file", file=sys.stderr)
        return 2
    if not args.ground_truth.is_dir():
        print(f"error: {args.ground_truth} is not a folder", file=sys.stderr)
        return 2

    problems: list[str] = []
    truth = _load_ground_truth(args.ground_truth, problems)
    records = _load_records(args.results, problems)
    summary = score(records, truth)
    summary.problems[:0] = problems

    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")  # names such as St. George’s
    print(render(summary), end="")
    if args.json:
        args.json.write_text(json.dumps(summary.to_json(), indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
