"""Text lines in, typed fields out: what OCR read in a market card's text area becomes a MarketCard.

A card's text area holds, top to bottom: the item name, ``Price <price> (<pct>%)``,
on the Sell tab ``Profit +<n>%``, and ``Weight <weight>``. Cards cut off by the
header or footer show only some of these lines.

- Engines may return one line of text as several boxes ("Price", "1222", "(102%)");
  boxes are first grouped into rows by their vertical position.
- Rows are anchored by their label, matched fuzzily so that "Prlce" or "Welght"
  still count. Profit rows are discarded.
- Numbers are read with a tolerant pattern: digit lookalikes (O → 0, l/I/| → 1) are
  fixed, but only inside numeric tokens (ones holding a digit and not part of a
  word), so names are never touched. The last letter of a good's name may be read as a
  digit ("Akik Ta1" for "Akik Taşı"), which isn't a number either. Percentages may lack their
  parentheses or have a space before "%".
- The name is the text row above the field rows that best matches a known item. One that the
  game cuts off ("Firear…") keeps its ending, by which ``match_item`` recognises it.
- Rows whose label is unreadable are assigned by line order: of the numeric rows
  below the name, the first is the price and the next one the weight; a "+n%" row
  is a profit.

On the Purchase tab the card's icon also shows the stock ("598", "45.812K");
``parse_stock`` turns what was read there into an integer.

A goods cell in the Products Info popup holds the item name over
``<price>(<pct>%)``, or over a red "Specialties", or is an empty "Shareable goods"
placeholder; ``priced_good_from_lines`` reads the priced ones with the same row
grouping and number rules, and skips the others.

The labels and the names are those of the rules' language.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from rapidfuzz import fuzz

from uncharted_waters_ocr.models import MarketCard, PricedGood
from uncharted_waters_ocr.ocr import TextLine
from uncharted_waters_ocr.rules import Rules, default_rules
from uncharted_waters_ocr.text import fold, normalise
from uncharted_waters_ocr.validation import CUT_OFF_ENDING, match_item

Label = Literal["price", "profit", "weight"]

_LABEL_MIN_SCORE = 70.0
"""A row's start is taken as a label from this fuzzy score (0-100) on. "Prlce" scores
80 against "price". Item names score below 70 against every label, except Porcelain
("Porce" vs "price": 80), which matches an item better than a label."""

_NUMERIC_TOKEN = re.compile(r"[0-9OolI|]+")
"""A run of digits and their lookalikes; only a run holding a real digit is a number."""
_LOOKALIKES = str.maketrans("OolI|", "00111")
"""O/o → 0 and l/I/| → 1, the confusions OCR makes in the game's font."""
_DECIMAL_PERCENTAGE = re.compile(r"\d[.,]\d+\s*%")
"""A profit such as "12.9%"; price percentages are whole numbers."""

_MIN_NAME_LETTERS = 2
"""Rows with fewer letters are specks (a badge, an ornament), not a name."""


@dataclass(frozen=True, slots=True)
class _Row:
    """One line of the card: the text of all boxes at the same height, left to right."""

    text: str
    confidence: float


@dataclass(frozen=True, slots=True)
class _Field:
    """A row given to a card field, and its position among the card's rows."""

    index: int
    row: _Row
    """For a labelled row, only the text after the label."""


