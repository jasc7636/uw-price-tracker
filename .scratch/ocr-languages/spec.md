# Spec: Uploads in ten more languages

Status: ready-for-agent

## Problem Statement

The OCR only reads the game in English. A member who plays in another language uploads a screenshot, and gets a green "Done" with "0 readings". Nothing says why. The worker looks for English labels ("Purchase", "Sell", "Products Info") and English names, so it doesn't recognise the screen.

Some uploads in other languages are worse off than unrecognised. The Products Info titles in German ("Produktinfo"), French ("Produits Infos") and Dutch ("Producten Info") are close enough to the English one to be accepted, and their names are then compared with the English names.

There is also a bug that affects every language. On the Purchase tab, Meat can be taken for sold out although it is in stock, because the picture of the meat is red. Its stock is then saved as 0, without a warning.

## Solution

- **The worker reads ten more languages:** Spanish, German, French, Polish, Portuguese, Italian, Turkish, Romanian, Dutch and Indonesian.
- **It finds out the language of each upload by itself,** from the text in it, and then compares names only with those of that language.
- **Names that the game cuts off** ("Schusswa…") are recognised as well.
- **Results stay in English.** "Tabak" is saved as Tobacco, so prices from players with different languages count together.
- **The uploads show their language in a badge,** and uploads where nothing was recognised say so.
- **Meat is no longer taken for sold out.**

## User Stories

### Uploading in another language

1. As a member who plays in one of the ten languages, I want my market screenshots read, so that I can contribute prices without changing the game's language.
2. As a member who plays in one of the ten languages, I want my Products Info screenshots read, so that I can share the prices of many cities at once.
3. As a member who plays in one of the ten languages, I want my recordings read, so that I can go through several markets in one upload.
4. As a member, I want the language to be recognised by itself, so that I don't have to choose it for every upload.
5. As an alliance member, I want goods and cities from all uploads under the same English names, so that the prices of all members are in one table.
6. As an alliance member, I want prices from uploads in different languages to confirm each other, so that the language makes no difference to what counts.
7. As a member, I want accents to make no difference, so that "Mieso" is recognised as "Mięso" when the OCR misses the accent.
8. As a member who plays in Turkish or Polish, I want letters such as "ı" and "ł" treated as "i" and "l", so that names with them are recognised too.
9. As a member, I want "Specialties" and "Shareable goods" recognised in my language, so that goods without a price don't become wrong readings.
10. As a member whose game breaks such a label into two or three lines ("Especialidad / es"), I want it recognised all the same, so that my screen size makes no difference.
11. As a member, I want sold-out goods recognised in my language, so that nobody sails there to buy them.
12. As a member who plays in English, I want my uploads read as well and as quickly as before, so that the new languages cost me nothing.

### Recognising the language

13. As a member, I want one language per upload, worked out from several frames if one isn't enough, so that a frame with little text isn't compared with the wrong names.
14. As a member who plays in Portuguese, I want my upload not to be taken for Spanish, although many words are the same, so that my goods get the right names.
15. As a member, I want words that mean different things in two languages ("Achat" is the Purchase button in French and Agate in German) read in the language of my upload, so that they aren't mixed up.
16. As a member, I want a recording that also shows the map or the chat to get its language from the frames with a known screen, so that other texts don't matter. Player names and chat messages are often in another language.

### Names that are cut off

17. As a member, I want goods that Products Info shows as "Schusswa…" or "Liście…" recognised, so that their prices count.
18. As a member, I want this to work however much of the name is visible, so that my screen size makes no difference.
19. As a member, I want the full name of the same good recognised on the market screen, so that both screens give the same good.
20. As a member, I want a small reading mistake in a cut-off name forgiven, as in a full one, so that "Atesii…" is still recognised as "Ateşli Silahlar".
21. As an alliance member, I want a cut-off name that fits several goods rejected and not guessed, so that no price is saved for the wrong good.
22. As an uploader, I want to see and correct such a reading, as with any other that wasn't recognised, so that the price isn't lost.

### Seeing the language

