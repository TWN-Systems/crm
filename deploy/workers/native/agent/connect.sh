set -eu
webfold=${1:?Pass the Webfold CRM hostname}
tascloud=${2:?Pass the Tasmanian Cloud CRM hostname}
for host in "$webfold" "$tascloud"; do
  case "$host" in *[!a-z0-9.-]*|.*|-*|*..*|*.) echo "Invalid CRM hostname" >&2; exit 1;; esac
done
[ "$webfold" != "$tascloud" ] || { echo "Expected separate CRM hosts" >&2; exit 1; }
cd "$(dirname "$0")"
command -v cloudflared >/dev/null
command -v codex >/dev/null
for brand in webfold tascloud; do
  if codex mcp get "crm-$brand" >/dev/null 2>&1; then
    echo "Inspect and remove existing crm-$brand before reconnecting." >&2
    exit 1
  fi
done
cargo install --locked --path .
bin=$(command -v crm-review)
for host in "$webfold" "$tascloud"; do
  cloudflared access login "https://$host"
done
codex mcp add crm-webfold -- "$bin" "$webfold" webfold
codex mcp add crm-tascloud -- "$bin" "$tascloud" tascloud
