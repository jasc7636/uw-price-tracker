# 02 — Titles are recognised reliably

**What to build:** No frame or screenshot is lost any more because its title was not read. That concerns the title of Products Info, and the name of the city in the market. See the spec, `.scratch/steady-scroll/spec.md`, "Titles".

**Blocked by:** `.scratch/ocr-languages/issues/08-check-and-roll-out.md` (the language work is finished and checked)

**Status:** ready-for-agent

- [ ] When the first engine reads no known title in the bar of Products Info, the second one reads it.
- [ ] The title bar is found in every scroll position, also with dark content directly below it.
- [ ] When the city of a market is not recognised from the letters that were found, the second engine reads a wider strip at the usual height of the title.
- [ ] The five market frames of the real recording whose title is not recognised today (Basrah at 31.5, 33.5, 54.5 and 55.7 s, Calicut at 100 s) get their city. The others keep theirs.
- [ ] Screens that are neither a market nor Products Info are still not recognised. The time that they take is measured before and after and noted in this ticket. It hardly grows.
- [ ] Alexandria in the first three seconds of the Spanish recording is recognised as Products Info.
- [ ] Each kind has a test with an image that fails without the fix.
- [ ] New images have a hand-labelled ground truth and no visible player names. The user has looked at them before they are committed.
- [ ] All other tracked images, and the 83 goods of the real recording, keep their results.
- [ ] The worker's README describes the second try.
