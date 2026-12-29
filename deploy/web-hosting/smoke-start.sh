#!/bin/sh
# Starts the stand-in for the web hosting (compose.web-hosting.yaml), with the
# template filled in and a certificate of its own.
set -eu

template=/etc/web-hosting/htaccess.template
for placeholder in __VPS_DOMAIN__ __WEB_HOSTING_SECRET__; do
	if ! grep -v '^#' "$template" | grep -q "$placeholder"; then
		echo "$template has no $placeholder" >&2
		exit 1
	fi
done
sed "s/__VPS_DOMAIN__/$VPS_DOMAIN/; s/__WEB_HOSTING_SECRET__/$WEB_HOSTING_SECRET/" "$template" \
	> /usr/local/apache2/htdocs/.htaccess

openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=$DOMAIN" \
	-keyout /tmp/key.pem -out /tmp/certificate.pem 2> /dev/null

exec httpd-foreground -f /etc/web-hosting/httpd.conf
