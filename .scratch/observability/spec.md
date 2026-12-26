# Spec: Observability with Grafana Cloud

Status: ready-for-agent

## Problem Statement

The system runs as one Compose stack, and the operator can't see how it is doing:

- **Problems show up only when a member complains.** Nothing reports that the disk is filling up, the queue has stopped, requests fail or Postgres can't be reached. Disk monitoring was explicitly left out of the price server spec.
- **"Why did this upload take so long, or fail?" can't be answered.** An upload is stored by the server, waits in the queue, and is read by a worker. Each half writes its own log, and nothing connects them.
- **Logs are hard to use.** They can be read only on the host, one container at a time. The server writes JSON, the worker plain text.
- **Log files on the host grow without limit.** Docker never rotates them by default, so they can fill the disk, and the IP addresses in Caddy's log are kept forever.
- **A slow page has no visible cause.** Prices and routes are calculated on every read, but nobody can see which query or which part of the calculation takes the time.
- **The database can't be looked into safely.** Postgres is reachable only on an internal network, and the only role that can read the tables is the server's own superuser.

There is no production host yet. The solution has to be useful on the developer's machine now, and carry over to the VPS later by changing settings only.

## Solution

A collector (Grafana Alloy) runs next to the stack and sends logs, metrics and traces to one **Grafana Cloud** stack: free plan, EU region. It is switched on by one setting. Without it, the stack runs exactly as today and needs no Grafana account.

- **Five dashboards:** Overview, Server, Worker and queue, Database, Host and containers. Each has a switch between the `local` and `production` environments.
- **Logs** of the server, the workers, Postgres and Caddy, searchable in one place.
- **Traces:** one trace follows an upload from the request through the queue to the saved result.
- **Alerts** for a short list of problems worth acting on. They are visible in Grafana, and nothing is sent anywhere.
- **Log rotation:** the log files on the host get a size limit, and Caddy's full access log is deleted after 14 days, with or without observability.
- **A check from outside** calls the production site every five minutes, so that a dead host is noticed too.
- **Read-only database access for debugging** through an MCP server: to the local database, and to production through an SSH tunnel.

Tokens, IP addresses and browser details never leave the host. Telemetry never gets in the way of the app: if Grafana Cloud or the collector is down, telemetry is lost, and uploads and prices keep working.

## User Stories

### Switching it on

1. As a developer, I want `docker compose up` without any new setting to work exactly as today, so that nobody needs a Grafana account to run the project.
2. As an operator, I want one setting that switches observability on, so that the collector and the apps' telemetry can't be half on.
3. As an operator, I want local and production data in the same Grafana stack with an environment label, so that going live means changing settings and nothing else.
4. As an operator, I want the collector to stop with a clear message when it is switched on without its Grafana credentials, so that I don't wonder why nothing arrives.
5. As a member, I want uploads and prices to work while Grafana Cloud or the collector is down, so that monitoring never costs me anything.
6. As an operator, I want the collector limited in memory, so that it can't starve Postgres or the OCR workers on a small VPS.
7. As an operator, I want the number of metric series kept well below the free plan's limit, so that no metrics go missing unnoticed.

### Privacy and security

8. As a member, I want my alliance's tokens never to leave the host in a log line, metric or trace, so that nobody with access to Grafana can act as me.
9. As a member, I want my IP address and browser details removed before anything is sent, so that they stay on the server I trusted.
10. As an operator, I want Caddy's full access log readable on the host for 14 days, so that I can still look into abuse.
11. As an operator, I want the collector to have no way to change anything in Docker, so that a hole in it doesn't hand over the host.
12. As an operator, I want the workers and Postgres to keep having no route to the internet, so that observability doesn't weaken the existing isolation.
13. As an operator, I want every new secret to come from the environment file, with only empty placeholders in the repository, so that no credential is ever committed.

### Traces

