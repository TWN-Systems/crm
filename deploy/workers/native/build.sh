set -eu
cd "$(dirname "$0")"
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir build target/wasm32-unknown-unknown/release/crm_edge.wasm
sh workfold/build.sh
../node_modules/.bin/esbuild worker.mjs --bundle --format=esm --external:*.wasm --outfile=build/worker.mjs
sed -i 's|\./build/crm_edge_bg.wasm|./crm_edge_bg.wasm|g' build/worker.mjs
sed -i 's|\./build/crm_workfold_bg.wasm|./crm_workfold_bg.wasm|g' build/worker.mjs
