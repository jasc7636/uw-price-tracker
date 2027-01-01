# 01 — Meat with a stock isn't taken for sold out

**What to build:** A member uploads a market in which Meat is in stock, and sees that stock instead of 0. Today the red picture of the meat can be taken for the red "Sold out" label. Goods that are really sold out are still recognised. See the spec, `.scratch/ocr-languages/spec.md`, "Sold out" and "The Meat bug".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] How the label is told apart from the picture (exact colour, brightness or shape of the letters) is chosen by measuring on all tracked images, the five market screenshots and the market frames at the end of the last five recordings. The ticket gets the measured margins on both sides.
- [ ] On the five screenshots, Meat with its stock of 6064 isn't sold out, and the last card is. They can't be tests yet, because the worker doesn't recognise their screens. They are checked with a script here, and become tests in 05 to 07.
- [ ] A test runs an English market image, into which the Meat icon of one of the screenshots was put, through the worker. Meat has its stock. The test fails without the fix.
- [ ] Sold-out goods in all ten new languages are still recognised as such (checked with the same script).
- [ ] All tracked images and the real recording keep their results.
- [ ] The worker's README describes the new rule.
- [ ] It is a commit of its own, so that it can be installed before the other tickets.
