# 07 — The app runs behind the web hosting

**What to build:** Members open the public domain, over IPv4 or IPv6. The web hosting forwards everything to the VPS over HTTPS. The VPS refuses everyone who didn't come that way, and still knows each client's own address. Without the new settings, the stack runs directly as before. See the spec, sections "Path of a request", "Shared secret" and "Web hosting", and what was checked on the real web hosting in "Further Notes".

**Blocked by:** 03 — A large video is sent in chunks (one is sent through Apache in the test)

**Status:** ready-for-agent

**VPS**

- [ ] A new optional setting has the VPS's own host name. When set, Caddy serves it with its own certificate. Links still have the public domain.
- [ ] A new optional setting has the shared secret. When set, Caddy answers every request without the right one with `403`, including the health check. Certificate checks still work.
- [ ] With the right secret, the client's address comes from the header that the web hosting sets for it. The limit on new alliances then counts each client separately.
- [ ] Without a secret, Caddy uses the sender's own address and ignores that header and `X-Forwarded-For`.
- [ ] The secret isn't passed on to the server and is in neither of Caddy's logs. The full log has the client's address.

**Web hosting**

- [ ] The repository has a template of the `.htaccess` with placeholders. A filled-in one can't be committed by accident.
- [ ] Apache does everything itself, without PHP. The template redirects HTTP to HTTPS, sets both headers (replacing what a client sent), and forwards everything over HTTPS.
- [ ] The paths of certificate checks aren't forwarded.
- [ ] Addresses with a query, with encoded characters, and with a colon in the path arrive unchanged.

**Test and instructions**

- [ ] A new run of the smoke test in CI has an Apache container in front, which uses the template. Through it work: the web app, an ordinary upload, a video in several chunks (with a lowered chunk size), and playing a video from the middle.
- [ ] That run also checks: `403` without the secret and with a wrong one, two clients counted separately, faked headers without effect, links with the public domain, and no secret in any log.
- [ ] The README describes how to set up the web hosting, including its certificate and short log retention, and how to switch to direct access by changing only DNS and `.env`.
- [ ] The README names the known limitation: the web hosting doesn't check the VPS's certificate.
- [ ] No real host name, address or provider is in the repository.
