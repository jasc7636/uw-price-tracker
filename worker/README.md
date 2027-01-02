# OCR worker

Reads market screenshots with OCR and turns them into structured price data (city, goods, price, price %, weight, stock). It is a CLI and the background worker that takes uploads from the Postgres queue (see "Job loop" below and the root README).

All commands below run from this `worker/` folder, except building the Docker image.

Setup (Python 3.12+):

```sh
python -m venv ../.venv
../.venv/Scripts/python -m pip install -e ".[rapidocr,tesseract,dev]"   # Linux: ../.venv/bin/python
../.venv/Scripts/python scripts/download_models.py
```

Install only the extra of the engine you need. `rapidocr` covers `--engine rapidocr`; `tesseract` covers `--engine tessdata_best` and `--engine tessdata_fast`.

Run (one JSON line per image on stdout, logs on stderr):

```sh
python -m uncharted_waters_ocr --engine {rapidocr,tessdata_best,tessdata_fast} [--fallback-engine ENGINE] [-o results.jsonl] [-v] [--debug-dir debug] FILE [FILE ...]
```

`--fallback-engine` reads again with a second engine what `--engine` can't be trusted on, as the worker does (see "Engine fallback"). A record then also names its `fallback_engine`, and each read field its engine (`engines` per card or good, `city_engine`).

## Game data (rules file)

The cities, the goods with their weights and base prices, the plausible percentage range, the stock limits, the name match threshold and the languages of the game come from the shared rules file [`../rules/rules.json`](../rules/rules.json), described by [`../rules/rules.schema.json`](../rules/rules.schema.json). The Go server reads the same file. Edit the shared file, never the code.

- The package ships a copy of both files in `src/uncharted_waters_ocr/data/` as its default, so the CLI and the tests work without configuration. After editing the shared file, copy it there too: a test fails while the copies differ. The Docker image copies the shared files over the bundled ones.
- `RULES_FILE=/path/to/rules.json` makes the CLI use another rules file. The schema always comes from the package.
- A rules file that doesn't match the schema (or lists a good twice, has a range whose min is above its max, or has a language with incomplete or unclear names, see "Languages") stops the CLI at startup with exit code 2 and every problem found.
- A `null` weight or base price skips the check that needs it. Every good is known at the moment; Porcelain (weight 57, base price 800) was read off the screenshots later than the others.
- `languages` has the languages of the game that the worker reads, at the moment English, Spanish, German, French, Polish, Portuguese, Italian, Turkish, Romanian, Dutch and Indonesian; see "Languages".
- Stock: the game shows 1 to 99999 as a number and "Sold out" for 0, so a stock outside 1-99999 gets a warning, except 0 on a sold-out card.
- Price check `rounded_pct`: a price is consistent when `price × 100 ÷ base price` is at most 0.51 away from the percentage read. The game shows the percentage rounded, and every labelled example reading passes. An exact half fits both percentages beside it: most are shown rounded up (`876` of 800 as 110%), but `812` of 800 as 101%, probably because the game calculates with floating-point numbers. With the current base prices, no price other than the exact halves fits two percentages. The server checks the same.
- `python scripts/check_rules_contract.py` checks that the `City`, `Item` and `Language` enums in [`../api/openapi.yaml`](../api/openapi.yaml) equal the rules file's cities, goods and language codes (and their order). CI runs it.

## Result document

The worker turns one uploaded file into one result document, the JSON it will hand to the database's `complete_job`. It's defined by the shared JSON Schema [`../api/result-document.schema.json`](../api/result-document.schema.json), which the server validates it against. The package bundles a copy in `src/uncharted_waters_ocr/data/` (a test fails while the copies differ; the Docker image copies the shared file over it).

- `ObservationProcessor(Pipeline(engine)).process(path)` returns the `document` of one image or video, and for a video the `pictures` of its frames (see "Screen recordings"). The document has `processing_ms`, the `language`, the screens and cities seen, the observation's warnings (including those of a popup row without priced goods, unless it is cut off) and its readings. A file that can't be decoded raises `ProcessingError`. The claimed job and attempt aren't part of the document; `complete_job` takes them as arguments.
- `language` is the code of the language the game was read in, as in the rules file, or null when no frame shows a known screen. It is one value for the whole upload, also for a video (see "Languages"). The CLI's records have it per image. Names in `value` are always the English ones, and `raw` is the text as it was read.
- `Pipeline.process` also takes an already decoded BGR image (`pipeline.process(image, name="frame.png")`), with the same result as the image read from a file.
- Near-black bars around the screen (letterboxed or pillarboxed screenshots and recordings: every pixel of a bar row or column at grey level 48 or below) are cut off before the screen is classified, and boxes are given in the whole image's pixels. Without this, RapidOCR didn't find the Products Info title bar of `snapshot_201.jpg`.
- Every market card and every priced Products Info good becomes a reading, except incomplete ones that are cut off (see "Cut-off cards"). Its `city`, `item`, `price`, `price_pct` and `stock` are each null (nothing read for it: not on the screen, cut off, unreadable) or an extracted value `{value, raw, confidence, engine}`, where `engine` is the engine whose read was kept (see "Engine fallback"). `value` is null when the text read doesn't match a name or hold a number. A sold-out stock is `0` with `raw`, `confidence` and `engine` null, since it's decided by colour, not read (see "Sold out").
- Small screens (the 486 px wide screen recording) needed four rules, each tested on two of its frames (`recording_istanbul.png` and `recording_kolkata.png` in `tests/imgs`):
  - the city name is read from the plate's left edge, since its first letters may be too dim to be found as letters. If that gives no city, RapidOCR reads a wider strip (see "Titles");
  - one button label in its place (Purchase left, Sell right) is enough when the other reads as no label at all, and RapidOCR reads the labels again when `tessdata_fast` can't;
  - prices and stocks from 1000 on may be shown in thousands (`1.084K`, `7.115K`; older versions showed stock under 10K as is), and a `%` read as `96` (`(9496)`) is a percentage;
  - a purchase notice (`Agate+3500`, white on a dark band, floating over the cards for a moment) makes the stock strips under it cut off: their stock is unknown, and a video takes it from a frame where it's whole. The compass does too (see "Stock under the compass").
- Each reading also has its `screen`, the `partial` flag (card or popup row cut off), its places in `locations` (`bbox` of the card or goods cell; `frame_ms`, the frame's time in a video, null for images; `matches`, whether the reading's values were read there), its `warnings`, and `rejected` with a `reason`.
- Reject or warn, the first failed check in this order deciding the reason:

  | Failed check | Result |
  | --- | --- |
  | City not matched (on a market card: the title plate) | rejected, `city_unmatched` |
  | Good not matched | rejected, `item_unmatched` |
  | Price or percentage missing | rejected, `no_price` |
  | Percentage outside the plausible range, price inconsistent with base price and percentage, weight not the good's weight, or a price or weight that isn't positive | rejected, `implausible` |
  | Stock implausible | stock `value` set to null (its raw text stays), warning; the reading is kept |

