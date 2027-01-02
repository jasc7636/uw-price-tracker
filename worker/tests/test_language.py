"""Seam 2, the language of an upload: a media file in, its language and its names out.

The uploads are made from the tracked English images: a wrapped ``tessdata_fast`` reads them, and
what it read is then translated. So it is known which frame says what in which language.
"""

import re
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from typing import Any, cast

import cv2
import numpy as np
import pytest

from conftest import IMGS, assert_valid_result_document, bundled_rules_data, requires_engine, write_rules
from videos import FrameWatch, nearest_still, read_image, write_video

from uncharted_waters_ocr import observation
from uncharted_waters_ocr.image_text import ImageText
from uncharted_waters_ocr.models import ImageResult
from uncharted_waters_ocr.observation import KEPT_FRAMES, ImageReader, ObservationProcessor
from uncharted_waters_ocr.ocr import Image, OcrEngine, TextLine, build_engine
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.rules import Rules, load_rules

pytestmark = requires_engine("tessdata_fast")

BOSTON = IMGS / "Screenshot_20250403-212831.png"
CAPE_TOWN = IMGS / "Screenshot_20251103-174706.png"
MANILA = IMGS / "snapshot_101.jpg"
"""Products Info with Manila's Leather and Meat, and cities whose names are the same in German or close."""
LISBON = IMGS / "snapshot_102.jpg"
"""Products Info without a priced good."""
ADEN = IMGS / "snapshot_201.jpg"
"""Products Info with ten priced goods, one of them Nantes's Firearms and one Copenhagen's Leather."""
SIZE = (1080, 2340)
"""The width and height of the videos."""


def _translation(code: str) -> dict[str, str]:
    """Every text of the English game that the worker looks for, with the one of another language."""
    english, other = (
        next(entry for entry in bundled_rules_data()["languages"] if entry["code"] == wanted) for wanted in ("en", code)
    )
    texts = {text: other["labels"][label] for label, text in english["labels"].items() if label in other["labels"]}
    texts |= other["cities"] | other["items"]
    return {str(text): str(translated) for text, translated in texts.items()}


GERMAN = _translation("de")
SPANISH = _translation("es")
PORTUGUESE = _translation("pt")

SPANISH_AND_PORTUGUESE = {
    text: translated if PORTUGUESE[text] == translated else "~" for text, translated in SPANISH.items()
}
"""Turns what an English image says into the texts that are the same in Spanish and Portuguese, and leaves out the others."""

BOTH = {
    "Products Info": "Produktinfo",  # close enough to the English title
    **{"Jamaica": "Nassau", "Lisbon": "London", "Seville": "Hamburg", "Venice": "Boston"},
    **dict.fromkeys(["Meat", "Tin", "Peanuts", "Tobacco", "Medicine", "Firearms", "Porcelain"], "Gold"),
    "Specialties": "~",
}
"""Turns what the Products Info images of Manila and Lisbon say into texts that fit both English and German, apart from Manila's Leather."""


class Translated:
    """Reads with ``engine`` and replaces whole words and names in what it read."""

    name = "translated"

    def __init__(self, engine: OcrEngine, texts: Mapping[str, str]) -> None:
        self._engine, self._texts = engine, texts
        names = "|".join(re.escape(name) for name in sorted(texts, key=len, reverse=True))
        self._pattern = re.compile(rf"(?<!\w)({names})(?!\w)") if texts else None

    def _translate(self, line: TextLine) -> TextLine:
        if self._pattern is None:
            return line
        return TextLine(self._pattern.sub(lambda match: self._texts[match[1]], line.text), line.box, line.confidence)

    def read_block(self, image: Image) -> list[TextLine]:
        return [self._translate(line) for line in self._engine.read_block(image)]

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        line = self._engine.read_line(image, allowlist, white_text)
        return None if line is None else self._translate(line)


class ByStill:
    """Gives each frame of a video to the pipeline of the still that it shows."""

    def __init__(self, stills: list[Image], pipelines: list[Pipeline]) -> None:
        self._stills, self._pipelines = stills, pipelines

    @property
    def rules(self) -> Rules:
        return self._pipelines[0].rules

    def _of(self, image: Image) -> Pipeline:
        index, distance = nearest_still(image, self._stills)
        assert distance < 5
        return self._pipelines[index]

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult:
        raise AssertionError("a video is read frame by frame")

    def read(self, image: Image, name: str | None = None) -> ImageText:
        return self._of(image).read(image, name)

    def interpret(self, text: ImageText, image: Image, language: str | None) -> ImageResult:
        return self._of(image).interpret(text, image, language)


type Still = tuple[Path | Image, Mapping[str, str]]
"""An image, and how it is translated."""

