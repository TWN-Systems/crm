use serde_json::{json, Value as V};
use wasm_bindgen::prelude::*;

fn user(email: &V) -> V {
    json!({"id":email,"email":email,"name":email,"image":null})
}

fn cents(amount: &str) -> Option<i64> {
    let (whole, frac) = amount.split_once('.').unwrap_or((amount, ""));
    if whole.len() > 10
        || frac.len() > 2
        || !whole
            .bytes()
            .chain(frac.bytes())
            .all(|x| x.is_ascii_digit())
    {
        return None;
    }
    format!("{whole}{frac:0<2}")
        .parse()
        .ok()
        .filter(|_| !whole.is_empty())
}

fn project(record: &V) -> V {
    let mut row = record["data"].clone();
    row["enrichmentStatus"] = json!("SKIPPED");
    row["queued"] = json!(false);
    for (k,v) in json!({"id":record["id"],"revision":record["rev"],"owner":user(&record["owner"]),"ownerId":record["owner"],"createdAt":record["createdAt"],"updatedAt":record["updated"],"fields":{},"contacts":[],"deals":[],"stageHistory":[],"activities":[],"lastActivityAt":null,"archivedAt":null,"contactCount":0,"openDealCount":0}).as_object().unwrap(){row[k]=v.clone()}
    if record["archived"] == 1 {
        row["archivedAt"] = record["updated"].clone()
    }
    if record["kind"] == "deal" {
        let n = cents(row["amount"].as_str().unwrap_or(""));
        row["baseAmountCents"] = json!(n);
        row["amountCents"] = json!(n);
        row["stageChangedAt"] = record["data"]["stageChangedAt"].clone();
    }
    row
}

