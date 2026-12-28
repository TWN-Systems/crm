set -eu
host=${1:?Pass the CRM hostname without a scheme}
case "$host" in *[!a-zA-Z0-9.-]*|.*|-*|*..*|*.) echo "Invalid CRM hostname" >&2; exit 1;; esac
cd "$(dirname "$0")"
command -v cloudflared >/dev/null
command -v codex >/dev/null
cargo install --locked --path .
bin=$(command -v crm-review)
cloudflared access login "https://$host"
for brand in webfold tascloud; do
  if codex mcp get "crm-$brand" >/dev/null 2>&1; then
    echo "Existing crm-$brand registration retained. Check its host with codex mcp get crm-$brand."
  else
    codex mcp add "crm-$brand" -- "$bin" "$host" "$brand"
  fi
done
