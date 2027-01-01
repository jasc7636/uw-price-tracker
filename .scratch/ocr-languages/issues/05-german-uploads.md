# 05 — German uploads are read

**What to build:** A member who plays in German uploads a screenshot or a recording. The worker finds out the language, recognises the cities and goods, and saves them under their English names. The upload has the badge "German". This is the first complete new language, and builds everything that the others need. See the spec, `.scratch/ocr-languages/spec.md`, "Rules file", "Deciding the language (worker)", "OCR engines" and "Matching names".

**Blocked by:** 01 — Meat with a stock isn't taken for sold out; 02 — Uploads show their language, or that no known screen was seen; 03 — Cut-off good names are recognised; 04 — The worker reads all text before it matches names

**Status:** ready-for-human

Rules file:

- [x] German is in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [x] The worker and the server refuse a file with a missing translation, a name for an unknown city or good, a double code, or two equal names within a language (accents ignored). The message names the problem.

Reading:

- [x] Screens are recognised by the labels of all languages. Both buttons of a market have to fit the same language. One is enough when the other can't be read.
- [x] The language is decided once per upload, from the labels, cities and goods in the frames with a known screen. It is decided as soon as one language leads by 3, and later frames don't change it. Each name and label counts once, however many frames show it.
- [x] If no language gets that far, the text of all frames decides, as for a screenshot. A tie goes to English then, otherwise to the first in the order of the rules file.
- [x] Until the language is clear, up to 12 frames are kept in memory in full size. Frames without a known screen aren't kept and don't count. After that, each frame is read and interpreted in one go, with only one in memory.
- [x] A recording is only decoded a third time if the language isn't clear within those 12 frames, and only up to the last frame that is needed.
- [x] Names are only compared with those of that language. Results have the English names, and the raw texts stay as they were read.
- [x] Accents are ignored on both sides of a comparison. City names may have accented letters, hyphens and brackets.
- [x] Goods cells with Specialties or Shareable goods give no reading, also when the label is spread over several lines or broken within a word.

Tests:

- [ ] Two new tracked JPEGs with hand-labelled ground truth: the Purchase tab (from the German screenshot) and Products Info (from the German recording, with "Schusswa…"). Player names in them are blacked out, in the opened lists and in the chat.
- [ ] The user has looked at both images and their labels before they are committed.
- [ ] Each of them gets German, and every city, good and number is right. Meat has its stock of 6064.
- [ ] A video made from German images gets German, also with a frame without a known screen in it. A frame that fits both languages gets its names from the language that the other frames decide, if it comes before the language is clear.
- [x] A recording whose language isn't clear within 12 frames gives the same readings as one in which it is.
- [x] The lead of 3 is checked with the real scoring on the ten recordings and the three English ones. The number of frames that each needed is noted in this ticket.
- [x] "Achat" is Agate in German, and no good in English.
- [ ] The fake backend has a German upload, and the web app shows its badge.
- [ ] The English images and the real recording keep their results, and get English. The time for the real recording is about that before ticket 04, which added a third decoding (35 s instead of 36 s on the development machine, 52 s instead of 61 s on a single core).
- [x] The worker's README describes how the language is decided, and which frames are kept in memory until then, and how to add another one.

## Comments

- **Waiting for the user:** both images and their labels exist, but aren't committed, and neither is what needs them. Once the user has looked at them, the open boxes can be ticked, except for the one about the English results (see below). Uncommitted are:
  - `worker/tests/imgs/german_purchase.jpg` and `german_products_info.jpg`, with their labels in `worker/tests/ground_truth/`, and `worker/tests/test_language_images.py`,
  - the fake backend's German upload (`frontend/src/fake/`, without `routes.ts` and the like), the frontend tests that count the seeded uploads, and a line in the frontend's README.

  With these files, all tests pass: both images get German and every city, good and number is right, also as a video and with an unknown screen in it. The web app shows the badge "German".
- **No player names had to be blacked out.** Neither picture has an opened list or the chat in it. The Products Info image is the frame at 16.9 s of the German recording.
- **The real recording has one more rejected reading,** 133 instead of 132. All accepted readings have the same values as before. At 31.5 s, `tessdata_fast` reads "éanuts" on a card without a city. Now that accents are ignored, that fits Peanuts well enough, so the second engine doesn't read it again. The same card was read as "Peanuts" in another frame. Rejected readings are only merged if their raw texts are the same, so there are two now. The two rules of this ticket, to ignore accents on both sides and to keep the results, contradict each other here. The box is open because of it.
- **The tracked English images** give the same result documents as before, byte by byte (without the time). The two other English recordings have the same readings and pictures. Only the wording of the warning about an unknown screen changed.
- **Measured for the real recording** on the development machine, before this ticket and after:

  |  | Before | After |
  | --- | --- | --- |
  | Time, two runs each | 36.5 and 43.6 s | 34.1 and 36.0 s |
  | Time on a single core, one run | 61.4 s | 53.3 s |
  | Peak memory (working set) | 303 and 302 MB | 299 and 299 MB |

- **The lead of 3** was checked with the real scoring and all eleven languages in the rules file. Each recording got its language. The lead is the one at the frame that made it clear:

  | Recording | Language | Frames with a known screen needed | Lead then |
  | --- | --- | --- | --- |
  | `screen-20270101-113208.mp4` | Spanish | 4 | 3.07 |
  | `screen-20270101-113726.mp4` | German | 1 | 5.31 |
  | `screen-20270101-114121.mp4` | French | 5 | 7.42 |
  | `screen-20270101-114355.mp4` | Polish | 1 | 8.20 |
  | `screen-20270101-114749.mp4` | Portuguese | 5 | 5.14 |
  | `screen-20270101-115129.mp4` | Italian | 6 | 3.72 |
  | `screen-20270101-115312.mp4` | Turkish | 5 | 3.00 |
  | `screen-20270101-115429.mp4` | Romanian | 6 | 3.72 |
  | `screen-20270101-115538.mp4` | Dutch | 6 | 5.11 |
  | `screen-20270101-115649.mp4` | Indonesian | 1 | 3.00 |
  | `screencapture_after_reset.mp4` | English | 1 | 9.76 |
  | `screencapture.mp4` | English | 1 | 9.42 |
  | `01MB84WENM1Y0ZMY0RA8PJVCY5.mp4` | English | 1 | 9.67 |

  Started at each of the 245 frames with a known screen instead of the first, none got a wrong language, and 6 frames were still enough. With a lead of 1 or 2 that is so too. With 0.5, two starts get a wrong language, other than the spec says. With 4, two never get a clear one.
- **Until tickets 06 and 07,** an upload in one of the other nine languages can be taken for English or German, and its names then mostly don't match. With only these two in the rules file, six of the nine other recordings get one of them as the clear language.
- **Found, not fixed:** in the German recording at 18.5 s, the cell of Nantes' Paper isn't found in the picture. The city's name is then looked for in the wrong place and read as "Oo", so Nantes' Firearms are rejected and the Paper is missing. That is in the part that finds the cells, which this ticket doesn't change and which knows no language. The "not listed" badge on the icon and the light colour of the paper may be the reason.
- **The profit label isn't counted** for the language. It is only known in English so far, which would be ahead by it.
- **From the review:** a bug while looking for the language now only costs the readings of its frame, not the whole recording. Worker and server now ignore exactly the same accents. A new test compares a recording whose frames are decoded again with the same one whose frames are kept, and everything is equal.