14. As an operator, I want one trace per upload request that covers the request, the database work, the wait in the queue, the OCR and the saved result, so that I see at once where the time went.
15. As an operator, I want to find a trace by observation ID, so that I can start from an upload a member asks about.
16. As an operator, I want every attempt at a job to appear in the upload's trace, so that retries and take-overs are visible.
17. As an operator, I want the wait in the queue shown as its own part of the trace, so that I can tell a busy queue from slow OCR.
18. As an operator, I want a span for each main stage of the OCR and for each video frame that is read, so that I can see which stage or frame was slow.
19. As an operator, I want no spans for single text patches, so that the trace of a long video stays readable.
20. As an operator, I want every API request traced with its database queries, so that a slow price or route request can be explained.
21. As an operator, I want failed requests and jobs marked as errors in their traces, so that I can list only those.

### Logs

22. As an operator, I want the worker to log JSON with the same field names as the server, so that one search works for both.
23. As an operator, I want the job ID, attempt and observation ID as separate fields in the worker's log, so that I can filter by them.
24. As an operator, I want the trace ID in every log line that belongs to a request or a job, so that I can go from a log line to its trace and back.
25. As an operator, I want the logs of Postgres and Caddy in the same place, so that I see database errors and requests that never reached the server.
26. As an operator, I want a crash's output collected too, so that I can see why a container died.
27. As a developer, I want the logs still readable with `docker compose logs`, so that I don't need Grafana for local work.

28. As an operator, I want the log files on the host limited in size, so that they can't fill the disk.
29. As a member, I want my IP address deleted from the access log after 14 days at the latest, so that it isn't kept forever.

### Dashboards

30. As an operator, I want an Overview dashboard with firing alerts, the state of each part, request and error rates, queue length, uploads today and free disk space, so that one look tells me whether everything is fine.
31. As an operator, I want a Server dashboard with requests, errors and durations per API operation, so that I can find the slow or failing one.
32. As an operator, I want upload sizes, rejected uploads and rate-limited requests on it, so that I notice limits that are too tight.
33. As an operator, I want a Worker and queue dashboard with waiting jobs, the age of the oldest, finished and failed jobs, and processing time for images and videos, so that I know when to add workers.
34. As a developer, I want the time per OCR stage, the share of fallback reads and the OCR confidence on it, so that I notice when the recognition gets worse.
35. As an operator, I want a Database dashboard with connections, transactions, cache hits, locks and sizes, so that I can judge the health of Postgres.
36. As a developer, I want the most time-consuming and the slowest queries on it, so that I know which one to improve.
37. As an operator, I want a Host and containers dashboard with CPU, memory, disk and network, use and restarts per container, and the size of the uploaded files, so that I know when the VPS is too small.
38. As an operator, I want to jump from a dashboard panel to the matching traces and logs, so that I don't have to rebuild the filter by hand.
39. As an operator, I want no figures per alliance in Grafana, so that it doesn't show who uploads how much.
40. As a developer, I want the dashboards as files in the repository that I import by hand, so that they have a history and I can rebuild them in a new account without Terraform.

### Alerts

41. As an operator, I want an alert before the disk is full, so that uploads don't start to fail.
42. As an operator, I want an alert when memory stays low or a container keeps restarting, so that I can act before the site goes down.
43. As an operator, I want an alert when many requests fail, but not for one or two errors on a quiet day, so that I can trust it.
44. As an operator, I want an alert when prices or routes are slow for a while, so that I notice before members complain.
45. As an operator, I want an alert when a job has waited too long or failed because of an internal error, but not when a member uploads an unreadable file.
46. As an operator, I want an alert when Postgres can't be reached, is running out of connections or has a transaction open for too long.
47. As an operator, I want an alert when the production server, workers or collector fall silent, but none when I shut down my laptop.
48. As an operator, I want alerts visible in Grafana and never sent by mail or any other channel, so that I look at them when I choose to.
49. As an operator, I want the site checked from outside, so that I notice when the whole host or its network is down.
50. As an operator, I want one address that tells me whether the database and the workers are up, so that I can check the system without Grafana.

### Looking into the database