@dataclass(frozen=True, slots=True)
class _Number:
    """An integer found in a row, and where its token is in the row's text."""

    value: int
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class _Layout:
    """The card's rows, sorted by what they can hold."""

    rows: list[_Row]
    rules: Rules
    """What the name rows are matched against."""
    labelled: dict[Label, _Field]
    """Per label, the first row that starts with it."""
    text_rows: list[int]
    """Rows without label or number: name candidates."""
    numeric_rows: list[int]
    """Rows without label but with a number that isn't a profit."""

    @classmethod
    def of(cls, rows: list[_Row], rules: Rules) -> "_Layout":
        labelled: dict[Label, _Field] = {}
        text_rows, numeric_rows = [], []
        for index, row in enumerate(rows):
            label = _starting_label(row.text, rules)
            if label is not None:
                rest = _Row(row.text.lstrip()[label.length :], row.confidence)
                labelled.setdefault(label.name, _Field(index, rest))
                continue
            numbers = _numbers(row.text)
            if not numbers or _ends_in_misread_letter(row.text, numbers, rules):
                text_rows.append(index)
            elif not _is_profit(row.text, numbers):
                numeric_rows.append(index)
        return cls(rows, rules, labelled, text_rows, numeric_rows)

    def name(self) -> _Field | None:
        """The text row above the field rows that best matches one of the rules' items.

        A speck read as a digit (the thumbs-up badge) may come before the name, so
        only labelled rows and rows with a percentage end the search.
        """
        first_field = min(
            [field.index for field in self.labelled.values()]
            + [i for i in self.numeric_rows if _has_percentage_mark(self.rows[i].text)],
            default=len(self.rows),
        )
        names = [
            i
            for i in self.text_rows
            if i < first_field and sum(ch.isalpha() for ch in self.rows[i].text) >= _MIN_NAME_LETTERS
        ]
        if not names:
            return None
        best = max(names, key=lambda i: (_item_score(self.rows[i].text, self.rules), len(self.rows[i].text)))
        return _Field(best, self.rows[best])

    def price_and_weight(self, name: _Field | None) -> tuple[_Field | None, _Field | None]:
        """Labelled rows first; line order fills in the rest.

        Of the unlabelled numeric rows below the name, the first is the price (if it
        comes before a labelled weight) and the next one the weight.
        """
        below_name = [i for i in self.numeric_rows if name is None or i > name.index]
        price, weight = self.labelled.get("price"), self.labelled.get("weight")
        if price is None and below_name and (weight is None or below_name[0] < weight.index):
            price = _Field(below_name[0], self.rows[below_name[0]])
        if weight is None:
            below_price = [i for i in below_name if price is None or i > price.index]
            if below_price:
                weight = _Field(below_price[0], self.rows[below_price[0]])
        return price, weight


def market_card_from_lines(
    lines: Sequence[TextLine], partial: bool = False, rules: Rules | None = None
) -> MarketCard | None:
    """The card read from its text area's OCR lines; None when neither name nor price is readable.

    Fields that can't be read are None. The item name is only ever taken from the
    name line, never inferred from other fields. Names are matched against the items
    of ``rules`` (by default ``default_rules()``).
    """
    rules = default_rules() if rules is None else rules
    layout = _Layout.of(_group_rows(lines), rules)
    name = layout.name()
    price, weight = layout.price_and_weight(name)

    card = MarketCard(partial=partial)
    if name is not None:
        _set_item(card, name.row, rules)
    if price is not None:
        _set_price(card, price.row)
    if weight is not None:
        numbers = _numbers(weight.row.text)
        if numbers:
            # The weight line holds one number. When a line was detected as two
            # overlapping boxes ("Weight5", "t 50"), the later box has its full end.
            card.weight = numbers[-1].value
            card.confidence["weight"] = weight.row.confidence
    if card.item_raw is None and card.price is None:
        return None
    return card


def card_fits(lines: Sequence[TextLine], rules: Rules) -> dict[str, float]:
    """How well a market card's text fits the rules' language: the score (0-100) of each label that
    a row starts with, and of the good it names, by the good's canonical name.

    The profit's label is left out. It is only known in some languages, which would be ahead by it.
    """
    rows = _group_rows(lines)
    labels = [label for row in rows if (label := _starting_label(row.text, rules)) is not None]
    fits = {label.name: label.score for label in labels if label.name != "profit"}
    name = _Layout.of(rows, rules).name()
    return fits | (_good_fits([name.row], rules) if name is not None else {})


def cell_fits(lines: Sequence[TextLine], rules: Rules) -> dict[str, float]:
    """As ``card_fits``, for a goods cell of the Products Info popup. It has a name also where it has no price."""
    rows = _group_rows(lines)
    return _placeholder_fits(rows, rules) | _good_fits(rows, rules)


def _good_fits(rows: list[_Row], rules: Rules) -> dict[str, float]:
    """The good that one of the rows names best, with its score; nothing when none is matched."""
    matches = [match_item(_letter_words(row.text), rules) for row in rows]
    known = {match.matched: match.score for match in matches if match.matched is not None and match.score is not None}
    return dict([max(known.items(), key=lambda fit: fit[1])]) if known else {}


_PLACEHOLDER_MIN_SCORE = 70.0
"""A row reads as a placeholder from this fuzzy score (0-100) on; "Speclalties" scores 91."""
_MIN_PLACEHOLDER_WORD = 4
"""A row that reads as one word of "Shareable goods" is enough, if the word has at least this many letters."""
_MIN_UNREADABLE_PRICE_CHARS = 3
"""An unread price line must have at least this many characters; fewer is a speck."""


