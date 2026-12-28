set -eu
cd "$(dirname "$0")"
rev=cab2e52cab79bb036d557589c4e28fd853403e83
mkdir -p upstream
if [ ! -f upstream/workorder.rs ]; then
  curl -fsSL "https://raw.githubusercontent.com/webfold-ai/workorder-types/$rev/src/workorder.rs" -o upstream/workorder.rs
fi
echo '26b625b27c85035d3f06946702ffecacca6d6f55d4bbf415732857e618619c7d  upstream/workorder.rs' | sha256sum -c -
cargo build --release --locked --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir ../build target/wasm32-unknown-unknown/release/crm_workfold.wasm