51. As a developer, I want a read-only database role for debugging, so that neither I nor an AI assistant can change data by accident.
52. As a member, I want that role unable to read token hashes and encrypted tokens, so that debugging never exposes them.
53. As an operator, I want the role's queries stopped after a time limit, so that a heavy one can't slow down the site.
54. As a developer, I want an MCP connection to my local database, so that I can look into problems while developing.
55. As an operator, I want an MCP connection to production that works only while I have an SSH tunnel open, so that Postgres is never exposed to the internet.
56. As a developer, I want the two connections clearly named, so that I never mistake production for local.

### Keeping it working

57. As a developer, I want CI to run the stack with observability on, against a stand-in for Grafana Cloud, so that a change that leaks personal data or breaks a trace fails the build.
58. As a developer, I want CI to fail when a dashboard or alert uses a metric that is no longer sent, so that panels don't go empty unnoticed.
59. As an operator, I want written steps for the account, the imports, the notification setting, the outside check and the tunnel, so that I can repeat them for production.

## Implementation Decisions

### Overall shape

- **Grafana Cloud, free plan, one stack in an EU region,** for both environments. Every signal carries an `environment` label (`local` by default, `production` on the VPS) and a service name.
- **Two new containers behind a Compose profile named `observability`:** the collector (Grafana Alloy) and a filtering Docker proxy. Images are pinned by digest like the others.
- **One switch.** The profile is chosen in the environment file, and the same setting gives the server and the workers the collector's address. Without an address they set up no exporter at all.
- **New settings,** all optional unless observability is on:
  - Grafana Cloud's OTLP endpoint, instance ID and access token, which only the collector gets
  - the environment name, `OBSERVABILITY_ENVIRONMENT`
  - `MONITOR_DB_PASSWORD` and `DEBUG_DB_PASSWORD`, following the same rules as the worker role's password
- **The example environment file lists the settings with empty values.** When this is built, random passwords are added to the developer's own environment file without being printed. That file stays ignored by git.

```
server ─┐ OTLP: traces, metrics
worker ─┤
        ▼
      Alloy ──HTTPS, OTLP──▶ Grafana Cloud
        ▲ ▲ ▲
        │ │ └── host: one file with its network traffic, read-only
        │ └──── Postgres statistics, as uw_monitor
        └────── docker-proxy ──▶ Docker socket
                (container logs, container metrics)
```

- **Everything leaves through one OTLP endpoint.** The collector turns container logs and scraped metrics into OTLP too. That means one set of credentials, and one place CI can redirect to its stand-in.
- **Networks:**
  - The server and the workers reach the collector over a new internal network.
  - The collector joins the database network, a private network with the Docker proxy, and one network with internet access.
  - The workers, Postgres and the Docker proxy stay without a route to the internet.

### Failure behaviour

- **Telemetry never blocks or fails the app.** Traces and metrics are sent in the background from bounded buffers, and dropped when those are full or the collector is away.
- Failed exports are logged at most once a minute, not once per attempt.
- Shutting down waits only a few seconds to send what is left.
- The app containers don't depend on the collector to start, and it can be restarted on its own.
- The collector retries Grafana Cloud for a limited time from a bounded buffer. It has a memory limit.

### Privacy rules

- **Tokens never enter telemetry.** Spans carry the API operation's route pattern and never a raw URL or query string. Headers aren't recorded. The existing redaction in the server's and Caddy's logs stays.
- **SQL in spans is the statement text with placeholders,** never the arguments.
- **Caddy's logs lose personal data twice.** Caddy removes IP addresses, ports and headers from the output the collector reads (see Logs). The collector then passes on only an allow-list: time, level, message, method, host, path without the query, status, size and duration, plus the error text for errors. A line that can't be parsed is dropped, not passed on.
- **Postgres's `DETAIL` lines are dropped in the collector,** because they can quote whole rows. They stay on the host.
- **Not sent:** alliance names, uploaded file names, OCR texts and prices. Alliance, observation and job IDs may appear in logs and traces, but never as metric labels.

### Traces

