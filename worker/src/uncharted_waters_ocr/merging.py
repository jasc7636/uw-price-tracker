"""The merger: the readings of a video's frames become one reading per (city, good).

Each frame's readings were checked on their own, with the city of their own frame (the
market's title plate, or the popup row's city name), never a neighbouring frame's.

- Price and percentage are those of the latest frame: a recording can span a price reset,
  and then only the new prices count. A misread in the latest frame wins too; that is
  accepted. The pair's confidences are the highest among the frames that agree with it.
- The stock comes from the latest frame with a readable stock (sold out counts).
- Frames where the card is cut off count only when no full view of the card exists.
- The city, the good and the warnings come from the winning frame: the agreeing frame with
  the highest confidence (the lower of its price and percentage confidences), the first on
  a tie. When the stock comes from another frame, that frame's warnings are added.
- If the frames disagree on price or percentage, the reading gets a warning.
- Rejected readings aren't merged, but exact repeats (the same raw texts and reason) are
  dropped.

Only few frames are kept, and a reading has a place on each of them where it matches:

- A reading matches on the frames that count for it and show its final price, percentage
  and stock. A stock that is covered or unreadable there doesn't match a known one. When the
  final stock isn't known, or no frame has all three, price and percentage are enough.
- A rejected reading matches only on the frame it was first seen in.
- Every reading matches on a kept frame, and no kept frame is unnecessary for that. Of frames
  that show the same, the first is kept.
- The screen of a reading, and whether it is cut off, are those of its first place.

The readings keep the order in which they were first seen.
"""

from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

from uncharted_waters_ocr.models import Screen
from uncharted_waters_ocr.result_document import ExtractedNumber, Location, Reading, ResultDocument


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
    merged = [(slot, [slot]) if isinstance(slot, Reading) else _merged(slot) for slot in slots]
    kept = _frames_to_keep([{_ms(r) for r in matching} for _, matching in merged])
    readings = [_placed(reading, [r for r in matching if _ms(r) in kept]) for reading, matching in merged]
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


def _stock(reading: Reading) -> int | None:
    return None if reading.stock is None else reading.stock.value


def _merged(readings: list[Reading]) -> tuple[Reading, list[Reading]]:
    """One reading of the (city, good) that every one of ``readings`` (in frame order) shows, and those of
    them that match it."""
    counted = [r for r in readings if not r.partial] or readings
    votes: dict[tuple[int | None, int | None], list[Reading]] = defaultdict(list)
    for reading in counted:
        votes[_pair(reading)].append(reading)
    agreeing = votes[_pair(counted[-1])]
    winner = max(agreeing, key=_weight)
    merged = winner.model_copy(deep=True)
    merged.price = _most_confident([r.price for r in agreeing])
    merged.price_pct = _most_confident([r.price_pct for r in agreeing])
    with_stock = [r for r in counted if _stock(r) is not None]
    if with_stock:
        source = with_stock[-1]
        merged.stock = source.stock.model_copy() if source.stock else None
        merged.warnings += [w for w in source.warnings if w not in merged.warnings]
    if len(votes) > 1:
        seen = ", ".join(f"{_describe(p)} in {len(rs)} frame{'s' if len(rs) > 1 else ''}" for p, rs in votes.items())
        merged.warnings.append(f"frames disagree on price and percentage: {seen}")
    # A final stock that isn't known asks for nothing.
    complete = [r for r in agreeing if _stock(merged) in (None, _stock(r))]
    return merged, complete or agreeing


def _frames_to_keep(matches: list[set[int]]) -> set[int]:
    """Few frames that every reading matches on one of, given the times of the frames that each reading matches on.

    None of them is unnecessary, but there may be a smaller choice.
    """
    kept: set[int] = set()
    missing = matches
    while missing:
        added = Counter(ms for times in missing for ms in times)
        kept.add(min(added, key=lambda ms: (-added[ms], ms)))
        missing = [times for times in missing if not times & kept]
    for ms in sorted(kept, reverse=True):
        if all(times & kept != {ms} for times in matches):
            kept.remove(ms)
    return kept


def _placed(reading: Reading, matching: list[Reading]) -> Reading:
    """``reading`` with its places: those of ``matching``, its sightings on kept frames in frame order."""
    first = matching[0]
    places: dict[int, Location] = {}
    for sighting in matching:  # a frame can show a good twice, but is one place
        places.setdefault(_ms(sighting), sighting.locations[0])
    return reading.model_copy(
        update={"locations": list(places.values()), "screen": first.screen, "partial": first.partial}
    )


def _ms(reading: Reading) -> int:
    """The time of the frame that ``reading``, which isn't merged yet, is from."""
    (place,) = reading.locations
    assert place.frame_ms is not None
    return place.frame_ms


def _most_confident(values: list[ExtractedNumber | None]) -> ExtractedNumber:
    present = [v for v in values if v is not None]
    return max(present, key=lambda v: v.confidence).model_copy()


def _describe(pair: tuple[int | None, int | None]) -> str:
    price, pct = pair
    return f"{price} ({pct}%)"
