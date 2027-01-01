# 05 — Goods whose values come from another frame get a dashed outline

**What to build:** On every frame that is shown, a member sees each recognised good outlined. A dashed outline means that the good's values were read on another frame, because they changed, or because the card was covered, cut off or misread here. Tapping it shows the right values and where they were read. Misreadings of a good that was read correctly elsewhere no longer ask for a review. See the spec, `.scratch/goods-in-every-frame/spec.md`, sections "Merging a recording's frames (worker)" and "Upload page, recordings".

**Blocked by:** 04 — A recording shows few frames, and a good on each that shows its values

**Status:** ready-for-agent

**Worker**

- [ ] A reading also has a place, which doesn't match, on every kept frame where its city and good were recognised but its final values weren't all read. There is a test for each case: a changed stock, a changed price, a covered stock, a card that is cut off, and a card that was misread or rejected there.
- [ ] There is at most one place per reading and frame.
- [ ] These places don't cause a frame to be kept, with one exception: if no frame has all final values of a reading, a frame with its final stock is kept as well.
- [ ] A rejected reading is dropped when the recording has an accepted reading of the same city and good.
- [ ] It is kept when the good was read correctly only in another city, or when its city or good wasn't recognised. Exact repeats are dropped as before.
- [ ] The real recording still has the values of its ground truth.

**The page**

- [ ] Places that don't match have a dashed outline, the others a solid one: unselected, selected, and while another reading is selected, also at full size. The same goes for the source of a price.
- [ ] The number on a frame is that of all its outlines.
- [ ] Tapping a dashed outline selects the reading and leaves the picture where it is. The label has the reading's values and "Read at …", a button that opens the first matching place.
- [ ] Selecting a card whose reading has only a dashed outline on the frame shown goes to its first matching place.
- [ ] On a card, the times of dashed places look weaker than the others, and open their frame too.
- [ ] The names of outlines and times tell assistive technology that the values are from another frame. "Read at …" works with the keyboard.
- [ ] The fake backend's recording has a good with a solid and a dashed place.
- [ ] The READMEs of the worker and the frontend are updated.
