# 01 — Prices at an exact half of a percent are accepted

**What to build:** A price that the game shows with a percentage just beside an exact half counts in the market, whether it comes from a screenshot or a recording, and can be saved by hand. Porcelain at `812 (101%)` is the known case: its base price is 800, so it is exactly 101.5 %, which the check rounds to 102 % and rejects. Wrong readings are still rejected. See the spec, `.scratch/goods-in-every-frame/spec.md`, section "Price check".

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

**The check, in the worker and in the server**

- [ ] A percentage is accepted when the calculated one is at most 0.51 away from it, both limits included. It is calculated in whole numbers: `100 × |100 × price − percentage × base price| ≤ 51 × base price`.
- [ ] In the worker it applies to market cards and to the goods of Products Info.
- [ ] The same cases are tested in both, in the server by correcting a reading over HTTP: 812 of 800 is accepted with 101 and with 102, and refused with 100 and with 103. A price just beside a half is accepted with one percentage only.
- [ ] The existing worker test that only accepts halves rounded up is changed to the new rule.
- [ ] All labelled readings still pass.
- [ ] The mode in the rules file is still `rounded_pct`. Its description in the rules schema, with all its copies, states the new rule. There is no new setting.

**The suggested percentage**

- [ ] A new price typed in the web app brings along the percentage that the game seems to show: calculated with floating-point numbers, dividing by the base price first, then times 100, then rounded with halves up. For Porcelain, 812 brings 101 and 876 brings 110.
- [ ] It can still be changed by hand, and either percentage of an exact half can be saved.

**Test image and documentation**

- [ ] A frame of the recording with Porcelain at `812 (101%)` in Rio de Janeiro is a tracked test image with its ground truth, and all its goods are accepted. The recording is `worker/examples/01MB84WENM1Y0ZMY0RA8PJVCY5.mp4` on the development machine. It isn't tracked and is too large to be. The frame at 4.48 s shows 11 goods, none of them covered.
- [ ] The READMEs of the worker and the frontend describe the new rule and the suggestion.
