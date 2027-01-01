# 03 — Cut-off good names are recognised

**What to build:** When the game shows only the beginning of a good's name, such as "Firear…", the reading gets the right good. If the visible part fits several goods, the reading is rejected as not recognised, and the member can correct it. This is built and tested with the English names, and applies to each language that is added later. See the spec, `.scratch/ocr-languages/spec.md`, "Matching names".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] A good name that ends in "…", or in one, two or three full stops, is compared with the beginnings of the good names, with the threshold of the rules file.
- [ ] It matches if at least three letters are visible and exactly one good fits. Nothing depends on how much is visible, or at which letter or word the name is cut.
- [ ] It works on the market screen and in Products Info.
- [ ] A wrong letter in the visible part is forgiven as in a full name.
- [ ] "Pea…" (Peanuts or Pearls) and fewer than three letters aren't matched. The reading is rejected for its good, and the raw text is kept.
- [ ] The good isn't inferred from the price or the weight.
- [ ] City names are matched as before.
- [ ] A cut-off name that is matched doesn't cause the second OCR engine to be used.
- [ ] All tracked images and the real recording keep their results.
- [ ] The worker's README describes the rule.