## Two steps: reading, then interpreting

The worker first reads the text of an image, and then makes values of it (`uncharted_waters_ocr/pipeline.py`). In between, the language of the upload is found out (see "Languages"), because the second step only compares names with those of one language.

1. **Reading,** `Pipeline.read(image)`: finds out which screen the image shows, finds its parts, and reads each part with the first engine. The result is an `ImageText` (`uncharted_waters_ocr/image_text.py`). It has only boxes and lines of text, and nothing of the image. What is decided by colour is decided here too, such as whether a good is sold out.
2. **Interpreting,** `Pipeline.interpret(text, image, language)`: matches the names, takes the numbers from the text and checks them. Where the text makes no sense, the fallback engine reads that part of the image again (see "Engine fallback"). That is why this step needs the image once more.

- **For a recording,** `ObservationProcessor` reads frames until the language is clear. Then it interprets those, and from there on reads and interprets each frame in one go. Which frames are kept until then is described in "Languages".
- **For a single image,** `Pipeline.process` does both steps, for uploads and for the command-line tool.
- **The screen's own labels** are the exception: the popup's title and the market's two buttons are matched in the first step, with those of every language, because the screen decides what there is to read. The fallback engine may read them again there (see "Engine fallback").

## Languages

The worker reads the game in the languages of the rules file. An upload has one language, which the worker finds out from the text.

- **In the rules file,** each entry of `languages` has a code, an English name, and the labels the worker looks for: the popup's title, the market's two buttons, the words in front of price, profit and weight, and the popup's "Specialties" and "Shareable goods". None of them are in the code. `profit` may be left out: the profit line is then recognised by its form. `cities` and `items` say what the language calls each city and good. English doesn't have them, since the rules file's own names are the English ones.
- **Checks at startup:** a language must have a name for every city and good, and none for others. No two cities and no two goods of a language may have the same name, and no code may be listed twice. The server checks the same.
- **Accents and case are ignored** when names and labels are compared, on both sides (`uncharted_waters_ocr/text.py`). The engines often miss accents. This includes letters such as `ł` and `ı`, which Unicode doesn't treat as accented.
- **Screens** are recognised by the labels of all languages. Both market buttons must fit the same language. One is enough when the other reads as no label at all. Fewer than three letters are never taken for a label, because two stray ones would already fit a short one, such as the Turkish `Sat`.
- **"Specialties" and "Shareable goods"** cells give no reading in any language, also when the label is broken into several lines or within a word.

### How the language is decided

This is in `uncharted_waters_ocr/language.py`, for every upload in the same way:

- **The score** of a language is the sum of how well its labels, cities and goods fit the text, each at most 1. Each counts once, with its best fit, however many frames show it. Only images with a known screen count.
- **A language is clear** as soon as it leads the second-best one by 3. Later frames don't change it.
- **If none gets that far,** the best score of the whole upload decides. A tie goes to English, or else to the language that comes first in the rules file. Spanish and Portuguese tie most easily, because many of their names are the same.
- **A word can be a good in one language and none in another:** `Achat` is Agate in German, but no good in English. In French, it is the purchase button. So a name is only compared with those of the upload's language.

**Measured** with all eleven languages in the rules file, on thirteen recordings (ten languages, and three in English). Started at each of their 243 frames with a known screen, none got a wrong language. It was clear after at most 6 frames. With a lead of 0.5, two starts would have given a wrong one, with 1 none. With 4, two starts near the end of a recording would never have got a clear one.

### Frames that are kept until then

- **Up to 12 frames** of a recording wait in memory in full size until the language is clear (`KEPT_FRAMES` in `observation.py`). At 1080×2340 that is at most about 91 MB. In the measured recordings, at most 6 frames were needed. With the frames that are read while scrolling, which show only about a quarter that is new, the first one was enough in each.
- **Frames without a known screen** aren't kept and don't count, since there is nothing to interpret.
- **Once the language is clear,** the kept frames are interpreted. After that, only one full-size frame is in memory.
- **If it isn't clear within those 12,** only the text of the following frames is kept until it is. These frames are then decoded once more, up to the last one that is needed.

### Adding a language

1. Add its entry to `languages` in [`../rules/rules.json`](../rules/rules.json), with the labels and all names as the game shows them. Copy the file to `src/uncharted_waters_ocr/data/` and `../server/internal/rules/`. No code has to be changed.
2. Add its code to the `Language` enum in [`../api/openapi.yaml`](../api/openapi.yaml), at the same place in the order. Generate the API code again (`go generate ./...` in `server/`, `npm run gen:api` in `frontend/`).
3. Run the tests. Those for labels and "Specialties" cells run for every language in the rules file.
4. Check with real screenshots and recordings that the language is recognised and every name is read. Test images go to `tests/imgs`, without player names, and their hand-labelled ground truth, which names the `language`, to `tests/ground_truth`. The engines' models must be able to read its letters: both have only been tried with Latin ones.

## Titles

Without its title, a whole frame is lost: Products Info isn't recognised as such, and on a market screen every good is rejected.

**Products Info** (`screens/classifier.py`): a wide navy bar with the title.

- **What lies directly below the bar** can be as dark as the bar itself: buildings and players' portraits that are scrolled under it. In the mask of navy pixels, runs narrower than 25 % of the screen's width are therefore removed. The bar is at least 56 % wide, what can be seen below it at most 10 %. So the bar's lower edge, where the list starts, is also the same in every scroll position.
- **The second try:** when `tessdata_fast` reads no known title in any candidate for the bar, RapidOCR reads them. `tessdata_fast` sometimes reads nothing in a perfectly legible title, and one row of pixels more or less can decide. It is therefore read with a margin of 0.2 % of the width, which worked best.
- **Measured** on every sixth frame of the ten language recordings: all 3,459 with Products Info are recognised, and none of the 378 others. Before, 52 had no bar, and in 104 the title wasn't read.

**The market's city** (`screens/market.py`): the title plate is where its white letters are found.

- **In small, compressed recordings,** the letters can be too dim, so that only some or none are found ("Ba" for Basrah). When neither engine reads a city in the plate, or there is no plate, RapidOCR reads a wider strip: from the left edge up to the numbers on the right (65 % of the width), and from 4 to 18 % of the width below the top. How high the title is depends on the phone's status bar.
- **Lines are looked for in the strip,** since it is higher than one. The first one that starts at the left edge and is a city counts. Without one, everything stays as it was read before.
- **Measured** on all 77 market images and frames: the strip gives the right city in each, also in the 5 frames that had none.

