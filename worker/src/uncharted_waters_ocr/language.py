"""Which language an upload is in: the one whose labels and names fit what was read in it best.

Every language gets a score. Each label, city and good of it that was recognised in an image
with a known screen adds how well it was, at most 1 for a perfect fit. It counts once, with its
best fit, however many images show it. Otherwise, the title of Products Info, which reads a
little differently in every frame of a recording, would add up to a lead.

As soon as one language leads by 3, it is clear, and nothing that is read later changes it.
If that never happens, the best score of the whole upload decides. Languages that fit equally
well fit the same text, so it hardly matters which one is taken: English if it is one of them,
otherwise the first in the rules file.
"""

from uncharted_waters_ocr.image_text import ImageText
from uncharted_waters_ocr.parsing import card_fits, cell_fits
from uncharted_waters_ocr.rules import ENGLISH, Rules
from uncharted_waters_ocr.screens.classifier import label_fits
from uncharted_waters_ocr.validation import match_city

CLEAR_LEAD = 3
"""A language this much ahead of the second-best one is that of the upload. On thirteen recordings,
even 1 gave no wrong one. From 4 on, some that begin near their end never got a clear one."""


class LanguageChoice:
    """The choice for one upload, from the text of its images in order."""

    def __init__(self, rules: Rules) -> None:
        self._rules = {language.code: rules.in_language(language.code) for language in rules.languages}
        self._fits: dict[str, dict[str, float]] = {code: {} for code in self._rules}
        """Per language, the best score (0-100) of each label, city and good."""

    def add(self, text: ImageText) -> None:
        """Count what an image says. Without a known screen, that is nothing."""
        for code, rules in self._rules.items():
            best = self._fits[code]
            for name, score in _fits(text, rules):
                best[name] = max(score, best.get(name, 0.0))

    def clear(self) -> str | None:
        """The code of the language that is clearly ahead; None as long as none is."""
        best = self.best()
        if best is None:
            return None
        others = [score for code, score in self._scores().items() if code != best]
        return best if not others or self._scores()[best] - max(others) >= CLEAR_LEAD else None

    def best(self) -> str | None:
        """The code of the language that fits best so far; None when no image showed a known screen."""
        scores = self._scores()
        if not any(scores.values()):
            return None
        return max(scores, key=lambda code: (scores[code], code == ENGLISH))  # the first one on a tie

    def _scores(self) -> dict[str, float]:
        # Rounded, so that the same scores in another order aren't a difference.
        return {code: round(sum(fits.values()) / 100, 6) for code, fits in self._fits.items()}


def _fits(text: ImageText, rules: Rules) -> list[tuple[str, float]]:
    """What fits the rules' language in an image, with its score. Something can be listed repeatedly."""
    if text.classification is None or text.screen == "unknown":
        return []
    fits = [*label_fits(text.classification, rules.language.labels).items()]
    for line in (text.city, *(card.name for card in text.city_cards)):
        match = match_city(None if line is None else line.text, rules)
        if match.matched is not None and match.score is not None:
            fits.append((match.matched, match.score))
    for card in text.cards:
        fits += card_fits(card.lines, rules).items()
    for city_card in text.city_cards:
        for cell in city_card.cells:
            fits += cell_fits(cell.lines, rules).items()
    return fits
