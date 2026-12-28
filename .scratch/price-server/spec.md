# Spec: Price server, OCR worker and deployment

Status: ready-for-agent

## Problem Statement

My alliance trades goods between the 40 port cities of Uncharted Waters. Prices reset several times a day, at the same moment for everyone. Within a price cycle each city has one price per good. Today every member reads prices off their own screen, and nobody sees what the others saw. The best routes stay unknown, and prices are copied by hand into spreadsheets that are out of date before they're finished.

I already have two pieces:

- an API contract describing a shared price service for alliances;
- a Python OCR prototype that reads market screenshots (Purchase tab, Sell tab, Products Info popup) into structured readings.

What's missing is the system in between. Nothing accepts uploads from members, runs OCR on them in the background, stores the results, works out one price per (city, good) from many readings, and serves prices, coverage and routes back. It has to run on one small, cheap VPS without extra paid services. Members record their screens on phones, so screen recordings (videos) must work as well as screenshots. OCR makes mistakes, so members need to see where a value came from and correct it.

## Solution

A small self-hosted system on one VPS, started with one Docker Compose file:

- **A Go API server** implements the API contract. It accepts uploads, checks them from their file headers, stores the files in a folder on the host and queues one job per file. It serves the price, observation, coverage and route endpoints, and later the web app.
- **Postgres** stores alliances, tokens, observations and readings, and is also the job queue.
- **One or more Python OCR workers** take jobs from the queue. They read the image, or the stable frames of a video, with `tessdata_fast` and fall back to RapidOCR for individual patches it can't read reliably. They merge the results into readings and commit them in the same transaction that completes the job.
- **Caddy** provides HTTPS with automatic certificates.

Prices are never stored. They are calculated whenever they are read, from the readings of the current price cycle. Manual edits beat OCR for the price, while stock always comes from the newest reading. Every price carries pointers to the readings it came from. Game data (cities, goods, weights, base prices, plausibility limits) lives in one shared rules file that both the server and the worker read.

## User Stories

### Alliances and access

1. As an alliance founder, I want to create an alliance with just a name, so that we can start sharing prices without anyone creating accounts.
2. As an alliance founder, I want to receive a member link and an admin link when I create the alliance, so that I can invite members and keep admin rights for myself.
3. As an alliance member, I want to open the member link and be signed in right away, so that joining takes no effort.
4. As an alliance member, I want the token to disappear from the address bar after the page loads, so that it doesn't end up in screenshots or browser history shared by accident.
5. As an alliance admin, I want to see the member link again later, so that I can invite new members without rotating links.
6. As an alliance admin, I want to replace both links at once, so that a leaked link stops working immediately.
7. As an alliance admin, I want rotating links to leave edit tokens, observations and prices untouched, so that rotation doesn't destroy anyone's work.
8. As an alliance admin, I want to delete the alliance with all its data and media, so that nothing stays on the server when we stop using it.
9. As a member, I want every request without a valid token to fail the same way, so that nobody can probe which tokens exist.
10. As a member, I want a clear "forbidden" error when my token is valid but not allowed for an action, so that I understand it's about rights, not a broken link.
11. As an operator, I want the token removed from every access log, both the proxy's and the server's, so that logs never contain secrets.
12. As an operator, I want alliance creation rate-limited per IP, so that nobody can flood the database with alliances.

### Uploading

13. As a member, I want to upload up to 20 screenshots and screen recordings in one request, so that I can share a whole trading session at once.
14. As a member, I want PNG, JPEG and WebP images and MP4 and MOV videos accepted, so that I can upload straight from Android and iPhone.
15. As a member, I want each file's result reported separately in the upload response, so that one bad file doesn't hide what happened to the others.
16. As a member, I want a file that is too big, too long, too large in pixels or of an unknown type to be rejected with a specific reason, so that I know what to fix.
17. As a member, I want the upload to fail completely only when every file is rejected, so that good files still get processed.
18. As a member, I want a file I or someone else already uploaded to be recognised as a duplicate and linked to the existing observation, so that duplicates don't skew prices.
19. As a member, I want the capture time taken from the file's metadata, so that readings land in the right price cycle without me typing anything.
20. As a member, I want one edit token per upload that covers all new files of that upload, so that I can correct my own uploads later.
21. As a member, I want the edit token to keep working after link rotation and never expire, so that I can still fix my uploads later.
22. As a member, I want a "server busy" error with a retry time when the processing queue is full, so that my client can retry automatically instead of failing silently.
23. As a member of a small alliance, I want my single screenshot processed before another alliance's 20-file batch is finished, so that big uploads elsewhere don't make me wait.
24. As an operator, I want per-file size, total request size, image and video dimensions and video length limited by configuration, so that I can tune limits without a new release.
25. As an operator, I want the queue capped per alliance and overall by configuration, so that one alliance can't fill the server.

