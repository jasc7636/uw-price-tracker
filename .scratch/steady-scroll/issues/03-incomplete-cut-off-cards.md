# 03 — Incomplete cut-off cards are dropped, and a stock under the compass stays empty

**What to build:** A member uploads a list in which cards are cut off at the edge. Those that are complete count, marked "Card cut off". The others leave no trace: no rejected reading, no warning, and no review. And when the compass at the bottom left covers part of a stock, the good has no stock instead of a wrong one. See the spec, `.scratch/steady-scroll/spec.md`, "Cut-off cards" and "Stock under the compass".

**Blocked by:** 01 — Opened cards, Nantes and Paper are read

**Status:** ready-for-agent

Cut-off cards:

- [ ] In all screens, in screenshots and recordings, a cut-off card or popup row only gives a reading if city, good, price and percentage are all recognised.
- [ ] Goods without a visible city name in Products Info give no reading. A city without visible goods gives none either, and no warning on the upload.
- [ ] The six cards in the tracked images of Hangzhou (Gold, Dye) and Boston (Diamonds, Bananas, Tin, Cloth) give no reading.
- [ ] Bananas and Peanuts in Edo still count, marked as cut off.
- [ ] Cards that are fully visible are rejected as before when something is not recognised.
- [ ] A cut-off card with the city and good of a reading from another frame is still a place of that reading, so it is outlined as before.

Stock under the compass:

- [ ] When the compass reaches into the stock strip of a card, its stock is unknown, without a warning.
- [ ] Bananas in Edo (the tracked image `snapshot_002`) have no stock instead of 1326. Price and percentage stay. The ground truth is changed to match.
- [ ] The stock of Peanuts next to it is still 29,675. Stocks in that corner that are not covered are still read.
- [ ] In a recording in which the compass covers the stock in the latest frame, the one of an earlier frame is taken. A generated video tests that.
- [ ] It works in all sizes of the tracked images.

Checks:

- [ ] All other tracked images, and the 83 goods of the real recording, keep their results.
- [ ] The worker's README describes both rules.