**Other screens** are only read a second time if they have a candidate for the title bar, such as the dialogs Buy Goods and Sell Goods. Measured on the 94 frames without a known screen in the eleven recordings: those 38 take 52 ms instead of 14 ms, the other 56 take 19 ms instead of 17 ms.

Test images: `spanish_products_info_alexandria.png` has a title that `tessdata_fast` can't read, and `turkish_products_info_building.jpg` a building directly below the bar. The market's five frames are in `screencapture_after_reset.mp4`.

## Products Info: cards, names and cells

`uncharted_waters_ocr/screens/products_info.py` finds the city cards below the popup's title bar, and in each the city name and the goods cells. A card is collapsed (one row of goods) or opened (several rows, which scroll inside the card). Any number of them may be opened. The numbers were measured on ten recordings, in 673 frames with this popup.

- **Height of a collapsed card:** the name's place and the sizes of text and icons follow from it. It is the height of the shortest card between the first and the last one, since only these two can be cut off. If there are no others, it is that of the taller one. If that is more than 15 % away from 0.273 of the card's width, no collapsed card was measured, and the height follows from the width. This is so when only opened cards are on the screen.
- **The ornament of the title bar** reaches over the top of the list. Just below the last bit of a card, it joins that, the gap and the next card into one beige area. So the first card starts below the last row in which at most 10 % is beige, left of the ornament. That only counts from 5 % of a collapsed card's height on, since a card closer to the title bar starts there. Otherwise its name would be looked for too far up.
- **The name of the card at the top of the list** is visible if there is room for it above the first row of goods: at least 0.30 of a collapsed card's height. Opened cards with a visible name had at least 0.37, those without at most 0.25. Without a goods cell, the name counts as hidden, since there are no goods to give it to.
- **The name's left edge** is that of the cells in the left column. If none was found there, it is at its usual place, and never at a cell of the right column.
- **Goods cells** are found by the dark square behind the good's picture. The convex hull of its outline must fill 75 % of its box. The outline alone isn't enough: where a light picture touches a "sold out" or "not listed" badge, the outline goes around the picture. For Paper, only 55 % are left then.
- **Squares cut off by the card's edge** are measured by their outline, which must fill 45 %. With the hull, the ornament in the card's corner would count as an icon.
- **The size of the icons** is the median of the whole ones. A badge can be found as a part of its square, which is then 10 % larger. Measured by the largest one, whole cells would count as cut off.
- **The height of a whole cell** is that of the tallest one that isn't higher than 0.137 of the card's width. Whole ones had 0.130 to 0.135. A highlighted cell that touches the ornament of the title bar is found together with it, and had 0.139 and more. Measured by that one, all other cells would count as cut off.
- **A card is cut off** (`partial`) if
  - it is lower than a collapsed one,
  - its name has scrolled out of view at the top,
  - it is opened, is the last one, and is lower than a whole opened card (1.01 of its width),
  - or one of its cells is cut off.

**Known gaps:** a last card isn't always marked as cut off, because the footer's colour is close to that of the cards, and the card's box can reach into it. An opened one of which only the first row is visible is as high as a collapsed one that does so. If something in such a card weren't recognised, it would be rejected instead of left out. In about 1,000 frames of the recordings, that never happened. And a row that is partly hidden, by the footer or by the inner edge of an opened card, may not be read although its text is legible. The icon has to be about three quarters visible at the inner edge.

**Test images** (`tests/imgs`), each of which fails without the rule it is for:

| Image | Shows |
| --- | --- |
| `dutch_products_info_opened.jpg` | only opened cards, the first one with its name; goods with badges, one of them found as a part of its square |
| `german_products_info_scrolled.jpg` | an opened card whose name has scrolled out of view |
| `german_products_info_nantes.jpg` | Paper with a badge |
| `spanish_products_info_left_cut.jpg` | a card at the bottom (Seville) whose left cell isn't found |
| `italian_products_info_ornament.jpg` | an ornament (Rio de Janeiro) that the hull would take for an icon |

Their ground truth has the goods whose cells are fully visible. It leaves out cells that are cut off, also those with legible text, such as Pearls and Medicine in Alexandria.

## Cut-off cards

A market card or popup row that is cut off at the edge of the list (`partial`) only gives a reading if its city, good, price and percentage are all recognised, and make sense. This holds for every screen, in screenshots and recordings.

- **Complete ones count,** and keep the mark `partial`. The app shows "Card cut off".
- **Implausible ones don't count either.** Digits of which only the upper half is visible are read as others: 448 (100%) as 44 and 1%.
- **The others leave no trace:** no reading, and no warning on the upload. So goods without a visible city give nothing, nor does a city without visible goods. Another screenshot is quicker than completing them by hand.
- **Cards that are fully visible** are rejected as before when something isn't recognised, so that real reading errors can be corrected.
- **In a recording,** an incomplete one is still a place of the reading that its city and good have from another frame, if both are recognised (see "Screen recordings"). That is why `result_document` keeps them for a frame, and `merging.py` drops them.
- **Their text still counts** for deciding the language, and their city for the list of cities that were seen.
- **The command-line tool** still prints them, since it shows what was read, not what counts.

## Names that are cut off

Where a good's name is too long for its place, the game shows only the beginning, such as `Firear…`. OCR reads the `…` as one to three full stops. `match_item` in `validation.py` matches such a name, on the market screen and in Products Info:

- **The rule:** a good name that ends in `…`, or in one, two or three full stops, is compared with the beginnings of the good names, each up to the length of the visible part. The threshold is the rules file's, so a wrong letter is forgiven as in a full name. At least three letters must be visible, and exactly one good must fit. Where the name is cut doesn't matter. A good whose name is shorter than the visible part doesn't fit, since it can't be the one that was cut off.
- **Otherwise it isn't matched:** `Pea…` can be Peanuts or Pearls. The reading is rejected as `item_unmatched` and keeps its raw text. The good is never inferred from the price or the weight.
- **A single full stop can also be a speck after a full name.** `tessdata_fast` often reads one (`Fish .`). So the text is then compared with the full names as well, and the better match counts. If two goods fit equally well, a space before the full stop decides: the specks had one in all examples, the cut-off names never did. With it, the full name is matched, and without it, none is. With one or two letters, it has to be exactly a good's full name.
- A full stop on a line that ends in a number (`Prlce. 1222`) doesn't make it a cut-off name.
- A cut-off name that is matched isn't read again by the fallback engine, as long as the rest of its card or cell can be trusted.
- City names aren't treated this way: none was cut off in the recordings.

## Sold out