UNKNOWN: Still = (np.full((SIZE[1], SIZE[0], 3), 90, dtype=np.uint8), {})
"""A frame without a known screen."""


@pytest.fixture(scope="module")
def engine() -> Iterator[OcrEngine]:
    yield build_engine("tessdata_fast")


@pytest.fixture
def record(engine: OcrEngine, tmp_path: Path) -> Callable[..., dict[str, Any]]:
    """Makes a video of stills and returns its result document."""

    def run(*stills: Still, watch: Callable[[ImageReader], ImageReader] = lambda reader: reader) -> dict[str, Any]:
        images: list[Image] = []
        pipelines: list[Pipeline] = []
        order: list[int] = []
        shown: dict[int, int] = {}
        for still in stills:
            if id(still) not in shown:
                shown[id(still)] = len(images)
                images.append(_resized(still[0] if isinstance(still[0], np.ndarray) else read_image(still[0])))
                pipelines.append(Pipeline(Translated(engine, still[1])))
            order.append(shown[id(still)])
        video = tmp_path / f"{len(list(tmp_path.iterdir()))}.mp4"
        write_video(video, [images[index] for index in order], still_seconds=0.75, change_seconds=0.25)
        doc: dict[str, Any] = ObservationProcessor(watch(ByStill(images, pipelines))).process(video).document.model_dump(mode="json")
        assert_valid_result_document(doc)
        return doc

    return run


def _resized(image: Image) -> Image:
    """``image`` in the size of the market screenshots. The Products Info images are smaller."""
    return cast(Image, cv2.resize(image, SIZE, interpolation=cv2.INTER_NEAREST))


def _values(doc: dict[str, Any], *fields: str) -> set[tuple[Any, ...]]:
    return {tuple(None if r[field] is None else r[field]["value"] for field in fields) for r in doc["readings"]}


def _raw(doc: dict[str, Any], field: str) -> set[str]:
    return {r[field]["raw"] for r in doc["readings"] if r[field] is not None and r[field]["raw"] is not None}


# --- an image -------------------------------------------------------------------------


@pytest.mark.parametrize("image", [BOSTON, CAPE_TOWN, MANILA], ids=lambda path: path.name)
def test_a_german_image_gives_the_same_values_as_the_english_one(engine: OcrEngine, image: Path) -> None:
    def read(texts: Mapping[str, str]) -> dict[str, Any]:
        document = ObservationProcessor(Pipeline(Translated(engine, texts))).process(image).document
        return document.model_dump(mode="json")

    english, german = read({}), read(GERMAN)

    assert_valid_result_document(german)
    assert (english["language"], german["language"]) == ("en", "de")
    assert german["cities"] == english["cities"]
    fields = ("city", "item", "price", "price_pct", "stock")
    assert _values(german, *fields) == _values(english, *fields)
    # The raw texts stay German.
    assert _raw(german, "item") & {"Leder", "Perlen"} and not _raw(german, "item") & {"Leather", "Pearls"}


@pytest.mark.parametrize(
    ("purchase", "sell", "screen"),
    [
        ("Kaufen", "Verkaufen", "purchase"),
        ("Kaufen", "~", "purchase"),
        ("~", "Verkaufen", "purchase"),
        ("Kaufen", "Sell", "unknown"),
        ("Purchase", "Verkaufen", "unknown"),
        ("Verkaufen", "Kaufen", "unknown"),
        ("~", "Kaufen", "unknown"),
        ("~", "~", "unknown"),
        ("~", "Sat", "purchase"),  # Turkish
        ("~", "St", "unknown"),  # two letters are too few for it, however well they fit
    ],
)
def test_both_buttons_of_a_market_have_to_fit_the_same_language(
    engine: OcrEngine, purchase: str, sell: str, screen: str
) -> None:
    result = Pipeline(Translated(engine, {"Purchase": purchase, "Sell": sell})).process(BOSTON)

    assert result.screen == screen, result.warnings


def _clone(entry: dict[str, Any], code: str, rules: dict[str, Any]) -> dict[str, Any]:
    """A language with the texts of another one."""
    own = {"cities": {name: name for name in rules["cities"]}, "items": {i["name"]: i["name"] for i in rules["items"]}}
    return own | entry | {"code": code}


