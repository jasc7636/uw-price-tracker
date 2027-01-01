# 02 — Deleting an upload deletes its pictures

**What to build:** When a recording is deleted, its pictures go with it. Pictures that are left over, for example because the recording was deleted while a worker was saving them, are removed by the regular cleanup. See the spec, `.scratch/recording-frames/spec.md`, section "Server".

**Blocked by:** 01 — The worker saves pictures of a recording's frames, and the API serves them

**Status:** ready-for-agent

- [ ] Deleting an observation removes all of its pictures, and those of no other observation. Afterwards their addresses answer `404`.
- [ ] Like the media file, they are removed after the commit, and what can't be removed is left to the cleanup.
- [ ] Deleting the alliance removes its pictures too. A test shows it.
- [ ] The cleanup removes pictures over an hour old whose observation doesn't exist.
- [ ] The cleanup spares recent pictures, pictures of existing observations, also when no reading points to them any more, and files that aren't the store's.
- [ ] The metric of the stored uploads' size still counts only the uploaded files.
- [ ] The server README describes both, in the parts about deleting and about the media cleanup.