Whether a good on the Purchase tab is sold out is decided by the red of the label, not by its text, so it works in every language of the game. Parts of some pictures are red too (meat, medicine, peanuts) and reach into the strip with the label or the stock.

- **Only the strip's right 30 % counts.** The label and the stock are right-aligned on a dark band. It is as wide behind a short text as behind a long one, and it fades in from the left. At the right end it leaves at most about a third of the picture's brightness, so nothing but lettering can be bright and red there.
- **Of that, only the rows from 40 to 90 % of the strip's height,** with the lower part of the letters. When something floats over a card's edge, the card can be found a few pixels too high, and the strip then begins above the band, on the picture.
- **A good is sold out from 4 % red pixels** in that area: hue within 10 of pure red, saturation and brightness at least 100 (OpenCV's scale).
- **Measured** on tracked images, and on recordings and screenshots in eleven languages: at least 25.3 % on sold-out goods and 0.0 % on goods in stock. In the same images shrunk to a width of 486 px and heavily compressed (JPEG quality 20), at least 7.5 % and 0.0 %. In every third frame of three English recordings without sold-out goods, none of 19,678 strips was taken for sold out.
- **Why not by the shade of red:** the label's red is purer than the meat's, but not in small, compressed recordings, where its thin letters become as dull.

## Stock under the compass

The round compass at the bottom left of the market lies on top of the cards, and can cover the first digits of a stock: 51.326K was read as 1326. So when it reaches the digits' part of a card's stock strip, the stock isn't read and stays unknown, and so does whether the good is sold out. There is no warning, because nobody can do anything about it. Price and percentage count as usual. In a recording, the stock comes from the latest frame in which it was readable.

- **Where the compass is** (`_find_compass` in `screens/market.py`): always at the same place next to the footer's buttons, as a fraction of the image width. But in small images the buttons are found a few pixels too high, so its exact height is where its golden ring stands out most from its dark disc. This fits all tracked images to 1 or 2 pixels, from 486 to 1080 pixels wide, and takes about half a millisecond.
- **Only the digits' part counts,** from 0.72 to 0.88 of the icon's height. The margin below it is empty. For the same reason, a strip only counts as cut off by the footer when the digits are.
- **Example:** Bananas in `snapshot_002.jpg` have no stock. That of Peanuts next to it is read.

## Engine fallback

`Pipeline(engine, fallback=other)` reads every patch with `engine`, and reads it again with `other` when `engine`'s read turns out not to be trusted. Except for the title bar and the button labels, that is decided in the second step (see "Two steps: reading, then interpreting"). The worker runs `tessdata_fast` first and RapidOCR as the fallback (`uncharted_waters_ocr/fallback.py`).

- **Patches:** the market screen's city title plate, each card's text area and stock strip, each Products Info city name and goods cell, the Products Info title bar, and the market's two button labels. The title bar falls back only when the first engine reads no known title in it, and the button labels when they don't name the market's tabs, so screens without a title bar or a gold button pair (map, chat) are still rejected without the second engine. For the city title plate, there is a third read in a wider strip (see "Titles").
- **Triggers:** a patch is read again when the first read (a) holds no text, (b) doesn't parse (no known city or good, no price and percentage, no stock), (c) parses but fails validation (the checks of the reject/warn table, among them a weight that isn't the named good's, and a stock outside the rules' range), or (d) has a confidence below `OCR_FALLBACK_MIN_CONFIDENCE` (default 0.50; a value outside 0-1 stops the CLI and the worker at start-up with exit code 2). One minimum applies to every patch. A card's confidence is `min(max(name, weight line), price line)`: the weight is checked against the named good's, so the name and the weight vouch for each other and one sure read of them is enough. A goods cell's is the lower of its name and price line. A goods cell that reads "Specialties" or "Shareable goods" is a valid read.
- **Why 0.50:** on the tracked images, every wrong read `tessdata_fast` made had confidence 0.000, and from 0.35 to 0.65 the same reads fall back; 0.50 sits in the middle of that band. Higher minimums only add correct reads to RapidOCR's work (13 fallbacks at 0.80, 28 at 0.90, against 9 at 0.50).
- **Choosing:** the read that validates is kept; if both or neither do, the more confident one (the first on a tie). When the two reads say different things (city, good, price, percentage, weight or stock), the other engine's text is added to the warnings: the card's or good's, the popup row's, or, for the market's title plate, every reading of the screen.
- **Partial patches never fall back:** the text and stock strip of a cut-off card, and the city name and goods cells of a cut-off popup row.

Measured on the tracked test images, against `tessdata_fast` alone: stock 60/60 instead of 56/60, every other field unchanged. Of 166 patches, 9 were read again (8 stock strips, 1 card), and RapidOCR's read was kept each time; 8 more would have triggered but were cut off. In the Docker image, time per image rose from 258 to 292 ms on average (RapidOCR alone: 1280 ms) and the container's peak memory (cgroup `memory.peak`) from 83 to 155-175 MB (RapidOCR alone: 157 MB). Peak RSS is higher, 136 to 245 MB, because it also counts shared library and model pages; the run with both engines completes with `--memory 160m --memory-swap 160m`. On Windows, peak working set rose from 96 to 184 MB.

## Screen recordings

A file ending in `.mp4` or `.mov` (the server names media files by their detected type) is a screen recording. It goes through frame selection, then the Pipeline's two steps for the chosen frames, then merging (`uncharted_waters_ocr/video.py`, `merging.py`).

- **Decoding:** OpenCV's bundled FFmpeg (in `opencv-python-headless`; no system FFmpeg, no PyAV). Checked in the Docker image with OpenCV 5.1: iPhone-style HEVC `.mov` (`hvc1`, 8- and 10-bit) and Android-style H.264 `.mp4` decode, and rotation metadata is applied, with the same pixels as FFmpeg's own decoder (the test files were made with FFmpeg 8.1 in a throwaway container; none is checked in). The video is decoded twice: to choose frames on small thumbnails, and to read and interpret the chosen ones. Only if the language isn't clear soon enough, some are decoded a third time (see "Languages"). Decoding is cheap next to OCR: a few milliseconds per 1080×2340 frame, against a few hundred per frame read.
- **Two checks choose the frames,** side by side in the same pass: one finds still moments, the other follows a list while it is scrolled. They share which frame was read last, so neither reads what the other just has.
- **Samples:** `VIDEO_SAMPLE_FPS` (default 4) times per second for still moments, and `VIDEO_SCROLL_FPS` (default 10) times for scrolling. Phones record at a variable frame rate and may hold one frame through a whole still moment, so a sample is the latest frame at or before its time, never the next one.
- **Still moments:** frames are compared on 96-pixel-wide grayscale thumbnails, by the share of pixels whose grey level changed by more than 24.
  1. A sample is stable when less than 1 % of its pixels changed since the previous sample.
  2. A stable sample gets OCR only if more than 1.5 % changed since the last frame that got OCR. Coming back to an earlier view reads it again; merging takes care of the repeats.

  The thresholds come from the tracked screenshots: a ticking timer changes 0.4 % of the pixels, a list scrolled by one row of cards 3.6 % (by two rows 2.6 %), a list still creeping by 5 pixels 7.9 %; compression noise changes none.
