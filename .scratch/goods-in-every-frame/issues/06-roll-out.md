# 06 — Roll out and check with the real recording

**What to build:** In production, the recording that started this shows all of its goods, and Porcelain counts. The operator does this, because it changes production. An agent can prepare it. See the spec, `.scratch/goods-in-every-frame/spec.md`, "Out of Scope" and "Further Notes".

**Blocked by:** 01 — Prices at an exact half of a percent are accepted; 05 — Goods whose values come from another frame get a dashed outline

**Status:** ready-for-human

**Install**

- [ ] CI has passed for the commit and uploaded both images.
- [ ] There is a backup of the database from before the update, because it has a migration.
- [ ] It is installed with the deploy command, which updates server and worker together.
- [ ] An upload from before the update still opens, with one outline per reading.
- [ ] The recording is deleted, and then uploaded again. In this order: otherwise the server takes it for a duplicate and doesn't read it. Corrections made to it are lost.

**Check with the recording**

- [ ] It has 30 readings, 15 in Rio de Janeiro and 15 in Luanda, and none is rejected.
- [ ] Porcelain in Rio de Janeiro has the price 812, 101 % and a stock of 312.
- [ ] About 5 frames are shown, and every recognised good on them has an outline.
- [ ] Leather in Rio de Janeiro has a stock of 713. On a frame that shows 850 its outline is dashed, and "Read at …" leads to the frame with 713.
- [ ] Solid and dashed outlines can be told apart on a phone.

**If it has to be undone:** the deploy command can go back to the version before. The migration stays, and the earlier version can work with it. Recordings that were read by the new version then show each reading on one frame only.
