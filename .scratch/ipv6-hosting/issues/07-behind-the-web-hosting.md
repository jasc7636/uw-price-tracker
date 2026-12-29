# 07 — The app runs behind the web hosting

**What to build:** Members open the public domain, over IPv4 or IPv6. The web hosting forwards everything to the VPS over HTTPS. The VPS refuses everyone who didn't come that way, and still knows each client's own address. Without the new settings, the stack runs directly as before. See the spec, sections "Path of a request", "Shared secret" and "Web hosting", and what was checked on the real web hosting in "Further Notes".

**Blocked by:** 03 — A large video is sent in chunks (one is sent through Apache in the test)

**Status:** done

**VPS**

- [x] A new optional setting has the VPS's own host name. When set, Caddy serves it with its own certificate. Links still have the public domain.
- [x] A new optional setting has the shared secret. When set, Caddy answers every request without the right one with `403`, including the health check. Certificate checks still work.
- [x] With the right secret, the client's address comes from the header that the web hosting sets for it. The limit on new alliances then counts each client separately.
- [x] Without a secret, Caddy uses the sender's own address and ignores that header and `X-Forwarded-For`.
- [x] The secret isn't passed on to the server and is in neither of Caddy's logs. The full log has the client's address.

**Web hosting**

- [x] The repository has a template of the `.htaccess` with placeholders. A filled-in one can't be committed by accident.
- [x] Apache does everything itself, without PHP. The template redirects HTTP to HTTPS, sets both headers (replacing what a client sent), and forwards everything over HTTPS.
- [x] The paths of certificate checks aren't forwarded.
- [x] Addresses with a query, with encoded characters, and with a colon in the path arrive unchanged.

**Test and instructions**

- [x] A new run of the smoke test in CI has an Apache container in front, which uses the template. Through it work: the web app, an ordinary upload, a video in several chunks (with a lowered chunk size), and playing a video from the middle.
- [x] That run also checks: `403` without the secret and with a wrong one, two clients counted separately, faked headers without effect, links with the public domain, and no secret in any log.
- [x] The README describes how to set up the web hosting, including its certificate and short log retention, and how to switch to direct access by changing only DNS and `.env`.
- [x] The README names the known limitation: the web hosting doesn't check the VPS's certificate.
- [x] No real host name, address or provider is in the repository.

## Comments

The settings are `VPS_DOMAIN` and `WEB_HOSTING_SECRET`, the headers `X-Web-Hosting-Secret` and `X-Web-Hosting-Client`. The template is `deploy/web-hosting/htaccess.template`. The new run of the smoke test uses `--web-hosting` and `compose.web-hosting.yaml`.

**Decided on the way:**

- **Caddy also refuses requests with the right secret but without a client's address.** A client can have Apache remove any header by naming it in `Connection`, which was tried out. Without this, it would lose its own address and be counted with others.
- **With a secret, Caddy also answers `403` over HTTP and to other host names,** instead of redirecting or sending an empty page.
- **Caddy doesn't start with a secret that is shorter than 32 characters or has other characters than letters and digits.**
- **The client is in the new field `client_ip` of the full log's access lines.** `request.client_ip` is gone, because it would be the web hosting.
- **The template takes the path from the request line** and leaves the query to Apache. Apache 2.4.70 answers `403` when a rule puts a query together from what the client sent.
- **Whatever the template doesn't forward or redirect gets `403`.** The review found that a request line with the whole address (`GET http://host/.htaccess`) passed the first version, and an Apache that doesn't protect `.ht*` files itself then showed the file with the secret. The smoke test now checks this.
- **The template removes Caddy's offer of HTTP/3** (`Alt-Svc`), which would lead browsers to a port of the web hosting that may not have it.
- **The pre-commit hook refuses a filled-in template,** besides `.htaccess` being ignored.

**Tried out on 2026-12-29:**

- The smoke test directly and behind Apache, on throwaway Linux hosts (Docker in Docker 29.10.1), with clients of their own addresses. CI has not run yet with this change.
- With eight things broken on purpose, one at a time, it failed each time: four in the template and four in the `Caddyfile`. The variant with observability passed too, before the last changes from the review.
- The template with Apache 2.4.41, 2.4.57 and 2.4.70, and with a client over HTTP/2.
- Certificates with a secret set, over both kinds of checks, from Pebble, the test server of Let's Encrypt.
- What reaches the server, with an echo server in its place: neither header, and only the right address.

**Known:** Apache answers `404` to an encoded slash (`%2F`) in a path. That can't be changed in an `.htaccess`, and the app has no such paths.
