# 05 — An interrupted video continues

**What to build:** A member on mobile data loses the connection while sending a video. The app goes on by itself after a short interruption. After a longer one, "Retry" goes on with the missing chunk, so what was already sent isn't sent again. See the spec, sections "Chunked uploads: frontend" and "API contract".

**Blocked by:** 04 — Unfinished uploads are limited and expire

**Status:** ready-for-agent

- [ ] A chunk that fails because of the connection or a `5xx` answer is retried three times, with growing pauses. The same goes for completing. An answer that isn't from the server itself, such as an error page of a proxy, is handled like any `5xx`.
- [ ] After that, the queue stops with the existing message and "Retry". The file stays selected.
- [ ] "Retry" goes on with the first chunk that wasn't confirmed. The progress bar doesn't go back to zero.
- [ ] When the upload has expired in the meantime, it starts again from the first chunk without asking.
- [ ] Completing can be repeated until the upload expires, in case the answer got lost. It gives the same observation, still editable, with a new edit token. The first edit token stops working.
- [ ] No repetition creates a second observation or a second job.
- [ ] After a reload of the page, a video starts from the beginning.
- [ ] Tests in the web app cover: a failure that a retry solves, one that needs "Retry", an expired upload, and a lost answer to completing.