### Processing

26. As a member, I want my upload to show as queued, then processing, then done or failed, so that I know when my prices are in.
27. As a member, I want the web app to update the status of my upload by itself, so that I don't have to reload the page.
28. As a member, I want a failed file to show an error message, so that I know whether to upload it again.
29. As a member, I want a screen recording to be read from its still moments, not from blurred scrolling frames, so that videos give accurate prices.
30. As a member, I want a good that is visible in several frames of my video to count once, so that one video doesn't outvote everyone else.
31. As a member, I want prices that OCR reads unreliably to be read again with a second engine, so that fewer values are wrong or missing.
32. As a member, I want cards cut off at the edge of the screen not to waste processing time on a second engine, so that uploads finish faster.
33. As a member, I want a card without a readable city not to be assigned a city from another frame, so that prices never end up in the wrong city.
34. As an operator, I want a worker that crashes mid-job not to lose the job, so that every upload is eventually processed or marked failed.
35. As an operator, I want a file that keeps crashing the worker to end as failed after three attempts, so that it doesn't block the queue.
36. As an operator, I want to scale workers by changing one number, so that I can use more cores when the VPS grows.

### Reviewing and correcting

37. As a member, I want to list my alliance's observations, filtered by status, city, good, cycle, edit state and "needs review", so that I can find what needs attention.
38. As a member, I want to fetch the status of several observations in one request, so that the web app can watch a whole upload cheaply.
39. As a member, I want to see each reading's city, good, price, percentage and stock together with the raw OCR text, the confidence and the engine that read it, so that I can judge whether a value is trustworthy.
40. As a member, I want to see where in the image or video a reading was found, so that I can check it against the original quickly.
41. As a member, I want to view the original screenshot or play the original video, including seeking within it, so that I can verify readings myself.
42. As a member, I want rejected readings shown with a reason (city not recognised, good not recognised, no price, implausible), so that I can fix them by hand.
43. As a member, I want readings that disagree with the current price marked as conflicts, so that wrong values stand out.
44. As an uploader, I want to correct, add or delete readings of my own upload with my edit token, so that OCR mistakes don't stay in the data.
45. As an uploader, I want to correct the capture time of my upload, so that readings move into the right cycle.
46. As an uploader, I want an edited value that contradicts the shown percentage to be refused right away, so that my typos don't become prices.
47. As an uploader, I want to delete my upload completely, so that a wrong or private file can be removed.
48. As an admin, I want to correct or delete any observation, so that I can clean up mistakes in the whole alliance.
49. As a member, I want edits to show who made them (uploader or admin) and when, so that I can tell corrections from OCR.
50. As a member, I want an observation that is still being processed to refuse edits, so that my edit isn't overwritten by the worker.

### Prices, coverage and routes

51. As a member, I want one price and percentage per (city, good) for the current cycle, so that I have a single answer instead of a pile of readings.
52. As a member, I want an admin's correction to win over everything, so that the admin can settle disputes.
53. As a member, I want an uploader's correction to win over OCR readings, so that a correct manual fix isn't outvoted by repeated OCR errors.
54. As a member, I want the newest correction to win when there are several of the same kind, so that the latest fix applies.
55. As a member, I want OCR readings to be weighted by confidence when there's no correction, so that clear readings count more than doubtful ones.
56. As a member, I want the current stock to be the newest stock reading, whether edited or not, so that I see how much is left now.
57. As a member, I want the highest stock read in the cycle shown too, so that I know what a city usually holds.
58. As a member, I want to see that a good is sold out (stock 0), so that I don't sail there to buy it.
59. As a member, I want each price to point to the observation and reading behind its price, its current stock and its maximum stock, so that I can jump to the source.
60. As a member, I want to see how many readings back a price and whether any disagree, so that I know how reliable it is.
61. As a member, I want every price-dependent response to say when the data expires (the next reset), so that I don't trust stale prices.
62. As a member, I want readings from earlier cycles to stop counting automatically at the reset, so that nobody has to clean up old data.
63. As a member, I want to download prices, observations and coverage as CSV, so that I can use them in a spreadsheet.
64. As a member, I want to see which cities and goods have no price yet in this cycle, cities without prices first, so that I know where to take screenshots next.
65. As a member, I want the best trade routes for my ship's capacity, optional start city, number of legs and current cargo, so that I can plan the most profitable trip.
66. As a member, I want route quantities limited by the stock read in the buying city, so that the plan is actually possible.
67. As a member, I want routes to warn about unknown stock and conflicting prices, so that I know which parts of a plan are uncertain.
68. As a member, I want goods whose weight isn't known yet left out of routes with a warning, so that routes never use made-up weights.

