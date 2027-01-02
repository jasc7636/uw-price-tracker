# 03 — Incomplete cut-off cards are dropped, and a stock under the compass stays empty

**What to build:** A member uploads a list in which cards are cut off at the edge. Those that are complete count, marked "Card cut off". The others leave no trace: no rejected reading, no warning, and no review. And when the compass at the bottom left covers part of a stock, the good has no stock instead of a wrong one. See the spec, `.scratch/steady-scroll/spec.md`, "Cut-off cards" and "Stock under the compass".

**Blocked by:** 01 — Opened cards, Nantes and Paper are read

**Status:** done

Cut-off cards:

- [x] In all screens, in screenshots and recordings, a cut-off card or popup row only gives a reading if city, good, price and percentage are all recognised.
- [x] Goods without a visible city name in Products Info give no reading. A city without visible goods gives none either, and no warning on the upload.
- [x] The six cards in the tracked images of Hangzhou (Gold, Dye) and Boston (Diamonds, Bananas, Tin, Cloth) give no reading.
- [x] Bananas and Peanuts in Edo still count, marked as cut off.
- [x] Cards that are fully visible are rejected as before when something is not recognised.
- [x] A cut-off card with the city and good of a reading from another frame is still a place of that reading, so it is outlined as before.

Stock under the compass:

- [x] When the compass reaches into the stock strip of a card, its stock is unknown, without a warning.
- [x] Bananas in Edo (the tracked image `snapshot_002`) have no stock instead of 1326. Price and percentage stay. The ground truth is changed to match.
- [x] The stock of Peanuts next to it is still 29,675. Stocks in that corner that are not covered are still read.
- [x] In a recording in which the compass covers the stock in the latest frame, the one of an earlier frame is taken. A generated video tests that.
- [x] It works in all sizes of the tracked images.

Checks:

- [x] All other tracked images, and the 83 goods of the real recording, keep their results.
- [x] The worker's README describes both rules.

## Comments

Done on 2027-01-02. The rules are in the worker's README, "Cut-off cards" and "Stock under the compass".

- **What changed in the results:** in the tracked images, the real recording and the ten recordings, only incomplete readings of cut-off cards are gone, and the stock of Bananas in Edo. No accepted reading is lost, and no value differs. The real recording gives exactly the same document.

  | File | Rejected before | After |
  | --- | --- | --- |
  | Boston (`Screenshot_20250403-214939.png`) | 4 | 0 |
  | Hangzhou (`snapshot_001.jpg`) | 2 | 0 |
  | `german_products_info_scrolled.jpg` | 4 | 0 |
  | Polish recording | 8 | 0 |
  | German, Italian, Turkish and Dutch recording | 1 each | 0 |
  | Real recording (all fully visible) | 8 | 8 |

- **Stricter than the ticket:** a cut-off card is also dropped when its values make no sense (`implausible`). Where the footer cuts through the price, half digits are read as others, such as 448 (100%) as 44 and 1%.
- **The compass** is found by its golden ring, next to the footer's buttons. The buttons alone weren't exact enough in the small recording: Porcelain in Basrah lost its stock.
- **A strip only counts as cut off by the footer when its digits are.** Otherwise the stock of Peanuts in Edo was unknown at a width of 486 pixels.
- **A bug that was found on the way:** while scrolling, a highlighted cell can touch the ornament of the title bar and is then found too tall. All other cells on the screen then counted as cut off, so fully visible goods would have been dropped. Such a cell no longer sets the height.
- **Cards at the bottom of Products Info** still aren't always marked as cut off (see "For ticket 03" in the tickets 01 and 02). In about 1,000 frames of the recordings, none of them gave a rejected reading, so this was left as it is.
- **In an opened card that is cut off,** a good that is fully visible but not recognised is dropped too, since the rule is about the whole card.
- **The fake backend's documents** (`frontend/src/fake/fixtures`) weren't generated again. They still have the rejected readings of Boston.
