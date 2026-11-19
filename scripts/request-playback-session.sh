#!/usr/bin/env bash
# Request a playback session directly from the episode provider.
# Usage: ./scripts/request-playback-session.sh "https://example.com/board/1/2"
# Optional: TOKEN_URL overrides the session endpoint; CURL_INSECURE=1 disables
# TLS verification only for diagnosing a local certificate-chain problem.

set -euo pipefail

PAGE_URL="${1:-}"
if [[ -z "$PAGE_URL" ]]; then
	echo "Usage: $0 EPISODE_URL" >&2
	exit 2
fi

for command_name in curl python3; do
	if ! command -v "$command_name" >/dev/null 2>&1; then
		echo "Required command not found: $command_name" >&2
		exit 2
	fi
done

ORIGIN="$(python3 - "$PAGE_URL" <<'PY'
import sys
from urllib.parse import urlsplit

url = urlsplit(sys.argv[1])
if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password:
    raise SystemExit("A valid HTTP(S) episode URL without credentials is required.")
print(f"{url.scheme}://{url.netloc}")
PY
)"
TOKEN_URL="${TOKEN_URL:-${ORIGIN}/api/create_session.php}"
USER_AGENT='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

CURL_ARGS=(
	--location
	--silent
	--show-error
	--connect-timeout 10
	--max-time 35
)
if [[ "${CURL_INSECURE:-0}" == "1" ]]; then
	echo "WARNING: TLS certificate verification is disabled for this diagnostic request." >&2
	CURL_ARGS+=(--insecure)
fi

PAGE_HTTP="$(curl "${CURL_ARGS[@]}" \
	--output "$WORK_DIR/page.html" \
	--write-out '%{http_code}' \
	--user-agent "$USER_AGENT" \
	--header 'Accept: application/json, text/javascript, text/html, */*; q=0.01' \
	--header 'Accept-Language: ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7' \
	--header 'Cache-Control: no-cache' \
	--header 'Pragma: no-cache' \
	--header "Referer: ${ORIGIN}/" \
	"$PAGE_URL")"
echo "PAGE_HTTP=$PAGE_HTTP"
if [[ ! "$PAGE_HTTP" =~ ^2[0-9][0-9]$ ]]; then
	echo "Episode page request failed." >&2
	exit 1
fi

python3 - "$WORK_DIR/page.html" "$WORK_DIR/payload.json" <<'PY'
import json
import sys
from html.parser import HTMLParser

class SessionParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.session = None

    def handle_starttag(self, tag, attrs):
        if self.session is not None:
            return
        for key, value in attrs:
            if key.lower() == "data-session1" and value:
                self.session = value
                break

parser = SessionParser()
with open(sys.argv[1], encoding="utf-8", errors="replace") as source:
    parser.feed(source.read())
if not parser.session:
    raise SystemExit("data-session1 was not found in the episode page.")
try:
    payload = json.loads(parser.session)
except json.JSONDecodeError:
    raise SystemExit("data-session1 is not valid JSON.")
if not isinstance(payload, dict):
    raise SystemExit("data-session1 must contain a JSON object.")
with open(sys.argv[2], "w", encoding="utf-8") as output:
    json.dump(payload, output, ensure_ascii=False, separators=(",", ":"))
print("SESSION_PAYLOAD=FOUND")
PY

SESSION_HTTP="$(curl "${CURL_ARGS[@]}" \
	--output "$WORK_DIR/session.json" \
	--write-out '%{http_code}' \
	--request POST \
	--user-agent "$USER_AGENT" \
	--header 'Accept: application/json, text/javascript, text/html, */*; q=0.01' \
	--header 'Accept-Language: ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7' \
	--header 'Cache-Control: no-cache' \
	--header 'Pragma: no-cache' \
	--header 'X-Requested-With: XMLHttpRequest' \
	--header 'Sec-Fetch-Dest: empty' \
	--header 'Sec-Fetch-Mode: cors' \
	--header 'Sec-Fetch-Site: same-origin' \
	--header 'Content-Type: application/json' \
	--header "Origin: ${ORIGIN}" \
	--header "Referer: ${PAGE_URL}" \
	--data-binary "@$WORK_DIR/payload.json" \
	"$TOKEN_URL")"
echo "SESSION_HTTP=$SESSION_HTTP"
if [[ ! "$SESSION_HTTP" =~ ^2[0-9][0-9]$ ]]; then
	echo "Playback session request failed." >&2
	exit 1
fi

python3 - "$WORK_DIR/session.json" "$ORIGIN" <<'PY'
import json
import sys
import time
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

with open(sys.argv[1], encoding="utf-8") as source:
    try:
        data = json.load(source)
    except json.JSONDecodeError:
        raise SystemExit("The session endpoint returned non-JSON content.")
if not isinstance(data, dict) or data.get("success") is not True:
    raise SystemExit("The session endpoint did not return success=true.")
raw_url = data.get("player_url")
token = data.get("t")
signature = data.get("sig")
expires = data.get("expires")
if not isinstance(raw_url, str) or token is None or signature is None:
    raise SystemExit("The session response is missing player_url, t, or sig.")
player_url = urlsplit(urljoin(sys.argv[2] + "/", raw_url))
if player_url.scheme not in ("http", "https") or not player_url.hostname or player_url.username or player_url.password:
    raise SystemExit("The session endpoint returned an invalid player URL.")
query = [(key, value) for key, value in parse_qsl(player_url.query, keep_blank_values=True) if key not in ("t", "sig")]
query.extend((("t", str(token)), ("sig", str(signature))))
full_url = urlunsplit(player_url._replace(query=urlencode(query)))
print("SESSION_SUCCESS=true")
try:
    remaining = int(expires) - int(time.time())
    print(f"EXPIRES_UNIX={int(expires)}")
    print(f"REMAINING_SECONDS={remaining}")
except (TypeError, ValueError):
    print("EXPIRES_UNIX=UNKNOWN")
print(f"PLAYER_URL={full_url}")
print("NOTE: This signed URL is short-lived. Do not share it or save it in logs.")
PY