- **OpenTelemetry in the server and the worker,** exporting to the collector only. Every API request is traced, without sampling. Health checks and the web app's static files aren't.
- **The server always starts a new trace.** Trace headers sent by a client are ignored, so outsiders can't join or steer traces.
- **Schema change:** a job gets a nullable trace context, in the W3C format. It is written with the job when an upload is stored.
- **`claim_job` also returns the trace context and the time the job was queued.** Its return type changes, so the migration drops and recreates the function, and the existing role setup grants it again. A worker of the previous version keeps working, because it names the columns it reads.
- **The worker role gets no new permissions.** It still may only call the four queue functions.
- **Every attempt is a child of the upload request's span.** An upload with several files is one trace with several jobs. A job without a trace context starts its own trace.
- **The wait in the queue is a span of its own,** from the queued time to the first claim. Later attempts don't repeat it.
- **Spans in the worker:** the attempt, choosing the frames of a video, each frame or image read, the stages the pipeline already times (load, classify, segment, OCR), the fallback, and saving the result. A stage that runs many times within one image is one span with the total time and the number of reads.
- **Attributes on a job's spans:** observation ID, job ID, attempt, kind, engine and outcome.

### Logs

- **The collector reads the containers' output through the Docker proxy.** The apps don't send logs themselves, so crash output is included, and `docker compose logs` works as before.
- **The worker logs one JSON object per line** with the server's field names: `time`, `level`, `msg`. Job ID, attempt and observation ID are fields. Exceptions are one field, not extra lines. Libraries' log lines and setup errors use the same format.
  - Libraries in C and C++ print past Python's logging, so a small parent process reads the job loop's output and turns such lines into log lines. It also logs when the job loop crashes.
- **The worker's command-line tool keeps its current output.** Only the job loop's logging changes.
- **The server and the worker add the trace and span ID** to every line written within a request or a job. The server's access log line also gets the route pattern.
- **Labels stay few:** environment, service, level. Everything else is searched in the line. They are sent under OpenTelemetry's names, so in Grafana they are called `deployment_environment_name`, `service_name` and `detected_level`.
- **Docker rotates every container's log files:** at most 5 files of 10 MB each, so 50 MB per container. When the limit is reached, the oldest file is deleted.
  - It is set once in the Compose file and shared by all services, including the collector and the Docker proxy. It applies whether or not observability is on.
  - Docker applies it only to newly created containers, so existing ones have to be recreated once.
  - The limit is by size, not by age: on a quiet site, lines may stay for months. No container's output may therefore hold IP addresses.
- **Caddy writes its log twice:**
  - **To its output, without personal data:** the filter that already removes tokens also removes IP addresses, ports and all headers. `docker compose logs caddy` shows this version, and it is the only one the collector can read.
  - **In full, except for tokens, to a file in a volume of its own,** for looking into abuse on the host. Only the operator reads it, through the Caddy container.
  - This covers failed requests too. Their error text is a field of the access log line and not a line of its own, because it can name the client's address, and Caddy can't filter the message of a line. In the output, addresses in it are replaced.
- **No entry in Caddy's full log gets older than 14 days.** Caddy's age limit alone doesn't ensure that, because it deletes only files that have been rotated, and only when the next rotation happens. So:
  - the file is rotated every day at midnight UTC, even without requests, and also when it reaches 10 MB
  - rotated files are compressed, at most 13 are kept, and an age limit of 12 days covers days on which Caddy didn't run
  - before Caddy starts, a file last written on an earlier day is rotated under the time of its last entry. Caddy would count its age from the next midnight on.
  - on a busy site, the number of files can delete entries sooner than after 14 days

### Metrics

- **Server:**
  - request count and duration by method, route pattern and status, with a bucket boundary at 2 seconds, which the alert needs
  - upload sizes, accepted and rejected files by reason, and refused requests by problem type (full queue, alliance creation limit)
  - database connection pool, Go runtime
  - jobs waiting, jobs in processing, age of the oldest waiting job, total size of uploaded files, and the configured number of workers. The server reads these from the database when metrics are collected. A job whose lease has run out counts as waiting.
