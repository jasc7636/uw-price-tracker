package httpapi

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// creationLimiter allows each client at most max alliance creations within
// any window (a sliding window). It is kept in memory: a restart forgets
// it, which is fine for one server process.
type creationLimiter struct {
	max    int
	window time.Duration
	now    func() time.Time

	mu    sync.Mutex
	seen  map[string][]time.Time // per client, its creations in the window, oldest first
	swept time.Time              // when clients without recent creations were last dropped
}

func newCreationLimiter(max int, window time.Duration, now func() time.Time) *creationLimiter {
	return &creationLimiter{max: max, window: window, now: now, seen: map[string][]time.Time{}}
}

// allow counts a creation by client and reports whether it is within the
// limit. If not, nothing is counted and retryAfter is how long until the
// client's oldest creation leaves the window.
func (l *creationLimiter) allow(client string) (ok bool, retryAfter time.Duration) {
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.swept) >= l.window {
		for c, times := range l.seen {
			if len(l.recent(times, now)) == 0 {
				delete(l.seen, c)
			}
		}
		l.swept = now
	}
	times := l.recent(l.seen[client], now)
	if len(times) >= l.max {
		l.seen[client] = times
		return false, times[0].Add(l.window).Sub(now)
	}
	l.seen[client] = append(times, now)
	return true, 0
}

// recent returns the times that lie within the window before now.
func (l *creationLimiter) recent(times []time.Time, now time.Time) []time.Time {
	i := 0
	for i < len(times) && !times[i].Add(l.window).After(now) {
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
