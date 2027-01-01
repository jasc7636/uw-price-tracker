"""Engine fallback: a patch the first engine can't be trusted on is read again with a second engine.

A patch is one crop the Pipeline reads: a market screen's city title plate, a card's text
area, a card's stock strip, a Products Info city name or goods cell. The first engine
(``tessdata_fast`` in production) reads every patch, in the Pipeline's first step. What it
read is interpreted in the second step, and the fallback engine (RapidOCR) reads the patch
again when the first read

- (a) holds no text,
- (b) doesn't parse (no known name, no number),
- (c) parses but fails validation (an implausible price, percentage, weight or stock), or
- (d) has a confidence below the minimum (``OCR_FALLBACK_MIN_CONFIDENCE``, default 0.50).

The read that validates is kept; when both or neither validate, the one with the higher
confidence (the first on a tie). When the two reads disagree on what the patch says, the
other engine's text becomes a warning. A patch cut off at the screen's edge (``partial``)
is never read again: what is missing can't be read by any engine.

The city title plate is the letters that were found, which may be only some of the name, or none.
When neither read names a city, the fallback engine reads a wider strip around the title's usual
place, which only counts when it names one.
"""

import logging
import os
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Literal

from uncharted_waters_ocr import metrics, tracing
from uncharted_waters_ocr.metrics import Trigger
from uncharted_waters_ocr.models import MarketCard, PricedGood
from uncharted_waters_ocr.ocr import OcrEngine, TextLine
from uncharted_waters_ocr.parsing import market_card_from_lines, parse_stock, priced_good_from_lines, shows_placeholder
from uncharted_waters_ocr.rules import Rules
from uncharted_waters_ocr.validation import check, match_city

log = logging.getLogger(__name__)

MIN_CONFIDENCE_VARIABLE = "OCR_FALLBACK_MIN_CONFIDENCE"
DEFAULT_MIN_CONFIDENCE = 0.50

Verdict = Literal["no_text", "unparsed", "invalid", "valid"]
"""How one engine's read of a patch went: nothing read; read, but no known name or no number
in it; parsed, but implausible; or plausible."""


@dataclass(frozen=True, slots=True)
class Interpreted[T]:
    """What was made of one engine's read of a patch."""

    value: T
    """What the Pipeline takes from the read."""
    text: str | None
    """The text read, as the disagreement warning quotes it; None when nothing was read."""
    confidence: float | None
    """None when nothing was read."""
    verdict: Verdict
    key: object
    """What the patch says according to this read: two reads disagree when their keys differ."""

    @property
    def valid(self) -> bool:
        return self.verdict == "valid"


@dataclass(frozen=True, slots=True)
class Chosen[T]:
    """The read of a patch that was kept."""

    value: T
    engine: str
    """The name of the engine that made the read."""
    warnings: list[str] = field(default_factory=list)
    """The other engine's read, when the two disagree."""


class FallbackReader:
    """Interprets what the first engine read and, where it can't be trusted, reads again with the fallback."""

    def __init__(
        self, first: OcrEngine, fallback: OcrEngine | None = None, min_confidence: float = DEFAULT_MIN_CONFIDENCE
    ) -> None:
        self._first = first
        self._fallback = fallback
        self._min_confidence = min_confidence

    def choose[R, T](
        self,
        text: R,
        interpret: Callable[[R], Interpreted[T]],
        read_again: Callable[[OcrEngine], R],
        partial: bool = False,
        read_wider: Callable[[OcrEngine], Interpreted[T]] | None = None,
    ) -> Chosen[T]:
        """Interpret ``text``, which the first engine read in one patch, and choose between it and the fallback's read.

        ``read_again`` reads the same patch with the engine it is given. It is only called if the
        first read can't be trusted. If neither read is valid, ``read_wider`` reads a larger part of
        the image, in case the patch has only a part of the text. That read replaces the fallback's
        if it is valid.
        """
        first = interpret(text)
        metrics.record_read(self._first.name, first.confidence)
        trigger = self._trigger(first)
        if self._fallback is None or partial or trigger is None:
            return Chosen(first.value, self._first.name)
        second = self._read(self._fallback, trigger, lambda engine: interpret(read_again(engine)))
        log.debug("fallback (%s, confidence %s): %r -> %r", trigger, first.confidence, first.text, second.text)
        if read_wider is not None and not first.valid and not second.valid:
            wider = self._read(self._fallback, trigger, read_wider)
            log.debug("fallback, wider: %r", wider.text)
            second = wider if wider.valid else second
        if _better(second, first):
            kept, other, engines = second, first, (self._fallback.name, self._first.name)
        else:
            kept, other, engines = first, second, (self._first.name, self._fallback.name)
        warnings = []
        if other.text is not None and other.key != kept.key:
            warnings.append(f"engines disagree: {engines[1]} read {other.text!r}, kept {engines[0]}'s {kept.text!r}")
        return Chosen(kept.value, engines[0], warnings)

    def read_with_fallback[T](self, read: Callable[[OcrEngine], Interpreted[T]]) -> Chosen[T] | None:
        """What the fallback ``read``s where no patch was found for the first engine; None unless it is valid.

        It is counted as ``no_text``, as if the first engine had read nothing.
        """
        if self._fallback is None:
            return None
        found = self._read(self._fallback, "no_text", read)
        return Chosen(found.value, self._fallback.name) if found.valid else None

    def _read[T](
        self, fallback: OcrEngine, trigger: Trigger, read: Callable[[OcrEngine], Interpreted[T]]
    ) -> Interpreted[T]:
        """One read by the fallback engine, which is counted and timed."""
        with tracing.stage("fallback", reads=1):
            result = read(fallback)
        metrics.record_read(fallback.name, result.confidence)
        metrics.record_fallback(trigger)
        return result

    def count_unused(self, line: TextLine | None) -> None:
        """Count a read by the first engine that nothing is made of: ``line`` is what it found."""
        metrics.record_read(self._first.name, None if line is None else line.confidence)

    def _trigger(self, read: Interpreted[object]) -> Trigger | None:
        """Why ``read`` can't be trusted; None when it can."""
        if read.verdict != "valid":
            return read.verdict
        if read.confidence is None or read.confidence < self._min_confidence:
            return "low_confidence"
        return None


