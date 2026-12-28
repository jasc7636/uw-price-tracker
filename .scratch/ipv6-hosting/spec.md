# Spec: Running on an IPv6-only VPS behind a web hosting

Status: ready-for-agent

## Problem Statement

The operator wants to run the app on a cheap VPS that has only an IPv6 address. Four things stand in the way:

- **Members without IPv6 can't reach it.** The operator's domain already points to a shared web hosting that has IPv4 and IPv6 and can forward requests to an IPv6-only host. The app isn't made for that: behind the web hosting, every request seems to come from the same client, and anyone can bypass the web hosting.
- **The containers have no IPv6.** Caddy couldn't get a certificate, the collector couldn't reach Grafana Cloud, and clients that connect over IPv6 all seem to have the same address.
- **The app can't be built there.** The repository and the OCR models are on hosts without IPv6.
- **Large uploads are fragile.** One request may be up to 500 MB. A screen recording that breaks off at 95 % on mobile data starts again from zero, and a shared web hosting in between may have limits of its own on the size or the duration of a request.

The VPS also has few and slow CPU cores. Busy OCR workers would slow down the route search, which stops adding sailings after one second, so members would get shorter routes than they asked for.

## Solution

Members keep using one address, over IPv4 or IPv6. The web hosting forwards everything to the VPS over HTTPS, and the VPS only takes requests that come from there. The same stack also runs without the web hosting, directly over IPv4 and IPv6, by changing only DNS and `.env`.

Uploads are sent in smaller requests:

- Many files are sent in batches.
- A large screen recording is sent in chunks. When the connection breaks, only the current chunk is sent again, not the whole video. The member sees one upload with one progress bar, as today.

The operator updates the VPS with one command from their own computer. It installs images that CI has built and tested. OCR workers give way whenever the server needs the CPU.

## User Stories

### Uploading

1. As an alliance member, I want to add many screenshots at once, so that I don't have to think about size limits.
2. As an alliance member, I want my files to be split into batches by themselves, so that a large selection isn't refused.
3. As an alliance member, I want to upload a screen recording of up to 200 MB, so that long recordings still work.
4. As an alliance member on mobile data, I want only the interrupted part of a video to be sent again, so that I don't use up my data volume.
5. As an alliance member, I want short interruptions to be retried without my doing anything, so that I can leave the phone alone.
6. As an alliance member, I want to be told when sending has stopped for good, and to go on with "Retry", so that nothing is lost.
7. As an alliance member, I want "Retry" to go on with the part that is missing, so that what was already sent counts.
8. As an alliance member, I want one progress bar for a video, however it is sent, so that I know how far it is.
9. As an alliance member, I want a video sent in chunks to become one upload, so that its readings are merged as before.
10. As an alliance member, I want to correct and delete an upload that was sent in chunks, so that it makes no difference to me how it was sent.
11. As an alliance member, I want to be told that a video was already uploaded, also when it was sent in chunks.
12. As an alliance member, I want a file over the size limit to be refused before it is sent, so that I don't wait for nothing.
13. As an alliance member, I want a full queue to be reported before my video is sent, so that I don't use data for nothing.
14. As an alliance member, I want my video to be kept on the server for a while when the queue fills up while I'm sending, so that only the last step is repeated.
15. As an alliance member, I want an upload that waited too long to start again by itself when I click "Retry", so that I don't have to pick the file again.
16. As an alliance member, I want "Discard" to give up an unfinished video everywhere, so that it doesn't block others in my alliance.
17. As an alliance member, I want to be asked before I close the page while files are being sent, as today.
18. As an alliance member, I want an update of the server to not end my upload, so that I only notice a short pause.
19. As an alliance member, I want a recording without its own time to count for the moment I started sending it, so that a price reset during a slow upload doesn't put it into the wrong cycle.

### Reaching the app

20. As a member without IPv6, I want to open the app, so that my provider doesn't decide whether I can take part.
21. As a member with IPv6, I want to use the same address as everyone else, so that links work for all of us.
22. As a member, I want my connection to be encrypted on the whole way, so that nobody can read my access link.
23. As a member, I want `http://` addresses to lead to `https://`.
24. As a member, I want links to always have the public domain, never the name of the VPS.
25. As someone starting an alliance, I want the limit on new alliances to count only my own, so that strangers don't use it up for me.

### Protecting the VPS