23. As an alliance member, I want a badge with the language in the list of uploads, so that I see at a glance how an upload was read.
24. As an alliance member, I want the same badge on the page of an upload, so that I understand the raw texts there.
25. As an alliance member, I want the language's English name in the badge, so that I don't have to know codes or flags.
26. As an alliance member, I want English uploads to have the badge too, so that I can tell English from "not known".
27. As an alliance member, I want no language badge while an upload is waiting, being processed or failed, so that the badge never shows a guess.
28. As an alliance member, I want my earlier uploads marked as English, so that the list is uniform.
29. As an alliance member using a screen reader, I want the badge to be text, so that it is read to me.

### Uploads where nothing was recognised

30. As a member who uploaded a picture of the map or the chat by mistake, I want to see "No known screen" in the list, so that I know why there are no readings.
31. As a member whose language isn't supported, I want the page of the upload to say that this may be the reason, so that I don't keep trying.
32. As an alliance member, I want this for earlier uploads too, so that I can find and delete them.

### Meat

33. As an alliance member, I want Meat with a stock shown with that stock, so that I don't avoid a market that has it.
34. As an alliance member, I want goods that are really sold out still recognised in every language, so that the fix doesn't cost anything.

### Running and developing

35. As the operator, I want the update to need nothing but the usual deploy command, and to be able to go back, so that it is as safe as the others.
36. As the operator, I want the worker to need no more memory and no additional OCR models, so that my server is still big enough.
37. As a developer, I want all translations in the shared rules file, so that the worker, the server and the web app have one source.
38. As a developer, I want a test to fail when a city or good has no translation in one of the languages, so that I don't forget any when the game adds one.
39. As a developer, I want to add another language with Latin letters mostly by adding its data, so that it doesn't need new code in the worker.
40. As a developer of an API client, I want the language of an upload in the contract, so that I can show it too.
41. As a developer, I want the command-line tool to print the language, so that I can check an image without the server.
42. As a developer, I want the fake backend to have uploads in several languages and one without a known screen, so that I can try the badges without the server.

## Implementation Decisions

### Terms

- **Language:** one of the eleven languages of the rules file, English included. It has a two-letter code and an English name.
- **Canonical name:** the English name of a city or good, as in the rules file today. Results, the database and the API only have canonical names.
- **Label:** a fixed text of the game that the worker looks for, such as "Purchase" or "Specialties".

### Rules file

- **A new top-level list `languages`.** Each entry has the code, the English name, the labels, and the city and good names by canonical name. The cities and goods that are there today don't change.
- **English is an entry as well,** with its labels but without names, because the canonical names are its names. The labels that are in the worker's code today move there.
- **The data is ready** in `languages.json` next to this spec, in this form. It was read from ten recordings and five screenshots. The nine names that the game cut off everywhere were confirmed by the user.
- **Labels:** the Products Info title, Purchase, Sell, Price, Weight, Specialties and Shareable goods. Profit is optional, because it is only known in English (see "Further Notes").
- **Checked when the file is loaded,** besides the schema: codes are unique, and every name belongs to a known city or good. Names are unique within a language, also when accents are ignored.
- **Completeness is checked as well:** every language other than English has every city and every good. A file that lacks one stops the worker and the server at startup, as other errors in it do today.
- **All copies change together,** as today: the schema and the file in the worker and in the server.
- **The order of the list** is the fixed order for ties. English is first.

### Deciding the language (worker)

