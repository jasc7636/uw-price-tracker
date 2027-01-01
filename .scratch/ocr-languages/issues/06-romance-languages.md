# 06 — Spanish, French, Portuguese, Italian and Romanian uploads are read

**What to build:** A member who plays in one of these five languages gets their uploads read, with the language in the badge. They share many words, so this is where telling languages apart is hardest. See the spec, `.scratch/ocr-languages/spec.md`, "Deciding the language (worker)" and "How sure the language is".

**Blocked by:** 05 — German uploads are read

**Status:** ready-for-agent

- [ ] The five languages are in the rules file, with the data from `.scratch/ocr-languages/languages.json`, and in the API's list.
- [ ] Two new tracked JPEGs per language with hand-labelled ground truth: the Purchase tab and Products Info. For Spanish, French and Portuguese the market comes from the screenshots, for Italian and Romanian from the end of the recordings. Each Products Info image has a cut-off name.
- [ ] Player names in them are blacked out, and the user has looked at the images and their labels before they are committed.
- [ ] Each of the ten images gets the right language, and every city, good and number is right.
- [ ] Every name of these languages is matched with and without its accents.
- [ ] "Car…" (Carne or Carta) isn't matched in Italian. "Achat" is no good in French.
- [ ] Spanish "Especialidad / es" on two lines gives no reading.
- [ ] A tie between Spanish and Portuguese goes to the first in the order of the rules file. In a recording, another frame that fits only one of them decides.
- [ ] The fake backend has an upload in one of these languages.
- [ ] All images that were tracked before keep their results and their language.