### Operating and developing

69. As an operator, I want to start the whole system with one Docker Compose command on a single VPS, so that I don't need any paid services.
70. As an operator, I want HTTPS with automatic certificates, so that tokens are never sent in plain text.
71. As an operator, I want only ports 80 and 443 open, with the server and database reachable only inside Docker, so that the attack surface stays small.
72. As an operator, I want uploaded files kept in a plain folder on the host, so that I can inspect and move them without special tools.
73. As an operator, I want files left over from interrupted uploads or deletions removed automatically, so that the folder doesn't fill with orphans.
74. As an operator, I want to change game data (weights, base prices, limits) by editing one file and restarting, so that I don't need a rebuild.
75. As a developer, I want the rules file checked against a schema at startup, so that a typo fails loudly instead of silently turning off a check.
76. As a developer, I want CI to fail when the API contract's city or good lists differ from the rules file, so that the two never drift apart.
77. As a developer, I want the server's request and response types and routing generated from the API contract, so that the server can't silently differ from the documented API.
78. As a developer, I want the server to own the database schema and the worker to use only the queue functions, so that schema changes don't break the worker.
79. As a developer, I want the worker's database user limited to the queue functions, so that a compromised worker can't read tokens.
80. As a developer, I want the worker's result document validated against one shared schema on both sides, so that a contract change can't silently break the other side.
81. As a developer, I want media retention addable later without an API or schema change, so that disk space can be managed when it becomes necessary.

## Implementation Decisions

### Vocabulary

- **Alliance:** a group sharing one price pool. Identified by its capability tokens.
- **Observation:** one uploaded file (image or video) and the result of processing it.
- **Reading:** one (city, good) entry extracted from an observation, or added by hand.
- **Price cycle:** the time between two price resets. A reading belongs to the cycle of its observation's `captured_at`.
- **Consensus:** the rule that turns the current-cycle readings of a (city, good) into one price.
- **Patch:** one cropped region of an image that is OCR'd on its own: the city title plate, the text of a card, a card's stock strip, or a popup city name or goods cell.

### Modules

**Server (Go):**
- **HTTP API:** problem+json errors, CSV rendering, cursor pagination. Accepts the token from the bearer header or the query string, and rejects the request with 400 if both are present and differ.
  - **Generated from the contract:** request and response types, routing and the server interface are generated from the API contract with **oapi-codegen** in **strict-server** mode on the standard library's `net/http` router, with the spec embedded.
    - oapi-codegen is pinned as a Go tool in the server module, and generation runs through `go generate`.
    - The generated code is committed. CI regenerates it and fails if the result differs, so the contract and the server can't drift apart.
    - Handlers implement the generated strict server interface and never parse requests by hand.
  - **Authentication** is a middleware around the generated handler. It resolves the bearer or `token` query parameter to (alliance, role) and enforces the roles each operation allows. The `token` query parameter isn't an operation parameter in the contract, so the generated code never sees it.
  - **Uploads:** the generated upload operation receives the multipart body as a stream, so files are hashed and written while they are read, never buffered whole in memory.
  - **Media with `Range`:** the generated media responses only stream a body. The media operation returns its own response type that satisfies the generated response interface and serves the file with the standard library's content serving (Range, 206, 416, conditional requests).
  - **Reading changes in `PATCH`:** the contract's update / delete / add union has no discriminator. The handler tells them apart by their fields: `id` with `delete: true` deletes, `id` alone updates, no `id` adds.
- **Access:** creates, rotates, stores and looks up member, admin and edit tokens.
  - Admin and edit tokens are stored as SHA-256 hashes only.
  - Member tokens are stored encrypted with a key from the environment, so the member link can be shown again.