- **Once per upload, as soon as it is clear.** The worker adds up the text of the frames with a known screen, one frame after the other. Once one language is clearly ahead, it is the language of the upload, and later frames don't change it.
- **Clearly ahead** means a lead of 3 over the second-best language, where a name or label that fits perfectly counts 1. The number was measured (see "Further Notes") and is checked again with the real scoring.
- **Each name and label counts once per upload,** however many frames show it. Otherwise the title of Products Info, which reads a little differently in every frame, would add up to a lead.
- **If no language gets that far,** the text of all frames counts at the end, and the language with the best total score wins. This is also how the language of a screenshot is decided.
- **What counts:** labels, city names and good names, each by how well it fits the language's texts, if it fits well enough to be accepted as a match.
- **A tie** at the end goes to English if it is among the tied ones, otherwise to the first in the fixed order. In a tie, the candidates fit the visible text equally well.
- **No known screen in any frame:** there is no language (null).
- **The screen alone doesn't decide it.** The titles of several languages are similar, and the market's buttons are the same in Spanish and Portuguese.
- **Recognising the screen** works with the labels of all languages. Both buttons of a market have to fit the same language. As today, one button in its place is enough when the other one can't be read.
- **The names are only matched once the language is known.** So reading the text and interpreting it become two steps. This also concerns the second OCR engine, because whether it is needed depends on whether the first one's text makes sense in the language.
- **Until the language is clear, the first 12 frames with a known screen are kept in memory,** in full size. As soon as it is, they are interpreted and dropped. Every later frame is read and interpreted in one go, so that only one is in memory then. This takes up to 79 MB for the example recordings from a phone (1004 × 2176), and 300 MB in 4K.
- **Frames without a known screen aren't kept and don't count towards the 12.** There is nothing to interpret in them, and a recording can start with many.
- **If the language isn't clear after 12 such frames,** the text of the following ones is kept, but not their images. They are then decoded once more, only up to the last one that is needed.
- **Merging** the frames of a recording doesn't change.

### OCR engines

- **The engines and their English models stay:** Tesseract (`tessdata_fast`) first, RapidOCR English as the fallback. Nothing is added to the downloads.
- **Other models were measured and rejected** (see "Further Notes").
- **The characters that a city name may have** are extended by the accented letters, the hyphen and the brackets that the names need ("Panama-Stadt", "Panama (miasto)").

### Matching names

- **Accents are ignored** on both sides of every comparison of names and labels. Letters that aren't accented forms technically, such as "ł" and "ı", are treated as their plain ones.
- **The threshold stays** at the rules file's value.
- **Names are compared only with those of the upload's language.** The result is the canonical name. The raw text stays as it was read.
- **A cut-off good name** is one that ends in "…", or in the full stops that the OCR makes of it.
  - The text before it is compared with the beginnings of the good names, with the same threshold.
  - It matches if at least three letters are visible and exactly one good fits. Otherwise the good isn't recognised, and the reading is rejected as it is today.
  - How much of a name is visible is never assumed, nor at which letter or word it is cut.
  - This applies to all languages, English included, and to both the market and Products Info.
  - City names aren't treated this way. None was cut off in the recordings.
- **The good is never inferred from its price or weight.** That rule stays.
- **Cells without a price** are recognised by the language's labels, also when these are spread over several lines or broken within a word.

### Sold out

- **It is still decided by colour and not by the text,** so the labels for "Sold out" aren't needed. They are all red and were all recognised.
- **Red in the good's picture must not count as the label.** How the two are told apart is open: the exact colour, the brightness, or the shape of the letters. The choice is made by measuring on all available images.
- **This comes first and on its own,** so that it can be installed before the languages.

### Result document, database and API

- **The result document has a new field `language`:** the code, or null. It is required. It applies to the whole upload and all its frames, so neither frames nor readings have one of their own.
- **The schema doesn't list the codes,** as it doesn't list the cities.
- **The observation stores it.** A migration adds the column and sets English for finished uploads in which a screen was recognised. All others have none.
- **The function that completes a job** stores the field. It also accepts documents without it, and then stores none. Which form is valid is decided by the schema that the running server writes, as today.
- **Going back to an earlier version stays possible,** because that doesn't undo migrations: the earlier server ignores the column, and the earlier worker's documents are still stored.
- **Server and worker are updated together,** as the deploy command does.
- **The API has `language`** in the summary of an observation, and so also in its details: nullable, and one of a closed list. The contract check compares that list with the rules file, as it does for cities and goods.
- **Editing an upload doesn't change its language.**
- The generated server code and the frontend's API types are regenerated.

### Web app

- **The language badge** has the English name from the rules file, in the neutral style. It is in the row of an upload in the lists, and among the badges on the page of an upload. It is shown when the upload has a language.
- **The badge "No known screen",** also neutral, is in the same place when the upload is done and the only screen seen is the unknown one. This follows from data that exists already, so it also works for earlier uploads.
- **The page of such an upload** says instead of "No readings were found in this file.": "No market or Products Info screen was recognised. The game's language may not be supported."
- **The web app itself stays in English.** But its bundle now has the translations, which a later translation of the web app could use.