- **Scrolling:** moving frames of these recordings are as sharp as still ones, so they can be read.
  1. Each sample is compared with the previous one on a grayscale strip from the middle of the picture (22 to 78 % of its height, 30 to 95 % of its width), 80 by 610 pixels. It is that fine in height because the cards of a list look alike: on the thumbnails, the shift was often wrong by whole cards.
  2. The middle 210 rows of the earlier strip are looked for in the later one. If they are found there with a correlation above 0.9, the distance is how far the list moved: up to 200 rows, which is 18 % of the picture's height. In the recordings of ten languages, scrolled lists had at least 0.98, apart from a few with 0.92 to 0.96.
  3. Two strips that differ by less than 1.5 grey levels on average are the same view, unmoved. Otherwise, a plain picture would seem to be scrolled, since every shift fits it equally well. A list scrolled by a single row differed by at least 2.4.
  4. Anything else isn't scrolling: another screen, an animation, or a flick that is too fast. After that, nothing of the view counts as read.
  5. A frame gets OCR when the list has moved by a quarter of the strip's height (152 rows) since it was last read, up and down added up. When scrolling starts from a view that hasn't been read, so does the last frame before it moved, because what is at the edge of the list is about to leave it.

  From 6 samples per second on, the example recordings gave the same goods as with every frame. 10 leaves room for scrolling about 40 % faster.
- **Limit:** above `VIDEO_MAX_OCR_FRAMES` (default 300) frames of both kinds together, the ones that differ most from each other are kept (the first, then again and again the one farthest from those kept), and the observation gets a warning.
- **Known gap:** what only comes into view in the last moment before the recording ends or the screen changes isn't read, if the list doesn't rest there for about half a second and hasn't moved by a quarter since the last frame read.

  | Recording | Frames read | Goods read | Time on the development machine |
  | --- | --- | --- | --- |
  | Spanish (36 s), before and with scrolling | 11, 45 | 24, 47 | 10 s, 18 s |
  | German (43 s), before and with scrolling | 13, 43 | 34, 47 | 12 s, 20 s |
  | Real recording (6 min), before and with scrolling | 125, 159 | 83, 83 | 37 s, 44 s |
- **Merging,** one reading per (city, good) per observation:
  - price and percentage from the latest frame, since a recording can span a price reset and then only the new prices count (a misread in the latest frame wins too; that's accepted); their confidences are the highest among the frames that agree with it;
  - the stock from the latest frame with a readable stock (sold out counts);
  - frames where the card or popup row is cut off count only when there is no full view, and never if it is incomplete (see "Cut-off cards");
  - city, good and warnings from the winning frame, the agreeing one with the highest confidence (the lower of its price and percentage confidences); when the stock comes from another frame, that frame's warnings are added too;
  - frames that disagree on price or percentage add the warning `frames disagree on price and percentage: …`;
  - rejected readings aren't merged. One is dropped when the recording has an accepted reading of the same city and good, and so are exact repeats (same raw texts and reason). One whose city or good wasn't recognised is never dropped for an accepted one. Those of cut-off cards are always dropped.
- **Kept frames and places:** only few frames are kept, and a reading has one place (`frame_ms` and box) on each of them where its city and good were recognised.
  - `matches` of a place is true if the reading matches there. It is false where the good is visible but its final values weren't all read: they changed, or the card is covered, cut off, misread or rejected there. Such places don't cause a frame to be kept, with the one exception below.
  - A reading matches on the frames that count for it and show its final price, percentage and stock. A stock that is covered or unreadable there doesn't match a known one. When the final stock isn't known, or no frame has all three values, price and percentage are enough.
  - A rejected reading matches only on the frame it was first seen in, so that frame is always kept.
  - Every reading matches on at least one kept frame. If no frame has all three final values, a frame with the final stock is kept as well, so that each value can be seen. Frames are chosen step by step, always the one that adds the most readings, the earlier one on a tie. Then those that the others make unnecessary are dropped. So no kept frame is unnecessary, but a smaller choice may exist.
  - `screen` and `partial` of a reading are those of its first matching place.
  - The real recording below keeps 21 frames for its 91 readings, 8 of them rejected.
- **City:** each frame's readings get the city of their own frame only (the title plate, or the popup row's city name); a card without one is rejected as `city_unmatched`, or dropped if it is cut off, whatever neighbouring frames show.
- **Observation:** screens and cities in the order first seen; each frame's own warnings prefixed with its time (`2.25 s: …`). A frame the Pipeline fails on is left out with a warning; a video without a still moment or scrolling has no readings and a warning. A file that can't be opened or decoded raises `ProcessingError` (the job fails with "The file can't be read as a video.").
- **Pictures:** the processor also makes a small JPEG of each kept frame (`uncharted_waters_ocr/pictures.py`). The web app shows them instead of the video.
  - Quality 60, and the shorter side is at most 720 pixels. A smaller frame isn't enlarged. On the tracked screenshots, that gave 104 KB on average, and the numbers stayed readable.
  - The OCR reads the full-size frames. The boxes of the readings are converted to the pixels of the picture, by the same factor as the picture, rounded and kept inside it. They stay as they are for a frame that isn't made smaller, and for screenshots. This also holds when the picture can't be made or saved.
  - Only merging decides which frames are needed. Until then, the JPEGs of all frames with readings are held in memory, about 40 MB at most, so that the video isn't decoded once more for them.
- **Leases:** the job loop extends the job's lease every 40 s while any file is processed, so long videos aren't taken over (see "Job loop").

`tests/test_video.py` generates short recordings from the tracked screenshots during the test (`tests/videos.py`: still moments joined by changes of the screen, or lists put together from several screenshots that are scrolled; MPEG-4 Part 2 in MP4, which OpenCV can write on every platform). `python tests/videos.py OUT.mp4 IMAGE [IMAGE ...]` writes one by hand, e.g. for the smoke test.