26. As the operator, I want the VPS to refuse requests that didn't come through the web hosting, so that nobody can bypass it.
27. As the operator, I want a client to be unable to fake its address, so that the limit on new alliances can't be avoided.
28. As the operator, I want other customers of the same web hosting to be unable to pass as my web hosting, although they may share its address.
29. As the operator, I want the shared secret to be in no log, repository or image.
30. As the operator, I want certificates on both hosts to renew by themselves.
31. As the operator, I want unfinished uploads to be limited in number and time, so that they can't fill the disk.
32. As the operator, I want to change these limits in `.env`.
33. As the operator, I want Caddy's full log to still tell me which client a request came from, so that I can look into abuse.

### Running without the web hosting

34. As the operator, I want to switch to direct access by changing only DNS and `.env`, so that I'm not tied to the web hosting.
35. As the operator, I want direct access to work over IPv4 and IPv6 at the same time, with each client's own address.
36. As a developer, I want the local stack to work as before, without a secret or a second host name.

### Updating and capacity

37. As the operator, I want to update the VPS with one command, so that updates aren't work.
38. As the operator, I want to install only images that passed all tests.
39. As the operator, I want to go back to an earlier version by naming it.
40. As the operator, I want updates to never change my `.env`, database or uploaded files.
41. As the operator, I want to know at the end of an update whether the app is up.
42. As the operator, I want the VPS to need no login for the image registry, so that no token can leak from it.
43. As a developer, I want to still build and start everything locally with one command.
44. As an alliance member, I want routes to be found quickly while screenshots are being read, so that I get as many sailings as I asked for.
45. As the operator, I want the workers to use all of the CPU when nothing else needs it, so that the queue empties quickly.
46. As the operator, I want instructions for setting up the web hosting and the VPS, so that I can do it again on another host.

## Implementation Decisions

MB means 1,000,000 bytes here, as in the existing settings.

### Path of a request

