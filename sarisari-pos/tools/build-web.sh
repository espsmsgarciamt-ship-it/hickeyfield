#!/usr/bin/env bash
# Makes a zip to publish the app as a web page on Firebase Hosting (free plan).
# Usage: tools/build-web.sh out.zip   (needs js/firebase-config.js for the online store)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
out=$(realpath -m "${1:?output zip}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
site="$work/sarisari-web"
mkdir -p "$site/public"
cp -r "$here/index.html" "$here/style.css" "$here/js" "$here/vendor" "$site/public/"
# Pages are checked again on every visit, so an update shows at once.
cat > "$site/firebase.json" <<'JSON'
{
  "hosting": {
    "public": "public",
    "headers": [{ "source": "**", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] }]
  }
}
JSON
rm -f "$out"
(cd "$work" && zip -qr "$out" sarisari-web)