Two real recordings are checked too. `tests/imgs/steady_scroll_es.mp4` (4 MB) is 8 seconds of Products Info in Spanish, scrolled without a single pause: all 21 goods in `tests/ground_truth/steady_scroll_es.json` are read from 10 frames, and nothing else. The other one is `tests/imgs/screencapture_after_reset.mp4` (28 MB; six cities' markets, cut after a price reset, without audio), against `tests/ground_truth/screencapture_after_reset.json`, the latest price, percentage and stock of each of its 83 (city, good). Read as the worker reads it, every one is right, and no kept frame is unnecessary (44 s on the development machine); `tessdata_fast` alone finds 68 and no stock. It is the one large video in the repository. Both are in the Docker image's tests too.

## Job loop

`python -m uncharted_waters_ocr.run_worker` is the background worker that Compose runs (`WORKER_COUNT` replicas). It takes jobs from the Postgres queue the server owns, runs the observation processor on each job's media file, and hands the result document to the database.

- It connects as the role `uw_worker`, which the server creates and which may only execute `claim_job`, `extend_job`, `complete_job` and `fail_job` (see [`../server/README.md`](../server/README.md), "Queue"). It never keeps a transaction open while it processes a file. A claim's lease lasts 2 minutes; while the file is processed, a background thread extends it every 40 s. If the worker dies, another one takes the job over once the lease has run out; after three attempts the job ends `failed`.
- `complete_job` validates the result document against the shared schema in the same transaction that stores its readings. A file the processor can't handle, or a document the database rejects, ends the job with `fail_job` and an error message.
- Before it completes the job of a recording, it saves the pictures of its frames as `<observation id>_<frame_ms>ms.jpg` next to the recording. Each goes to a file in `<MEDIA_DIR>/.tmp` first and is then renamed, so it is there whole or not at all. What a crash leaves in `.tmp`, the server's media cleanup removes. If a picture can't be made or saved, the log has a warning and the job goes on. The worker never creates an alliance's folder: if it is missing, the alliance was deleted. When it ends a job, it deletes the pictures that the result doesn't need, and after a failure all of them, also those of an earlier attempt that broke off. Only if the last attempt itself breaks off can a failed recording keep pictures.
- It waits for notifications on `uw_jobs`, which the server sends when it commits new jobs, and also polls every 10-30 s because notifications aren't durable. It reconnects when the database connection drops, and finishes its current job on SIGTERM.
- It loads both engines once at start-up, each limited to one thread: `OCR_ENGINE` reads every patch, RapidOCR reads again what it can't be trusted on (see "Engine fallback"; with `OCR_ENGINE=rapidocr` there is no fallback).
- Configuration: the libpq variables (`PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`) or `DATABASE_URL`; `MEDIA_DIR`, the media folder, writable for the pictures of recordings' frames; `OCR_ENGINE` (default `tessdata_fast`); `OCR_FALLBACK_MIN_CONFIDENCE` (default 0.50); `VIDEO_SAMPLE_FPS` (default 4) and `VIDEO_SCROLL_FPS` (default 10), both above 0 and at most 60, and `VIDEO_MAX_OCR_FRAMES` (default 300, a whole number of at least 1), see "Screen recordings" (another value stops the worker at start-up with exit code 2); `RULES_FILE`; `OTEL_EXPORTER_OTLP_ENDPOINT` (default empty), see "Traces" and "Metrics".

### Log format

The worker logs one JSON object per line on stderr, with the field names and level names of the server's log. The command-line tool still logs plain text.

```json
{"time": "2026-12-25T19:02:11.480122Z", "level": "WARN", "msg": "the file can't be read", "logger": "uncharted_waters_ocr.worker", "job_id": 5, "attempt": 1, "observation_id": "01JE5Q8M3XK2T4V7W9Y0Z1A2B3", "error": "/media/…/01JE5Q8M3XK2T4V7W9Y0Z1A2B3.mov: can't be opened as a video"}
```

| Field | Meaning |
| --- | --- |
| `time`, `level`, `msg` | on every line; the time is in UTC, the level is `INFO`, `WARN` or `ERROR` |
| `logger` | the Python module or library that wrote the line, or `native` (see below) |
| `job_id`, `attempt`, `observation_id` | on the lines written while a job is processed, also by libraries. A thread that a library starts itself is the exception |
| `trace_id`, `span_id` | on the same lines, while traces are recorded: the trace of the upload, and the span of this attempt |
| `outcome` | on the line `job finished`, a job's last one: `done`, `unreadable` (the file can't be decoded), `internal_error` (a bug, a missing file, or a document that the database refuses) or `taken_over` (another worker has the job, so this result was dropped). A job whose database connection is lost has no outcome: another worker takes it over later |
| `error` | what went wrong, as text. For a document that the database refuses, only the main message and its `sqlstate`, because the details can quote whole rows |
| `file` | the path of a media file that is missing |
| `frame_ms` | the time in the recording of a frame whose picture can't be made or saved |
| `exception` | the whole traceback of an unexpected error, in one field |

- **Setup errors** are one line, `the worker can't start`, with the reason in `error`. The exit code is 2, as for the command-line tool.
- **Two processes:** `run_worker` starts the job loop (`uncharted_waters_ocr.worker`) as a second process and reads its output. FFmpeg, OpenCV, libpng and ONNX Runtime print plain text past Python's logging, so each such line becomes the `msg` of a line with `"logger": "native"` and the level `WARN`. `run_worker` passes SIGTERM on and ends with the job loop's exit code.
- **Crashes:** when the job loop is killed, for example for lack of memory, `run_worker` logs `the worker was killed` with the `signal` and the job's IDs, after whatever was printed last.

`tests/test_run_worker.py` checks the process's output, exit code and signals. Its signal tests are skipped on Windows.

### Traces

With `OTEL_EXPORTER_OTLP_ENDPOINT` set to the address of an OpenTelemetry collector that takes OTLP over HTTP, for example `http://alloy:4318`, the worker records each job and sends it there. Compose sets it when observability is on. Without it, nothing is recorded and no exporter is set up. An address that isn't an HTTP URL stops the worker at start-up with exit code 2.

A job continues the trace of the upload request that queued it, so one view shows the request, the wait and the OCR. A job without a trace context, for example one queued while the server recorded no traces, starts a trace of its own.

| Span | Meaning |
| --- | --- |
| `wait in queue` | from the upload to the first claim. Later attempts don't repeat it |
| `job attempt` | one attempt at the job, below the upload's request |
| `choose frames` | videos only: decoding the video and choosing the frames to read, with their number as `frames` |
| `read image`, `read frame` | one image, or one frame of a video with its time as `frame_ms`. In the gaps between frames, the video is decoded a second time, and frames are interpreted |
| `interpret frame` | videos only: one frame, with its time as `frame_ms`. It comes right after its `read frame`, or for the first frames once the language is known (see "Languages"). In the gaps, the frames' pictures are made. A frame that couldn't be read has none |
| `load`, `classify`, `segment`, `ocr` | below an image or frame: the stages that the result's `timings` have too. A frame has no `load`, and `interpret frame` has only `ocr`: matching the names and the reads by the second engine |
| `fallback` | below an image or frame: the reads by the second engine, if there were any. Their time is part of `classify` or `ocr` too |
| `save result` | storing the result document with `complete_job` |