### Fake backend

- Its seed has finished uploads in at least two languages other than English, and one without a known screen. The existing results are generated anew with the existing script.

### Documentation

- The worker's README (languages, deciding the language, cut-off names, sold out, how to add a language), the server's (the new field, going back), the frontend's (the badges), and the descriptions in the contract and the two schemas.

## Testing Decisions

- **Good tests check behaviour through a public seam:** what comes out of the worker for a file, what the server answers over HTTP, what a member sees in the app. They don't check how the language is scored or when the second engine is used, so that this can be changed freely.
- **No new seams.** The existing ones cover everything:

1. **The worker: a media file in, the result out.** Prior art: the tests of all tracked images against their ground truth, and the recording tests, which make short videos from still images.
   - **Two new tracked images per language,** as JPEGs: one of a market's Purchase tab and one of Products Info. Each has a hand-labelled ground truth with the language, cities, goods, prices, percentages, weights and stocks. The Products Info image shows a cut-off name if the language has one. No player names are visible in them: they are in the opened lists of a city and in the chat.
   - Read as the worker reads it, each of them gets the right language, and every city and good on it is right.
   - The existing English images and the real recording keep their results, and get English.
   - A video made from images of one language gets that language. So does one that has a frame without a known screen.
   - A frame that fits two languages gets the names of the language that the other frames decide, if it comes before the language is clear.
   - A recording whose language isn't clear within the first 12 frames gives the same readings as one in which it is.
   - An image without a known screen has no language.
   - Meat with a stock on the five new market screenshots has that stock. The sold-out goods on them are sold out.
   - The command-line tool prints the language.
2. **Names and lines of text in, fields out** (worker). Prior art: the tests of parsing, of the popup's cells and of validation.
   - Every name of every language is matched with and without its accents, in full.
   - Cut-off names of different lengths are matched, with one, two and three full stops and with "…", and with a wrong letter.
   - "Pea…" in English and "Car…" in Italian aren't matched, and neither are fewer than three letters.
   - A word is matched only in its own language: "Achat" is Agate in German and no good in French.
   - Cells with Specialties or Shareable goods give no reading in any language, on one or several lines.
3. **The rules file.** Prior art: the worker's and the server's tests of broken rules files, and the contract check.
   - A missing translation, an unknown name and a double code are refused by both, with a message that names them.
   - The contract check fails when the API's languages differ from the rules file's.
4. **The server over HTTP** (in-process, real Postgres). Prior art: the tests of the queue and of readings' places, where a worker is played by completing the job directly.
   - A completed document's language comes back in the list and in the details. So does null.
   - A document without the field is refused by the current schema, and stored under the earlier one.
   - Earlier uploads are English if a screen was recognised, and have no language otherwise, or when they aren't done.
5. **The whole web app against the fake backend.** Prior art: the tests of the upload lists and the upload detail.
   - The badge in the list and on the page, for English and for another language.
   - None while an upload is waiting, being processed or failed.
   - "No known screen" in the list and on the page, with the note, and not for an upload with a known screen but without readings.
6. **The Compose smoke test in CI** reads the language of its upload.

- **Once by hand, not in CI:** the ten full recordings and the five screenshots, on the user's computer, where they are. They are too large for the repository. Each gets the right language, and no reading has a wrong city or good. The result goes into the ticket.

## Out of Scope

- **Recordings with steady scrolling.** The worker only reads frames in which the picture stands still. While somebody scrolls without a pause, it reads nothing, in any language. The Spanish and the German recording are affected (see "Further Notes"). The user decided to leave this out.
- **Reading earlier uploads again.** Who wants one read in its language deletes it and uploads it again.
- **Languages with other letters,** such as Russian or Chinese. The OCR models can't read them.
- **Uploads that mix languages.**
- **Choosing or correcting the language by hand,** and filtering the lists by it.
- **Translating the web app.**
- **Cut-off city names.**

## Further Notes

