# 01 — Meat with a stock isn't taken for sold out

**What to build:** A member uploads a market in which Meat is in stock, and sees that stock instead of 0. Today the red picture of the meat can be taken for the red "Sold out" label. Goods that are really sold out are still recognised. See the spec, `.scratch/ocr-languages/spec.md`, "Sold out" and "The Meat bug".

**Blocked by:** None — can start immediately

**Status:** done

- [x] How the label is told apart from the picture (exact colour, brightness or shape of the letters) is chosen by measuring on all tracked images, the five market screenshots and the market frames at the end of the last five recordings. The ticket gets the measured margins on both sides.
- [x] On the five screenshots, Meat with its stock of 6064 isn't sold out, and the last card is. They can't be tests yet, because the worker doesn't recognise their screens. They are checked with a script here, and become tests in 05 to 07.
- [x] A test runs an English market image, into which the Meat icon of one of the screenshots was put, through the worker. Meat has its stock. The test fails without the fix.
- [x] Sold-out goods in all ten new languages are still recognised as such (checked with the same script).
- [x] All tracked images and the real recording keep their results.
- [x] The worker's README describes the new rule.
- [x] It is a commit of its own, so that it can be installed before the other tickets.

## Comments

- **The rule:** the label is told apart by its place, which wasn't among the ideas above. Label and stock are right-aligned on a dark band that is equally wide behind every text and fades in from the left. Only the right 30 % of the strip counts now, where the band leaves at most about a third of the picture's brightness, and of that the rows from 40 to 90 % of the height. There, 4 % red pixels mean sold out.
- **Measured margins,** as the share of red pixels in that area (threshold 4 %). The images are the tracked ones, chosen frames of the real recording, the five screenshots and the end of the last five recordings. The smaller ones are the same images, shrunk in three ways and saved as JPEG. Every label was checked by eye.

  | Images | Sold out, at least | In stock, at most |
  | --- | --- | --- |
  | As they are | 25.3 % | 0.0 % |
  | 592 px wide, JPEG quality 75 / 40 / 20 | 15.6 / 12.0 / 12.4 % | 0.0 % |
  | 486 px wide, JPEG quality 75 / 40 / 20 | 14.4 / 10.0 / 7.5 % | 0.0 % |

  The old rule, on the strips as they are, had at least 8.9 % and at most 4.2 %, which was Meat.
- **Why not all rows:** the review found a frame of the real recording in which a purchase notice touches a card's top. The card is found 8 px too high there, and the pink peanut above the band was taken for the label. A test covers it. In every third frame of three English recordings without sold-out goods, none of 19,678 strips is taken for sold out now. The stock of that Peanuts card is still misread on that frame, as before. The frame isn't among those the worker reads.
- **The limit:** a strip found too low by 3 % of the icon's side or more could miss a label in small, compressed images. No such strip was seen.
- **The shade of red was rejected.** From a saturation of 180, the strips as they are have at least 7.9 % and at most 0.3 %. But in the small ones, the label drops to 0.1 % and less.
- **Found on the way:** the old rule missed sold-out goods in small, compressed images, and read a stock or nothing there instead. The new one recognises them, and a test covers it. No real small recording with a sold-out good was available.
- **Of the 979 strips collected at first, only Meat on the five screenshots changed.** Its stock is read as 6064 on all of them, and only the last card is sold out.
- The tests of the job loop need a database and were skipped on the development machine. CI runs them.