- **A stage runs many times within an image** but is one span. It begins when the stage first ran and lasts as long as all its runs together. `ocr` and `fallback` have the number of patches read as `reads`, except `ocr` below `interpret frame`, where the first engine reads nothing. There are no spans of single patches.
- **`job attempt` has the attributes** `observation_id`, `job_id`, `attempt`, `kind`, `engine` and `outcome`, with the same outcomes as the log. `wait in queue` has them too, except `outcome`.
- **Errors:** `unreadable` and `internal_error` mark the attempt as an error, `taken_over` doesn't. The spans in which it failed are errors too. So is the `read frame` or `interpret frame` of a frame that couldn't be read, which doesn't fail the job. An attempt that lost its database connection is an error without an `outcome`.
- **Never recorded:** file names and paths, texts and prices that were read, and the text of an error. The log has the error's text.
- **Jobs don't wait for the collector.** Spans are sent in the background, about every 5 seconds, from a buffer for 2,048 of them, and dropped when it is full. A failed attempt to send is repeated for up to 10 seconds. Failures are logged as `sending traces failed`, at most once a minute together with failures to send metrics. Stopping the worker waits up to 3 seconds for the last spans and metrics.
- **A worker that is killed** loses the spans it hasn't sent, among them the one of the attempt. Its log lines still have the trace's ID, and the next attempt's span has `attempt` 2.

The spans are in `uncharted_waters_ocr/tracing.py`, and sending them in `telemetry_export.py`. The command-line tool records nothing.

### Metrics

With `OTEL_EXPORTER_OTLP_ENDPOINT` set, the worker also sends metrics to the collector, at its start and then once a minute. Without it, nothing is measured. The dashboard is `../deploy/grafana/dashboards/worker.json`. In Grafana, the names have underscores instead of dots, and an ending for the unit and the kind of metric:

| Metric | Name in Grafana | Labels |
| ------ | --------------- | ------ |
| `job.attempts`: attempts at jobs that ended | `job_attempts_total` | `kind`: `image` or `video`; `outcome`: as in the log, `done`, `unreadable`, `internal_error` or `taken_over` |
| `job.claims`: claimed jobs | `job_claims_total` | `attempt`: `1` to `3` |
| `job.duration`: from the claim to the saved result, only of jobs that were `done` | `job_duration_seconds_count`, `…_sum`, `…_bucket` | `kind` |
| `ocr.stage.duration`: total time of a stage within one image or frame | `ocr_stage_duration_seconds_count`, `…_sum`, `…_bucket` | `stage`: `load`, `classify`, `segment`, `ocr` or `fallback`, as in the traces |
| `ocr.reads`: pieces of an image that were read | `ocr_reads_total` | `engine` |
| `ocr.fallback.reads`: those that the fallback engine read, which `ocr.reads` has too | `ocr_fallback_reads_total` | `trigger`: why the first engine wasn't trusted (see below) |
| `ocr.confidence`: confidence of the reads that found text, from 0 to 1 | `ocr_confidence_count`, `…_sum`, `…_bucket` | `engine` |

- **`trigger`** is `no_text`, `unparsed`, `invalid` or `low_confidence`, which are the cases (a) to (d) of "Engine fallback", or one of the classifier's: `title_bar`, when what looks like the title bar of Products Info had no known title, and `button_labels`, when two buttons didn't read as the market's tabs, and it had both read again. The wider strip for a city's name counts as `unparsed` or `no_text`.
- **`ocr.reads` includes the labels that tell which screen it is.** They have no confidence.
- **Each worker sends its own values,** with its container's ID as the label `service_instance_id`. No label says which job, observation or alliance a value is from, or what was read.
- **An idle worker keeps sending,** so a worker that has gone missing can be noticed.
- **The counters start at zero** for each value of their labels, so that the first one shows as an increase. The other metrics have no value until there is one, so the first job after a start doesn't show in a processing time.
- **An attempt whose end isn't known** is only in `job.claims`: the worker was killed, or it lost the database. After three such attempts the database gives the job up without any worker noticing, so a claim with `attempt` 3 is the only sign of it. The worker therefore sends its metrics right after such a claim, before it reads the file, and waits up to 2 seconds for that.
- **Other jobs don't wait for the collector.** Failures are logged as `sending metrics failed`. Each value is the total since the worker's start, so a failure only leaves a gap. What a worker counted since the last successful time is lost when it is killed.

The metrics are in `uncharted_waters_ocr/metrics.py`.

### Tests

`tests/test_worker_loop.py` runs one iteration against a real Postgres: it creates a throwaway database, builds the server's schema with `go run ./cmd/server migrate` in `../server`, queues a tracked screenshot and checks that the observation ends `done` with readings. Other tests check failed jobs, the lease, the log lines, the spans and the metrics. It needs `TEST_DATABASE_URL` (as for the server's tests), Go and the `tessdata_fast` engine, and is skipped with a reason otherwise:

```sh
export TEST_DATABASE_URL='postgres://postgres:test@127.0.0.1:55432/postgres?sslmode=disable'
python -m pytest tests/test_worker_loop.py
```

`tests/test_telemetry_export.py` checks sending the spans and metrics, against a stand-in for the collector. It needs none of these.

## Model files

`scripts/download_models.py` puts every model at a pinned version, checked by SHA-256, into `./models` (git-ignored, relative to the working directory). Re-running it skips files that are already correct.

| Engine | File | Source |
| --- | --- | --- |
| `rapidocr` | `models/rapidocr/ch_PP-OCRv5_det_mobile.onnx`, `en_PP-OCRv5_rec_mobile.onnx` | RapidOCR model repo, tag v3.10.0 (the same files and hashes rapidocr 3.10 pins) |
| `tessdata_best` | `models/tessdata_best/eng.traineddata` | tesseract-ocr/tessdata_best, tag 4.1.0 |
| `tessdata_fast` | `models/tessdata_fast/eng.traineddata` | tesseract-ocr/tessdata_fast, tag 4.1.0 |

The engines never download anything at run time. If a file is missing, the program exits with code 2 and tells you to run the script.

Packaging findings (checked on rapidocr 3.10.0 and tesserocr 2.13.0):