@pytest.mark.parametrize(
    ("texts", "order", "language"),
    [
        ({}, ["en", "xe", "de"], "en"),
        ({}, ["xe", "de", "en"], "en"),
        (GERMAN, ["en", "de", "xg"], "de"),
        (GERMAN, ["en", "xg", "de"], "xg"),
    ],
    ids=["english-first", "english-last", "german-first", "german-last"],
)
def test_of_languages_that_fit_equally_well_english_counts_or_else_the_first(
    engine: OcrEngine, tmp_path: Path, texts: Mapping[str, str], order: list[str], language: str
) -> None:
    data = bundled_rules_data()
    known = {entry["code"]: entry for entry in data["languages"]}
    known |= {"xe": _clone(known["en"], "xe", data), "xg": _clone(known["de"], "xg", data)}
    rules = load_rules(write_rules(tmp_path, languages=[known[code] for code in order]))

    assert Pipeline(Translated(engine, texts), rules=rules).process(BOSTON).language == language


@pytest.mark.parametrize(("first", "second"), [("es", "pt"), ("pt", "es")])
def test_an_image_that_fits_spanish_and_portuguese_equally_well_gets_the_first_one(
    engine: OcrEngine, tmp_path: Path, first: str, second: str
) -> None:
    known = {entry["code"]: entry for entry in bundled_rules_data()["languages"]}
    rules = load_rules(write_rules(tmp_path, languages=[known["en"], known[first], known[second]]))

    result = Pipeline(Translated(engine, SPANISH_AND_PORTUGUESE), rules=rules).process(BOSTON)

    assert (result.screen, result.language) == ("purchase", first)


def test_spanish_comes_before_portuguese(engine: OcrEngine) -> None:
    assert Pipeline(Translated(engine, SPANISH_AND_PORTUGUESE)).process(BOSTON).language == "es"


# --- a recording ----------------------------------------------------------------------


def test_a_recording_has_one_language_for_all_its_frames(record: Callable[..., dict[str, Any]]) -> None:
    doc = record(UNKNOWN, (BOSTON, GERMAN), UNKNOWN, (CAPE_TOWN, GERMAN))

    assert (doc["language"], doc["screens"]) == ("de", ["unknown", "purchase", "sell"])
    assert doc["cities"] == ["Boston", "Cape Town"]
    assert {("Boston", "Agate"), ("Cape Town", "Firearms")} <= _values(doc, "city", "item")


AMBIGUOUS: Still = (MANILA, BOTH | {"Leather": "Achat"})
"""Fits German a little better than English. Its good has a name only in German."""


@pytest.mark.parametrize(("market", "language", "good"), [(GERMAN, "de", "Agate"), ({}, "en", None)], ids=["de", "en"])
@pytest.mark.parametrize("after", [False, True], ids=["before-the-market", "after-the-market"])
def test_a_frame_that_fits_two_languages_is_read_in_that_of_the_others(
    record: Callable[..., dict[str, Any]], market: Mapping[str, str], language: str, good: str | None, after: bool
) -> None:
    frames = [AMBIGUOUS, (BOSTON, market)]

    doc = record(*(frames[::-1] if after else frames))

    assert doc["language"] == language
    manila = [r for r in doc["readings"] if r["city"] and r["city"]["value"] == "Manila"]
    assert {r["item"]["raw"]: r["item"]["value"] for r in manila} == {"Achat": good, "Gold": "Gold"}


@pytest.mark.parametrize(("texts", "language"), [(SPANISH, "es"), (PORTUGUESE, "pt")], ids=["es", "pt"])
@pytest.mark.parametrize("after", [False, True], ids=["before-the-other", "after-the-other"])
def test_another_frame_decides_between_spanish_and_portuguese(
    record: Callable[..., dict[str, Any]], texts: Mapping[str, str], language: str, after: bool
) -> None:
    frames = [(BOSTON, SPANISH_AND_PORTUGUESE), (CAPE_TOWN, texts)]

    doc = record(*(frames[::-1] if after else frames))

    assert doc["language"] == language
    assert set(doc["cities"]) == {"Boston", "Cape Town"}


def test_a_recording_that_only_fits_two_languages_is_read_in_the_better_one(
    record: Callable[..., dict[str, Any]],
) -> None:
    doc = record(AMBIGUOUS)

    assert doc["language"] == "de"
    assert ("Manila", "Agate") in _values(doc, "city", "item")


def test_names_count_once_however_many_frames_show_them(record: Callable[..., dict[str, Any]]) -> None:
    # Alternating, so that each is read again. If the German name counted each time, German would be clear.
    other: Still = (LISBON, BOTH)

    doc = record(*[AMBIGUOUS, other] * 4, (BOSTON, {}))

    assert doc["language"] == "en"


def test_later_frames_do_not_change_a_clear_language(record: Callable[..., dict[str, Any]]) -> None:
    # Without the bars at its sides, this image isn't distorted in the video. Its cells would seem cut off.
    aden = read_image(ADEN)[:, 60:660]

    doc = record((BOSTON, GERMAN), (CAPE_TOWN, {}), (aden, {}), (IMGS / "snapshot_001.jpg", {}))

    assert doc["language"] == "de"
    assert ("Boston", "Agate") in _values(doc, "city", "item")
    # English names aren't recognised any more.
    assert ("Nantes", None) in _values(doc, "city", "item")
    assert not _values(doc, "city", "item") & {("Nantes", "Firearms"), ("Copenhagen", "Leather")}


