# 03 — A large video is sent in chunks

**What to build:** A member uploads a screen recording of up to 200 MB. The app sends it in chunks of 50 MB, and it becomes one ordinary upload: one progress bar, one entry in the lists, merged readings, and it can be corrected and deleted. See the spec, sections "Chunked uploads: API contract" and "Chunked uploads: frontend".

**Blocked by:** 02 — Large selections are sent in batches

**Status:** ready-for-agent

**API**

- [ ] The API description has the operations to start a chunked upload, to send a chunk by its number, and to complete it. Members and admins may use them. The generated code of the server and the frontend is up to date.
- [ ] The start takes the file's name and size, and answers with the ID, the chunk size and the number of chunks. A file over the file limit gets `413`, and a full queue `429` with `Retry-After`, before anything is sent.
- [ ] The chunk size is a new setting, by default 50 MB. The server doesn't start when it is over the largest request.
- [ ] Chunks may come in any order, and again. A chunk that breaks off doesn't count. A wrong size is a `400`.
- [ ] Completing runs the same checks as an ordinary upload and gives the same answer, with one file in it. With chunks missing it is a `409` that names them. With a full queue it is a `429`, and the chunks are kept.
- [ ] The chunks are deleted once the upload is complete, refused or a duplicate.
- [ ] The observation, its media file and the edit rights are the same as for the same file sent whole. The upload time is the time of the start.
- [ ] Any token of the same alliance may go on with an upload. Tokens of other alliances get the same `404` as for an unknown ID. Edit tokens are refused.
- [ ] A restarted server goes on with an unfinished upload.
- [ ] The existing media cleanup spares the chunks of an unfinished upload, also when the first one is over an hour old.

**Web app**

- [ ] A file over 80 MB is sent in chunks, whatever its type. Smaller ones are sent as in ticket 02.
- [ ] It is one entry with one progress bar over all chunks, in the existing upload queue: one request at a time, going on while the member navigates, and asking before the tab is closed.
- [ ] A full queue at the start or at the end shows the existing message, and "Retry" works.
- [ ] The fake backend has the same operations. No test needs an 80 MB file.

**Notes**

- Interrupted chunks are ticket 05. Here a failed chunk may stop the queue like any failed request, and "Retry" may start the video again.
- Until ticket 04, abandoned chunks stay on the disk. 03 must not go live without 04.