def _better(second: Interpreted[object], first: Interpreted[object]) -> bool:
    """The second read beats the first: it alone validates, or neither or both do and it is more confident."""
    if second.valid != first.valid:
        return second.valid
    return _confidence(second) > _confidence(first)


def _confidence(read: Interpreted[object]) -> float:
    return -1.0 if read.confidence is None else read.confidence


def city_name(line: TextLine | None, rules: Rules) -> Interpreted[TextLine | None]:
    """A city title plate or popup city name as read: valid when it matches one of the rules' cities.

    There is nothing to validate beyond the match, so a read either parses or not.
    """
    if line is None:
        return _nothing_read(None)
    matched = match_city(line.text, rules).matched
    return Interpreted(line, line.text, line.confidence, "unparsed" if matched is None else "valid", matched)


def city_strip(lines: Sequence[TextLine], rules: Rules) -> Interpreted[TextLine | None]:
    """The lines of a market screen's title strip as read: valid when one of them matches a city.

    The first one that does is the title.
    """
    return next((read for line in lines if (read := city_name(line, rules)).valid), _nothing_read(None))


def card_text(lines: Sequence[TextLine], partial: bool, rules: Rules) -> Interpreted[MarketCard | None]:
    """A market card's text area as read: parsed when its name matches a good and its price
    line holds a price and a percentage, valid when those and its weight are plausible (the
    weight must be the named good's).

    Its confidence is the price line's, or the better of the name's and the weight line's if
    that is lower: the name and the weight vouch for each other, so one sure read of them is enough.
    """
    card = market_card_from_lines(lines, partial=partial, rules=rules)
    if card is None:
        return _unparsed_block(card, lines)
    confidence = card.confidence
    name_or_weight = max((confidence[f] for f in ("item", "weight") if f in confidence), default=None)
    price = confidence.get("price")
    lowest = min((c for c in (name_or_weight, price) if c is not None), default=None)
    return _priced(card, lines, rules, (card.item_matched, card.price, card.price_pct, card.weight), lowest)


def goods_cell(lines: Sequence[TextLine], partial: bool, rules: Rules) -> Interpreted[PricedGood | None]:
    """A Products Info goods cell as read: valid when it reads as a placeholder ("Specialties",
    "Shareable goods"), or as a good with a plausible price and percentage."""
    if lines and shows_placeholder(lines, rules):
        return Interpreted(None, _block_text(lines), _lowest_confidence(lines), "valid", "placeholder")
    good = priced_good_from_lines(lines, partial=partial, rules=rules)
    if good is None:
        return _unparsed_block(good, lines)
    # Without a weight, nothing vouches for the name: the lowest of name and price line.
    lowest = min(good.confidence.values(), default=None)
    return _priced(good, lines, rules, (good.item_matched, good.price, good.price_pct), lowest)


def _priced[T: (MarketCard, PricedGood)](
    target: T, lines: Sequence[TextLine], rules: Rules, key: object, confidence: float | None
) -> Interpreted[T | None]:
    """A card or goods cell read: unparsed while its name, price or percentage is unknown."""
    if target.item_matched is None or target.price is None or target.price_pct is None:
        verdict: Verdict = "unparsed"
    elif any(problem.check != "stock" for problem in check(target, rules)):  # the stock is a patch of its own
        verdict = "invalid"
    else:
        verdict = "valid"
    return Interpreted(target, _block_text(lines), confidence, verdict, key)


def _unparsed_block[T](value: T, lines: Sequence[TextLine]) -> Interpreted[T]:
    if not lines:
        return _nothing_read(value)
    return Interpreted(value, _block_text(lines), _lowest_confidence(lines), "unparsed", None)


def _nothing_read[T](value: T) -> Interpreted[T]:
    return Interpreted(value, None, None, "no_text", None)


def _lowest_confidence(lines: Sequence[TextLine]) -> float:
    return min(line.confidence for line in lines)


def _block_text(lines: Sequence[TextLine]) -> str:
    return " / ".join(line.text for line in lines)


def stock_strip(line: TextLine | None, rules: Rules) -> Interpreted[TextLine | None]:
    """A Purchase card's stock strip as read: valid when it holds a stock in the rules' range.

    The strip of a sold-out card isn't read, so a stock of 0 read there is implausible.
    """
    if line is None:
        return _nothing_read(None)
    stock = parse_stock(line.text)
    verdict: Verdict = "unparsed" if stock is None else "valid" if stock in rules.stock else "invalid"
    return Interpreted(line, line.text, line.confidence, verdict, stock)


def min_confidence_from_environment() -> float:
    """``OCR_FALLBACK_MIN_CONFIDENCE`` as a number from 0 to 1, by default 0.50.

    Raises ``ValueError`` for anything else.
    """
    raw = os.environ.get(MIN_CONFIDENCE_VARIABLE, "").strip()
    if not raw:
        return DEFAULT_MIN_CONFIDENCE
    try:
        value = float(raw)
    except ValueError:
        value = float("nan")
    if not 0 <= value <= 1:
        raise ValueError(f"{MIN_CONFIDENCE_VARIABLE} must be a number from 0 to 1, not {raw!r}")
    return value
