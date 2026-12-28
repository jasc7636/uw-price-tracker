# 10 — Go live

**What to build:** Members use the app at the public domain, running on the IPv6-only VPS behind the web hosting. What CI can't test is tested for real. The operator does this. An agent can prepare and check. See the spec, "Checked by hand" in "Testing Decisions".

**Blocked by:** 01 to 09

**Status:** ready-for-human

**Set up**

- [ ] The VPS is rented for one month at first, and set up as the README describes. It has its own passwords, a shared secret, and 3 workers.
- [ ] Its own host name has only an `AAAA` record. Caddy has a certificate for it.
- [ ] The filled-in `.htaccess` is on the web hosting, and the test files are gone. The log retention there is set to 7 days.

**Check**

- [ ] The smoke test passes against the public domain, with a video.
- [ ] The app opens over IPv4 only and over IPv6 only, for example with and without Wi-Fi on a phone.
- [ ] The VPS answers `403` when it is opened directly.
- [ ] The full log shows the real addresses of clients.
- [ ] A request of almost 100 MB and a video of almost 200 MB get through the web hosting, also over a slow connection. If chunks fail, the chunk size is lowered in `.env`.
- [ ] A video goes on after the connection was off for a moment.
- [ ] With all workers busy, the time per image and the time of a route search with 10 sailings are measured and written into this ticket. If routes are cut short, there are fewer workers.
- [ ] An update and going back to the version before work.
- [ ] A reminder is set to check, before the web hosting's certificate runs out, that it was renewed.

**If the web hosting or the VPS doesn't work out:** switch to direct access on a host that also has IPv4, as the README describes.

Grafana Cloud for production is a ticket of its own: `.scratch/observability/issues/14-go-live.md`.
