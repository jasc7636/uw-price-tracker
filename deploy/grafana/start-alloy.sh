#!/bin/sh
# Starts the collector, or stops with a clear message if its settings are missing.
set -eu

missing=
for name in GRAFANA_CLOUD_OTLP_ENDPOINT GRAFANA_CLOUD_INSTANCE_ID GRAFANA_CLOUD_TOKEN; do
	eval "value=\${$name:-}"
	[ -n "$value" ] || missing="$missing $name"
done
if [ -n "$missing" ]; then
	echo "The collector can't start. Observability is switched on, but these settings are empty in .env:$missing. See deploy/grafana/README.md." >&2
	exit 1
fi

# Without --disable-reporting, Alloy sends usage statistics to Grafana Labs.
exec /bin/alloy run --disable-reporting --storage.path=/var/lib/alloy/data /etc/alloy/config.alloy
