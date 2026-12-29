#!/bin/sh
# Starts Caddy, after checking the web hosting's secret, and after rotating a full log that was last
# written on an earlier day (UTC).
#
# Caddy rotates at midnight only while it runs, and names the rotated file after the time of the
# rotation. A file left behind by a stopped Caddy would be rotated at the next midnight and be kept
# as if all of its entries were from that day. Here it gets the time of its last entry instead, so
# the age limit in the Caddyfile deletes it in time.
set -eu

# Only characters that mean the same in the .htaccess. A secret that is too weak must not go unnoticed.
secret=${WEB_HOSTING_SECRET:-}
case $secret in
*[!0-9A-Za-z]*) valid= ;;
*) valid=yes ;;
esac
if [ -n "$secret" ] && { [ -z "$valid" ] || [ "${#secret}" -lt 32 ]; }; then
	echo "WEB_HOSTING_SECRET must be at least 32 letters and digits (e.g. openssl rand -hex 32)" >&2
	exit 1
fi

log=/var/log/caddy/full.log
if [ -s "$log" ] && [ "$(date -u -r "$log" +%F)" != "$(date -u +%F)" ]; then
	# The name Caddy gives rotated files. It compresses this one, too.
	mv "$log" "${log%.log}-$(date -u -r "$log" +%Y-%m-%dT%H-%M-%S).000-start.log"
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
