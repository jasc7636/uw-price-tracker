# 04 — A recording shows few frames, and a good on each that shows its values

**What to build:** A member who opens a recording finds only the frames that add something, and a good is outlined on every one of them where its final values can be read. In the recording that started this, 5 frames instead of 12 should be left. See the spec, `.scratch/goods-in-every-frame/spec.md`, sections "Terms", "Merging a recording's frames (worker)" and "Pictures of frames".

Goods that are visible on a kept frame but don't match have no outline yet. They follow in ticket 05.

**Blocked by:** 02 — A reading has a list of places; 03 — A recording's readings are grouped by city

**Status:** ready-for-agent

**Where a reading matches**

- [ ] The price, percentage, stock, confidences, raw texts and warnings of a reading are chosen as before.
- [ ] A frame matches when the card is fully readable there and the price, percentage and stock read are the final ones. A covered or unreadable stock doesn't match a final stock that is known. When the final stock isn't known, price and percentage are enough.
- [ ] A good that is cut off in all its frames matches where its values are the final ones.
- [ ] If no frame has all final values, those with the final price and percentage match.
- [ ] `screen` and `partial` of a reading are those of its first matching place.

**Which frames are kept**

- [ ] Every reading has a matching place on a kept frame, and no kept frame is unnecessary: each has a reading that matches on no other.
- [ ] Frames are chosen step by step, always the one that adds the most readings, and the earlier one on a tie.
- [ ] A rejected reading counts as a reading. It has one place, in the frame where it was first seen, and that frame is kept.
- [ ] A reading's places are all kept frames where it matches, in the order of the recording.
- [ ] Two overlapping views of a scrolled list keep two frames, and the goods in both have two places. Of frames that show the same, only the first is kept.
- [ ] When a good's stock or price changes during the recording, the frame with the final values is kept.
- [ ] There is a picture for exactly the kept frames.
- [ ] The real recording still has the values of its ground truth for all 83 readings.

**The page and the price source**

- [ ] A good is outlined and counted on each frame it has a place on, and its card has the times of all of them.
- [ ] The picture stays when a reading is selected that matches on the frame shown.
- [ ] "Where this price comes from" opens the first matching place, and names its time.
- [ ] The fake backend has a recording with goods on two frames.
- [ ] The READMEs of the worker and the frontend are updated.
