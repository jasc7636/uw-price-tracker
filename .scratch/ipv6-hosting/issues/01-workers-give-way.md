# 01 — Workers give way to the server

**What to build:** Routes, pages and uploads stay quick while the OCR workers are busy. When nothing else needs the CPU, the workers still use all of it, so the queue empties as fast as before. See the spec, `.scratch/ipv6-hosting/spec.md`, section "CPU priority".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] The workers have a low CPU weight in Compose. The other containers keep the default.
- [ ] It is a weight, not a limit: with an otherwise idle stack, the time per image is the same as before.
- [ ] With all workers busy on as many cores as there are workers, a route search with 10 sailings is clearly faster than without the weight. Measured once by hand in Docker, with the numbers written into this ticket.
- [ ] The README says why the workers have a low weight, next to the number of workers.
