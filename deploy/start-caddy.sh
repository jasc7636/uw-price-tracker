#!/bin/sh
# Starts Caddy, after rotating a full log that was last written on an earlier day (UTC).
#
# Caddy rotates at midnight only while it runs, and names the rotated file after the time of the
# rotation. A file left behind by a stopped Caddy would be rotated at the next midnight and be kept
# as if all of its entries were from that day. Here it gets the time of its last entry instead, so
# the age limit in the Caddyfile deletes it in time.
set -eu

log=/var/log/caddy/full.log
if [ -s "$log" ] && [ "$(date -u -r "$log" +%F)" != "$(date -u +%F)" ]; then
	# The name Caddy gives rotated files. It compresses this one, too.
	mv "$log" "${log%.log}-$(date -u -r "$log" +%Y-%m-%dT%H-%M-%S).000-start.log"
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
