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
- Rejected readings aren't merged. One is dropped when the video has an accepted reading of
  its city and good, and so are exact repeats (the same raw texts and reason).
- Incomplete readings of cut-off cards are dropped (see ``result_document``). Where their city
  and good were recognised, they are still places of the readings from other frames.

Only few frames are kept:

- A reading matches on the frames that count for it and show its final price, percentage
  and stock. A stock that is covered or unreadable there doesn't match a known one. When the
  final stock isn't known, or no frame has all three, price and percentage are enough.
- A rejected reading matches only on the frame it was first seen in.
- Every reading matches on a kept frame. If its final stock was only read on frames with
  another price, one of these is kept as well. No kept frame is unnecessary for that. Of
  frames that show the same, the first is kept.

A reading has one place on each kept frame where its city and good were recognised, also
where the card is cut off, partly covered, misread or rejected. The place matches if the
reading does. The screen of a reading, and whether it is cut off, are those of its first
matching place.

The readings keep the order in which their goods were first seen. The video has the language
of its frames with a known screen.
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


@dataclass(frozen=True)
class _MergedReading:
    """A reading of the video, before its places are known. The sightings are in frame order."""

    reading: Reading
    matching: list[Reading]
    """The sightings that it matches."""
    sightings: list[Reading]
    """All of its city and good, rejected ones too."""
    final_stock_elsewhere: list[Reading]
    """Those with its final stock, if none that it matches has it."""

    @property
    def needs(self) -> list[set[int]]:
        """Sets of frames, by their times. One of each has to be kept."""
        return [{_ms(r) for r in needed} for needed in (self.matching, self.final_stock_elsewhere) if needed]


def merge(frames: list[Frame], processing_ms: int, warnings: Iterable[str] = ()) -> ResultDocument:
    """One result document for the video whose frames, in video order, are ``frames``.

    ``warnings`` are the observation's own (about the video as a whole); each frame's
    observation-level warnings follow, prefixed with the frame's time.
    """
    screens: list[Screen] = []
    cities: list[str] = []
    all_warnings = list(warnings)
    seen: list[Reading] = []
    for frame in frames:
        doc = frame.document
        screens += [s for s in doc.screens if s not in screens]
        cities += [c for c in doc.cities if c not in cities]
        all_warnings += [at(frame.ms, w) for w in doc.warnings]
        seen += doc.readings
    language = next((frame.document.language for frame in frames if frame.document.language is not None), None)
    merged = _merge_sightings(seen)
    kept = _frames_to_keep([times for one in merged for times in one.needs])
    readings = [_placed(one, kept) for one in merged]
    return ResultDocument(
        processing_ms=processing_ms,
        language=language,
        screens=screens,
        cities=cities,
        warnings=all_warnings,
        readings=readings,
    )


def at(ms: int, warning: str) -> str:
    """``warning`` about the frame at ``ms``, as an observation-level warning of its video."""
    return f"{ms / 1000:.2f} s: {warning}"


def _name(reading: Reading) -> tuple[str, str] | None:
    """The city and the good, if both were recognised."""
    if reading.city is None or reading.city.value is None or reading.item is None or reading.item.value is None:
        return None
    return reading.city.value, reading.item.value


def _merge_sightings(seen: list[Reading]) -> list[_MergedReading]:
    """The readings of the video whose frames show ``seen``, in the order of their first sightings."""
    sightings: dict[tuple[str, str], list[Reading]] = defaultdict(list)
    for reading in seen:
        if name := _name(reading):
            sightings[name].append(reading)
    accepted = {name for name, group in sightings.items() if any(not r.rejected for r in group)}
    merged: dict[tuple[object, ...], _MergedReading] = {}
    for reading in seen:
        name = _name(reading)
        if name in accepted:
            if name not in merged:
                merged[name] = _merged_good(sightings[name])
        elif not reading.incomplete:
            merged.setdefault(
                _repeat_key(reading), _MergedReading(reading, [reading], sightings[name] if name else [reading], [])
            )
    return list(merged.values())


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


def _merged_good(sightings: list[Reading]) -> _MergedReading:
    """One reading of the (city, good) that ``sightings`` show. At least one of them is accepted."""
    accepted = [r for r in sightings if not r.rejected]
    counted = [r for r in accepted if not r.partial] or accepted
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
    if complete:
        return _MergedReading(merged, complete, sightings, [])
    return _MergedReading(merged, agreeing, sightings, [r for r in with_stock if _stock(r) == _stock(merged)])


def _frames_to_keep(needs: list[set[int]]) -> set[int]:
    """Few frames, by their times, with at least one of each of ``needs``.

    None of them is unnecessary, but there may be a smaller choice.
    """
    kept: set[int] = set()
    missing = needs
    while missing:
        added = Counter(ms for times in missing for ms in times)
        kept.add(min(added, key=lambda ms: (-added[ms], ms)))
        missing = [times for times in missing if not times & kept]
    for ms in sorted(kept, reverse=True):
        if all(times & kept != {ms} for times in needs):
            kept.remove(ms)
    return kept


def _placed(merged: _MergedReading, kept: set[int]) -> Reading:
    """The reading with its places on the frames ``kept``."""
    first = next(r for r in merged.matching if _ms(r) in kept)
    matching = {_ms(r) for r in merged.matching}
    # A frame can show a good twice, but is one place: where it matches, or else where it wasn't rejected.
    places: dict[int, Location] = {}
    for sighting in [*merged.matching, *sorted(merged.sightings, key=lambda r: r.rejected)]:
        ms = _ms(sighting)
        if ms in kept and ms not in places:
            places[ms] = sighting.locations[0].model_copy(update={"matches": ms in matching})
    return merged.reading.model_copy(
        update={"locations": [places[ms] for ms in sorted(places)], "screen": first.screen, "partial": first.partial}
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