- **The recordings, in the order of the languages:**

  | Recording | Language |
  | --- | --- |
  | `screen-20270101-113208.mp4` | Spanish |
  | `screen-20270101-113726.mp4` | German |
  | `screen-20270101-114121.mp4` | French |
  | `screen-20270101-114355.mp4` | Polish |
  | `screen-20270101-114749.mp4` | Portuguese |
  | `screen-20270101-115129.mp4` | Italian |
  | `screen-20270101-115312.mp4` | Turkish |
  | `screen-20270101-115429.mp4` | Romanian |
  | `screen-20270101-115538.mp4` | Dutch |
  | `screen-20270101-115649.mp4` | Indonesian |

  The last five end with a market's Purchase tab. For the first five, there are the screenshots `Screenshot_20270101-133602.png` (Spanish), `-133641` (German), `-133705` (French), `-133728` (Polish) and `-133746` (Portuguese). All of them are in the worker's examples folder, which Git ignores, so they exist only on the user's computer.
- **Why the English models stay.** Measured on 442 texts from all ten languages, with accents ignored, as the number of texts with a name that is matched: Tesseract English alone 434, with the model of the right language also 434. Together with the fallback: RapidOCR English 438, RapidOCR Latin 439.
- **Why not RapidOCR Latin.** On the tracked English test data, it is as fast but makes more mistakes as the fallback, mostly in the numbers of small recordings. On the 14 images: 129 of 132 percentages right instead of 132, 129 names instead of 131. In the real recording, 77 of 79 stocks instead of 79. One wrong stock was plausible (54326 instead of 51326), so no check would have found it.
- **How sure the language is.** In a simulation with texts from the recordings, without the Products Info title, no wrong language was ever chosen. One market card was always enough. With three names from Products Info, 9.5 % were ties, mostly Spanish with Portuguese and Dutch with German. With six names 0.7 %, and with twelve none.
- **How soon the language is clear.** Measured on 13 recordings, the ten new ones and three English ones, with what the worker's engines read in them and a first version of the scoring:
  - **All 13 got the right language,** from 1 to 6 frames with a known screen. At most 39 MB of frames were kept. The slow ones start with Products Info views that show hardly any names (Italian, Turkish and Romanian 6, Portuguese and Dutch 5, Spanish and French 4). One market view was usually enough.
  - **Started at any other of their frames instead,** which makes 428 recordings, all got the right language, and none needed more than 6 frames with a known screen.
  - **Frames without a known screen are left out of the 12.** Counted as well, one of the 428 would have needed 13, and twelve more than 10.
  - **Why a lead of 3:** even 0.5 gave no wrong language, so there is room for misread texts. From 4 on, a few of the recordings that start near their end never got a clear language.
  - **Not measured:** frames that are read while the list is scrolled (`.scratch/steady-scroll/`). They show less that is new, so more of them may be needed. That is why 12 are kept and not fewer, and it is measured there.
- **Names that are close to each other** within a language, so that a reading mistake could confuse them: Fisch and Fleisch in German, Pelle and Perle in Italian, Piele and Perle in Romanian.
- **Unusual spellings in the data are right.** The game itself shows "Ruanda" for Luanda in Spanish, "Darvin" for Darwin in Turkish, and Romanian without accents. Portuguese mixes Brazilian and European spellings.
- **The Meat bug.** A stock strip counts as sold out from 4 % red pixels. On all five new screenshots, that is exceeded by Meat with a stock of 6064. It very likely affects English uploads too, because the picture is the same. The tracked images don't show it, as no Meat card with a labelled stock on them is affected.
- **The Sell tab is untested in the new languages,** because there is no picture of it. Its button is known, but not the word for "Profit". The worker also recognises such a line by its form ("+12%"), so it should work. One screenshot of it per language would close the gap.
- **What the scrolling costs.** In the Spanish recording, 14 cities are in no frame that is read, 11 of them with prices. In the German one, Jamaica is missing, the city name of Santo Domingo is cut off, and most goods in the opened lists of St. George's, Calicut and Hangzhou are missing. The check by hand doesn't count these as errors.
- **The decisions were made in a grilling session.**