- **With the web hosting:** client → web hosting (Apache, HTTPS with its own certificate for the public domain) → Caddy on the VPS (HTTPS over IPv6, with its own certificate for the VPS's own name) → server.
- **Direct:** client → Caddy (certificate for the public domain) → server, as today.
- The public domain stays `DOMAIN`. It's what links point to in both cases.
- A new optional setting holds the VPS's own host name. When it's set, Caddy serves that name instead of `DOMAIN`. When it's empty, Caddy serves `DOMAIN`.

### Shared secret

- A new optional setting holds a secret that the web hosting adds to every request as a header. In a second header of its own, it sends the client's address.
- **With a secret set,** Caddy answers every request without the right secret with `403`, including the health check. Let's Encrypt's certificate checks still work. Only with the right secret does Caddy take the client's address from that second header. It never uses `X-Forwarded-For` for this, because it isn't known whether the web hosting sets it.
- **Without a secret,** Caddy takes requests from anyone and uses the sender's own address, ignoring both headers and `X-Forwarded-For`. This is the local and direct setup.
- Caddy hands the server one client address, as it does now. How the server finds the client for the limit on new alliances doesn't change.
- Caddy removes both headers before it passes a request on, and the secret is kept out of both of its logs. The full log still has the client's address.

### Web hosting

- The repository gets a template of the `.htaccess`, with placeholders for the VPS's name and the secret. The filled-in file is never committed.
- Apache does everything itself, without PHP or any other script. It redirects HTTP to HTTPS, sets the secret and the client's address (replacing what a client sent in these headers), and forwards everything to the VPS, always over HTTPS.
- It doesn't forward the paths of certificate checks, so that the web hosting's own certificate can renew.

### Docker networks

- The network that Caddy publishes its ports on, and the one the collector reaches Grafana Cloud over, get IPv6. Clients then keep their IPv6 address, and Caddy and the collector can reach the internet from an IPv6-only host.
- The internal networks stay as they are.

### Batches

- The largest request goes down from 500 MB to 100 MB, as the new default of the existing setting. The largest file stays at 200 MB.
- When the files that are added together are at most 80 MB, they are sent as today, at most 20 per request.
- When they are more, they are put into batches in their order, each at most 50 MB and 20 files. A file of 50 to 80 MB gets a request of its own.
- A file over 80 MB is sent in chunks. The frontend goes by the size only. It doesn't check that the file is a video, because browsers don't always know the type.
- Requests are still sent one after another. A batch refused with `413` is still halved, in case the web hosting has a lower limit.

### Chunked uploads: API contract

Members and admins may use all four operations. An unfinished upload belongs to an alliance, and any of the alliance's tokens may go on with it. Tokens of other alliances get the same `404` as for an unknown ID.

1. **Start:** the file's name and size. The answer has the upload's ID, the chunk size and the number of chunks. It is refused:
   - with `413` when the file is over the file limit
   - with `429` `queue-full` and `Retry-After` when the queue is full, or when the alliance or the server has too many unfinished uploads. The detail says which of the alliance's limits it is. For the server's limits it only says that the server is busy, as today.
2. **Send a chunk** by its number, as the plain request body.
   - Each chunk has exactly the chunk size, only the last may be smaller. Any other size is a `400`.
   - Chunks may come in any order, and again. A chunk counts only once it has arrived whole.
3. **Complete:** runs the same checks as an ordinary upload (type, dimensions, length, duplicates, queue caps) and gives the same answer, with one file in it.
   - With chunks missing it is a `409` that names them.
   - When the queue is full it is a `429`, and the chunks are kept.
   - When the file is refused or a duplicate, the chunks are deleted. The server doesn't remember this answer: if it got lost, the file is sent again.
   - It can be repeated until the upload expires, in case the answer got lost. It then gives the same observation, still editable, with a new edit token that replaces the first one. Only hashes of edit tokens are stored, so the first one can't be shown again.
4. **Discard:** deletes an unfinished upload and its chunks. When the file was already accepted, it deletes the observation, until the upload expires. A client that lost the answer to completing doesn't know that there is one.

- The server sets the chunk size, by default 50 MB, as a new setting. It must not be over the largest request.
- The upload time of the observation is the time of the start, like today, where it is the time the request began.
- The video becomes one observation with one job. The worker, the merging of frames and the result document don't change.

### Chunked uploads: limits and cleanup

- **At most 5 unfinished uploads per alliance and 20 on the server,** as new settings. Parallel starts can't together exceed them. With files of 200 MB, that's at most about 4 GB, plus one more copy of a video while it is put together.
- **An unfinished upload expires 30 minutes after its last chunk,** or after its start when there is none, as a new setting. From then on it answers `404` and doesn't count towards the limits, even if its files haven't been deleted yet.
- Unfinished uploads don't count towards the queue caps.
- The list of unfinished uploads is in Postgres and the chunks are in the media folder, so both outlast a restart of the server.
- The existing media cleanup deletes the files of expired uploads. It must not delete the chunks of one that is still going on. It deletes temporary files after an hour, and the first chunk of a slow upload can be older than that.
- Deleting an alliance deletes its unfinished uploads. Replacing its links doesn't: the upload goes on with the new link.

### Chunked uploads: frontend

- They are part of the existing upload queue and keep its rules: one request at a time, going on while the member navigates, and asking before the tab is closed.
- A video sent in chunks is one entry with one progress bar over all of its chunks.
- A chunk that fails because of the connection or a `5xx` answer is retried three times, with growing pauses. After that the queue stops, with the existing message and "Retry". The same goes for completing.
- "Retry" goes on with the first chunk that wasn't confirmed. If the upload has expired (`404`), it starts again from the first chunk without asking.
- "Discard" also discards it on the server. If that fails, it expires.
- After a reload of the page, a video starts from the beginning.
- The fake backend gets the same four operations and limits.

### Images and updates

- CI uploads two public images to Docker Hub, one for the server (with the web app) and one for the worker. It does so only for `main`, only after all other jobs have passed, and with the same images that the Compose smoke test ran. The tag is the commit.
- The registry's token is a secret in GitHub. Pull requests never get it. No `.env` may be in an image, and CI checks that.
- Compose names both images, with their tag as a setting, and still knows how to build them. Building and starting locally works as before.
- A deploy script, in Python like the other scripts and using the SSH setting that already exists, runs on the operator's computer. It:
  1. checks that the images of the wanted version exist (by default the latest commit of `main` on GitHub)
  2. copies the Compose file and the deployment files to the VPS over SSH
  3. downloads the images there and restarts what has changed, without building
  4. waits for the health check at the public domain, and says whether the app is up
- It never copies or changes the settings and secrets in `.env`, and stops with a message when the VPS has none. The installed version is kept on the VPS, so that later Compose commands there use the same one.
- Naming an earlier version goes back to it. Database migrations aren't undone.

### CPU priority

- The workers get a low CPU weight in Compose, the other containers keep the default. It's a weight and not a limit: with idle CPU, the workers use all of it.

### Documentation

- The README gets a section on setting up the VPS and the web hosting, and on switching to direct access.
- The API description, the settings example, the server README and the READMEs that mention the old request limit are updated.

## Testing Decisions

- **Good tests check behaviour through the public seam only:** what a client of the API, a member in the app, or a request to the running stack sees. They don't look into tables, chunk files or the upload queue's state.
- **No new seams.** The three existing ones cover everything:

1. **The server over HTTP** (in-process, real Postgres, controllable clock). Prior art: the tests of upload rules, queue caps, the media cleanup, edit tokens, and the limit on new alliances.
   - A video sent in chunks gives the same observation, media file and edit rights as one sent whole.
   - Chunks out of order, repeated, of the wrong size, broken off, or with an unknown number.
   - Completing with missing chunks, with a full queue and then with room, twice, and with a file that is refused or a duplicate.
   - Limits per alliance and server, also with parallel starts, and expiry with the clock.
   - The cleanup deletes expired uploads and spares active ones, also when their first chunk is over an hour old.
   - A restarted server goes on with an unfinished upload.
   - Other alliances' tokens, edit tokens, and replaced links. Deleting the alliance.
   - The new request limit.
2. **The whole web app against the fake backend.** Prior art: the upload tests. File sizes are faked or the limits lowered, so that tests don't need 80 MB files.
   - How files are grouped at the boundaries of 50 and 80 MB and 20 files.
   - One entry and one progress bar for a video in chunks.
   - A failed chunk is retried by itself, then held, then goes on at the right chunk.
   - An expired upload starts again, a full queue at the start and at the end, and Discard.
3. **The Compose smoke test in CI.** Prior art: its run with observability, which adds a stand-in for Grafana Cloud. A new run adds an Apache container as a stand-in for the web hosting, using the real `.htaccess` template.
   - The app, an ordinary upload and a video in chunks work through Apache. For this run, the chunk size is lowered, so that a small video has several.
   - Direct requests without the secret, or with a wrong one, get `403`.
   - Two clients behind Apache are counted separately by the limit on new alliances, and faked address headers change nothing.
   - The secret is in none of the logs, and the full log has the client's address.
   - Links have the public domain.
   - In the runs without Apache: Caddy can also be reached over IPv6, and a client keeps its IPv6 address.

- **Checked by hand,** because CI has no IPv6 to the outside and no real web hosting:
  - certificates and Grafana Cloud from an IPv6-only host
  - the deploy script, including going back to an earlier version
  - a 100 MB request and a 200 MB video through the real web hosting, also over a slow connection
  - the time per image and per route on the VPS, with all workers busy

## Out of Scope

- **Cloudflare,** as a proxy or a tunnel. It needs the domain's DNS to be there.
- **Continuing an upload after the page was reloaded or closed.**
- **Cutting videos** into shorter ones, or making them smaller, in the browser.
- **Hiding the member token in media addresses.** Images and videos are still loaded with the token in the address, which the web hosting may log. The operator accepted this, and keeps the web hosting's logs only briefly.
- **Automatic deployment from CI.** GitHub's runners can't reach an IPv6-only host.
- **Backups, and deleting old uploads** to free disk space.
- **Making the route search or the OCR faster.**

## Further Notes

- **Checked on the real web hosting,** with small test files:
  - It forwards to `http` and `https` targets, and to hosts that have only IPv6.
  - The `.htaccess` can set request headers, also from the client's address (`RequestHeader set … "expr=%{REMOTE_ADDR}"`). Both IPv4 and IPv6 addresses arrive in full. Values that a client sends in these headers are replaced.
  - It removes `X-Forwarded-For` from requests that it receives. Whether it adds one when it forwards wasn't visible.
- **Known limitation: the web hosting doesn't check the VPS's certificate.** It accepted a self-signed one. The connection is encrypted, but someone who can redirect the traffic between the two hosts could pass as the VPS and read tokens and the secret. This isn't expected to be changeable in an `.htaccess`. A valid certificate on the VPS doesn't prevent it. Running directly, without the web hosting, does.
- **Not known yet:** whether the web hosting limits the size or duration of a request. This is checked once the VPS runs. The operator expects its rules to allow the forwarding. If either becomes a problem, the stack can run directly on a host that also has IPv4.
- **Why the workers get a low priority:** in a rough measurement on the development machine, limited to 2 cores with 2 busy workers, a search for 10 sailings took about 1.2 s with equal priority, 0.4 s with low priority and 0.2 s without workers. The VPS is expected to be 2 to 2.5 times slower.
- **Planned size:** 4 shared cores, 12 GB of memory, 3 workers.
- The repository is public, so the names and addresses of the real hosts belong only in `.env` and in the filled-in `.htaccess`.
