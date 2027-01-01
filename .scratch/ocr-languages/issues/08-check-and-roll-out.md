# 08 — Check all recordings

**What to build:** The complete recordings are read once, before the languages come into production. An agent can do that on the user's computer, where the recordings are. The installation is part of `.scratch/steady-scroll/issues/05-check-and-roll-out.md`, because the languages, "Needs review" and the reading while scrolling are rolled out together. See the spec, `.scratch/ocr-languages/spec.md`, "Testing Decisions" and "Further Notes".

**Blocked by:** 06 — Spanish, French, Portuguese, Italian and Romanian uploads are read; 07 — Polish, Turkish, Dutch and Indonesian uploads are read

**Status:** done

- [x] The ten recordings and the five screenshots are read by the worker as it runs in production. Each gets the right language.
- [x] No accepted reading has a wrong city or good.
- [x] This ticket gets a table with the language, the accepted and the rejected readings, and the time per file.
- [x] Goods that are missing because of steady scrolling (Spanish and German) are listed but don't count as errors.

## Comments

Checked on 2027-01-01 with the code of commit `d14eb89`.

- **How it was read:** in the worker's Docker image, built from that commit, with the engines and settings of `compose.yaml` and as the same user. One process read all files one after the other, with the function that the job loop calls for each file. The queue and the database weren't part of it. The changes for `.scratch/steady-scroll/issues/01-opened-cards-and-missed-cells.md` weren't committed yet, and aren't part of it either.
- **The result:** each file gets the right language. **None of the 349 accepted readings has a wrong city or good,** and no price, percentage or stock is wrong either. Each was compared by eye with the picture of its place. Where several files show the same good on the same screen, they all agree.

  | File | Language | Frames read | Accepted | Rejected | Time |
  | --- | --- | --- | --- | --- | --- |
  | `screen-20270101-113208.mp4` | Spanish | 11 | 0 | 2 | 8.3 s |
  | `screen-20270101-113726.mp4` | German | 13 | 27 | 5 | 9.7 s |
  | `screen-20270101-114121.mp4` | French | 14 | 21 | 6 | 8.6 s |
  | `screen-20270101-114355.mp4` | Polish | 16 | 35 | 11 | 9.5 s |
  | `screen-20270101-114749.mp4` | Portuguese | 15 | 25 | 6 | 9.5 s |
  | `screen-20270101-115129.mp4` | Italian | 18 | 38 | 7 | 10.9 s |
  | `screen-20270101-115312.mp4` | Turkish | 17 | 37 | 8 | 11.1 s |
  | `screen-20270101-115429.mp4` | Romanian | 16 | 37 | 7 | 9.3 s |
  | `screen-20270101-115538.mp4` | Dutch | 18 | 37 | 7 | 9.3 s |
  | `screen-20270101-115649.mp4` | Indonesian | 18 | 37 | 7 | 9.1 s |
  | `Screenshot_20270101-133602.png` | Spanish | | 11 | 0 | 0.4 s |
  | `Screenshot_20270101-133641.png` | German | | 11 | 0 | 0.3 s |
  | `Screenshot_20270101-133705.png` | French | | 11 | 0 | 0.3 s |
  | `Screenshot_20270101-133728.png` | Polish | | 11 | 0 | 0.7 s |
  | `Screenshot_20270101-133746.png` | Portuguese | | 11 | 0 | 0.6 s |

- **Time and memory:** the times are from the second of two runs, in which nothing else was running on the development machine (16 threads). In the first, other work ran at the same time, and a recording took up to 34 s. The readings were the same in both. The process needed at most 396 MB over all files.
- **All 66 rejected readings** are rejected because no city was recognised. They are from Products Info, and the causes are known from tickets 05 to 07: opened cards, cards that are cut off, and Nantes.
- **French gives more in the image than on Windows:** 21 accepted readings instead of the 13 of ticket 06. With the same code and the same library versions, `tessdata_fast` reads the title at 11.5 s on Linux, but not on Windows. This brings back Marseille, Jamaica, Santo Domingo and Rio de Janeiro. All other files that tickets 06 and 07 list have the same numbers as there. So what is measured about titles for `.scratch/steady-scroll/issues/02-titles-are-recognised.md` has to be checked in the image too.

**Goods that are missing in the Spanish and the German recording.** Each shows 47 goods with a price completely. In Alexandria, Pearls and Medicine are cut off by the edge of the list inside the card in both, so they aren't among them.

| City | Spanish: missing | German: missing |
| --- | --- | --- |
| **Because of steady scrolling** | **23** | **13** |
| St. George's | | Alcohol, Carpets, Porcelain, Peanuts, Diamonds |
| Calicut | | Pearls, Diamonds |
| Hangzhou | Pearls, Peanuts | Pearls, Peanuts |
| Marseille | Fish, Peanuts | |
| Jamaica | Fish, Tobacco | Fish, Tobacco |
| Santo Domingo | Fish, Meat | Fish, Meat |
| Rio de Janeiro | Tin, Tea Leaves | |
| Luanda | Gold, Firearms | |
| Lisbon | Firearms, Agate | |
| Seville | Firearms | |
| Nantes | Paper, Firearms | |
| Basrah | Tin, Agate | |
| Kolkata | Tin, Diamonds | |
| Edo | Agate, Carpets | |
| **For other reasons** | **24** | **7** |
| Alexandria | all 10: the title isn't read at 0.24 s | Paper: its icon isn't found |
| St. George's | all 8: only opened cards on the screen | Medicine: only opened cards on the screen |
| Calicut | all 4: only opened cards on the screen | |
| Hangzhou | Meat, Medicine: only opened cards on the screen | |
| Marseille | | Peanuts: its icon isn't found |
| Nantes | | Paper: its icon isn't found. Firearms: the city's name isn't found because of that |
| Edo | | Agate, Carpets: the title isn't read at 21.49 s |

- **"Because of steady scrolling"** means that no frame that the worker reads shows the good's name and price in full, together with its city. Where only the bottom of the icon is hidden, as for Hangzhou in the Spanish frame at 6.2 s, the good counts under the other reasons. The Spanish recording has no such frame from 6.2 to 18.2 s, and the German one from 3.2 to 16.2 s.
- **The other reasons** have tickets: `.scratch/steady-scroll/issues/01-opened-cards-and-missed-cells.md` for icons, names and opened cards, and 02 for titles.
