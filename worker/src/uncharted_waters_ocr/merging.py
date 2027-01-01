"""The merger: the readings of a video's frames become one reading per (city, good).

Each frame's readings were checked on their own, with the city of their own frame (the
market's title plate, or the popup row's city name), never a neighbouring frame's.

- Price and percentage are those of the latest frame: a recording can span a price reset,
  and then only the new prices count. A misread in the latest frame wins too; that is
  accepted. The pair's confidences are the highest among the frames that agree with it.
- The stock comes from the latest frame with a readable stock (sold out counts).
- Frames where the card is cut off count only when no full view of the card exists.
- The place (frame time and box), the city, the good and the warnings come from the
  winning frame: the agreeing frame with the highest confidence (the lower of its price
  and percentage confidences), the first on a tie. When
  the stock comes from another frame, that frame's warnings are added.
- That one place always counts as matching, so far also when the stock comes from another
  frame.
- If the frames disagree on price or percentage, the reading gets a warning.
- Rejected readings aren't merged, but exact repeats (the same raw texts and reason) are
  dropped.

The readings keep the order in which they were first seen.
"""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

from uncharted_waters_ocr.models import Screen
from uncharted_waters_ocr.result_document import ExtractedNumber, Reading, ResultDocument


@dataclass(frozen=True)
class Frame:
    """The result document of one video frame."""

    ms: int
    document: ResultDocument


def merge(frames: list[Frame], processing_ms: int, warnings: Iterable[str] = ()) -> ResultDocument:
    """One result document for the video whose frames, in video order, are ``frames``.

    ``warnings`` are the observation's own (about the video as a whole); each frame's
    observation-level warnings follow, prefixed with the frame's time.
    """
    screens: list[Screen] = []
    cities: list[str] = []
    all_warnings = list(warnings)
    slots: list[list[Reading] | Reading] = []
    """In order of first sighting: the group of a (city, good), or a rejected reading."""
    groups: dict[tuple[str, str], list[Reading]] = {}
    rejected_seen: set[tuple[object, ...]] = set()
    for frame in frames:
        doc = frame.document
        screens += [s for s in doc.screens if s not in screens]
        cities += [c for c in doc.cities if c not in cities]
        all_warnings += [at(frame.ms, w) for w in doc.warnings]
        for reading in doc.readings:
            if reading.rejected:
                key = _repeat_key(reading)
                if key not in rejected_seen:
                    rejected_seen.add(key)
                    slots.append(reading)
                continue
            # Not rejected, so the city and the good are matched.
            assert reading.city and reading.city.value and reading.item and reading.item.value
            name = (reading.city.value, reading.item.value)
            if name not in groups:
                groups[name] = []
                slots.append(groups[name])
            groups[name].append(reading)
    readings = [slot if isinstance(slot, Reading) else _merged(slot) for slot in slots]
    return ResultDocument(
        processing_ms=processing_ms, screens=screens, cities=cities, warnings=all_warnings, readings=readings
    )


def at(ms: int, warning: str) -> str:
    """``warning`` about the frame at ``ms``, as an observation-level warning of its video."""
    return f"{ms / 1000:.2f} s: {warning}"


def _repeat_key(reading: Reading) -> tuple[object, ...]:
    fields = (reading.city, reading.item, reading.price, reading.price_pct, reading.stock)
    return (reading.reason, *(None if f is None else f.raw for f in fields))


def _weight(reading: Reading) -> float:
    assert reading.price and reading.price_pct
    return min(reading.price.confidence, reading.price_pct.confidence)


def _pair(reading: Reading) -> tuple[int | None, int | None]:
    assert reading.price and reading.price_pct
    return reading.price.value, reading.price_pct.value


def _merged(readings: list[Reading]) -> Reading:
    """One reading of the (city, good) that every one of ``readings`` (in frame order) shows."""
    counted = [r for r in readings if not r.partial] or readings
    votes: dict[tuple[int | None, int | None], list[Reading]] = defaultdict(list)
    for reading in counted:
        votes[_pair(reading)].append(reading)
    agreeing = votes[_pair(counted[-1])]
    winner = max(agreeing, key=_weight)
    merged = winner.model_copy(deep=True)
    merged.price = _most_confident([r.price for r in agreeing])
    merged.price_pct = _most_confident([r.price_pct for r in agreeing])
    with_stock = [r for r in counted if r.stock is not None and r.stock.value is not None]
    if with_stock:
        source = with_stock[-1]
        merged.stock = source.stock.model_copy() if source.stock else None
        merged.warnings += [w for w in source.warnings if w not in merged.warnings]
    if len(votes) > 1:
        seen = ", ".join(f"{_describe(p)} in {len(rs)} frame{'s' if len(rs) > 1 else ''}" for p, rs in votes.items())
        merged.warnings.append(f"frames disagree on price and percentage: {seen}")
    return merged


def _most_confident(values: list[ExtractedNumber | None]) -> ExtractedNumber:
    present = [v for v in values if v is not None]
    return max(present, key=lambda v: v.confidence).model_copy()


def _describe(pair: tuple[int | None, int | None]) -> str:
    price, pct = pair
    return f"{price} ({pct}%)"
