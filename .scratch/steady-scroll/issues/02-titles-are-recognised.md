# 02 — Titles are recognised reliably

**What to build:** No frame or screenshot is lost any more because its title was not read. That concerns the title of Products Info, and the name of the city in the market. See the spec, `.scratch/steady-scroll/spec.md`, "Titles".

**Blocked by:** `.scratch/ocr-languages/issues/08-check-and-roll-out.md` (the language work is finished and checked)

**Status:** done

- [x] When the first engine reads no known title in the bar of Products Info, the second one reads it.
- [x] The title bar is found in every scroll position, also with dark content directly below it.
- [x] When the city of a market is not recognised from the letters that were found, the second engine reads a wider strip at the usual height of the title.
- [x] The five market frames of the real recording whose title is not recognised today (Basrah at 31.5, 33.5, 54.5 and 55.7 s, Calicut at 100 s) get their city. The others keep theirs.
- [x] Screens that are neither a market nor Products Info are still not recognised. The time that they take is measured before and after and noted in this ticket. It hardly grows.
- [x] Alexandria in the first three seconds of the Spanish recording is recognised as Products Info.
- [x] Each kind has a test with an image that fails without the fix.
- [x] New images have a hand-labelled ground truth and no visible player names. The user has looked at them before they are committed.
- [x] All other tracked images, and the 83 goods of the real recording, keep their results.
- [x] The worker's README describes the second try.

## Comments

Done on 2027-01-02. The rules are in the worker's README, "Titles".

- **The time for other screens** was accepted by the user. Measured on the development machine, on the 94 frames without a known screen in the eleven recordings. It is the time that it takes to recognise the screen.

  | Frames | Before | After |
  | --- | --- | --- |
  | 38 with something like a title bar (Buy Goods, Sell Goods, Tips) | 14 ms | 52 ms |
  | 56 others | 17 ms | 19 ms |
  | All 94 | 16 ms | 32 ms |

  The 38 cost one read by the second engine each, which the spec wants. That is 1.5 s more for the real recording of six minutes, which takes about 40 s. Reading only the middle of the bar would save about 14 ms of the 38, but relies on the title being centred.
- **The two new images** were shown to the user before the commit: `spanish_products_info_alexandria.png` and `turkish_products_info_building.jpg`. In the first, the players' names and portraits are painted over. The market's frames are taken from the tracked recording.
- **The title bar** was lost because buildings and portraits directly below it were taken for a part of it. In every sixth frame of the ten recordings, all 3,459 with Products Info are now recognised. Before, 52 had no bar, and in 104 the title wasn't read.
- **The market's strip** isn't read as one line, as in the prototype. How high the title is depends on the phone's status bar, so lines are looked for in a higher strip. It gives the right city in all 77 market images and frames.
- **The real recording** has 8 rejected readings instead of 50. Its 83 goods have the same values.
- **The ten recordings** have 547 accepted readings instead of 522. None is lost. New are Alexandria (Spanish, 10), Edo (German, 2), Jamaica, Santo Domingo and Rio de Janeiro (French, 6), and St. George's and Calicut (Polish, 7).
- **Linux:** in the worker's image, all tracked files and the ten recordings give the same accepted readings as on Windows. The difference in French that the language work found is gone.
- **The other tracked images** keep their readings. In three, the confidence of a city changed slightly.
- **For ticket 03:**
  - One rejected reading is new (Italian, 5.2 s): a card at the top that is cut off and has no visible city. The box of the title bar used to reach too far down and hid it.
  - St. George's in the new Spanish image is cut off by the footer, but isn't marked so. That is the known gap for opened cards at the bottom. The label says that it is cut off, and no test compares it yet.
