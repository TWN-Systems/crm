#[path = "../upstream/workorder.rs"]
pub mod workorder;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn handoff(brand: &str, kind: &str, id: &str) -> Option<String> {
    if !matches!(brand, "webfold" | "tascloud") || !matches!(kind,"support"|"sales"|"issue"|"pull"|"deal"|"bugdrop"|"billing") {return None;}
    if id.is_empty() || id.len()>96 || !id.bytes().all(|c|c.is_ascii_alphanumeric() || c==b'-') {return None;}
    let reference=format!("crm:{brand}:{kind}:{id}");
    let order=workorder::WorkOrder::new(&format!("Review {kind} in {brand}"), &reference, "Review the sales signal in Nexus before taking any action.")
        .add_scope(&reference)
        .add_constraint("Internal review only. No sending, outreach, code execution or external changes.");
    serde_json::to_string(&order).ok()
}