- **Upload intake:** streams each file to a temporary file in the media folder while computing SHA-256 and enforcing the per-file limit.
  - Detects the type from magic bytes.
  - Reads dimensions from image headers (WebP via the extended image library) and duration and resolution from the MP4/MOV header boxes, without FFmpeg.
  - Determines `captured_at` from EXIF or video metadata, then the upload time. Dates in file names aren't used: they are local times of an unknown time zone.
  - Checks for duplicates, then renames the file into place and commits the observation and its job together.
- **Media store:** a small interface with put, open (seekable, used for Range responses) and delete, backed by a folder.
  - Paths are built only from the alliance id, the observation id and the extension, never from the uploaded file name.
- **Queue (database side):** the jobs table and the four functions `claim_job`, `extend_job`, `complete_job` and `fail_job`, created by the server's migrations.
- **Price engine:** consensus, stock, sources, conflict flags and reading statuses, calculated at read time from the current cycle.
- **Routes and coverage:** computed from the price engine's output.
- **Rules loader:** reads the shared rules file from the path in `RULES_FILE` and validates it against its schema at startup. Implements the plausibility checks used by `PATCH`.
- **Maintenance:** a periodic cleanup of orphaned media files and stale temporary files.

**Worker (Python):** the existing `uncharted_waters_ocr` package plus:
- **Job loop:** claims a job (woken by `LISTEN/NOTIFY`, with polling as a fallback), extends its lease while working, and calls `complete_job` or `fail_job`.
- **Observation processor:** turns one media file into one result document. Images go straight through the Pipeline. Videos go through frame selection, then the Pipeline per frame, then merging.
- **Pipeline:** accepts already-decoded images in addition to paths.
- **Engine fallback:** per patch, `tessdata_fast` first, then RapidOCR.
- **Frame selector:** decides which video frames get OCR.
- **Merger:** combines the readings of all frames into one reading per (city, good).
- **Rules loader:** the game data comes from the shared rules file, no longer from constants in code. The package ships a copy as its default for the CLI and tests.

**Shared:**
- **Rules file:** one JSON file plus its JSON Schema.
- **Result document:** the JSON the worker passes to `complete_job`, defined by a JSON Schema.

### Architecture and deployment

- **Services:** one Docker Compose file with `caddy`, `server`, `worker` and `postgres`.
- **Workers:** `WORKER_COUNT` is defined once in the environment file. It sets the number of worker replicas and is passed to the server, which uses it for the `Retry-After` estimate.
- **TLS:** Caddy obtains and renews Let's Encrypt certificates for `DOMAIN`. It streams uploads through without buffering and leaves the `token` query parameter out of its access log.
  - Only ports 80 and 443 are published. The server and Postgres are reachable only on the internal network.
- **Web app:** the server serves the built web app at `/` and the API at `/api/v1`, on the same origin, so no CORS is needed.
  - The HTML is sent with a strict Content-Security-Policy and `Referrer-Policy: no-referrer`.
- **Media folder:** a bind-mounted host folder. The server mounts it read-write, the workers read-only, and both run with a shared UID/GID.
  - Postgres decides what exists. The folder may hold extra files, never missing ones:
    - Upload: the file is renamed into place before the commit.
    - Delete: the row is deleted and committed first, then the file is deleted.
    - Cleanup: removes leftover files older than about an hour.
- **Builds:** both images are built with the repository root as build context, so that both can copy the rules file. The worker image keeps its pinned engine versions and pre-downloaded models.

### Configuration

All limits are environment variables, with these defaults:

