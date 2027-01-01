"""How texts are made comparable: names and labels as the game shows them, and what OCR read.

The server compares the names of the rules file in the same way (``compared`` in its rules.go).
"""

import unicodedata

_PLAIN = str.maketrans({"’": "'", "‘": "'", "`": "'", "ł": "l", "ı": "i"})
"""Typographic apostrophes, and the lower-case letters that Unicode doesn't take for accented forms of another."""


def fold(text: str) -> str:
    """Case-folded, without accents, typographic apostrophes made straight.

    OCR often misses accents, and the English models don't know all of them.
    """
    letters = unicodedata.normalize("NFD", text.casefold())
    return "".join(ch for ch in letters if unicodedata.category(ch) != "Mn").translate(_PLAIN)


def normalise(text: str) -> str:
    """As ``fold``, with whitespace collapsed too."""
    return " ".join(fold(text).split())