class Decoding:
    """Counts how often videos are opened, and how many of their frames are decoded each time."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.frames: list[int] = []
        opened, counts = cv2.VideoCapture, self.frames

        class Capture:
            def __init__(self, *args: Any) -> None:
                self._inner = opened(*args)
                self._index = len(counts)
                counts.append(0)

            def grab(self) -> bool:
                counts[self._index] += 1
                return self._inner.grab()

            def __getattr__(self, name: str) -> Any:
                return getattr(self._inner, name)

        monkeypatch.setattr(cv2, "VideoCapture", Capture)


def test_a_language_that_is_clear_late_gives_the_same_readings(
    record: Callable[..., dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    other: Still = (LISBON, BOTH)
    unclear = [AMBIGUOUS, other] * (KEPT_FRAMES // 2 + 1)
    # Only in a frame that isn't kept.
    only_late: Still = (ADEN, BOTH | {"Porcelain": "Achat", "Paper": "Gold", "Leather": "Gold", "Copenhagen": "Nantes"})
    market: Still = (BOSTON, GERMAN)
    decoding = Decoding(monkeypatch)

    early = record(market, *unclear, only_late)
    assert len(decoding.frames) == 2, "once to choose the frames, and once to read and interpret them"
    decoding.frames.clear()
    late = record(*unclear, only_late, market, UNKNOWN, UNKNOWN)

    assert early["language"] == late["language"] == "de"
    # Not the numbers: the two videos are compressed differently, so some are misread in only one of them.
    # The next test compares all of it.
    assert _values(late, "city", "item") == _values(early, "city", "item")
    assert {("Manila", "Agate"), ("Aden", "Agate"), ("Boston", "Agate")} <= _values(late, "city", "item")
    choosing, reading, again = decoding.frames
    assert again < reading, "decoding again ends with the last frame that is needed"


def test_frames_that_are_decoded_again_give_the_same_as_kept_ones(
    record: Callable[..., dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    other: Still = (LISBON, BOTH)
    frames = [AMBIGUOUS, other, AMBIGUOUS, other, (BOSTON, GERMAN)]
    kept = record(*frames)
    assert kept["language"] == "de" and kept["readings"]

    monkeypatch.setattr(observation, "KEPT_FRAMES", 0)
    decoding = Decoding(monkeypatch)
    again = record(*frames)

    assert len(decoding.frames) == 3
    assert again | {"processing_ms": 0} == kept | {"processing_ms": 0}


class Unreadable(FrameWatch):
    """Returns for the first frame a text that makes whatever looks at it fail."""

    def read(self, image: Image, name: str | None = None) -> ImageText:
        text = super().read(image, name)
        if len(self.held) == 1:
            text.city = cast(TextLine, object())
        return text


def test_a_bug_in_choosing_the_language_costs_only_the_readings_of_its_frame(
    record: Callable[..., dict[str, Any]],
) -> None:
    doc = record((BOSTON, GERMAN), (CAPE_TOWN, GERMAN), watch=Unreadable)

    assert (doc["language"], doc["cities"]) == ("de", ["Cape Town"])
    (warning,) = doc["warnings"]
    assert "couldn't be read" in warning


@pytest.mark.parametrize("unclear", [2, KEPT_FRAMES + 2])
def test_frames_are_only_kept_until_the_language_is_clear(
    record: Callable[..., dict[str, Any]], unclear: int
) -> None:
    other: Still = (LISBON, BOTH)
    another_unknown: Still = (np.full((SIZE[1], SIZE[0], 3), 160, dtype=np.uint8), {})
    watches: list[FrameWatch] = []

    def watch(reader: ImageReader) -> ImageReader:
        watches.append(FrameWatch(reader))
        return watches[0]

    record(
        *[UNKNOWN, another_unknown] * 2, *[AMBIGUOUS, other] * (unclear // 2), (BOSTON, GERMAN), (CAPE_TOWN, GERMAN), watch=watch
    )

    (held,) = (watch.held for watch in watches)
    kept = min(unclear, KEPT_FRAMES)
    # Without a known screen, a frame is read and dropped. Then the kept ones add up, with the one that is read.
    assert held[:8] == [1] * 8
    assert max(held) == kept + 1
    # Once the language is clear, each is dropped after it was interpreted, and the last one of the market is alone.
    assert held[-2:] == [1, 1]
