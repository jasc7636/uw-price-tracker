# 01 — Workers give way to the server

**What to build:** Routes, pages and uploads stay quick while the OCR workers are busy. When nothing else needs the CPU, the workers still use all of it, so the queue empties as fast as before. See the spec, `.scratch/ipv6-hosting/spec.md`, section "CPU priority".

**Blocked by:** None — can start immediately

**Status:** done

- [x] The workers have a low CPU weight in Compose. The other containers keep the default.
- [x] It is a weight, not a limit: with an otherwise idle stack, the time per image is the same as before.
- [x] With all workers busy on as many cores as there are workers, a route search with 10 sailings is clearly faster than without the weight. Measured once by hand in Docker, with the numbers written into this ticket.
- [x] The README says why the workers have a low weight, next to the number of workers.

## Comments

`cpu_shares: 10` on the workers in `compose.yaml`. The other containers don't set it and so keep Docker's default. Current Docker turns the 10 into a cgroup weight of 4, against 100 for the others.

**Measured on 2026-12-28** on the development machine, in a stack of its own: 3 workers, and all containers together on 3 physical cores (`cpuset` 0, 2, 4, one thread of each). There were prices for every good in every city, and 8 goods with stock per city. The search was `GET /routes?capacity=10000&legs=10`. While it was measured, a queue of screenshots kept all workers busy. The two settings took turns, two runs each.

| Route search, 10 sailings | Median | Slowest | Searches |
| --- | --- | --- | --- |
| no uploads waiting | 0.14 s | 0.17 s | 12 |
| workers busy, without the weight | 0.40 s, 0.38 s | 0.69 s, 0.63 s | 24 per run |
| workers busy, with the weight | 0.24 s, 0.24 s | 0.38 s, 0.30 s | 24 per run |

| Only the workers have work, 90 screenshots per run | Average per image | Median |
| --- | --- | --- |
| without the weight | 0.86 s, 0.88 s | 0.52 s, 0.55 s |
| with the weight | 0.85 s, 0.87 s | 0.53 s, 0.53 s |

- **The search doesn't get as fast as without workers.** For comparison, the server got a fourth core to itself, with Postgres still on the workers' three cores and without the weight. The search then took 0.17 s without uploads and 0.30 s with busy workers (one run each). So busy workers slow it down even when it doesn't share a core with them. A lower weight would probably not help much.
- **The gain is the same when two of the three CPUs are threads of one physical core** (CPUs 0 to 2, two runs each): 0.38 s and 0.36 s without the weight, 0.21 s and 0.24 s with it, 0.14 s without uploads. The cores of the VPS may be such threads. Ticket 10 measures it there.
- All searches reached 10 sailings, also without the weight. On the slower VPS, the weight is meant to keep it that way.
