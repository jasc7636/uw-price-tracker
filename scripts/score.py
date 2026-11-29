"""Score a JSON Lines output of the CLI against the hand-labelled ground truth.

Run the CLI once per engine with ``-o``, then score each file:

    python scripts/score.py results-rapidocr.jsonl [--ground-truth tests/ground_truth] [--json summary.json]

Every field present in a ground-truth file is compared with the record for the
same image: image fields (screen, city_matched, ...) and, for each card, every
card field (item_matched, price, ...). So newly labelled fields are scored
without changing this script. See the README ("Comparing engines").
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
"""The card field that cards are paired by."""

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
class CardCounts:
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
    cards: CardCounts = field(default_factory=CardCounts)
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
            "timing_ms": self.timing_json(),
            "per_image": self.per_image,
        }


def _image_name(file: str) -> str:
    """The file name of a path, whichever OS wrote it."""
    return re.split(r"[\\/]", file)[-1]


def _pair_cards(expected: list[Json], actual: list[Json]) -> dict[int, int]:
    """Pair ground-truth cards with output cards, as {ground-truth index: output index}.

    Cards with the same matched item name pair up first, each with the first
    unpaired card of that name. The name-paired cards in reading order then
    split both lists into gaps, and the leftover cards of each gap pair up by
    position within it: counted back from the named card below in the top gap
    (where cards are cut off by the header), else from the named card above.
    A positional pair needs at least one of the two cards to have no name, so
    two differently named cards never pair.
    """
    pairs: dict[int, int] = {}
    unused = set(range(len(actual)))
    for i, want in enumerate(expected):
        if (name := want.get(PAIR_KEY)) is None:
            continue
        j = next((j for j in sorted(unused) if actual[j].get(PAIR_KEY) == name), None)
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
            if expected[i].get(PAIR_KEY) is None or actual[j].get(PAIR_KEY) is None:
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


def _score_cards(summary: Summary, expected: list[Json], actual: list[Json]) -> list[Json]:
    pairs = _pair_cards(expected, actual)
    summary.cards.add(len(expected), len(actual), len(pairs))
    mismatches = []
    for i, want in enumerate(expected):
        label = {"card": i + 1, "item": want.get(PAIR_KEY)}
        if (j := pairs.get(i)) is not None:
            mismatches += _score_fields(summary.card_fields, want, actual[j], label)
        else:
            for key in want:  # a missed card is wrong in every field
                summary.card_fields.setdefault(key, Tally()).add(False)
            mismatches.append({**label, "missed": True})
    for j in sorted(set(range(len(actual))) - set(pairs.values())):
        item = actual[j].get(PAIR_KEY) or actual[j].get("item_raw")
        mismatches.append({"output_card": j + 1, "item": item, "spurious": True})
    return mismatches


def score(records: list[Json], truth: dict[str, Json]) -> Summary:
    """Score output records (each with a "file") against ground truth keyed by image file name."""
    summary = Summary()
    summary.engines = sorted({str(rec["engine"]) for rec in records if rec.get("engine") is not None})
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
        image_fields = {k: v for k, v in expected.items() if k not in ("file", "cards")}
        mismatches = _score_fields(summary.image_fields, image_fields, rec, {})
        if "cards" in expected:
            cards = rec.get("cards")
            mismatches += _score_cards(summary, expected["cards"], cards if isinstance(cards, list) else [])
        summary.per_image[name] = mismatches
    summary.images.missing_from_output = sorted(set(truth) - seen)
    return summary


def _show(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _describe(mismatch: Json) -> str:
    if mismatch.get("spurious"):
        return f"output card {mismatch['output_card']} ({mismatch['item']}): spurious"
    where = f"card {mismatch['card']} ({mismatch['item']})" if "card" in mismatch else ""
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
    c = summary.cards
    lines.append(f"Cards: {c.expected} expected, {c.found} found, {c.missed} missed, {c.spurious} spurious")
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
    """Ground truth by image file name; unreadable or duplicate files are skipped and added to problems."""
    truth: dict[str, Json] = {}
    for path in sorted(folder.glob("*.json")):
        if (data := _parse_object(path.read_text(encoding="utf-8"))) is None:
            problems.append(f"{path.name}: not a ground-truth object with a file name")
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
