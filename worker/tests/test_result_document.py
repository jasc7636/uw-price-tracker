"""Seam 3 and the reject/warn table: what the Pipeline read becomes a result document.

Every document built here is checked against the shared result-document schema.
"""

from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from conftest import REPO_ROOT, assert_valid_result_document, bundled_rules_data, write_rules

from uncharted_waters_ocr.models import ImageResult, MarketCard, PopupCityRow, PricedGood
from uncharted_waters_ocr.result_document import RESULT_DOCUMENT_SCHEMA, ResultDocument, result_document
from uncharted_waters_ocr.rules import load_rules
from uncharted_waters_ocr.validation import validate

ENGINE = "fake-engine"


def boston_card(**changes: Any) -> MarketCard:
    """A plausible, fully read Purchase card for Agate (weight 100, base price 1000)."""
    card = MarketCard(
        bbox=(10, 200, 500, 300),
        item_raw="Agate",
        item_matched="Agate",
        item_score=100.0,
        price_raw="Price 1030 (103%)",
        price=1030,
        price_pct=103,
        weight=100,
        stock_raw="6.532K",
        stock=6532,
        sold_out=False,
        confidence={"item": 0.97, "price": 0.91, "price_pct": 0.91, "weight": 0.9, "stock": 0.88},
        engines=dict.fromkeys(("item", "price", "price_pct", "weight", "stock"), ENGINE),
    )
    return card.model_copy(update=changes)


def purchase(*cards: MarketCard, city: str | None = "Boston", city_raw: str | None = "Boston") -> ImageResult:
    for card in cards:
        validate(card)  # as the Pipeline does
    return ImageResult(
        file="purchase.png",
        engine=ENGINE,
        screen="purchase",
        language="en",
        city_raw=city_raw,
        city_matched=city,
        city_score=100.0 if city else None,
        city_confidence=0.95 if city_raw else None,
        city_engine=ENGINE if city_raw else None,
        cards=list(cards),
    )


def document(image: ImageResult, processing_ms: int = 250) -> dict[str, Any]:
    doc = result_document(image, processing_ms)
    assert isinstance(doc, ResultDocument)
    data = doc.model_dump(mode="json")
    assert_valid_result_document(data)
    return data


def only_reading(image: ImageResult) -> dict[str, Any]:
    readings = document(image)["readings"]
    assert len(readings) == 1
    reading: dict[str, Any] = readings[0]
    return reading


def test_plausible_market_card_becomes_a_reading_of_extracted_values() -> None:
    doc = document(purchase(boston_card()), processing_ms=250)

    assert (doc["processing_ms"], doc["screens"], doc["cities"], doc["warnings"]) == (250, ["purchase"], ["Boston"], [])
    assert doc["language"] == "en"
    assert doc["readings"] == [
        {
            "city": {"value": "Boston", "raw": "Boston", "confidence": 0.95, "engine": ENGINE},
            "item": {"value": "Agate", "raw": "Agate", "confidence": 0.97, "engine": ENGINE},
            "price": {"value": 1030, "raw": "Price 1030 (103%)", "confidence": 0.91, "engine": ENGINE},
            "price_pct": {"value": 103, "raw": "Price 1030 (103%)", "confidence": 0.91, "engine": ENGINE},
            "stock": {"value": 6532, "raw": "6.532K", "confidence": 0.88, "engine": ENGINE},
            "screen": "purchase",
            "partial": False,
            "locations": [{"frame_ms": None, "bbox": [10, 200, 500, 300], "matches": True}],
            "warnings": [],
            "rejected": False,
            "reason": None,
        }
    ]


def test_fields_not_on_the_screen_are_null() -> None:
    card = boston_card(stock_raw=None, stock=None, sold_out=None, confidence={"item": 0.97, "price": 0.91, "price_pct": 0.91})
    image = purchase(card).model_copy(update={"screen": "sell"})

    reading = only_reading(image)

    assert (reading["screen"], reading["stock"], reading["rejected"]) == ("sell", None, False)


def test_sold_out_stock_is_zero_without_ocr_text() -> None:
    confidence = {"item": 0.97, "price": 0.91, "price_pct": 0.91, "weight": 0.9}
    reading = only_reading(purchase(boston_card(stock_raw=None, stock=0, sold_out=True, confidence=confidence)))

    assert reading["stock"] == {"value": 0, "raw": None, "confidence": None, "engine": None}
    assert reading["rejected"] is False


