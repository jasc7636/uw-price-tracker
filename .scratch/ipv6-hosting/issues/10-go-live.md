# 10 — Go live

**What to build:** Members use the app at the public domain, running on the IPv6-only VPS behind the web hosting. What CI can't test is tested for real. The operator does this. An agent can prepare and check. See the spec, "Checked by hand" in "Testing Decisions".

**Blocked by:** 01 to 09

**Status:** ready-for-human

**Set up**

- [x] The VPS is rented for one month at first, and set up as the README describes. It has its own passwords, a shared secret, and 3 workers.
- [x] Its own host name has only an `AAAA` record. Caddy has a certificate for it.
- [x] The filled-in `.htaccess` is on the web hosting, and the test files are gone. The log retention there is set to 7 days.

**Check**

- [x] The smoke test passes against the public domain, with a video.
- [ ] The app opens over IPv4 only and over IPv6 only, for example with and without Wi-Fi on a phone.
- [x] The VPS answers `403` when it is opened directly.
- [x] The full log shows the real addresses of clients.
- [ ] A request of almost 100 MB and a video of almost 200 MB get through the web hosting, also over a slow connection. If chunks fail, the chunk size is lowered in `.env`.
- [ ] A video goes on after the connection was off for a moment.
- [ ] With all workers busy, the time per image and the time of a route search with 10 sailings are measured and written into this ticket. If routes are cut short, there are fewer workers.
- [ ] An update and going back to the version before work.
- [ ] A reminder is set to check, before the web hosting's certificate runs out, that it was renewed.

**If the web hosting or the VPS doesn't work out:** switch to direct access on a host that also has IPv4, as the README describes.

Grafana Cloud for production is a ticket of its own: `.scratch/observability/issues/14-go-live.md`.

## Comments

**Checked on the VPS on 2026-12-28 and 29, before the stack runs there:**

- It has Debian, Docker 29.10.2 and Docker Compose 5.8.1.
- Its IPv6 route is a fixed one and not from router advertisements, so `accept_ra` needs no change. The route is still there with Docker running.
- Docker downloads images from Docker Hub.
- A container in a network with IPv6 reaches Let's Encrypt (`200`) and Grafana Cloud's OTLP endpoint (`404`, without credentials), both over IPv6.

**Still open:** everything incoming (ports 80 and 443, the `AAAA` record, the certificate), and whether real data arrives in Grafana Cloud.

**The first installation, 2026-12-30:** `640c7be` runs on the VPS with 3 workers and with observability, installed with `deploy/deploy.py`. Checked from the operator's computer:

- The smoke test with a generated recording of 2.4 MB, through the web hosting. The screenshot took 950 ms and the recording 2053 ms, with nothing else to do.
- `/healthz` answers over IPv4 only and over IPv6 only. The app hasn't been opened in a browser that way yet.
- The VPS answers `403` directly, also with a wrong secret. The ports 5432, 2375 and 4318 can't be reached from outside.
- The full log has the client's own address over IPv4 and over IPv6, and the web hosting's as `remote_ip`. The shared secret is in no log.
- Both certificates are from Let's Encrypt. The web hosting's runs until 2027-03-28, the VPS's until 2027-03-29.
- The collector reports no errors in sending. Whether the data arrives in Grafana wasn't checked.
