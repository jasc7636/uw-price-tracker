# 02 — A reading has a list of places

**What to build:** The worker's result, the database, the API and the web app can all hold several places per reading, each with whether the reading's values were read there. Every reading still has exactly one place, so members see no difference. This prepares tickets 03 to 05. See the spec, `.scratch/goods-in-every-frame/spec.md`, sections "Terms" and "Result document, database and API".

**Blocked by:** None — can start immediately.

**Status:** done

**Result document and API**

- [x] `locations` replaces `location` in the result-document schema, with all its copies, and in the API contract. Each place has `frame_ms` (null for a screenshot), `bbox` and `matches`. Their descriptions say what a place and a matching place are.
- [x] A result document is refused when a reading has no place, or none that matches.
- [x] The worker gives every reading its one place, which matches.
- [x] In the API, a reading added by hand has an empty list. Correcting a reading doesn't change its places.
- [x] The generated server code and the frontend's API types are regenerated.

**Database**

- [x] A migration stores the list with the reading. Existing readings get a list with their one place, which matches, and those added by hand an empty one. A test shows it for readings from before the migration.
- [x] The existing columns for the frame and the box stay, and get the first matching place.
- [x] The function that completes a job also takes a document in the old form, and stores it with one matching place.
- [x] The server's README says why the old columns and the old form are still there: going back to an earlier version doesn't undo migrations.

**Everything that uses a reading's place**

- [x] The upload page, the source of a price and the pictures of frames look and behave as before.
- [x] The boxes of all places are converted to the pixels of the saved picture, not only the first.
- [x] `preview_url` is the picture of the earliest frame that a reading has a place in.
- [x] The fake backend's results are generated anew with the existing script, and the smoke test reads the new form.

**Note:** server and worker have to be updated together, as the deploy command does.

**Assumed to be done:** the tickets 01 to 04 in `.scratch/recording-frames/`, which change the same code. They aren't listed as blockers, because that work finishes first.

## Comments

- Until ticket 04, a reading's one place counts as matching also when its stock comes from another frame. The worker's README says so.
- The result-document schema uses the keyword `contains` to require a matching place. The database's own schema check didn't know it, so the migration adds it there.
- The old form is only accepted while the schema of an earlier server is stored, so after going back. With this server's schema it is refused, as documents of other versions were before.