def test_card_without_a_readable_city_is_rejected_as_city_unmatched() -> None:
    reading = only_reading(purchase(boston_card(), city=None, city_raw=None))

    assert reading["city"] is None
    assert (reading["rejected"], reading["reason"]) == (True, "city_unmatched")


def test_card_whose_city_matches_no_city_is_rejected_with_the_text_read() -> None:
    image = purchase(boston_card(), city=None, city_raw="Qwerty")

    doc = document(image)

    assert doc["cities"] == []
    reading = doc["readings"][0]
    assert reading["city"] == {"value": None, "raw": "Qwerty", "confidence": 0.95, "engine": ENGINE}
    assert (reading["rejected"], reading["reason"]) == (True, "city_unmatched")


@pytest.mark.parametrize(
    "changes",
    [
        {"item_raw": "Qwerty", "item_matched": None, "item_score": 30.0},
        {"item_raw": None, "item_matched": None, "item_score": None},
    ],
    ids=["unmatched", "not-read"],
)
def test_card_without_a_matched_good_is_rejected_as_item_unmatched(changes: dict[str, Any]) -> None:
    reading = only_reading(purchase(boston_card(**changes)))

    assert reading["item"] == (None if changes["item_raw"] is None else {"value": None, "raw": "Qwerty", "confidence": 0.97, "engine": ENGINE})
    assert (reading["rejected"], reading["reason"]) == (True, "item_unmatched")


@pytest.mark.parametrize(
    "changes",
    [
        {"price_raw": None, "price": None, "price_pct": None, "confidence": {"item": 0.97, "stock": 0.88}},
        {"price_raw": "Price 1030 (1?%)", "price_pct": None},
        {"price_raw": "Price ?? (103%)", "price": None},
    ],
    ids=["no-price-line", "no-percentage", "no-price"],
)
def test_card_without_price_or_percentage_is_rejected_as_no_price(changes: dict[str, Any]) -> None:
    reading = only_reading(purchase(boston_card(**changes)))

    assert (reading["rejected"], reading["reason"]) == (True, "no_price")
    if changes["price_raw"] is not None:
        assert reading["price"]["raw"] == reading["price_pct"]["raw"] == changes["price_raw"]


@pytest.mark.parametrize(
    "changes",
    [
        {"price": 1200, "price_pct": 120},  # 120 % is outside 84-110
        {"price": 1080},  # 108 % of 1000, not 103 %
        {"weight": 10},  # Agate weighs 100
    ],
    ids=["percentage-out-of-range", "price-inconsistent", "wrong-weight"],
)
def test_implausible_card_is_rejected_as_implausible_with_a_warning(changes: dict[str, Any]) -> None:
    reading = only_reading(purchase(boston_card(**changes)))

    assert (reading["rejected"], reading["reason"]) == (True, "implausible")
    assert reading["warnings"], "the warning says which check failed"


NO_CITY: dict[str, Any] = {"city": None, "city_raw": None}
UNKNOWN_CITY: dict[str, Any] = {"city": None, "city_raw": "Qwerty"}


@pytest.mark.parametrize(
    ("changes", "city"),
    [
        ({}, NO_CITY),
        ({}, UNKNOWN_CITY),
        ({"item_raw": None, "item_matched": None, "item_score": None}, {}),
        ({"item_raw": "Qwerty", "item_matched": None, "item_score": 30.0}, {}),
        ({"price_raw": None, "price": None, "price_pct": None, "confidence": {"item": 0.97, "stock": 0.88}}, {}),
        ({"price_raw": "Price ?? (103%)", "price": None}, {}),
        ({"price_raw": "Price 1030 (1?%)", "price_pct": None}, {}),
        ({"price_raw": "Pri 44 1 0", "price": 44, "price_pct": 1}, {}),
    ],
    ids=[
        "no-city", "unknown-city", "no-good", "unknown-good", "no-price-line", "no-price", "no-percentage", "half-digits",
    ],
)
def test_cut_off_card_without_everything_recognised_leaves_no_trace(
    changes: dict[str, Any], city: dict[str, Any]
) -> None:
    incomplete = boston_card(**changes, partial=True, warnings=["something odd"])

    doc = document(purchase(incomplete, **city))

    assert (doc["readings"], doc["warnings"]) == ([], [])


def test_cut_off_card_with_everything_recognised_counts_and_is_marked() -> None:
    reading = only_reading(purchase(boston_card(partial=True, stock=None, stock_raw=None)))

    assert (reading["partial"], reading["rejected"], reading["reason"]) == (True, False, None)


