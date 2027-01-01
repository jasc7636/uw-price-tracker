# 01 — Opened cards, Nantes and Paper are read

**What to build:** A member uploads Products Info with opened cities, and gets the goods of each of them, whether or not a collapsed one is on the screen. The cities at the top of the list, Nantes, and Paper with a badge on its icon are read as well. See the spec, `.scratch/steady-scroll/spec.md`, "Products Info layout".

**Blocked by:** `.scratch/ocr-languages/issues/08-check-and-roll-out.md` (the language work is finished and checked)

**Status:** done

- [x] With only opened cards on the screen, their names and goods are read. The height of a collapsed card is no longer taken from an opened one.
- [x] An opened card at the top of the list has its name, if that is visible.
- [x] An opened card whose name has scrolled out of view counts as cut off.
- [x] A city's name is found although its left goods cell is not.
- [x] Why Paper's icon is not found was looked into, and the cause is noted in this ticket.
- [x] Paper in Nantes and Alexandria is read, and so are other goods with a light picture and a badge.
- [x] The ornament in the corner of a card is not taken for an icon.
- [x] Each of these has a test with an image from the recordings that fails without the fix.
- [x] New images have a hand-labelled ground truth and no visible player names. The user has looked at them before they are committed.
- [x] All other tracked images, and the 83 goods of the real recording, keep their results.
- [x] The worker's README describes the changed rules.

## Comments

Looked into on 2027-01-01, before the work on this ticket. Nothing is changed in the code yet. All functions are in `worker/src/uncharted_waters_ocr/screens/products_info.py`.

- **Why an icon isn't found** (`_cells_without_highlight`): a cell is found by its dark square, and the outline of the square has to fill at least 75 % of its box (`_MIN_ICON_FILL`).
  - The "not listed" or "sold out" badge covers a corner of the square. Where a light picture touches the badge or the edge, the outline runs into the square and around the picture.
  - Paper in Nantes (German recording, 18.5 s) has the right place and size, 92 x 90 pixels. But only 55 % are filled, so it is dropped. Firearms next to it has the same badge and passes with 80 %.
- **Why the city is lost with it** (`_name_area`): the name starts at the leftmost cell that was found. Without Paper that is the one on the right, so most of "Nantes" is missed. "Oo", "." or "-" is read, and Firearms is rejected too.
- **It isn't only Paper.** In two frames per second of the ten recordings, 363 squares of the right size fail today, and 4,390 pass. The 15 different-looking ones among the 363 were looked at, and all are real goods: Paper, Meat, Peanuts, Tobacco and Firearms with a badge, and several goods that the bottom edge of the list cuts off.

**The fix that was tried:**

1. In `_cells_without_highlight`, measure the convex hull, but only if the square isn't cut off:

   ```python
   fill = cv2.contourArea(contour if cut else cv2.convexHull(contour)) / (w * h)
   ```

   The squares that fail today then have at least 87 %, so the threshold can stay. No other dark shape of that size was found in the cards.
2. In `_name_area`, only use cells of the left column for the left edge. The test used `cell.box.x < card.x + 0.45 * card.width`.

The second fix alone brings back Firearms in Nantes, but not Paper. Both are needed.

**What it gives,** with the whole processing of all recordings and the names of all eleven languages:

| Recording | Accepted readings before | After | New |
| --- | --- | --- | --- |
| Spanish | 0 | 0 | |
| German | 27 | 31 | Nantes: Paper, Firearms. Alexandria: Paper. Marseille: Peanuts |
| French | 13 | 15 | Nantes: Paper, Firearms |
| Polish | 35 | 39 | Nantes: Paper, Firearms. Alexandria: Paper, Peanuts |
| Portuguese | 25 | 27 | Nantes: Paper, Firearms |
| Italian | 38 | 40 | Nantes: Paper, Firearms |
| Turkish, Romanian, Dutch, Indonesian | 37 each | 39 each | Nantes: Paper, Firearms |
| Real recording | 83 | 83 | |

- No accepted reading is lost, and no price differs between the recordings. The tracked images of Products Info keep their readings. The test suite wasn't run with the fix.
- One rejected reading is new: Paper in Polish at 3.5 s. It is a real cell of an opened card, whose city isn't found because of the height of the collapsed card (see above).
- **Not with the hull for cut-off squares too.** That was tried first. The ornament in the bottom right corner of a card then counted as an icon in some frames, and gave rejected readings such as a price of 4 in Lisbon (German, 16.2 s).
- **For ticket 03:** a cell at the bottom edge of the list isn't always marked as cut off. The colour of the footer is close to that of the cards, so the last card's box reaches about 80 pixels into it (to 1791 instead of about 1712). Peanuts in Marseille (German, 0.25 s) is found by this fix and read correctly, but its cell counts as complete. The reading is only marked as cut off because Fish next to it is.
- **Images for the tests:** the German frame at 18.5 s shows both bugs in Nantes, without player names. The one at 2.2 s has Paper in Alexandria, but wasn't checked for player names.

Done on 2027-01-01. The rules are in the worker's README, "Products Info: cards, names and cells".

- **The five new images** were shown to the user before the commit. Player names and portraits are painted over in the colour of the box around them.
- **The ten recordings** have 522 accepted readings instead of 286. None is lost, and no price differs between the recordings. All other tracked images and the real recording give exactly the same documents.

| Recording | Accepted before | After | Rejected before | After |
| --- | --- | --- | --- | --- |
| Spanish | 0 | 14 | 2 | 0 |
| German | 27 | 32 | 5 | 1 |
| French | 13 | 43 | 6 | 0 |
| Polish | 35 | 40 | 11 | 8 |
| Portuguese | 25 | 52 | 6 | 0 |
| Italian | 38 | 69 | 7 | 0 |
| Turkish | 37 | 68 | 8 | 1 |
| Romanian | 37 | 68 | 7 | 0 |
| Dutch | 37 | 68 | 7 | 1 |
| Indonesian | 37 | 68 | 7 | 0 |

- **Different from the fix that was tried:** the size of the icons is now the median, not the largest. With the hull, a badge is sometimes found as a part of its square. Measured by that one, whole cells counted as cut off.
- **Added to the ticket:** an opened card at the bottom of the list counts as cut off when it is lower than a whole one. Its text is then not read again by the second engine. In 673 single frames that cost 2 of 2,893 goods, and in the recordings none.
- **For ticket 02:** the title bar isn't found in the new images of Nantes, of the scrolled card and of the ornament once they are enlarged to 1080 x 2340 and compressed as a video. So `test_a_video_of_the_images_gives_the_same` only uses one image per screen. With ticket 02 it can use all of them.
- **For ticket 03:** an opened card at the bottom of which only the first row is visible isn't marked as cut off. It is as high as a collapsed card whose box reaches into the footer.
- **Not read:** rows that are partly hidden by the footer or by the inner edge of an opened card, also when their text is legible, such as Pearls and Medicine in Alexandria. They are read once they are scrolled into view. The labels leave them out.
