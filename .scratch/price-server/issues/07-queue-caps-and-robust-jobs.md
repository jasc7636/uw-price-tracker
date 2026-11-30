# 07 — Queue caps, fairness and robust job handling

**What to build:** The queue protects the server from floods, treats alliances fairly, and never loses or endlessly retries a job.
- **Caps:** `QUEUE_MAX_PER_ALLIANCE` (default 30) and `QUEUE_MAX_TOTAL` (default 150) count observations that are `queued` or `processing`. A video counts as 1. Duplicates and rejected files don't count.
- **All-or-nothing 429**, checked twice:
  1. before reading the body: if the alliance or the server is already full, answer immediately;
  2. at commit, with the alliance row locked: if accepting all new files of the request would exceed a cap, answer 429 and delete the stored files.
- **Problem type `queue-full`.** The detail names the alliance's cap, or just "server busy" for the global cap, without revealing anything about other alliances.
- **`Retry-After`** = ⌈jobs ahead × 2 s ÷ `WORKER_COUNT`⌉, clamped to 30 s – 10 min.
- **Fairness:** `claim_job` serves alliances round-robin. The alliance whose oldest waiting job is the oldest goes first.
- **Leases:**
  - the worker never keeps a transaction open during OCR, and extends its lease while working;
  - an expired lease lets another worker take the job over;
  - `complete_job` and `fail_job` do nothing for a job that was taken over (attempt number check).
- **Attempts:** at most 3. When the third fails or its lease runs out, the observation becomes `failed` with an error message and the job is deleted.

See the spec (stories 22–23, 25, 34–35; Implementation Decisions → Upload rules (queue caps), Queue).

**Blocked by:** 05 — Tracer bullet: screenshot upload to price

**Status:** ready-for-agent

- [ ] An upload that would exceed either cap gets 429 `queue-full` with `Retry-After`, and nothing from that request is stored.
- [ ] An alliance or server already at its cap gets 429 before the body is uploaded.
- [ ] Two parallel uploads can't together exceed a cap.
- [ ] With one alliance holding 20 queued jobs and another one, the second alliance's job is claimed second, not twenty-first.
- [ ] A job whose worker died is taken over after its lease expires. The first worker's late completion is ignored.
- [ ] A job failing three times leaves the observation `failed` with an error and no job row.
- [ ] Seam 1 tests cover the caps, the 429 detail, `Retry-After`, fairness ordering, takeover and the attempt limit.