- **Worker:**
  - attempts by kind and outcome: done, unreadable file, internal error, taken over
  - claims by attempt number
  - processing time by kind, time per stage, reads by engine, fallback reads by trigger, and confidence
  - every counter starts at zero for each known label value, so that the first error counts as an increase
- **Database,** collected by the collector as `uw_monitor`:
  - reachability, connections, transactions, cache hits, locks, deadlocks, longest open transaction, vacuum, and table and database sizes
  - the 50 most time-consuming queries, with calls and time. Their text has placeholders instead of values.
- **Host:** CPU, memory, disk and network. **Containers:** CPU, memory, network and start time.
- **An allow-list decides which host, container and database metrics are sent.** The goal is under 5,000 series, half of the free plan's 10,000.

### Database roles

- **The server creates both roles at startup,** the way it creates `uw_worker`, and `server migrate` does too. Each role exists only if its password is set. If a password is removed later, the next start takes away the role's login.
- **`uw_monitor`** may read Postgres's statistics and none of the app's tables.
- **`uw_debug`** may only `SELECT`:
  - all columns of every table, except in the alliances and edit token tables. There it may read everything but the token hashes and the encrypted member token. `SELECT *` on those two tables is therefore refused.
  - its transactions are read-only by default, and its statements are stopped after 30 seconds
  - a table added later is hidden until it is granted. A test fails while a table is neither granted nor listed as hidden, so that this is always a decision.
- **Query statistics** need the `pg_stat_statements` extension. Compose loads it into Postgres, which takes one restart, and the server creates the extension together with `uw_monitor`. Tracking of utility statements is off, so that statements that set role passwords are never recorded.

### Access to Docker and the host

- **Only the Docker proxy mounts the Docker socket.** It has no published port, and only the collector can reach it.
- **It filters by method and path.** It allows the `GET` requests needed to list and inspect containers, list networks (Alloy does so whenever it lists containers), read logs and statistics, follow events, and read Docker's version and system information. It also serves one page of its own, `/metrics`: what each container uses, in Prometheus's format, which it writes from Docker's statistics. Everything else gets a 403: every write, running commands in a container, and exporting a container's files.
- **The collector runs without privileged mode and without extra capabilities.** It gets one file of the host, read-only: the traffic of its network interfaces. The host's other figures are visible in every container. It never gets the host's whole disk, because that would include the environment file and the uploads.
- **Container metrics come from Docker's statistics and not from cAdvisor,** which would need control of the host (see the comments in ticket 07). That way no metric had to be left out.

### Health endpoint

- **The server answers `GET /healthz`,** outside the API and its contract. It needs no token and is never cached.
- **The answer is JSON with the state of the database and the workers,** each `ok` or `down`:
  - 200 when the database can be reached within 2 seconds. Workers being down doesn't change that, because prices, routes and uploads still work.
  - 503 when the database can't be reached. The workers' state is then `unknown`.
  - it shows no counts, names, versions or error texts, because it is public
- **How the server knows about the workers:** `claim_job` and `extend_job` record when each worker was last seen. An idle worker claims every 10 to 30 seconds, and a working one extends its lease every 40 seconds.
  - `workers` is `ok` while at least one worker was seen in the last 2 minutes
  - records older than a day are removed
  - it takes a migration, but no change to the worker and no new permissions for its role
- It works whether or not observability is on. Requests to it aren't traced, and the collector drops them from Caddy's logs.

### Dashboards

- **Five dashboards as JSON files in the repository, imported by hand** in Grafana. Each has a fixed ID, so that links between them work, and an `environment` variable. No Terraform and no Git Sync.
- They are custom-made and small, not community dashboards.
- **Links:** request panels open the traces of that operation, job panels open the traces of that kind, and traces and logs link to each other by trace ID.
- What each dashboard shows is in user stories 30 to 37.

### Alerts

- **All alert rules are in one file in Prometheus format, imported by hand,** with fixed IDs. Most rules are evaluated separately for each environment. The rules marked "production" look only at production data, so shutting down a laptop doesn't set them off.
- **The rule about missing production data fires from the first import until production exists.** That is accepted: there is no second file and no switch for it.

