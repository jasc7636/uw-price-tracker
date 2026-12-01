package httpapi

import (
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"
)

// creationWindow is the time alliance creations are counted over.
const creationWindow = time.Hour

// creationLimiter allows each client at most limit alliance creations within
// any hour (a sliding window). It is kept in memory: a restart forgets it,
// which is fine for one server process.
type creationLimiter struct {
	limit int
	now   func() time.Time

	mu        sync.Mutex
	creations map[string][]time.Time // per client, its creations in the window, oldest first
	swept     time.Time              // when clients without recent creations were last dropped
}

func newCreationLimiter(limit int, now func() time.Time) *creationLimiter {
	return &creationLimiter{limit: limit, now: now, creations: map[string][]time.Time{}}
}

// reserve counts a creation by client if it is within the limit, and
// returns undo, which takes it back when the creation fails. If the client
// is at the limit, nothing is counted and retryAfter is how long until its
// oldest creation leaves the window.
func (l *creationLimiter) reserve(client string) (undo func(), retryAfter time.Duration, ok bool) {
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.swept) >= creationWindow {
		for c, times := range l.creations {
			if len(recent(times, now)) == 0 {
				delete(l.creations, c)
			}
		}
		l.swept = now
	}
	times := recent(l.creations[client], now)
	if len(times) >= l.limit {
		l.creations[client] = times
		return nil, times[0].Add(creationWindow).Sub(now), false
	}
	l.creations[client] = append(times, now)
	undo = func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		times := l.creations[client]
		if i := slices.Index(times, now); i >= 0 {
			l.creations[client] = slices.Delete(times, i, i+1)
		}
	}
	return undo, 0, true
}

// recent returns the times that lie within the window before now.
func recent(times []time.Time, now time.Time) []time.Time {
	i := 0
	for i < len(times) && !times[i].Add(creationWindow).After(now) {
		i++
	}
	return times[i:]
}

// clientOf names the client of r for rate limiting: its IP address, an
// IPv6 address by its /64 network, which usually belongs to one client.
//
// When the request comes from a private or loopback address, it came
// through the reverse proxy (Caddy on the Compose network), and the client
// is the last address in X-Forwarded-For: the one the proxy added. Earlier
// entries come from the client and could be anything. A request from a
// public address came directly, and its header is ignored.
func clientOf(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	ip = ip.Unmap()
	if ip.IsPrivate() || ip.IsLoopback() {
		if forwarded := r.Header.Values("X-Forwarded-For"); len(forwarded) > 0 {
			entries := strings.Split(forwarded[len(forwarded)-1], ",")
			if client, err := netip.ParseAddr(strings.TrimSpace(entries[len(entries)-1])); err == nil {
				ip = client.Unmap()
			}
		}
	}
	ip = ip.WithZone("")
	if ip.Is6() {
		return netip.PrefixFrom(ip, 64).Masked().String()
	}
	return ip.String()
}
