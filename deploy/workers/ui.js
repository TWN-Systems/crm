import { fields, stages, isClosedStage } from "./model.js";
const el = (id) => document.getElementById(id),
  make = (tag, txt) => {
    const n = document.createElement(tag);
    n.textContent = txt;
    return n;
  };
let kind = "deal",
  state,
  editing,
  busy = false,
  seq = 0;
const brand = () => el("brand").value;
const amount = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
});
const label = (r) =>
  r ? r.data.name || [r.data.firstName, r.data.lastName].join(" ").trim() : "—";
const linked = (id) => label(state.records.find((r) => r.id === id));
const pretty = (s) => s.replaceAll("_", " ").toLowerCase();
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const money = (d) =>
  d.baseAmount === null ? "—" : amount.format(+d.baseAmount);
const buttons = [...document.querySelectorAll("[data-kind]")];
async function api(path = "", body, headers = {}) {
  const res = await fetch("/api/" + brand() + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "x-crm-action": "write", ...headers } : {},
    body,
    redirect: "error",
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw Error("Session ended. Reload to sign in.");
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Request failed");
  return result;
}
async function refresh() {
  const current = ++seq;
  state = null;
  el("new").disabled = true;
  el("export").disabled = true;
  el("status").textContent = "Loading…";
  el("rows").replaceChildren();
  for (const id of ["open", "won", "tasks"]) el(id).textContent = "—";
  try {
    const data = await api();
    if (current !== seq || data.brand !== brand()) return;
    state = data;
    el("status").textContent = "";
    el("user").textContent = data.actor;
    el("new").disabled = false;
    el("export").disabled = false;
    render();
  } catch {
    if (current === seq)
      el("status").textContent =
        "Unable to load this workspace. Reload to sign in again.";
  }
}
function render() {
  if (!state) return;
  const active = state.records.filter((r) => !r.archived),
    deals = active.filter(
      (r) => r.kind === "deal" && r.data.baseCurrency === "AUD",
    );
  const total = (filter) =>
    amount.format(
      deals
        .filter((r) => filter(r.data.stage))
        .reduce(
          (sum, r) => sum + Math.round(Number(r.data.baseAmount) * 100),
          0,
        ) / 100,
    );
  el("open").textContent = total((s) => !isClosedStage(s));
  el("won").textContent = total((s) => s === "CLOSED_WON");
  el("tasks").textContent = active.filter(
    (r) => r.kind === "activity" && r.data.type === "TASK" && !r.data.done,
  ).length;
  buttons.forEach((b) =>
    b.setAttribute("aria-pressed", String(kind === b.dataset.kind)),
  );
  el("workspace").textContent = el("brand").selectedOptions[0].textContent;
  el("title").textContent = buttons.find(
    (b) => b.dataset.kind === kind,
  ).textContent;
  el("new").textContent = "+ New " + kind;
  const columns = {
    deal: ["Deal", "Company", "Stage", "Amount"],
    company: ["Company", "Domain", "Industry", "City"],
    contact: ["Contact", "Company", "Email", "Phone"],
    activity: ["Activity", "Linked record", "Type", "Due"],
  };
  el("columns").replaceChildren(...columns[kind].map((c) => make("span", c)));
  const rows = el("rows");
  rows.replaceChildren();
  for (const r of state.records) {
    if (r.kind !== kind || !!r.archived !== el("archived").checked) continue;
    const d = r.data,
      values = [
        label(r),
        ...{
          deal: () => [linked(d.companyId), title(pretty(d.stage)), money(d)],
          contact: () => [linked(d.companyId), d.email, d.phone],
          company: () => [d.domain, d.industry, d.city],
          activity: () => [
            linked(d.relatedId),
            d.done ? "Completed" : title(pretty(d.type)),
            d.due,
          ],
        }[kind](),
      ];
    if (
      !values
        .concat(d.description || "")
        .join(" ")
        .toLowerCase()
        .includes(el("search").value.toLowerCase().trim())
    )
      continue;
    const b = make("button", "");
    b.append(...values.map((v) => make("span", v || "—")));
    b.onclick = () => edit(r);
    rows.append(b);
  }
  if (!rows.children.length) {
    const empty = make("div", "");
    empty.className = "empty";
    empty.append(
      make(
        "h2",
        el("search").value
          ? "No matching records"
          : "No " + el("title").textContent.toLowerCase() + " here yet",
      ),
    );
    if (!el("archived").checked && !el("search").value) {
      const first =
        kind === "deal" && !active.some((r) => r.kind === "company");
      const b = make("button", first ? "Add a company first" : "Add " + kind);
      b.onclick = () => {
        if (first) choose("company");
        edit();
      };
      empty.append(b);
    }
    rows.append(empty);
  }
}
const form = el("form"),
  control = (k) => form.elements.namedItem(k);
