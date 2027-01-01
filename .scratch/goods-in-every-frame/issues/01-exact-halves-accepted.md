# 01 — Prices at an exact half of a percent are accepted

**What to build:** A price that the game shows with a percentage just beside an exact half counts in the market, whether it comes from a screenshot or a recording, and can be saved by hand. Porcelain at `812 (101%)` is the known case: its base price is 800, so it is exactly 101.5 %, which the check rounds to 102 % and rejects. Wrong readings are still rejected. See the spec, `.scratch/goods-in-every-frame/spec.md`, section "Price check".

**Blocked by:** None — can start immediately.

**Status:** done

**The check, in the worker and in the server**

- [x] A percentage is accepted when the calculated one is at most 0.51 away from it, both limits included. It is calculated in whole numbers: `100 × |100 × price − percentage × base price| ≤ 51 × base price`.
- [x] In the worker it applies to market cards and to the goods of Products Info.
- [x] The same cases are tested in both, in the server by correcting a reading over HTTP: 812 of 800 is accepted with 101 and with 102, and refused with 100 and with 103. A price just beside a half is accepted with one percentage only.
- [x] The existing worker test that only accepts halves rounded up is changed to the new rule.
- [x] All labelled readings still pass.
- [x] The mode in the rules file is still `rounded_pct`. Its description in the rules schema, with all its copies, states the new rule. There is no new setting.

**The suggested percentage**

- [x] A new price typed in the web app brings along the percentage that the game seems to show: calculated with floating-point numbers, dividing by the base price first, then times 100, then rounded with halves up. For Porcelain, 812 brings 101 and 876 brings 110.
- [x] It can still be changed by hand, and either percentage of an exact half can be saved.

**Test image and documentation**

- [x] A frame of the recording with Porcelain at `812 (101%)` in Rio de Janeiro is a tracked test image with its ground truth, and all its goods are accepted. The recording is `worker/examples/01MB84WENM1Y0ZMY0RA8PJVCY5.mp4` on the development machine. It isn't tracked and is too large to be. The frame at 16.75 s shows 12 goods, none of them covered.
- [x] The READMEs of the worker and the frontend describe the new rule and the suggestion.

## Comments

- The test image was going to be the frame at 4.48 s. But there the worker reads the stock of Carpets as 925 instead of 525, with a confidence of 0.82, so RapidOCR doesn't read it again. The prices are right. The recording's other four frames with Carpets are read correctly, also the one that is used now. Nothing was changed about it: a misread stock can't be recognised by the rules.
- The fake backend has a check of its own, which was changed too.
