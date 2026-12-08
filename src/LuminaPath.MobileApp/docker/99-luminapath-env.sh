#!/bin/sh
set -eu

: "${LUMINAPATH_API_ENDPOINT:=/api}"
: "${LUMINAPATH_API_PROXY_TARGET:=http://api:8080}"

# Enforcing Content-Security-Policy for the served SPA document. Scripts are
# locked to same-origin (the Angular build emits no inline <script>); styles
# need 'unsafe-inline' because Angular/Ionic inject <style> tags at runtime;
# img-src allows https:/data: for external cover art. connect-src is 'self'
# because the API and SignalR hubs are proxied same-origin by default — override
# the whole policy via LUMINAPATH_CSP when the SPA talks to a different origin.
: "${LUMINAPATH_CSP:=default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'}"
export LUMINAPATH_CSP LUMINAPATH_API_PROXY_TARGET

# Escape backslashes and double quotes so arbitrary env values cannot break JS syntax.
ESCAPED_ENDPOINT=$(printf '%s' "${LUMINAPATH_API_ENDPOINT}" | sed 's/\\/\\\\/g; s/"/\\"/g')

cat >/usr/share/nginx/html/assets/env.js <<EOF
window.__LUMINAPATH_CONFIG__ = {
  apiEndpoint: "${ESCAPED_ENDPOINT}"
};
EOF

# Render from a read-only template so container restarts stay idempotent.
TEMPLATE_PATH="/etc/nginx/luminapath.conf.template"
if [ ! -f "${TEMPLATE_PATH}" ]; then
  TEMPLATE_PATH="/etc/nginx/conf.d/default.conf"
fi

envsubst '${LUMINAPATH_API_PROXY_TARGET} ${LUMINAPATH_CSP}' <"${TEMPLATE_PATH}" >/tmp/luminapath-nginx.conf
mv /tmp/luminapath-nginx.conf /etc/nginx/conf.d/default.conf
