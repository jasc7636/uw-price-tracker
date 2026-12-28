# 06 — The stack runs over IPv4 and IPv6

**What to build:** The stack runs on a host with IPv4, with IPv6, or with both. Members can connect over either, and each client is seen with its own address. On a host with only IPv6, Caddy gets its certificate and the collector reaches Grafana Cloud. See the spec, section "Docker networks".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] The network that Caddy publishes its ports on, and the one the collector reaches Grafana Cloud over, have IPv6. The internal networks have no route to the outside, as before.
- [ ] The smoke test in CI reaches the app over IPv4 and over IPv6.
- [ ] It checks in Caddy's full log that a client over IPv6 has its own address and not Docker's.
- [ ] The limit on new alliances counts IPv6 clients separately by their network, as the server README describes. Its note about Docker without IPv6 is updated.
- [ ] Caddy's output still has no addresses, now also checked for IPv6 clients.
- [ ] The local stack starts as before with Docker Desktop on Windows, also on a computer without IPv6.
- [ ] The README names the oldest Docker version that this works with, and says how existing networks are replaced when updating, without losing data.

Certificates and Grafana Cloud from a host with only IPv6 can't be tested in CI. They are part of ticket 10.