def test_good_without_a_known_base_price_skips_the_price_check(tmp_path: Path) -> None:
    items = [item | {"weight": None, "base_price": None} if item["name"] == "Porcelain" else item
             for item in bundled_rules_data()["items"]]  # fmt: skip
    rules = load_rules(write_rules(tmp_path, items=items))
    card = boston_card(item_raw="Porcelain", item_matched="Porcelain", price=123, price_pct=100, weight=33)

    (reading,) = result_document(purchase(card), 250, rules).readings

    assert (reading.rejected, reading.reason) == (False, None)


@pytest.mark.parametrize(
    "changes",
    [{"stock_raw": "123456", "stock": 123456}, {"stock_raw": "0", "stock": 0, "sold_out": False}],
    ids=["too-high", "zero-not-sold-out"],
)
def test_implausible_stock_is_nulled_with_a_warning_and_the_reading_kept(changes: dict[str, Any]) -> None:
    reading = only_reading(purchase(boston_card(**changes)))

    assert reading["stock"] == {"value": None, "raw": changes["stock_raw"], "confidence": 0.88, "engine": ENGINE}
    assert any("stock" in warning for warning in reading["warnings"]), reading["warnings"]
    assert (reading["rejected"], reading["reason"]) == (False, None)


def test_implausible_stock_warns_even_when_the_card_was_not_validated() -> None:
    image = purchase()
    image.cards.append(boston_card(stock_raw="123456", stock=123456))

    reading = only_reading(image)

    assert reading["stock"]["value"] is None
    assert len([warning for warning in reading["warnings"] if "stock" in warning]) == 1


def test_validation_warnings_are_not_repeated() -> None:
    reading = only_reading(purchase(boston_card(weight=10)))

    assert len(reading["warnings"]) == len(set(reading["warnings"])) == 1


def test_first_failed_check_in_table_order_gives_the_reason() -> None:
    card = boston_card(item_raw="Qwerty", item_matched=None, price=None, price_pct=None, price_raw=None)

    reading = only_reading(purchase(card, city=None, city_raw=None))

    assert reading["reason"] == "city_unmatched"
    assert only_reading(purchase(card))["reason"] == "item_unmatched"


def test_value_read_without_a_confidence_is_refused() -> None:
    card = boston_card(confidence={"item": 0.97, "stock": 0.88})  # the price line was read

    with pytest.raises(ValidationError, match="confidence"):
        result_document(purchase(card), 250)


def test_card_warnings_are_kept() -> None:
    card = boston_card(warnings=["something odd"])

    assert only_reading(purchase(card))["warnings"] == ["something odd"]


def popup(*rows: PopupCityRow) -> ImageResult:
    for row in rows:
        for good in row.goods:
            validate(good)
    return ImageResult(file="popup.jpg", engine=ENGINE, screen="products_info", city_rows=list(rows))


def good(item: str | None, price: int | None, price_pct: int | None, bbox: tuple[int, int, int, int] = (0, 0, 80, 60)) -> PricedGood:
    return PricedGood(
        bbox=bbox,
        item_raw=item,
        item_matched=item,
        item_score=100.0 if item else None,
        price_raw=f"{price}({price_pct}%)",
        price=price,
        price_pct=price_pct,
        confidence={"item": 0.9, "price": 0.8, "price_pct": 0.8},
        engines=dict.fromkeys(("item", "price", "price_pct"), ENGINE),
    )


def test_products_info_goods_become_readings_of_their_row_city() -> None:
    manila = PopupCityRow(
        city_raw="Manila",
        city_matched="Manila",
        city_score=100.0,
        city_confidence=0.93,
        city_engine=ENGINE,
        goods=[good("Leather", 196, 98, (10, 300, 80, 60)), good("Meat", 81, 90)],
    )
    unreadable = PopupCityRow(warnings=["city name unreadable; city unknown"], goods=[good("Tin", 360, 103)])
    boston = PopupCityRow(
        city_raw="Bostom", city_matched="Boston", city_score=83.3, city_confidence=0.6, city_engine=ENGINE
    )

    doc = document(popup(manila, unreadable, boston))

    assert (doc["screens"], doc["cities"]) == (["products_info"], ["Manila", "Boston"])
    leather, meat, tin = doc["readings"]
    assert leather["city"] == meat["city"] == {"value": "Manila", "raw": "Manila", "confidence": 0.93, "engine": ENGINE}
    assert leather["item"]["value"] == "Leather" and leather["price"]["value"] == 196 and leather["price_pct"]["value"] == 98
    assert leather["stock"] is None and leather["screen"] == "products_info"
    assert leather["locations"] == [{"frame_ms": None, "bbox": [10, 300, 80, 60], "matches": True}]
    assert (leather["rejected"], meat["rejected"]) == (False, False)
    assert tin["city"] is None and tin["partial"] is False
    assert (tin["rejected"], tin["reason"]) == (True, "city_unmatched")
    assert tin["warnings"] == ["city name unreadable; city unknown"]