| Environment | Area | Fires when |
| ----------- | ---- | ---------- |
| each | Host | disk over 80% full (warning), over 90% (critical) |
| each | Host | less than 10% of memory available for 10 minutes |
| each | Containers | a container starts more than 3 times in 15 minutes |
| each | Server | within 5 minutes, more than 5% of requests **and** at least 5 requests fail with a 5xx |
| each | Server | the 95th percentile of price or route requests is over 2 seconds for 10 minutes |
| each | Worker | the oldest waiting job has waited over 15 minutes |
| each | Worker | an attempt fails because of an internal error, or a job reaches its third and last attempt |
| each | Database | over 80% of the allowed connections are in use |
| each | Database | a transaction has been open for over 5 minutes |
| production | Database | Postgres can't be reached for 2 minutes |
| production | Any | the server or the collector has sent nothing for 5 minutes, or fewer workers report than are configured |
| production | Site | the outside check fails twice in a row, from both locations |

- **A failed job's alert stays for an hour,** because nothing is sent and a single failure would otherwise be gone before anyone looks.
- **High CPU is not an alert,** because OCR is meant to use the whole CPU.
- **Nothing is sent.** Alerts appear only in Grafana. How to switch notifications off for good is settled first, in a real account (see Further Notes).

### Check from outside

- Grafana Cloud's synthetic monitoring calls the production health endpoint every 5 minutes from two locations, about 17,500 runs a month of 100,000 free ones. The operator sets it up by hand once production exists.

### MCP access

- **Two entries in the repository's shared MCP configuration,** `uw-db-local` and `uw-db-prod`, both as `uw_debug`. It contains no secrets. Passwords come from the developer's environment file, with separate settings for local and production.
- **The MCP server is a maintained one,** pinned to a version and run in its read-only mode if it has one. The role's permissions are the real protection.
- **Local:** an optional Compose override for development opens Postgres on the machine's loopback address only. The normal Compose file never publishes the port.
- **Production:** an SSH tunnel from the developer's machine to Postgres on the VPS. The port isn't published there, not even on loopback. A small helper opens the tunnel.
- The local ports differ from each other and from the test database's port.

### Documentation

- A README next to the Grafana files covers creating the account and token, switching observability on, importing and changing dashboards and alert rules, switching notifications off, the outside check and the free plan's limits.
- The main README gets the new containers in its architecture section. The server and worker READMEs get the new settings, roles, log format and health endpoint.
- The MCP connections and the tunnel are described with what the debug role can and can't see.

## Testing Decisions

- **Good tests check behaviour from outside:** what is sent, logged, answered or refused. They don't check how the instrumentation is wired up. No test needs a Grafana account.
- **Three seams were agreed. Two exist, and the third extends the existing Compose smoke test.**
- **1. The server over HTTP plus the queue functions (existing, main seam).** The harness already captures the log in memory. It captures spans and metrics the same way. Prior art: the access log test that looks for tokens, and the queue tests that act as the worker role. Cases:
  - no token appears in any span, metric or log line, for all the ways a token can be given that the access log test already covers
  - no client IP address or browser details appear in any of them either
  - a request gives one trace with its database queries and the route pattern, and a client's trace header is ignored
  - after an upload, `claim_job` returns that request's trace context and the queued time, also on a second attempt
  - log lines of a request carry its trace ID
  - queue figures are right with waiting, processing and expired jobs
  - `/healthz` answers 200 with both states `ok` after a worker has claimed or extended a job, and also after a claim that found none
  - it answers 200 with workers `down` when none was seen for 2 minutes, and 503 without a database
  - `uw_monitor` can read statistics and no table of the app
  - `uw_debug` can read what it should. It can't write, call the queue functions or read the token columns, and its time limit is set.
  - every table is either granted to `uw_debug` or listed as hidden
  - without the passwords the roles don't exist, and the server starts as before
  - with an unreachable collector, requests succeed and aren't delayed