def priced_good_from_lines(
    lines: Sequence[TextLine], partial: bool = False, rules: Rules | None = None
) -> PricedGood | None:
    """The priced good read from a Products Info goods cell; None for any other cell.

    A priced cell holds the item name over ``<price>(<pct>%)``. Cells whose text reads
    "Specialties" or "Shareable goods" have no price and give None, as does a cell with
    nothing readable. A cell whose price line holds no number is only reported when
    the cell is uncut and the line was read as something other than a placeholder
    (price None, with a warning). A cut-off cell showing only a name gives None: its
    hidden line may have said "Specialties", so nothing shows that it is priced. Names are
    matched against the items of ``rules`` (by default ``default_rules()``).
    """
    rules = default_rules() if rules is None else rules
    if shows_placeholder(lines, rules):
        return None
    rows = _group_rows(lines)
    price_index = next(
        (
            i
            for i, row in enumerate(rows)
            if (numbers := _numbers(row.text)) and not _ends_in_misread_letter(row.text, numbers, rules)
        ),
        None,
    )
    above_price = rows if price_index is None else rows[:price_index]
    names = [row for row in above_price if sum(ch.isalpha() for ch in row.text) >= _MIN_NAME_LETTERS]
    name = max(names, key=lambda row: (_item_score(row.text, rules), len(row.text)), default=None)

    good = PricedGood()
    if name is not None:
        _set_item(good, name, rules)
    if price_index is not None:
        _set_price(good, rows[price_index])
        return good

    unread = rows[rows.index(name) + 1 :] if name is not None else []
    if partial or not any(len(row.text.replace(" ", "")) >= _MIN_UNREADABLE_PRICE_CHARS for row in unread):
        return None
    seen = ", ".join(repr(row.text) for row in unread)
    good.warnings.append(f"price line unreadable (read {seen}); price unknown")
    return good


def shows_placeholder(lines: Sequence[TextLine], rules: Rules | None = None) -> bool:
    """The Products Info goods cell reads "Specialties" or "Shareable goods": it has no price.

    The label may be spread over several lines, and broken within a word ("Especialidad / es").
    """
    rules = default_rules() if rules is None else rules
    rows = _group_rows(lines)
    words = [word for word in normalise(rules.language.labels.shareable_goods).split() if len(word) >= _MIN_PLACEHOLDER_WORD]
    return bool(_placeholder_fits(rows, rules)) or any(
        _placeholder_score(row.text, word, rules) is not None for row in rows for word in words
    )


def _set_item(target: MarketCard | PricedGood, name: _Row, rules: Rules) -> None:
    """Fill in the item name read in ``name`` and its match."""
    match = match_item(_letter_words(name.text), rules)
    target.item_raw, target.item_matched, target.item_score = name.text, match.matched, match.score
    target.confidence["item"] = name.confidence


def _set_price(target: MarketCard | PricedGood, price: _Row) -> None:
    """Fill in the price and percentage read in ``price``."""
    target.price_raw = price.text
    target.price, target.price_pct = _price_and_pct(price.text)
    # Both were read from this line, even when one of them doesn't parse.
    target.confidence["price"] = target.confidence["price_pct"] = price.confidence


def _placeholder_fits(rows: list[_Row], rules: Rules) -> dict[str, float]:
    """Which of the labels of cells without a price the rows show, on one or several of them, with its score."""
    labels = rules.language.labels
    fits: dict[str, float] = {}
    for start in range(len(rows)):
        for end in range(start + 1, len(rows) + 1):
            text = " ".join(row.text for row in rows[start:end])
            for name, label in (("specialties", labels.specialties), ("shareable_goods", labels.shareable_goods)):
                score = _placeholder_score(text, label, rules)
                if score is not None:
                    fits[name] = max(score, fits.get(name, 0.0))
    return fits


def _placeholder_score(text: str, label: str, rules: Rules) -> float | None:
    """How well ``text`` reads as ``label``; None unless it does so well enough, and better than as an item.

    Spaces don't count: where the game breaks the label, there may or may not be one.
    """
    letters = normalise(_letter_words(text)).replace(" ", "").strip(".,:;!|")
    score = fuzz.ratio(letters, normalise(label).replace(" ", ""))
    return score if score >= _PLACEHOLDER_MIN_SCORE and score > _item_score(text, rules) else None


