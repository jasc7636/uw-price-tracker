# 06 — Roll out and check with the real recording

**What to build:** In production, the recording that started this shows all of its goods, and Porcelain counts. The operator does this, because it changes production. An agent can prepare it. See the spec, `.scratch/goods-in-every-frame/spec.md`, "Out of Scope" and "Further Notes".

**Blocked by:** 01 — Prices at an exact half of a percent are accepted; 05 — Goods whose values come from another frame get a dashed outline

**Status:** done

**Install**

- [x] CI has passed for the commit and uploaded both images.
- [x] There is a backup of the database from before the update, because it has a migration.
- [x] It is installed with the deploy command, which updates server and worker together.
- [x] An upload from before the update still opens, with one outline per reading.
- [x] The recording is deleted, and then uploaded again. In this order: otherwise the server takes it for a duplicate and doesn't read it. Corrections made to it are lost.

**Check with the recording**

- [x] It has 30 readings, 15 in Rio de Janeiro and 15 in Luanda, and none is rejected.
- [x] Porcelain in Rio de Janeiro has the price 812, 101 % and a stock of 312.
- [x] About 5 frames are shown, and every recognised good on them has an outline.
- [x] Leather in Rio de Janeiro has a stock of 713. On a frame that shows 850 its outline is dashed, and "Read at …" leads to the frame with 713.
- [x] Solid and dashed outlines can be told apart on a phone.

**If it has to be undone:** the deploy command can go back to the version before. The migration stays, and the earlier version can work with it. Recordings that were read by the new version then show each reading on one frame only.

## Comments

- Installed on 2027-01-01 as `c42d2b2`, together with `.scratch/recording-frames/`. The version before was `640c7be`.
- The recording wasn't in production any more, so nothing had to be deleted before it was uploaded.
- Before the update, the same recording was read with this version on the development machine, with the engines of production: 30 readings, none rejected, on 5 frames (2.2 s, 4.5 s, 20.7 s, 36.5 s and 46.7 s). The operator then checked it in production.
- To undo only this spec, go back to `6e05daa`: it has the pictures of frames, and their boxes stay in the right place.
