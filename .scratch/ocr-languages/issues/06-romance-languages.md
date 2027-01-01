# 06 — Spanish, French, Portuguese, Italian and Romanian uploads are read

**What to build:** A member who plays in one of these five languages gets their uploads read, with the language in the badge. They share many words, so this is where telling languages apart is hardest. See the spec, `.scratch/ocr-languages/spec.md`, "Deciding the language (worker)" and "How sure the language is".

**Blocked by:** 05 — German uploads are read

**Status:** ready-for-human

- [x] The five languages are in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [ ] Two new tracked JPEGs per language with hand-labelled ground truth: the Purchase tab and Products Info. For Spanish, French and Portuguese the market comes from the screenshots, for Italian and Romanian from the end of the recordings. Each Products Info image has a cut-off name.
- [ ] Player names in them are blacked out, and the user has looked at the images and their labels before they are committed.
- [ ] Each of the ten images gets the right language, and every city, good and number is right.
- [x] Every name of these languages is matched with and without its accents.
- [x] "Car…" (Carne or Carta) isn't matched in Italian. "Achat" is no good in French.
- [x] Spanish "Especialidad / es" on two lines gives no reading.
- [x] A tie between Spanish and Portuguese goes to the first in the order of the rules file. In a recording, another frame that fits only one of them decides.
- [ ] The fake backend has an upload in one of these languages.
- [x] All images that were tracked before keep their results and their language.

## Comments

- **Waiting for the user:** the ten images and their labels exist, but aren't committed, and neither is what needs them. Once the user has looked at them, the open boxes can be ticked. Uncommitted are:
  - the ten images `worker/tests/imgs/<language>_purchase.jpg` and `<language>_products_info.jpg`, with their labels in `worker/tests/ground_truth/`,
  - a change in `worker/tests/test_observation.py`, which also reads every image with one engine alone. Four of the ten images have a name that Tesseract can't read without the RapidOCR fallback, such as "Estaño". In other languages than English, that test now allows an unread name for Tesseract alone, but still no wrong one,
  - the fake backend's Spanish upload (`frontend/src/fake/`), the frontend tests that count the seeded uploads or look for its badge, and a line in the frontend's README.

  With these files, all tests pass: each image gets its language, and every city, good and number is right, also as a video of both images and with an unknown screen in it. The web app shows the badge "Spanish".
- **One weight isn't read, found in the review:** on `spanish_purchase.jpg`, Medicine's "Peso 11" is read as "Pesoii", so the worker has no weight for it, and no warning. The label stays as the picture shows it. The weight isn't in the result document, so no saved value is missing or wrong. Only the check of the good against its weight is skipped for this card. The test of the images compares what is in the result document, so it doesn't show this. All other weights on all tracked images are right, and so are the cut-off cities in Products Info.
- **Where the images are from.** The markets in Spanish, French and Portuguese are the screenshots, the others are frames of the recordings:

  | Language | Purchase | Products Info | Cut-off names in it |
  | --- | --- | --- | --- |
  | Spanish | `Screenshot_20270101-133602.png` | 12.537 s | "Armas de…" |
  | French | `Screenshot_20270101-133705.png` | 12.367 s | "Feuilles d…" |
  | Portuguese | `Screenshot_20270101-133746.png` | 16.599 s | "Folhas de…", "Armas de…" |
  | Italian | 40.241 s | 16.999 s | "Armi da…" |
  | Romanian | 32.737 s | 14.240 s | "Frunze de…", "Arme de…" |

- **No player names had to be blacked out.** None of the ten pictures has an opened list, the map or the chat in it.
- **How the Products Info frames were chosen.** All rows in them are either complete or show no more than the city's name, so that it isn't a matter of opinion what should be read. In three frames looked at first, that wasn't so, and they were replaced before they had labels: Spanish at 12.0 s (goods of a city whose name is hidden by the title bar, which are rightly rejected), French at 11.5 s and Portuguese at 15.0 s (prices cut through by the frame of the list. A person can still guess them, the worker leaves them out).
- **The full recordings and the screenshots** each got the right language. **No accepted reading has a wrong city, good or number,** compared with what the pictures show:

  | File | Language | Readings | Of them rejected |
  | --- | --- | --- | --- |
  | `screen-20270101-113208.mp4` | Spanish | 2 | 2 |
  | `screen-20270101-114121.mp4` | French | 19 | 6 |
  | `screen-20270101-114749.mp4` | Portuguese | 31 | 6 |
  | `screen-20270101-115129.mp4` | Italian | 45 | 7 |
  | `screen-20270101-115429.mp4` | Romanian | 44 | 7 |
  | `Screenshot_20270101-133602.png` | Spanish | 11 | 0 |
  | `Screenshot_20270101-133705.png` | French | 11 | 0 |
  | `Screenshot_20270101-133746.png` | Portuguese | 11 | 0 |

- **But a lot is missing in the recordings,** for reasons that have nothing to do with the language. All are in parts that this ticket doesn't change, so they are found, not fixed:
  - **Opened lists are hardly read.** If no closed city is completely visible, the height of an opened one is taken for that of a closed one (`collapsed` in `products_info.py`). Cells, names and icons are then looked for in the wrong size. Only highlighted goods are found, and they are rejected without a city. This costs the goods of the opened cities in all five recordings: Alexandria, St. George's, Cape Town, Calicut and Hangzhou, as far as they are opened.
  - **The title isn't read in two frames,** so they count as an unknown screen: Spanish at 0.24 s and French at 11.50 s. `tessdata_fast` reads nothing there, although the title is clear. RapidOCR reads both right, but isn't asked for titles. The French one costs the goods of Marseille, Jamaica, Santo Domingo and Rio de Janeiro.
  - **Nantes' Paper isn't found,** as in the German recording (ticket 05 has the cause), and the Firearms next to it are rejected: French at 16.74 s, Portuguese at 18.24 s, Italian at 19.49 s and Romanian at 16.75 s. Also in Spanish frames at 13.5, 14.0 and 14.3 s, which the worker doesn't choose by itself.
  - **The Spanish recording has no accepted reading at all.** While the prices of the closed cities are visible, it is scrolled without a pause (see the spec), and the opened lists are lost for the reason above.
- **Images and recordings tracked before:** the result documents are the same as before this ticket, byte by byte (without the time), and so are the pictures of the recordings. That was compared for all English and German images, the real recording and the two other English ones.
- **A test on the server took the second language of the rules file for German.** It looks for it by its code now.