_STOCK = re.compile(r"(\d+)(?:[.,](\d+))?\s*([KkMm])?")
"""A stock number: digits, maybe decimals (the dot may be misread as a comma), maybe a suffix."""
_STOCK_SCALE = {"": 0, "K": 3, "M": 6}
"""Per suffix, the power of ten it stands for: also the most decimals a value with it has."""
_STOCK_WHOLE_DIGITS = {"": (0, 4), "K": (1, 3), "M": (1, 3)}
"""Per suffix, how many digits the whole part has (leading zeros aside): the game shows
stock under 1K as is, then K (older versions: under 10K as is), and at 1000K M."""


def parse_stock(text: str) -> int | None:
    """The stock shown on a Purchase card's icon as an integer; None when unreadable.

    The game shows stock under 1K as is ("598") and larger stock with a suffix and up
    to as many decimals as the suffix has digits, trailing zeros dropped ("7.115K" is
    7115, "45.812K" is 45812, "19.83K" is 19830, "1.65M" is 1650000). Older versions
    showed stock under 10K as is ("7465"). The first number in ``text`` is
    taken, so that specks around it (the item's picture read as a dot) don't matter.

    A read the game would never show means characters were lost or misread, so it is
    unreadable rather than a wrong number:
    - decimals without a suffix: the suffix was lost ("45.812");
    - a whole part too long for its suffix: the dot was read as a digit ("122248K"), or
      the dot and suffix were lost ("45812"). Lost leading digits ("1.326K" from
      "51.326K") can't be told from a stock under 10K;
    - a dot right before a suffixed number without decimals: it was the number's
      decimal point, and the digits before it were lost (".12K" from "45.812K"). Before
      a plain number, which has no decimals, a dot is a speck (".6135").
    """
    match = _STOCK.search(text)
    if match is None:
        return None
    whole, decimals, suffix = match.group(1), match.group(2) or "", (match.group(3) or "").upper()
    scale = _STOCK_SCALE[suffix]
    fewest, most = _STOCK_WHOLE_DIGITS[suffix]
    if len(decimals) > scale or not fewest <= len(whole.lstrip("0")) <= most:
        return None
    if suffix and not decimals and match.start() > 0 and text[match.start() - 1] in ".,":
        return None
    # The decimals filled up to the suffix's power of ten follow the whole part: 19.83K -> 19 830.
    return int(whole + decimals.ljust(scale, "0"))


def _group_rows(lines: Sequence[TextLine]) -> list[_Row]:
    """Boxes whose vertical centre lies within a row's first box join that row."""
    groups: list[list[TextLine]] = []
    for line in sorted(lines, key=lambda line: line.box.y + line.box.height / 2):
        centre = line.box.y + line.box.height / 2
        if groups and groups[-1][0].box.y <= centre <= groups[-1][0].box.y + groups[-1][0].box.height:
            groups[-1].append(line)
        else:
            groups.append([line])
    rows = []
    for group in groups:
        group.sort(key=lambda line: line.box.x)
        text = " ".join(line.text.strip() for line in group).strip()
        if text:
            rows.append(_Row(text, min(line.confidence for line in group)))
    return rows


@dataclass(frozen=True, slots=True)
class _StartingLabel:
    """The label that a row starts with."""

    name: Label
    length: int
    """How many characters of the row it is, from the first that isn't a space."""
    score: float


def _starting_label(text: str, rules: Rules) -> _StartingLabel | None:
    """The label the row starts with, if any.

    The label may be glued to its number ("Price1222"), so the row's first few
    characters are compared, one shorter or longer than the label too.
    """
    stripped = text.lstrip()
    labels = rules.language.labels
    candidates: dict[Label, str | None] = {"price": labels.price, "profit": labels.profit, "weight": labels.weight}
    best: tuple[float, Label | None, int] = (0.0, None, 0)
    for candidate, shown in candidates.items():
        if shown is None:
            continue
        expected = fold(shown)
        for length in (len(expected) - 1, len(expected), len(expected) + 1):
            score = fuzz.ratio(fold(stripped[:length]), expected)
            if score > best[0]:
                best = (score, candidate, length)
    score, label, length = best
    if label is None or score < _LABEL_MIN_SCORE:
        return None
    # "Porce(lain)" scores as high against "price" as a misread "Prlce": a row that
    # reads better as a known item is that item's name. On a tie ("Prlce." is as close to the
    # beginning of Porcelain), it is the label if it has a number, as every labelled row does.
    item_score = _item_score(stripped, rules)
    if item_score > score or (item_score == score and not _numbers(stripped)):
        return None
    return _StartingLabel(label, length, score)