- **rapidocr 3.x downloads models at first use** if you give it only a model folder (`Global.model_root_dir`). It fetches each missing ONNX file from modelscope.cn at engine construction. The adapter therefore passes explicit `Det.model_path` / `Rec.model_path`; with those set, rapidocr downloads nothing. The angle classifier is disabled and never loaded. The English recognition model carries its character dictionary inside the ONNX file, so no dictionary is fetched either.
- **The tesserocr wheels bundle libtesseract but not tessdata**, on both Windows (`win_amd64`: Tesseract 5.5 and Leptonica DLLs, plus the MSVC OpenMP runtime) and Linux (`manylinux_2_28_x86_64`: libtesseract 5.5.4, Leptonica). You don't need a system Tesseract package, but you do need `eng.traineddata`. The download script provides it, and each engine loads it from its own `models/tessdata_*` folder, so a system `TESSDATA_PREFIX` doesn't matter.
- Tesseract's thread count is capped with `OMP_THREAD_LIMIT=1` (and `OMP_NUM_THREADS=1`), set before tesserocr loads. On the Windows wheel, recognition uses about one core even without the cap. The cap is meant for OpenMP builds of libtesseract. The Linux wheel's libtesseract isn't one (it neither links nor bundles libgomp), so there the cap changes nothing; it stays in case the wheel's build changes.

## Comparing engines

Run the CLI once per engine over the test images, writing each engine's records to its own file (`*.jsonl` is git-ignored). Then score each file against the hand-labelled ground truth in `tests/ground_truth`:

```sh
for engine in rapidocr tessdata_best tessdata_fast; do
  python -m uncharted_waters_ocr --engine $engine -o results-$engine.jsonl tests/imgs/*
  python scripts/score.py results-$engine.jsonl
done
# tessdata_fast with the RapidOCR fallback, as the worker runs it
python -m uncharted_waters_ocr --engine tessdata_fast --fallback-engine rapidocr -o results-fallback.jsonl tests/imgs/*
python scripts/score.py results-fallback.jsonl
```

`scripts/score.py RESULTS [--ground-truth FOLDER] [--json SUMMARY]` prints:

- **Per-field accuracy:** image fields (`screen`, `city_matched`), market card fields (`item_matched`, `price`, `price_pct`, `weight`, `partial`, …), and for the Products Info popup city row fields (`city_matched`, `partial`) and priced goods fields (`item_matched`, `price`, `price_pct`). Every field present in a ground-truth file is scored, so newly labelled fields such as `stock` count as soon as they are in the files. A ground-truth `null` means the value can't be read from the image, so the output must be `null` too. A missed card, city row or good counts as wrong in each of its fields; a missed city row also misses all its goods.
- **Cards found, missed and spurious.** Cards are paired by `item_matched` first, each with the first unpaired card of the same name. The cards left between two name-paired cards (or above the first, or below the last) then pair by their position within that gap. Above the first named card, positions count upwards from it, since that's where the header cuts cards off. A positional pair needs at least one of the two cards to have no name, so two cards with different names never pair.
- **City rows and priced goods found, missed and spurious** (popup images). City rows pair the same way as cards, by `city_matched`; within a pair of rows, the goods pair by `item_matched`.
- **Time per image:** mean, median and max of `timings.total` over every image in the file, labelled or not.
- **Mismatches per image,** expected against actual. A wrong `*_matched` also shows the raw text that was read.
- **Coverage problems:** images missing from the output, records without ground truth, unreadable lines and duplicate records. These are listed rather than treated as failures.

`--json SUMMARY` also writes the same summary as JSON. Keep that file out of the repository, e.g. next to the `.jsonl` files outside it. `--ground-truth` defaults to `tests/ground_truth`, and records are matched to it by image file name. Timing figures from Windows aren't representative; compare engine speed in the Docker image.

Tests: `python -m pytest`. Typecheck: `python -m mypy`.

## Docker image

Linux is the production platform, so the official engine comparison (accuracy, time and peak RAM) runs in the Docker image. The image is Debian slim (`python:3.14.10-slim-trixie`, pinned by digest) with both extras installed at the exact versions in `docker/constraints.txt`. Tesseract is the libtesseract 5.5.4 bundled in the pinned tesserocr 2.13.0 wheel; the build fails if it's another version. The build runs `scripts/download_models.py`, so the image holds the same model files at the same versions and hashes as a local setup, in `/app/models`. A run downloads nothing and works with networking disabled. The image also contains the tracked test images and ground truth, the scoring script and GNU `time`.

Build, from the repository root, which is the build context so that the image can copy the shared rules file (`worker/Dockerfile.dockerignore` limits what is sent):

```sh
docker build -f worker/Dockerfile -t uw-ocr .
```

Smoke tests, all three engines, no network (the image's default command):

```sh
docker run --rm --network none uw-ocr
```

Compare the engines: run each one, and `tessdata_fast` with the RapidOCR fallback (`ENGINE` is then `tessdata_fast+rapidocr`), over `tests/imgs`, measure each run's peak RAM and time, and score its output. Everything goes to the mounted folder `out` (`results-ENGINE.jsonl`, `time-ENGINE.txt`, `summary-ENGINE.json`); the scores also go to stderr:

```sh
mkdir -p out
docker run --rm --network none -v "$PWD/out:/out" uw-ocr sh docker/compare_engines.sh /out
```

On Linux, add `--user "$(id -u):$(id -g)"` so that the files in `out` belong to you. In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1` so the `/out` paths aren't rewritten. To process other screenshots, mount their folder and name it after the output folder: `-v "$PWD/shots:/shots:ro" … sh docker/compare_engines.sh /out /shots` (scoring then only covers the files that have ground truth).

The same steps for one engine, by hand (`sh -c` so that the container, not your shell, expands `tests/imgs/*`):

```sh
docker run --rm --network none -v "$PWD/out:/out" uw-ocr sh -c \
  '/usr/bin/time -f "peak RSS %M KB, wall %e s" python -m uncharted_waters_ocr --engine tessdata_best -o /out/results-tessdata_best.jsonl tests/imgs/*'
docker run --rm --network none -v "$PWD/out:/out" uw-ocr \
  python scripts/score.py /out/results-tessdata_best.jsonl --json /out/summary-tessdata_best.json
```

**Peak RAM** is GNU time's maximum resident set size (`%M`, in KB) of the whole CLI process over the whole run: Python, OpenCV, the engine and its loaded models. It's the figure that matters for a server worker that keeps one engine loaded. Per-image time comes from the score (`timings.total`); wall time also includes start-up and model loading. To check that an engine fits a memory budget, add e.g. `--memory 256m --memory-swap 256m` to `docker run`. A run that exceeds it is killed: on its own with exit code 137, under `compare_engines.sh` with "Command terminated by signal 9" in its `time-ENGINE.txt`. The limit is looser than peak RSS suggests, because RSS also counts shared libraries and model files that the kernel can drop and reload under pressure. For example, rapidocr peaked at about 200 MB RSS and still ran within a 150 MB limit.
