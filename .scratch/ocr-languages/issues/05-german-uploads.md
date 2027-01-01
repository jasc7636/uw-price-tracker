# 05 — German uploads are read

**What to build:** A member who plays in German uploads a screenshot or a recording. The worker finds out the language, recognises the cities and goods, and saves them under their English names. The upload has the badge "German". This is the first complete new language, and builds everything that the others need. See the spec, `.scratch/ocr-languages/spec.md`, "Rules file", "Deciding the language (worker)", "OCR engines" and "Matching names".

**Blocked by:** 01 — Meat with a stock isn't taken for sold out; 02 — Uploads show their language, or that no known screen was seen; 03 — Cut-off good names are recognised; 04 — The worker reads all text before it matches names

**Status:** ready-for-agent

Rules file:

- [ ] German is in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [ ] The worker and the server refuse a file with a missing translation, a name for an unknown city or good, a double code, or two equal names within a language (accents ignored). The message names the problem.

Reading:

- [ ] Screens are recognised by the labels of all languages. Both buttons of a market have to fit the same language. One is enough when the other can't be read.
- [ ] The language is decided once per upload, from the labels, cities and goods in the frames with a known screen. It is decided as soon as one language leads by 3, and later frames don't change it. Each name and label counts once, however many frames show it.
- [ ] If no language gets that far, the text of all frames decides, as for a screenshot. A tie goes to English then, otherwise to the first in the order of the rules file.
- [ ] Until the language is clear, up to 12 frames are kept in memory in full size. Frames without a known screen aren't kept and don't count. After that, each frame is read and interpreted in one go, with only one in memory.
- [ ] A recording is only decoded a third time if the language isn't clear within those 12 frames, and only up to the last frame that is needed.
- [ ] Names are only compared with those of that language. Results have the English names, and the raw texts stay as they were read.
- [ ] Accents are ignored on both sides of a comparison. City names may have accented letters, hyphens and brackets.
- [ ] Goods cells with Specialties or Shareable goods give no reading, also when the label is spread over several lines or broken within a word.

Tests:

- [ ] Two new tracked JPEGs with hand-labelled ground truth: the Purchase tab (from the German screenshot) and Products Info (from the German recording, with "Schusswa…"). Player names in them are blacked out, in the opened lists and in the chat.
- [ ] The user has looked at both images and their labels before they are committed.
- [ ] Each of them gets German, and every city, good and number is right. Meat has its stock of 6064.
- [ ] A video made from German images gets German, also with a frame without a known screen in it. A frame that fits both languages gets its names from the language that the other frames decide, if it comes before the language is clear.
- [ ] A recording whose language isn't clear within 12 frames gives the same readings as one in which it is.
- [ ] The lead of 3 is checked with the real scoring on the ten recordings and the three English ones. The number of frames that each needed is noted in this ticket.
- [ ] "Achat" is Agate in German, and no good in English.
- [ ] The fake backend has a German upload, and the web app shows its badge.
- [ ] The English images and the real recording keep their results, and get English. The time for the real recording is about that before ticket 04, which added a third decoding (35 s instead of 36 s on the development machine, 52 s instead of 61 s on a single core).
- [ ] The worker's README describes how the language is decided, and which frames are kept in memory until then, and how to add another one.