def _numbers(text: str) -> list[_Number]:
    """Integers in ``text``, with digit lookalikes fixed inside tokens that hold a digit.

    Tokens inside a word are not numbers: a lookalike run next to a letter
    ("Toolbox"), or digits with letters on both sides ("Diam0nds"). Digits with a
    letter on one side only still count: a stray letter glued to a price ("e331")
    doesn't make it a word.
    """
    numbers = []
    for token in _NUMERIC_TOKEN.finditer(text):
        start, end = token.span()
        digits = token.group()
        if not any(ch.isdigit() for ch in digits):
            continue
        letter_before = start > 0 and text[start - 1].isalpha()
        letter_after = end < len(text) and text[end].isalpha()
        if (letter_before and letter_after) or ((letter_before or letter_after) and not digits.isdigit()):
            continue
        numbers.append(_Number(int(digits.translate(_LOOKALIKES)), start, end))
    return numbers


def _is_percentage(text: str, number: _Number) -> bool:
    """The number is followed by "%" or preceded by "(" (either may be lost to OCR)."""
    return text[number.end :].lstrip().startswith("%") or text[: number.start].rstrip().endswith("(")


def _has_percentage_mark(text: str) -> bool:
    """The row has a "%" or the "(" that opens a price's percentage."""
    return "%" in text or "(" in text


def _is_profit(text: str, numbers: list[_Number]) -> bool:
    """An unlabelled profit row ("+12.9%", "+22%"), told apart from a price row ("1222 (102%)").

    Profit has a sign, may have decimals, and is a lone percentage without parentheses.
    """
    if text.lstrip().startswith("+") or _DECIMAL_PERCENTAGE.search(text):
        return True
    return len(numbers) == 1 and "(" not in text and _is_percentage(text, numbers[0])


_THOUSANDS = re.compile(r"(?<![\d.,])(\d{1,3})[.,](\d{1,3})\s?[Kk](?![A-Za-z])")
"""A price in thousands, as some screens show prices of 1000 and up ("1.084K" is 1084),
with up to three decimals and trailing zeros dropped, like the stock."""


def _expand_thousands(text: str) -> str:
    """``text`` with a price in thousands ("1.084K") written out ("1084")."""
    return _THOUSANDS.sub(lambda m: str(int(m[1]) * 1000 + int(m[2].ljust(3, "0"))), text, count=1)


_PERCENT_READ_AS_96 = re.compile(r"\((\d{2,3})96(?!\d)(?!\s*%)")
"""A percentage whose small "%" was read as "96" ("(9496)" for "(94%)"): a percentage has
two or three digits, never four or five."""


def _price_and_pct(text: str) -> tuple[int | None, int | None]:
    text = _PERCENT_READ_AS_96.sub(r"(\1%", _expand_thousands(text))
    numbers = _numbers(text)
    if not numbers:
        return None, None
    if _is_percentage(text, numbers[0]):  # the price itself is unreadable
        return None, numbers[0].value
    return numbers[0].value, numbers[1].value if len(numbers) > 1 else None


def _item_score(text: str, rules: Rules) -> float:
    """How well the row's words read as one of the rules' items (0-100)."""
    return match_item(_letter_words(text), rules).score or 0.0


def _ends_in_misread_letter(text: str, numbers: list[_Number], rules: Rules) -> bool:
    """The row is a good's name, and its numbers are last letters of words, read as digits
    ("Akik Ta1" for "Akik Taşı"). A digit that stands alone ("Cloth 3") is none of these, and a
    row with a percentage is never a name."""
    glued = all(number.start > 0 and text[number.start - 1].isalpha() for number in numbers)
    return glued and not _has_percentage_mark(text) and match_item(_letter_words(text), rules).matched is not None


_NAME_ENDING = re.compile(rf"(?<=[^\W\d_])(\s*{CUT_OFF_ENDING})[\W_]*$")
"""The "…" or full stops after a row's last letter, with nothing but specks behind them. A row
that ends in a number ("Price. 1222") has none."""


def _letter_words(text: str) -> str:
    """``text`` without the words that hold no letter: specks of the card frame or the badge.

    A short name loses most of its score to a speck ("Dye |" scores 75 against "Dye"). Only
    the "…" or full stops that may show that the name is cut off are kept, with the space before them.
    """
    words = " ".join(word for word in text.split() if any(ch.isalpha() for ch in word)).rstrip(" .…")
    ending = _NAME_ENDING.search(text)
    return words if ending is None else words + ending[1]
