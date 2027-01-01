# 07 — Polish, Turkish, Dutch and Indonesian uploads are read

**What to build:** A member who plays in one of these four languages gets their uploads read, with the language in the badge. With them, all ten languages are supported. See the spec, `.scratch/ocr-languages/spec.md`, "Matching names" and "How sure the language is".

**Blocked by:** 05 — German uploads are read

**Status:** ready-for-human

- [x] The four languages are in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [ ] Two new tracked JPEGs per language with hand-labelled ground truth: the Purchase tab and Products Info. For Polish the market comes from the screenshot, for the others from the end of the recordings. The Products Info images have a cut-off name, except for Indonesian, where none was seen.
- [ ] Player names in them are blacked out, and the user has looked at the images and their labels before they are committed.
- [ ] Each of the eight images gets the right language, and every city, good and number is right.
- [x] Every name of these languages is matched with and without its accents. "ł" counts as "l", and "ı" as "i".
- [x] "Atesii…" is matched as Ateşli Silahlar (Firearms) in Turkish.
- [x] The Indonesian label "Berat:" with its colon is recognised as the weight.
- [x] The long Polish label "Towary, które można udostępnić" on several lines gives no reading.
- [x] All images that were tracked before keep their results and their language.

## Comments

- **Waiting for the user:** the eight images and their labels exist, but aren't committed. Once the user has looked at them, the open boxes can be ticked. Uncommitted are the images `worker/tests/imgs/<language>_purchase.jpg` and `<language>_products_info.jpg` and their labels in `worker/tests/ground_truth/`. They also need the uncommitted change of ticket 06 in `worker/tests/test_observation.py`: Tesseract alone reads the Turkish "Çay" (Tea Leaves) as "Gay", and `tessdata_best` alone the Polish "Złoto" (Gold) as "Zioto i".

  With these files, each image gets its language, and every city, good, number and weight is right, also as a video of both images and with an unknown screen in it.
- **Where the images are from.** The Polish market is the screenshot, the others are frames of the recordings:

  | Language | Purchase | Products Info | Cut-off names in it |
  | --- | --- | --- | --- |
  | Polish | `Screenshot_20270101-133728.png` | 15.412 s | "Liście…" |
  | Turkish | 40.745 s | 16.401 s | "Ateşli…" |
  | Dutch | 33.999 s | 13.311 s | "Thee…", "Vuurwape…" |
  | Indonesian | 32.739 s | 14.608 s | none |

- **No player names had to be blacked out.** None of the eight pictures has an opened list, the map or the chat in it.
- **How the Products Info frames were chosen:** as in ticket 06, all rows are either complete or show no more than the city's name. In the frames that the worker itself chooses nearby, the tops of the goods' names of Athens are visible, so they weren't taken: Polish at 15.997 s, Turkish at 17.237 s, Dutch at 14.247 s and Indonesian at 15.496 s. That was decided by looking at the frames, before the worker read any of them as a test image.
- **The full recordings and the Polish screenshot** each got the right language. **No accepted reading has a wrong city, good or number,** compared with what the pictures show:

  | File | Language | Readings | Of them rejected |
  | --- | --- | --- | --- |
  | `screen-20270101-114355.mp4` | Polish | 46 | 11 |
  | `screen-20270101-115312.mp4` | Turkish | 45 | 8 |
  | `screen-20270101-115538.mp4` | Dutch | 44 | 7 |
  | `screen-20270101-115649.mp4` | Indonesian | 44 | 7 |
  | `Screenshot_20270101-133728.png` | Polish | 11 | 0 |

- **All eleven languages together:** the ten recordings, the five screenshots and the three English recordings get their language. Each needs as many frames with a known screen as in ticket 05's table, with the same lead. Started at each of the 243 frames with a known screen, none gets a wrong language, and 6 frames are still enough.
- **Two changes in the code** were needed. Both are small, but the ticket didn't foresee them:
  - **A label needs at least three letters** (`classifier.py`). The Turkish button "Sat" is so short that two stray letters fit it. In the real recording at 218.5 s and in `screencapture.mp4` at 341.2 s, the "Ship upgraded" popup was taken for a market, because "ST" was read on it. An upload of such a popup alone would have got the badge "Turkish". That is also why there are 243 frames now and not the 245 of ticket 05.
  - **A good's name may end in a digit that is a misread letter** (`parsing.py`). RapidOCR reads "Akik Taşı" (Agate) as "Akik Ta1", and that line was taken for a number. This only concerns digits that are joined to a word. "Cloth 3" is treated as before.
- **Images and recordings tracked before:** the result documents are the same as before this ticket, byte by byte (without the time), and so are the pictures of the recordings. That was compared for all English and German images, those of ticket 06, the real recording, the two other English ones, and the recordings and screenshots of the other six languages.
- **Found, not fixed,** as in tickets 05 and 06:
  - **Opened lists are hardly read:** Alexandria, St. George's, Calicut and Hangzhou in all four recordings, and Cape Town in all but the Polish one.
  - **Nantes' Paper isn't found,** and the Firearms next to it are rejected: Polish at 18.24 s, Turkish at 19.49 s, Dutch at 16.49 s and Indonesian at 17.00 s.
  - **A banner covers the top of the popup's title** in the Polish recording at 8.74 and 11.98 s ("Sojusz ukończył osiągnięcie"). Nothing is read there, and the frames count as an unknown screen. This costs goods in the opened lists of St. George's and Calicut.
