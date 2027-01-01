# 07 — Polish, Turkish, Dutch and Indonesian uploads are read

**What to build:** A member who plays in one of these four languages gets their uploads read, with the language in the badge. With them, all ten languages are supported. See the spec, `.scratch/ocr-languages/spec.md`, "Matching names" and "How sure the language is".

**Blocked by:** 05 — German uploads are read

**Status:** ready-for-agent

- [ ] The four languages are in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [ ] Two new tracked JPEGs per language with hand-labelled ground truth: the Purchase tab and Products Info. For Polish the market comes from the screenshot, for the others from the end of the recordings. The Products Info images have a cut-off name, except for Indonesian, where none was seen.
- [ ] Player names in them are blacked out, and the user has looked at the images and their labels before they are committed.
- [ ] Each of the eight images gets the right language, and every city, good and number is right.
- [ ] Every name of these languages is matched with and without its accents. "ł" counts as "l", and "ı" as "i".
- [ ] "Atesii…" is matched as Ateşli Silahlar (Firearms) in Turkish.
- [ ] The Indonesian label "Berat:" with its colon is recognised as the weight.
- [ ] The long Polish label "Towary, które można udostępnić" on several lines gives no reading.
- [ ] All images that were tracked before keep their results and their language.
