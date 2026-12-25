# 02 — Log limits and Caddy's two logs

**What to build:** Log files on the host can no longer fill the disk, and members' IP addresses are kept for at most 14 days. Caddy's normal output has no personal data. Its full log goes to a file of its own that only the operator reads. This works with or without observability. See the spec, `.scratch/observability/spec.md`, section "Logs".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] Every service keeps at most 5 log files of 10 MB each. The limit is set once and shared by all services.
- [ ] Caddy's output has no IP addresses, ports or headers, neither in access log lines nor in error log lines that record a request. Tokens stay removed as today.
- [ ] Caddy's full log, without tokens, goes to a file in a volume of its own. It covers access and error log lines.
- [ ] **No entry in the full log gets older than 14 days:**
  - the file is rotated every day at midnight UTC, even without requests, and when it reaches 10 MB
  - rotated files are compressed, at most 13 are kept, and an age limit covers days on which Caddy didn't run
- [ ] It is tried out with the pinned Caddy version that one site can write both logs, and that a rotation deletes old files. The result is in this ticket's comments.
- [ ] The Compose smoke test in CI checks that:
  - every container has the log limit
  - Caddy's output holds neither the client's IP address nor a distinctive browser name the test sends
  - the log file holds both, but no token
- [ ] The README says how to read the full log, how long it is kept, and that existing containers have to be recreated once for the limit.
