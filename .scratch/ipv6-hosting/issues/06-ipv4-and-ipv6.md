# 06 — The stack runs over IPv4 and IPv6

**What to build:** The stack runs on a host with IPv4, with IPv6, or with both. Members can connect over either, and each client is seen with its own address. On a host with only IPv6, Caddy gets its certificate and the collector reaches Grafana Cloud. See the spec, section "Docker networks".

**Blocked by:** None — can start immediately

**Status:** done

- [x] The network that Caddy publishes its ports on, and the one the collector reaches Grafana Cloud over, have IPv6. The internal networks have no route to the outside, as before.
- [x] The smoke test in CI reaches the app over IPv4 and over IPv6.
- [x] It checks in Caddy's full log that a client over IPv6 has its own address and not Docker's.
- [x] The limit on new alliances counts IPv6 clients separately by their network, as the server README describes. Its note about Docker without IPv6 is updated.
- [x] Caddy's output still has no addresses, now also checked for IPv6 clients.
- [x] The local stack starts as before with Docker Desktop on Windows, also on a computer without IPv6.
- [x] The README names the oldest Docker version that this works with, and says how existing networks are replaced when updating, without losing data.

Certificates and Grafana Cloud from a host with only IPv6 can't be tested in CI. They are part of ticket 10.

## Comments

`edge` and `telemetry` have `enable_ipv6: true` in `compose.yaml`. The smoke test has a new option, `--addresses`: it connects over addresses of its own host, and each time from the same address. CI gives the runner four addresses for that.

**Tried out on 2026-12-28**, on throwaway Linux hosts (Docker in Docker):

| Docker, Compose | Result |
| --- | --- |
| 27.0.3, 2.29.0 | The smoke test passes. With the old networks, it fails because an IPv6 client has Docker's address. |
| 29.10.1, 5.8.0 | The smoke test passes, also with observability. |
| 26.1.4 | `docker compose up` stops: no IPv6 address pool. |
| 27.0.3 and 29, IPv6 switched off by `sysctl` | A small stack with such a network starts and answers over IPv4. |

- **27.0.1 is named as the oldest version** because of its release notes: since then, Docker chooses the IPv6 addresses itself and `ip6tables` is on by default. The oldest version it ran with is 27.0.3.
- **Updating:** Compose 5.8.0 replaces the networks with a plain `up -d`. Compose 2.29.0 keeps the old ones and says nothing. According to the release notes, that changed in 2.31.0. `down` and `up` work with both. The database was still there each time.
- **A host with only IPv6,** simulated with a Docker network without IPv4: Caddy reached a server outside, the collector delivered logs and metrics to a stand-in, and a client on another machine had its own address in the full log. The real thing is part of ticket 10.
- **Docker Desktop 4.97 on Windows:** the stack starts and the smoke test passes over IPv4. The computer itself has IPv6, so one without it is only covered by the hosts with IPv6 switched off.
- **Not tested:** a Linux host that starts with `ipv6.disable=1`. Docker's release notes say that it can't create networks with IPv6 when `ip6tables` doesn't work.
- **To check in ticket 10:** how the VPS gets its IPv6 route. Docker has the host forward IPv6, and the kernel then ignores router advertisements unless `accept_ra` is `2`. The README describes it. The smoke test in CI has not run yet with this change.
