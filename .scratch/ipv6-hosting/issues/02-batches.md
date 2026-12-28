# 02 — Large selections are sent in batches

**What to build:** A member can add any number of screenshots at once. The app sends them in requests that stay well under the new limit of 100 MB, without the member noticing. See the spec, section "Batches". MB means 1,000,000 bytes.

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] The default of the largest request is 100 MB instead of 500 MB. A larger one gets `413`, as before. The largest file stays at 200 MB.
- [ ] Files that are added together and are at most 80 MB in total are sent as before, at most 20 per request.
- [ ] Above 80 MB in total, they are grouped in their order into batches of at most 50 MB and 20 files. A file over 50 MB gets a request of its own.
- [ ] Batches are sent one after another. A batch refused with `413` is still halved.
- [ ] Each upload can be corrected and deleted afterwards, whichever batch it was in.
- [ ] The fake backend has the new limit. Tests in the web app cover the boundaries at 50 MB, 80 MB and 20 files, without files of that size.
- [ ] The API description, the settings example and the READMEs have the new limit.

Until ticket 03, a file between 100 and 200 MB is refused as too large. That is why 02 must not go live without 03.
