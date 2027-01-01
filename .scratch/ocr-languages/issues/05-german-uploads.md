# 05 — German uploads are read

**What to build:** A member who plays in German uploads a screenshot or a recording. The worker finds out the language, recognises the cities and goods, and saves them under their English names. The upload has the badge "German". This is the first complete new language, and builds everything that the others need. See the spec, `.scratch/ocr-languages/spec.md`, "Rules file", "Deciding the language (worker)", "OCR engines" and "Matching names".

**Blocked by:** 01 — Meat with a stock isn't taken for sold out; 02 — Uploads show their language, or that no known screen was seen; 03 — Cut-off good names are recognised; 04 — The worker reads all text before it matches names

**Status:** ready-for-agent

Rules file:

- [ ] German is in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [ ] The worker and the server refuse a file with a missing translation, a name for an unknown city or good, a double code, or two equal names within a language (accents ignored). The message names the problem.

Reading:

- [ ] Screens are recognised by the labels of all languages. Both buttons of a market have to fit the same language. One is enough when the other can't be read.
- [ ] The language is decided once per upload, from the labels, cities and goods in all frames with a known screen. A tie goes to English, otherwise to the first in the order of the rules file.
- [ ] Names are only compared with those of that language. Results have the English names, and the raw texts stay as they were read.
- [ ] Accents are ignored on both sides of a comparison. City names may have accented letters, hyphens and brackets.
- [ ] Goods cells with Specialties or Shareable goods give no reading, also when the label is spread over several lines or broken within a word.

Tests:

- [ ] Two new tracked JPEGs with hand-labelled ground truth: the Purchase tab (from the German screenshot) and Products Info (from the German recording, with "Schusswa…"). Player names in them are blacked out, in the opened lists and in the chat.
- [ ] The user has looked at both images and their labels before they are committed.
- [ ] Each of them gets German, and every city, good and number is right. Meat has its stock of 6064.
- [ ] A video made from German images gets German, also with a frame without a known screen in it. A frame that fits both languages gets its names from the language that the other frames decide.
- [ ] "Achat" is Agate in German, and no good in English.
- [ ] The fake backend has a German upload, and the web app shows its badge.
- [ ] The English images and the real recording keep their results, and get English. The time for the real recording hardly grows.
- [ ] The worker's README describes how the language is decided, and how to add another one.
