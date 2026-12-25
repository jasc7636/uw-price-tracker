# 02 — Log limits and Caddy's two logs

**What to build:** Log files on the host can no longer fill the disk, and members' IP addresses are kept for at most 14 days. Caddy's normal output has no personal data. Its full log goes to a file of its own that only the operator reads. This works with or without observability. See the spec, `.scratch/observability/spec.md`, section "Logs".

**Blocked by:** None — can start immediately

**Status:** done

- [x] Every service keeps at most 5 log files of 10 MB each. The limit is set once and shared by all services.
- [x] Caddy's output has no IP addresses, ports or headers, neither in access log lines nor in error log lines that record a request. Tokens stay removed as today.
- [x] Caddy's full log, without tokens, goes to a file in a volume of its own. It covers access and error log lines.
- [x] **No entry in the full log gets older than 14 days:**
  - the file is rotated every day at midnight UTC, even without requests, and when it reaches 10 MB
  - rotated files are compressed, at most 13 are kept, and an age limit covers days on which Caddy didn't run
- [x] It is tried out with the pinned Caddy version that one site can write both logs, and that a rotation deletes old files. The result is in this ticket's comments.
- [x] The Compose smoke test in CI checks that:
  - every container has the log limit
  - Caddy's output holds neither the client's IP address nor a distinctive browser name the test sends
  - the log file holds both, but no token
- [x] The README says how to read the full log, how long it is kept, and that existing containers have to be recreated once for the limit.

## Comments

**Tried out with Caddy 2.11.9** on 2026-12-25, in containers of their own.

**One site can write both logs.** Two global logs without an `include` both get everything, and a plain `log` in the site is enough.

**Rotation works, also without requests.** Tried with a rotation at every minute instead of midnight, and 15 planted files that were 1 to 15 days old:

- Files over the age limit were deleted at the start, and those over the count at the next rotation. 13 were left, all compressed.
- The rotation starts with the first line written to the file. Caddy's own start messages are in the full log, so that is right away.

**What had to be different from the plain setup:**

- **The age limit is 12 days, not 13.** A file is up to a day older than its name says, and the limit is checked only at a rotation or start. With 13 days, a file rotated at midnight can miss the limit by milliseconds and stay a day longer.
- **A file left behind by a stopped Caddy** was rotated under the current time, so entries from 5 days ago would have stayed for up to 13 more days. `deploy/start-caddy.sh` now rotates it under the time of its last entry.
- **Error texts named the client's address and port.** This happened when a client's connection broke during an upload (about a quarter of 200 tries, in `msg`) or a download (in `error`). Caddy can't filter `msg`, so the error text is now the field `error` of the access log line, and addresses in it are replaced. Failed requests therefore have one line instead of two, without Caddy's error ID and the place in its code.
- **A panic in Caddy would name the client in `msg`,** according to its source. Those lines (`http.stdlib`) are only in the full log.
- **Tokens were still in the full log,** in the `Referer` header and in the `Location` header of the redirect from HTTP. Both are filtered.

**Limits:**

- While Caddy is stopped, nothing is deleted. That happens at its next start.
- If the whole machine sleeps over midnight, as a laptop does, the file is rotated only after it wakes up. Its entries can then stay longer by the time it slept. This doesn't concern a VPS.

**For ticket 06:** the error text is in `error`, not in `msg`. `"level":"error"` marks requests that failed with a 5xx, as before.

**The smoke test** has a new option `--logs`, because the log checks need Docker on the stack's host. It was also run against five deliberately broken Caddyfiles, and it failed for each of them.
