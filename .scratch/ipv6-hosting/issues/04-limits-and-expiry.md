# 04 — Unfinished uploads are limited and expire

**What to build:** Abandoned videos can't fill the disk or block an alliance for long. A member who gives up a video frees its place at once. See the spec, section "Chunked uploads: limits and cleanup".

**Blocked by:** 03 — A large video is sent in chunks

**Status:** ready-for-agent

- [ ] At most 5 unfinished uploads per alliance and 20 on the server. More get `429` with `Retry-After` at the start. Parallel starts can't together exceed the limits.
- [ ] The detail names the alliance's own limit. For the server's it only says that the server is busy, without anything about other alliances.
- [ ] An unfinished upload expires 30 minutes after its last whole chunk, or after its start when there is none. From then on it answers `404` and doesn't count towards the limits, even if its files are still there.
- [ ] The two limits and the time are settings, described in the settings example and the server README.
- [ ] The media cleanup deletes the files of expired uploads, and still spares those of active ones.
- [ ] A new operation discards an unfinished upload with its chunks. "Discard" in the web app calls it. If the call fails, nothing is shown, because the upload expires.
- [ ] Deleting an alliance deletes its unfinished uploads. Replacing its links doesn't, and the upload goes on with the new link.
- [ ] Unfinished uploads don't count towards the queue caps.
- [ ] The fake backend has the same limits and expiry.
