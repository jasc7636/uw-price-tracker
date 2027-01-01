# 03 — Cut-off good names are recognised

**What to build:** When the game shows only the beginning of a good's name, such as "Firear…", the reading gets the right good. If the visible part fits several goods, the reading is rejected as not recognised, and the member can correct it. This is built and tested with the English names, and applies to each language that is added later. See the spec, `.scratch/ocr-languages/spec.md`, "Matching names".

**Blocked by:** None — can start immediately

**Status:** done

- [x] A good name that ends in "…", or in one, two or three full stops, is compared with the beginnings of the good names, with the threshold of the rules file.
- [x] It matches if at least three letters are visible and exactly one good fits. Nothing depends on how much is visible, or at which letter or word the name is cut.
- [x] It works on the market screen and in Products Info.
- [x] A wrong letter in the visible part is forgiven as in a full name.
- [x] "Pea…" (Peanuts or Pearls) and fewer than three letters aren't matched. The reading is rejected for its good, and the raw text is kept.
- [x] The good isn't inferred from the price or the weight.
- [x] City names are matched as before.
- [x] A cut-off name that is matched doesn't cause the second OCR engine to be used.
- [x] All tracked images and the real recording keep their results.
- [x] The worker's README describes the rule.

## Comments

- **"Fits" in detail:** each name is compared up to the length of the visible part, and a name that is shorter than that doesn't fit. Otherwise, "Por…" would also fit "Or" in French. Other ways of comparing were simulated with the names of all eleven languages. This one matched every beginning of at least three letters except "Pea" in English and "Car" in Italian, and gave the fewest wrong goods with misread letters.
- **A single full stop is often a speck:** Tesseract reads one after many full names ("Fish ."). So the text is compared with the full names as well then, and the better match counts. On a tie of two goods, a space before the full stop marks it as a speck, as in all examples; without one, neither good is matched ("Loath." could be Cloth or Leather). Otherwise, "Pelle ." in Italian would be rejected, because "Perle" fits too.
- **One or two letters with a full stop** are only matched if they are exactly a good's full name, as "Or" in French and "Et" in Turkish. "Dy ." was taken for Dye before and isn't any more. It's in none of the tracked images.
- **Labels:** a misread "Prlce." is as close to "Porce", the beginning of Porcelain, as to "Price". On such a tie, the line is the label now if it has a number, and otherwise the name. The review found that a card with "Poice…" was dropped altogether.
- **Checked with the ten recordings,** each with its language's names and labels as the rules file, before and after the change. All cut-off names that were read, in seven languages, get the right good, most of them from the first engine. Nothing else changed. Spanish, French and Indonesian had none in the frames that are read.
- **The values stay the same:** all tracked images and three English recordings, the tracked one among them, give the same documents as before.
- The tests of the job loop need a database and were skipped on the development machine. CI runs them.