def test_warnings_of_a_popup_row_without_priced_goods_go_to_the_observation() -> None:
    row = PopupCityRow(warnings=["city name unreadable; city unknown"])

    doc = document(popup(row))

    assert (doc["warnings"], doc["readings"]) == (["city name unreadable; city unknown"], [])


@pytest.mark.parametrize("goods", [[], [good("Tin", 360, 103)]], ids=["no-goods", "a-good"])
def test_cut_off_popup_row_without_a_city_leaves_no_trace(goods: list[PricedGood]) -> None:
    row = PopupCityRow(partial=True, warnings=["city name cut off; city unknown"], goods=goods)

    doc = document(popup(row))

    assert (doc["warnings"], doc["readings"]) == ([], [])


def test_cut_off_popup_row_gives_only_its_complete_goods() -> None:
    row = PopupCityRow(
        city_raw="Manila",
        city_matched="Manila",
        city_score=100.0,
        city_confidence=0.93,
        city_engine=ENGINE,
        partial=True,
        goods=[good("Leather", 196, 98), good(None, 81, 90)],
    )

    reading = only_reading(popup(row))

    assert (reading["item"]["value"], reading["partial"], reading["rejected"]) == ("Leather", True, False)


def test_products_info_good_with_an_implausible_price_is_rejected() -> None:
    row = PopupCityRow(
        city_raw="Manila",
        city_matched="Manila",
        city_score=100.0,
        city_confidence=0.9,
        city_engine=ENGINE,
        goods=[good("Meat", 81, 80)],
    )

    reading = only_reading(popup(row))

    assert (reading["rejected"], reading["reason"]) == (True, "implausible")


def test_observation_warnings_come_from_the_image() -> None:
    image = ImageResult(file="noise.png", engine=ENGINE, warnings=["no market or popup found"])

    doc = document(image)

    assert (doc["screens"], doc["cities"], doc["warnings"], doc["readings"]) == (["unknown"], [], ["no market or popup found"], [])
    assert doc["language"] is None


def test_bundled_schema_equals_the_shared_one() -> None:
    shared = REPO_ROOT / "api" / "result-document.schema.json"
    if not shared.is_file():
        pytest.skip(f"no shared schema at {shared} (outside the repository)")

    assert RESULT_DOCUMENT_SCHEMA.read_text(encoding="utf-8") == shared.read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d.pop("processing_ms"),
        lambda d: d.pop("language"),
        lambda d: d["readings"][0].update(rejected=True),  # rejected without a reason
        lambda d: d["readings"][0].update(reason="city_unmatched"),  # a reason but not rejected
        lambda d: d["readings"][0]["price"].update(confidence=1.5),
        lambda d: d["readings"][0].update(price=1030),  # a bare value, not an extracted value
        lambda d: d["readings"][0]["locations"][0].update(bbox=[1, 2, 3]),
        lambda d: d["readings"][0].update(locations=[]),
        lambda d: d["readings"][0]["locations"][0].update(matches=False),
        lambda d: d["readings"][0].update(location=d["readings"][0].pop("locations")[0]),  # as before there were several
        lambda d: d["readings"][0].update(reason="previous_cycle", rejected=True),
        lambda d: d["readings"][0]["price"].update(raw=None, confidence=None, engine=None),  # only a stock may lack OCR
        lambda d: d["readings"][0]["price_pct"].update(confidence=None),
        lambda d: d["readings"][0]["stock"].update(confidence=None),  # read, but without a confidence
        lambda d: d["readings"][0]["stock"].update(raw=None),  # not read, but with a confidence and engine
    ],
    ids=[
        "no-processing-ms", "no-language", "rejected-without-reason", "reason-not-rejected", "confidence-above-1", "bare-value",
        "short-bbox", "no-place", "no-matching-place", "one-location", "unknown-reason", "price-not-read-by-ocr", "percentage-without-confidence",
        "stock-read-without-confidence", "stock-not-read-with-confidence",
    ],
)
def test_schema_refuses_malformed_documents(change: Any) -> None:
    data = document(purchase(boston_card()))
    change(data)

    with pytest.raises(AssertionError):
        assert_valid_result_document(data)