- **2. The worker's job loop against a real Postgres (existing).** Spans, metrics and log lines are captured in memory. Prior art: the worker loop tests. Cases:
  - a job continues the trace it was queued with, on the first and on a later attempt, and a job without one starts its own
  - an image and a video give the stage spans, with one span per frame read and none per patch
  - done, unreadable and internal-error jobs get the right outcome in the span and the metrics
  - every log line is a JSON object with the shared fields. Lines of a job carry its IDs and trace ID, and an exception stays on one line.
- **3. The Compose smoke test with observability on (extended).** A stand-in OTLP receiver replaces Grafana Cloud and records what arrives. Prior art: the smoke test and its CI job. Cases:
  - one uploaded screenshot arrives as a single trace with spans of both the server and the worker
  - logs of the server, the worker, Postgres and Caddy arrive
  - nothing received contains the run's token, the client's IP address or a distinctive browser name sent by the test
  - the Docker proxy answers 403 to creating a container, running a command in one and exporting its files
  - with the receiver stopped, an upload is still processed
  - every metric used in a dashboard or alert rule arrived, under the name Grafana gives it. The few that can't occur in CI, such as those of the outside check, are listed as exceptions.
  - the number of series is under 5,000
- **The existing smoke test without the profile stays,** so the plain setup keeps being tested. Both runs also check that every container has the log size limit, that Caddy's output holds neither the client's IP address nor its browser name, and that Caddy's log file holds both but no token.
- **Checked by hand in Grafana Cloud,** as a checklist in the README:
  - each dashboard shows data for the local environment, and its links work
  - a provoked alert appears in Grafana, and no mail arrives
  - importing dashboards and rules a second time does what the README says
  - both MCP connections work, and a write is refused (production once it exists)
  - the outside check, once production exists

## Out of Scope

- **Sending alerts** by mail, chat or any other channel, and on-call features.
- **Setting up the production VPS.** Everything here is ready for it, but nothing is deployed.
- **Errors and page load times from members' browsers.**
- **Terraform, Git Sync or any automatic upload** of dashboards and alert rules.
- **Grafana Cloud's Database Observability product.** It can be added later. The statistics role and extension are part of what it needs.
- **Continuous profiling.**
- **Traces and metrics from Caddy.** Only its logs are collected.
- **Figures per alliance** in Grafana.
- **Moving the containers' secrets out of environment variables.** The collector could therefore read them through the Docker proxy (see Further Notes).
- **Backups, media retention and free-space checks on upload,** which stay out of scope as in the price server spec. The disk alert only makes the need visible.

## Further Notes

- **To settle first, in a real account or on Linux,** because the documentation left it open:
  - **Notifications:** how to make sure that nothing is ever sent. A new account may start with an e-mail contact point.
  - **Importing alert rules again:** whether it updates or duplicates them, with fixed IDs. If it duplicates them, the README says to delete the old folder first.
  - **Container metrics without privileged mode:** settled, see the comments in ticket 07.
  - **Two logs from Caddy:** settled, see the comments in ticket 02.
  - **The free plan's limits:** what happens above them, and how many alert rules it allows.
- **Free plan figures** from Grafana's pricing page on 2026-12-25: 10,000 active series, 50 GB of logs and 50 GB of traces per month, 14 days of retention for metrics, logs and traces, 3 users, 100,000 API check runs per month, no credit card.
- **Retention in Grafana needs no setting.** The free plan keeps everything for 14 days, which is also what is wanted. A paid plan would keep logs and traces for 30 days and metrics for 13 months.
- **What the Docker proxy doesn't prevent:** container details include environment variables. Someone who takes over the collector could read the passwords in them, but couldn't change or start anything in Docker.
- **Why the third attempt counts as an internal error:** when a worker dies on a job, it can't report the failure. After three such attempts the database gives the job up without any worker knowing. The claim of the last attempt is the only sign a worker can report.
- **On Docker Desktop,** the host dashboard shows Docker's Linux VM, not Windows. Container metrics are complete there too.
- **Thresholds are starting values,** to be adjusted once there is real traffic.
- **The user creates the Grafana Cloud account and the access token,** adds the token to the environment file and does the imports.
- **The decisions were made in a grilling session.**