| Variable | Default | Meaning |
| --- | --- | --- |
| `UPLOAD_MAX_FILE_BYTES` | 200 MB | Per file; a larger file is rejected as `file_too_large` |
| `UPLOAD_MAX_REQUEST_BYTES` | 100 MB | All files together; a larger request gets 413 |
| `UPLOAD_CHUNK_BYTES` | 50 MB | Each chunk of a file sent in chunks; not over the largest request |
| `UPLOAD_UNFINISHED_MAX_PER_ALLIANCE` | 5 | Unfinished uploads of files sent in chunks per alliance |
| `UPLOAD_UNFINISHED_MAX_TOTAL` | 20 | Unfinished uploads across all alliances |
| `UPLOAD_UNFINISHED_MINUTES` | 30 | Time after its last whole chunk until an unfinished upload expires |
| `UPLOAD_MAX_DIMENSION` | 4096 | Maximum width and height in pixels, for images and videos |
| `UPLOAD_MAX_VIDEO_SECONDS` | 180 | A longer video is rejected as `video_too_long` |
| `ALLIANCE_CREATE_MAX_PER_HOUR` | 5 | Alliances one IP address (IPv6: /64 network) may create within an hour |
| `QUEUE_MAX_PER_ALLIANCE` | 30 | Files `queued` or `processing` per alliance |
| `QUEUE_MAX_TOTAL` | 150 | Files `queued` or `processing` across all alliances |
| `WORKER_COUNT` | 1 | Worker replicas; also used by the server |
| `VIDEO_SAMPLE_FPS` | 4 | Rate at which video frames are decoded and compared |
| `VIDEO_MAX_OCR_FRAMES` | 150 | Maximum number of frames per video that get OCR |
| `OCR_FALLBACK_MIN_CONFIDENCE` | 0.50 | Below this, a patch is read again with RapidOCR |
| `RULES_FILE` | bundled copy | Path to the shared rules file |
| `PRICE_RESET_TIMES_UTC` | `08:00,11:00,14:00,17:00,20:00` | Price reset schedule |

Other settings, such as the database URL, the member-token encryption key, `DOMAIN` and the media folder path, are also environment variables. No credential is hard-coded, and the environment file stays out of git.

### Upload rules