fn handle(ctx: &V) -> Result<V, &'static str> {
    let db = &ctx["db"];
    let input = &ctx["input"];
    let path = ctx["path"].as_str().ok_or("Invalid path")?;
    let records = db["records"].as_array().ok_or("Missing records")?;
    let me = user(&db["actor"]);
    let stages = ctx["stages"].as_array().ok_or("Missing stages")?;
    let open = |r: &&V| r["kind"] == "deal" && stages.contains(&r["data"]["stage"]);
    let active = || records.iter().filter(|r| r["archived"] == 0);
    let linked = |r: &V| {
        let mut row = project(r);
        if let Some(co) =
            active().find(|co| co["kind"] == "company" && co["id"] == row["companyId"])
        {
            row["company"] = project(co)
        }
        row
    };
    let (resource, method) = path.split_once('.').ok_or("Invalid procedure")?;
    if ctx["write"] != true {
        match path {
            "fields.filters" | "fields.list" | "savedViews.list" => return Ok(json!([])),
            "users.me" => return Ok(me),
            "users.list" => return Ok(json!([me])),
            "workspace.get" => {
                let web = db["brand"] == "webfold";
                return Ok(json!({"id":db["brand"],"slug":db["brand"],"canRename":true,
                "name":db["profile"]["name"].as_str().unwrap_or(if web{"Webfold"}else{"Tasmanian Cloud"}),
                "website":db["profile"]["website"].as_str().unwrap_or(if web{"webfold.ai"}else{"tasmanian.cloud"}),"reportingCurrency":"AUD"}));
            }
            "currency.settings" => {
                return Ok(json!({"reportingCurrency":"AUD","rates":[],"currencies":["AUD"]}))
            }
            "dashboard.summary" => {
                let mine = |r: &&V| input["scope"] == "everyone" || r["owner"] == db["actor"];
                let mut deals: Vec<_> = active().filter(mine).filter(open).map(linked).collect();
                let amount = |d: &V| d["amountCents"].as_i64().unwrap_or_default();
                deals.sort_by_key(|d| std::cmp::Reverse(amount(d)));
                let buckets:Vec<_>=stages.iter().map(|stage|{
 let group=deals.iter().filter(|d|d["stage"]==*stage);
 json!({"stage":stage,"count":group.clone().count(),"valueCents":group.map(amount).sum::<i64>()})
 }).collect();
                let closing = deals.iter().filter(|d| {
                    d["expectedCloseDate"]
                        .as_str()
                        .is_some_and(|s| s.starts_with(ctx["months"][5].as_str().unwrap_or("-")))
                });
                let past_due:Vec<_>=active().filter(mine).filter(|r|r["kind"]=="activity"&&r["data"]["type"]=="TASK"&&r["data"]["done"]!="yes"&&r["data"]["due"].as_str().is_some_and(|d|!d.is_empty()&&d<ctx["today"].as_str().unwrap_or(""))).map(|r|json!({"id":r["id"],"subject":r["data"]["name"],"dueAt":r["data"]["due"]})).collect();
                let all: Vec<_> = active()
                    .filter(mine)
                    .filter(|r| r["kind"] == "deal")
                    .map(linked)
                    .collect();
                let same = |v: &V, m: &str| v.as_str().is_some_and(|d| d.starts_with(m));
                let won = |m: &str| {
                    let items = all
                        .iter()
                        .filter(|d| d["stage"] == "CLOSED_WON" && same(&d["stageChangedAt"], m));
                    json!({"count":items.clone().count(),"valueCents":items.map(amount).sum::<i64>()})
                };
                let months = ctx["months"]
                    .as_array()
                    .filter(|x| x.len() == 6)
                    .ok_or("Invalid months")?;
                let trend:Vec<_>=months.iter().filter_map(V::as_str).map(|m|json!({"month":m,"won":won(m)["valueCents"],"created":all.iter().filter(|d|same(&d["createdAt"],m)).map(amount).sum::<i64>()})).collect();
                let closed = all.iter().filter(|d| {
                    d["stageChangedAt"].as_str() >= ctx["since"].as_str()
                        && !stages.contains(&d["stage"])
                });
                let wins = closed.clone().filter(|d| d["stage"] == "CLOSED_WON");
                let n = wins.clone().count();
                let total = closed.count();
                let performance = json!({"windowDays":90,"wins":n,"losses":total-n,"winRate":(total>0).then(||n as f64/total as f64),"avgDealCents":(n>0).then(||wins.map(amount).sum::<i64>()/n as i64),"avgCycleDays":null});
                let recent:Vec<_>=active().filter(mine).filter(|r|r["kind"]=="activity").take(10).map(|r|json!({"id":r["id"],"type":r["data"]["type"],"subject":r["data"]["name"],"body":r["data"]["description"],"createdBy":user(&r["owner"]),"createdAt":r["createdAt"]})).collect();
                return Ok(
                    json!({"overdueTasks":past_due,"performance":performance,"trend":trend,"unconverted":{"count":0,"currencies":[]},"wonThisMonth":won(months[5].as_str().unwrap_or("-")),"wonPrevMonth":won(months[4].as_str().unwrap_or("-")),"scope":input["scope"],"reportingCurrency":"AUD","pipeline":{"stages":buckets,"totalCents":deals.iter().map(amount).sum::<i64>(),"totalDeals":deals.len()},"closingThisMonthTotal":{"count":closing.clone().count(),"valueCents":closing.map(amount).sum::<i64>()},"recentActivity":recent,"biggestOpen":deals.iter().take(5).collect::<Vec<_>>() }),
                );
            }
            _ => {}
        }
    }
    if path == "workspace.update" && ctx["write"] == true {
        return Ok(json!({"action":"workspace","name":input["name"],"website":input["website"]}));
    }
    if path == "agent.review" && ctx["write"] != true {
        let r = active()
            .find(|r| r["id"] == input["id"])
            .ok_or("Record missing")?;
        let d = &r["data"];
        let mut items = Vec::new();
        let checks: &[&str] = match r["kind"].as_str() {
            Some("deal") => &["amount", "expectedCloseDate"],
            Some("company") => &["domain", "industry"],
            Some("contact") => &["companyId", "title"],
            _ => return Err("Unsupported record"),
        };
        for k in checks {
            if d[*k].as_str().unwrap_or("").is_empty() {
                items.push(format!(
                    "Check the {} for this record",
                    match *k {
                        "companyId" => "linked company",
                        "expectedCloseDate" => "expected close date",
                        other => other,
                    }
                ));
            }
        }
        if r["kind"] == "deal"
            && open(&r)
            && d["expectedCloseDate"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s < ctx["today"].as_str().unwrap_or(""))
        {
            items.push("Review the overdue close date".into())
        }
        if items.is_empty() {
            items.push("Review the next internal step".into())
        }
        return Ok(json!(items));
    }
    let kind = match resource {
        "companies" => "company",
        "contacts" => "contact",
        "deals" => "deal",
        _ => return Err("Procedure unavailable in Workers preview"),
    };
    if ctx["write"] == true {
        let mut id = ctx["id"].clone();
        let mut rev = 0;
        let mut data = input.clone();
        if method != "create" {
            let r = records
                .iter()
                .find(|r| r["kind"] == kind && r["id"] == input["id"])
                .ok_or("Record missing")?;
            id = r["id"].clone();
            rev = r["rev"].as_u64().ok_or("Invalid revision")?;
            if input["revision"] != rev {
                return Err("Record changed. Refresh before saving.");
            }
            if method == "archive" || method == "restore" {
                return Ok(json!({"action":method,"kind":kind,"id":id,"rev":rev}));
            }
            let patch = match method {
                "update" => input["data"].clone(),
                "setStage" if kind == "deal" => {
                    json!({"stage":input["stage"],"closedReason":input["closedReason"]})
                }
                _ => return Err("Unsupported operation"),
            };
            data = r["data"].clone();
            let current = data.as_object_mut().ok_or("Missing record data")?;
            for key in ["stageChangedAt", "closedAt", "baseCurrency", "baseAmount"] {
                current.remove(key);
            }
            for (key, value) in patch.as_object().ok_or("Missing changes")? {
                if key == "amountCents" && value.is_null() {
                    current.remove("amount");
                }
                current.insert(key.clone(), value.clone());
            }
        }
        let obj = data.as_object_mut().ok_or("Invalid data")?;
        if let Some(owner) = obj.remove("ownerId") {
            if !owner.is_null() && owner != db["actor"] {
                return Err("Cannot assign another owner");
            }
        }
        if kind == "deal" {
            if obj.remove("currency") != Some(json!("AUD")) {
                return Err("Only AUD supported");
            }
            if let Some(n) = obj.remove("amountCents").filter(|v| !v.is_null()) {
                let n = n
                    .as_u64()
                    .filter(|n| *n < 1_000_000_000_000)
                    .ok_or("Invalid amount")?;
                obj.insert(
                    "amount".into(),
                    json!(format!("{}.{:02}", n / 100, n % 100)),
                );
            }
        }
        return Ok(json!({"action":"save","kind":kind,"id":id,"rev":rev,"data":data}));
    }
    let detail = method == "byId";
    if !detail && method != "list" && method != "options" {
        return Err("Procedure unavailable in Workers preview");
    }
    let q = input["q"].as_str().unwrap_or("").to_lowercase();
    let mut rows = Vec::new();
    for r in records.iter().filter(|r| r["kind"] == kind) {
        if detail {
            if input["id"] != r["id"] {
                continue;
            }
        } else if (r["archived"] == 1) != (input["archived"] == true)
            || !r["data"].as_object().is_some_and(|obj| {
                obj.values()
                    .filter_map(V::as_str)
                    .any(|v| v.to_lowercase().contains(&q))
            })
        {
            continue;
        }
        let mut row = linked(r);
        if kind == "company" || kind == "contact" {
            let fk = if kind == "company" {
                "companyId"
            } else {
                "contactId"
            };
            let children = || active().filter(|x| x["data"][fk] == r["id"]);
            let contacts = children().filter(|x| x["kind"] == "contact");
            row["contactCount"] = json!(contacts.clone().count());
            row["openDealCount"] = json!(children().filter(open).count());
            if detail {
                row["contacts"] = json!(contacts.map(project).collect::<Vec<_>>());
                row["deals"] = json!(children()
                    .filter(|x| x["kind"] == "deal")
                    .map(linked)
                    .collect::<Vec<_>>())
            }
        }
        if detail {
            row["fields"] = json!([]);
            row["stageHistory"] = json!(db["stages"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|x| x["record"] == r["id"])
                .collect::<Vec<_>>());
            return Ok(row);
        }
        if ["owner", "industry", "stage", "company"].iter().any(|key| {
            let field = match *key {
                "owner" => "ownerId",
                "company" => "companyId",
                other => other,
            };
            input[*key]
                .as_array()
                .is_some_and(|values| !values.is_empty() && !values.contains(&row[field]))
        }) {
            continue;
        }
        rows.push(row)
    }
    if detail {
        return Err("Record missing");
    }
    if let Some(key) = input["sort"].as_str().filter(|s| !s.is_empty()) {
        rows.sort_by(|a, b| {
            let order = match (a[key].as_i64(), b[key].as_i64()) {
                (Some(x), Some(y)) => x.cmp(&y),
                _ => a[key]
                    .as_str()
                    .unwrap_or("")
                    .to_lowercase()
                    .cmp(&b[key].as_str().unwrap_or("").to_lowercase()),
            };
            if input["dir"] == "desc" {
                order.reverse()
            } else {
                order
            }
        })
    }
    if method == "options" {
        rows.truncate(50);
        return Ok(json!(rows));
    }
    let mut facets = json!({});
    for row in &rows {
        for (key, field) in [
            ("owner", "ownerId"),
            ("industry", "industry"),
            ("stage", "stage"),
            ("company", "companyId"),
        ] {
            if let Some(value) = row[field].as_str().filter(|s| !s.is_empty()) {
                facets[key][value] = json!(facets[key][value].as_u64().unwrap_or_default() + 1)
            }
        }
    }
    let size = input["pageSize"].as_u64().unwrap_or(50).clamp(1, 100) as usize;
    let skip = input["page"].as_u64().unwrap_or(1).clamp(1, 10001) as usize * size - size;
    Ok(
        json!({"total":rows.len(),"rows":rows.into_iter().skip(skip).take(size).collect::<Vec<_>>(),"facetCounts":facets}),
    )
}

#[wasm_bindgen]
pub fn dispatch(request: &str) -> String {
    match serde_json::from_str(request)
        .map_err(|_| "Invalid JSON")
        .and_then(|ctx| handle(&ctx))
    {
        Ok(value) => json!({"value":value}),
        Err(error) => json!({"error":error}),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amounts_are_exact() {
        assert_eq!(cents("0.01"), Some(1));
        assert_eq!(cents("1.2"), Some(120));
        assert_eq!(cents("9999999999.99"), Some(999999999999));
        for input in ["", "-1", "1.001", "1e3", "NaN"] {
            assert_eq!(cents(input), None)
        }
    }

    #[test]
    fn procedure_and_owner_checks() {
        let mut req = json!({"db":{"records":[],"actor":"me"},"path":"companies.create","input":{"name":"Sample","ownerId":"other"},"stages":[]});
        assert!(handle(&req).is_err());
        req["write"] = json!(true);
        assert!(handle(&req).is_err());
        req["input"]["ownerId"] = json!("me");
        assert_eq!(handle(&req).unwrap()["data"], json!({"name":"Sample"}));
        req["path"] = json!("companies.delete");
        assert!(handle(&req).is_err());
    }
}