function edit(row) {
  if (!state || busy) return;
  if (
    !row &&
    kind === "deal" &&
    !state.records.some((r) => r.kind === "company" && !r.archived)
  ) {
    choose("company");
    el("status").textContent = "Save the company first. Then add a deal.";
  }
  editing = row || { id: crypto.randomUUID(), kind, rev: 0, data: {} };
  form.reset();
  el("error").textContent = "";
  el("action").textContent = (row ? "Edit " : "New ") + kind;
  for (const field of form.querySelectorAll("[data-field]")) {
    const k = field.dataset.field,
      c = control(k),
      show = fields[kind].includes(k);
    field.hidden = !show;
    c.disabled = !show || !!row?.archived;
    c.required =
      show &&
      (k === "firstName" ||
        k === "name" ||
        (k === "companyId" && kind === "deal"));
    if (!show) continue;
    if (k.endsWith("Id")) {
      c.replaceChildren(new Option("Select…", ""));
      for (const item of state.records.filter(
        (r) =>
          !r.archived &&
          (k === "relatedId"
            ? r.kind !== "activity"
            : r.kind === k.slice(0, -2)),
      ))
        c.add(new Option(label(item), item.id));
    }
    if (k === "done") c.checked = !!editing.data.done;
    else
      c.value =
        editing.data[k] ??
        (k === "stage" ? stages[0] : k === "type" ? "NOTE" : "");
  }
  el("archive").hidden = !row;
  el("archive").textContent = row?.archived ? "Restore" : "Archive";
  el("save").hidden = !!row?.archived;
  el("files").replaceChildren();
  if (row) {
    for (const f of state.files.filter((f) => f.record === row.id)) {
      const a = make("a", f.name);
      a.href = "/api/" + brand() + "/files/" + f.id;
      const remove = make("button", "Remove");
      remove.type = "button";
      remove.onclick = () => {
        if (
          confirm(
            "Permanently remove " +
              f.name +
              "? Unsaved edits will be discarded.",
          )
        )
          submit(() =>
            api("/files/" + f.id, JSON.stringify({ remove: f.id }), {
              "content-type": "application/json",
            }),
          );
      };
      el("files").append(a, remove);
    }
    if (state.uploads && !row.archived) {
      const file = make("input", "");
      file.type = "file";
      file.setAttribute("aria-label", "Attach a file");
      const attach = make("button", "Attach file");
      attach.type = "button";
      attach.onclick = () => {
        const f = file.files[0];
        if (f && confirm("Upload now? Unsaved edits will be discarded."))
          submit(() =>
            api("/files", f, {
              "x-name": f.name.replace(/[^a-zA-Z0-9._ -]/g, "_"),
              "x-record": row.id,
            }),
          );
      };
      el("files").append(file, attach);
    }
  }
  el("changes").replaceChildren(
    ...state.history
      .filter((x) => x.record === row?.id)
      .slice(0, 4)
      .map((x) =>
        make(
          "p",
          new Date(x.at).toLocaleString() + " · " + x.actor + " · " + x.action,
        ),
      ),
  );
  el("editor").showModal();
}
async function submit(fn) {
  if (busy) return;
  busy = true;
  el("save").disabled = el("archive").disabled = true;
  try {
    await fn();
    el("editor").close();
    await refresh();
  } catch (e) {
    el("error").textContent = e.message || "Please reload and try again.";
  } finally {
    busy = false;
    el("save").disabled = el("archive").disabled = false;
  }
}
function save(action) {
  const data = Object.fromEntries(
    fields[kind].map((k) => [
      k,
      k === "done"
        ? control(k).checked
          ? "yes"
          : ""
        : control(k).value.trim(),
    ]),
  );
  const { id, rev } = editing;
  submit(() =>
    api("", JSON.stringify({ action, id, rev, kind, data }), {
      "content-type": "application/json",
    }),
  );
}
form.onsubmit = (e) => {
  e.preventDefault();
  save("save");
};
el("archive").onclick = () => save(editing.archived ? "restore" : "archive");
el("close").onclick = () => {
  if (!busy) el("editor").close();
};
el("editor").oncancel = (e) => {
  if (busy) e.preventDefault();
};
function choose(k) {
  kind = k;
  el("archived").checked = false;
  el("search").value = "";
  el("status").textContent = "";
  render();
}
buttons.forEach((b) => (b.onclick = () => choose(b.dataset.kind)));
el("refresh").onclick = refresh;
el("new").onclick = () => edit();
el("brand").onchange = () => {
  el("search").value = "";
  el("archived").checked = false;
  refresh();
};
el("search").oninput = el("archived").onchange = render;
el("export").onclick = () => {
  if (!state) return;
  const a = make("a", "");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }),
  );
  a.download = brand() + "-crm.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
refresh();