- **Rejected files:** a file failing a limit or type check is rejected with `unsupported_media_type`, `file_too_large`, `video_too_long` or `unreadable` (headers can't be parsed) and gets no observation.
  - The request is `202` if at least one file was accepted, new or duplicate. Otherwise it gets 400, 413 or 415.
  - A file whose headers parse but whose content can't be decoded passes the upload and later ends as `failed`.
- **Image dimensions:** compared against the limit on the longer side, so EXIF rotation doesn't matter.
- **Duplicates:** a unique key on (alliance, file hash). A duplicate returns the existing observation with `duplicate: true, editable: false`, creates no job and doesn't count towards the queue caps.
- **Edit token:** one per request, covering every new observation of that request. It's left out when nothing new was accepted.
- **Queue caps:** the unit is a file (observation `queued` or `processing`). A video counts as 1.
  - Checked twice:
    1. before the body is read: if the alliance or the server is already full, 429 immediately;
    2. when committing, with the alliance row locked: if accepting all new files of the request would exceed a cap, the whole request gets 429 and its stored files are deleted.
  - All-or-nothing: either all new files of a request are queued or none are.
  - The problem type is `queue-full`. The detail names the alliance's cap, or just "server busy" for the global cap, without revealing anything about other alliances.
  - `Retry-After` = ⌈jobs ahead × 2 s ÷ `WORKER_COUNT`⌉, clamped to 30 s – 10 min. The jobs ahead are the alliance's own for its cap (so other alliances' load doesn't show) and every job on the server for the global cap.

### Queue

- **Jobs table:** separate from observations. Each job has an attempt counter, a lease expiry and a worker id.
- **`claim_job`:** picks the next job round-robin by alliance, using `FOR UPDATE SKIP LOCKED`: the oldest job of the waiting alliance whose last turn lies furthest back; of alliances that never had a turn, the one whose oldest waiting job is the oldest goes first. It sets a lease, increments the attempt counter and sets the observation to `processing`. Jobs whose lease has expired can be claimed again.
- **Worker leases:** the worker never keeps a transaction open while doing OCR. It extends the lease while working on long videos.
- **`complete_job` / `fail_job`:** take the claimed attempt number and do nothing if the job was taken over meanwhile.
  - `complete_job` validates the result document, inserts the readings, sets the observation fields (`done`, screens, cities, processing time) and deletes the job, all in one transaction.
  - A job gets at most 3 attempts. When the third attempt's lease expires, the observation becomes `failed` with an error message and the job is deleted. `fail_job` ends a job on any attempt: the worker calls it for files it can't process, which a retry wouldn't change.
- **Wake-up:** the server sends a notification when it commits new jobs. The worker also polls every 10–30 s, because notifications aren't durable.
- **Worker role:** the worker connects with a database role that may only execute the four functions (`extend_job` renews a lease).

### Worker processing

- **Processes:** each worker process handles one job at a time. Both engines are loaded once at startup (about 185 MB peak measured) and limited to one thread each.
- **Engine fallback:** applies to every patch type. A patch read by `tessdata_fast` is read again with RapidOCR when one of these is true:
  - (a) no text was read;
  - (b) the text doesn't parse;
  - (c) it parses but fails validation;
  - (d) its confidence is below `OCR_FALLBACK_MIN_CONFIDENCE`.

  The result that validates is kept. If both or neither validate, the one with the higher confidence is kept. If they disagree, the other engine's text is added to the reading's warnings. Patches marked `partial` never fall back, including the stock strip of a cut-off card.
- **Video decoding:** OpenCV's bundled FFmpeg decodes the video. Rotation metadata is applied.
- **Frame selection:**
  1. Frames are sampled at `VIDEO_SAMPLE_FPS`.
  2. A sample is **stable** when its downscaled grayscale image barely differs from the previous sample.
  3. A stable frame gets OCR only if it clearly differs from the last frame that got OCR.
  4. Above `VIDEO_MAX_OCR_FRAMES`, the stable frames that differ most from each other are kept, and a warning is added to the observation.
- **Merging (videos):** one reading per (city, good) per observation.
  - Price and percentage come from the latest frame: a recording can span a price reset, and then only the new prices count. A misread in the latest frame wins too; that's accepted. The value's confidence is the highest among the frames that agree with it. (Changed from a confidence-weighted vote after a real recording spanned a reset.)
  - Stock comes from the latest frame with a readable stock.
  - Frames where the card is cut off count only when no full view of the card exists.
  - The location (frame time and box) is taken from the winning frame.
  - If frames disagree, the reading gets a warning.
  - Rejected readings aren't merged, but exact repeats (same raw text, same reason) are dropped.
- **City:** taken only from the frame itself (the title plate, or the city name of a popup row). It's never taken from neighbouring frames. A card without a readable city is rejected as `city_unmatched`.

### Validation (shared rules)

- **Rules file contents:** the 40 cities, the 20 goods with weight and base price, the plausible percentage range (85–110), the price check mode, the stock plausibility limits and the name match threshold (80).
- **Missing data:** a `null` weight or base price skips the checks that need it.
- **Price check mode `rounded_pct`:** replaces the 2 % tolerance. The game shows the percentage rounded, so a price is consistent when `round(price × 100 ÷ base price) = percentage`. All 92 example readings satisfy this.
- **Reject or warn:**

| Failed check | Result |
| --- | --- |
| City not matched | rejected, `city_unmatched` |
| Good not matched | rejected, `item_unmatched` |
| Price or percentage missing | rejected, `no_price` |
| Percentage outside the plausible range | rejected, `implausible` |
| Price inconsistent with base price and percentage | rejected, `implausible` |
| Weight differs from the good's weight (wrong item match) | rejected, `implausible` |
| Stock implausible | stock value set to null (its raw text stays), warning added; the reading is kept |
| Engines or frames disagreed | warning only |

- **Effect on prices:** rejected readings don't vote. Readings with warnings vote, but make their observation show up under "needs review".
- **`PATCH`:** runs the same checks on the edited or added values and answers 422 with a pointer to the offending field. Nothing is stored.
- **Initial item table**, extracted from the example screenshots (base prices from price ÷ percentage, all consistent with round numbers):

| Good | Weight | Base price |
| --- | ---: | ---: |
| Agate | 100 | 1000 |
| Alcohol | 65 | 850 |
| Bananas | 4 | 50 |
| Carpets | 30 | 400 |
| Cloth | 22 | 250 |
| Diamonds | 80 | 1200 |
| Dye | 20 | 300 |
| Firearms | 100 | 1100 |
| Fish | 5 | 70 |
| Gold | 75 | 900 |
| Leather | 16 | 200 |
| Meat | 6 | 90 |
| Medicine | 11 | 150 |
| Paper | 13 | 130 |
| Peanuts | 10 | 110 |
| Pearls | 68 | 750 |
| Porcelain | 57 | 800 |
| Tea Leaves | 37 | 450 |
| Tin | 25 | 350 |
| Tobacco | 50 | 500 |

### Price calculation (at read time)

- **Price cycles:** the current cycle runs from the latest reset in `PRICE_RESET_TIMES_UTC` to the next one. The 20:00 cycle lasts until 08:00 the next day. `valid_until` is the next reset.
- **Readings that count:** non-rejected readings whose observation's `captured_at` lies in the current cycle.
- **Price and percentage per (city, good):**
  1. If admin-edited readings exist, the most recently edited one wins.
  2. Otherwise, if uploader-edited readings exist, the most recently edited one wins.
  3. Otherwise, a confidence-weighted vote among the OCR readings over the (price, percentage) pair. A reading's weight is the lower of its price and percentage confidences. A tie goes to the pair with the newest capture.
- **Reading status** (calculated when read, never stored): `current` if the reading agrees with the price, `conflict` if not, `expired` if it's from an earlier cycle. `rejected` is stored, with a reason.
- **Stock:**
  - `current_stock` is the stock of the newest captured reading that has a stock, whether edited or not. An edit only changes its own reading's value.
  - `max_stock` is the highest stock in the cycle, using edited values where they exist.
  - Sold out means `current_stock = 0`.
- **Sources:**
  - `price_source` points to the winning edited reading, or else to the agreeing OCR reading with the highest confidence (on a tie, the newest).
  - `current_stock_source` and `max_stock_source` point to the readings that set those values.
  - Each is an observation id plus a reading id, or null.
- **Routes:** follow the existing contract. Goods with an unknown weight are left out of routes, with a warning.

### Database schema (server-owned)

- **alliances:** name, created time, member token (encrypted), admin token (hash).
- **edit_tokens:** hash, linked to the observations they cover.
- **observations:**
  - alliance, kind, content type, original file name, file hash (unique per alliance), uploaded and captured times, status, error, processing time, screens, cities;
  - media path and size, both nullable, plus a nullable media-deleted time, so retention can be added later without a migration that changes meaning.
- **readings:**
  - the observation, a reading id unique within the observation, screen, partial flag, location, warnings, stored status (only `rejected` or not) and reason, edited by and edited at;
  - per extracted field (city, good, price, percentage, stock): the current value as a queryable column, plus the raw OCR text, confidence and engine.
- **jobs:** observation, alliance, attempt counter, lease expiry, worker id, created time.
- **Migrations:** run when the server starts.

### Result document (worker → `complete_job`)

- **Contents:** `processing_ms`, the list of screens, the cities seen, observation-level warnings, and the readings. The claimed job and attempt aren't part of it: `complete_job` takes them as arguments, like `fail_job`.
- **Each reading has:**
  - city, good, price, percentage and stock, each either null (not present on the screen) or an extracted value: value, raw text, confidence and engine;
  - the screen, the partial flag, the location (frame time or null, box);
  - warnings;
  - rejected or not, with a reason.
- **Defined by a JSON Schema** that both sides validate against: `api/result-document.schema.json`.
- A sold-out stock is decided by colour, not read: value 0, with raw text, confidence and engine null.

### API contract changes

- `Reading`: `city`, `item`, `price`, `price_pct` and `stock` become **ExtractedValue** objects (`value`, `raw`, `confidence`, `engine`).
  - An object is null when the field isn't present on the screen.
  - For added readings, `raw`, `confidence` and `engine` are null.
  - An edited field changes only `value`. The OCR's raw text, confidence and engine stay.
  - The old reading-level `raw` and `confidence` objects are removed.
- `Observation.engine` is removed. Engine names aren't a closed list in the contract.
- `Price` gains `price_source`, `current_stock_source` and `max_stock_source` (each an observation id plus a reading id, nullable). The CSV gains the matching observation-id columns.
- `PATCH` request bodies stay flat: plain values, not ExtractedValue objects.
- The reading reason `previous_cycle` is removed.
- The price-cycle description is updated:
  - the precedence becomes admin edit, then uploader edit, then confidence-weighted OCR, with the newest edit winning within each level;
  - the clause saying an admin edit wins for stock is removed.
- `POST /uploads` documents the 429 `queue-full` problem and its `Retry-After`.
- `media_url` is described as "null when the media file is not available".
- `GET /observations` gains a repeatable `id` filter.

### Web app status updates

- The web app polls `GET /observations` with the `id` filter for the observations of an upload: every 2 s for the first 30 s, then every 5 s. It stops when every file is `done` or `failed`.
- The processing count in the alliance stats can drive a badge elsewhere.
- No server push for now.

## Testing Decisions

- **What makes a good test:**
  - It checks externally visible behaviour at a seam, given an input. It never checks internal helpers, SQL internals or private state.
  - Tests should survive refactors of handlers, queries, the CV code and the OCR code.
  - Server tests use a **real Postgres** (a throwaway database per run), never mocks of the database.
- **Seam 1: server HTTP API plus the queue functions (primary).**
  - In-process HTTP requests to the server's handler, with a temporary media folder and a real Postgres. The worker is replaced by calling `claim_job`, `complete_job` and `fail_job` directly with prepared result documents.
  - Covers:
    - tokens and roles, including the 400 for a mismatched header and query token, the identical 401s, rotation, and edit tokens surviving rotation;
    - upload limits and per-file errors, duplicates, edit token coverage;
    - queue caps, all-or-nothing 429 and `Retry-After`;
    - status transitions, lease takeover, the attempt limit;
    - `PATCH` (including 409 while processing and 422 on inconsistent values), `DELETE`, captured-time changes moving readings between cycles;
    - the consensus precedence, stock rules and the three sources;
    - cycle boundaries and `valid_until` (with a controllable clock);
    - coverage, routes (including unknown weights), CSV output, filters and the `id` filter, Range requests for media.
- **Seam 2: worker, media file in → result document out (primary).**
  - Extends the existing Pipeline seam (the Pipeline smoke tests over the tracked test images and ground truth) from single images to whole observations.
  - Video tests use short recordings generated during the test from the tracked test images (still moments separated by scrolling transitions), so no large video files are checked in. One exception: a real 6-minute recording (28 MB) with hand-labelled ground truth is part of the test data.
  - Covers frame selection, merging per (city, good), the city-from-own-frame rule, the engine fallback triggers and the partial-patch exemption, and the reject/warn table.
  - Tests are skipped with a reason when an engine or its model files aren't installed, as today.
- **Seam 2b: text to fields (existing, pure).** The existing parsing and validation tests stay. They're extended for the `rounded_pct` check, null table entries and loading from the rules file.
- **Seam 3: the result-document contract.** Worker tests validate every result document they produce against the shared schema. Server tests validate their prepared result documents against the same schema.
- **Thin checks:**
  - one worker-loop integration test against a real Postgres (insert a job, run one iteration, see the observation `done` with readings);
  - one end-to-end smoke test on the Compose stack (upload a tracked screenshot, poll until `done`, see its prices in `GET /prices`);
  - a CI check that the city and good lists in the API contract equal those in the rules file;
  - a CI check that the generated Go server code is up to date with the API contract (regenerate, then fail on any difference).
- **Not tested directly:** the Caddy configuration, the OCR adapters, and CV segmentation (covered through Seam 2 as before).
- **Prior art:**
  - Pipeline smoke tests parametrised over engines and test images;
  - the text-to-fields tests;
  - the CLI subprocess test;
  - the scoring script with hand-labelled ground truth.
  - There is no Go code or test yet.

## Out of Scope

- Building the web app itself (only how it is served and how it polls are decided here).
- Server push (SSE or WebSocket). It can be added later as a new endpoint.
- A media retention job. The API and schema already allow it.
- Reprocessing existing observations, and storing an extractor version for that purpose.
- User accounts, logins, or roles beyond the three capability tokens.
- Object storage, multiple servers, horizontal scaling beyond worker replicas.
- Backups, disk-space monitoring and free-space checks on upload.
- Weighting videos by length in the queue caps.
- Entering Porcelain's weight and base price (the user will add them by hand). Since done: weight 57, base price 800, read off the screen recording and `snapshot_201`.
- Using `tessdata_best` in production.

## Further Notes

- **Measured on the development machine (Windows), for sizing:** per image, `tessdata_fast` takes about 240 ms on average and RapidOCR about 1.5 s. A worker with both engines loaded peaks at about 185 MB. A small Linux VPS is expected to be 2–3× slower.
- **To verify early:** that OpenCV's bundled FFmpeg decodes HEVC `.mov` files from iPhones in the worker image. If it doesn't, switch video decoding to PyAV, which also bundles FFmpeg.
- **Repository layout:** already reorganised into folders for the API contract, the Go server, the Python worker and the (empty) web app. Today the worker image builds from its own folder. It moves to the repository root as build context when the rules file is introduced.
- **Example data:** the example screenshots show phone portrait formats, 1080×2340 and 888×1920.
- **Base prices:** every reading in the examples satisfies `percentage = round(price × 100 ÷ base price)`, which is what the `rounded_pct` check relies on.
