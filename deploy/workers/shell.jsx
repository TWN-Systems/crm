import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "@crm/ui/components/button";
import { Input } from "@crm/ui/components/input";
import { Textarea } from "@crm/ui/components/textarea";
import { fields, stages, types } from "./model.js";
const labels = {
  company: "Companies",
  contact: "Contacts",
  deal: "Deals",
  activity: "Activities",
};
const names = {
  firstName: "First name",
  lastName: "Last name",
  expectedCloseDate: "Expected close",
  companyId: "Company",
  contactId: "Contact",
  relatedId: "Linked record",
  amount: "Amount · AUD",
  domain: "Domain",
  due: "Due date",
  description: "Notes",
  done: "Completed",
};
const select = {
  stage: stages,
  type: types,
  companyId: [],
  contactId: [],
  relatedId: [],
};
const controls = [...new Set(Object.values(fields).flat())];
function App() {
  return (
    <html lang="en-AU">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Pipeline · CRM</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <header>
          <div className="brand">
            <svg
              width="22"
              height="22"
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 17L10 10L14 14L21 5M12 5H21V14" />
            </svg>{" "}
            CRM
          </div>
          <select id="brand" aria-label="Workspace">
            <option value="tascloud">Tasmanian Cloud</option>
            <option value="webfold">Webfold</option>
          </select>
          <span id="user" />
          <a href="/cdn-cgi/access/logout">Sign out</a>
        </header>
        <main>
          <nav aria-label="Records">
            {Object.entries(labels).map(([k, v]) => (
              <Button key={k} variant="ghost" data-kind={k}>
                {v}
              </Button>
            ))}
          </nav>
          <div className="heading">
            <div>
              <small id="workspace">Private workspace</small>
              <h1 id="title">Deals</h1>
            </div>
            <Button id="new" disabled>
              + New deal
            </Button>
          </div>
          <section id="metrics">
            <div>
              Open pipeline<strong id="open">—</strong>
            </div>
            <div>
              Closed won<strong id="won">—</strong>
            </div>
            <div>
              Open tasks<strong id="tasks">—</strong>
            </div>
          </section>
          <section className="toolbar">
            <Input
              id="search"
              type="search"
              placeholder="Search records"
              aria-label="Search records"
            />
            <label>
              <input id="archived" type="checkbox" /> Archived
            </label>
            <Button variant="outline" id="refresh">
              Refresh
            </Button>
          </section>
          <p id="status" role="status" />
          <section className="list">
            <div id="columns" />
            <div id="rows" />
          </section>
          <footer>
            <Button id="export" variant="outline" disabled>
              Export JSON
            </Button>
            <p>Private pipeline · AUD · No automated outreach</p>
          </footer>
          <dialog id="editor">
            <form id="form">
              <div className="heading">
                <h2 id="action">Edit</h2>
                <Button
                  type="button"
                  variant="ghost"
                  id="close"
                  aria-label="Close"
                >
                  ×
                </Button>
              </div>
              <div className="grid">
                {controls.map((k) => (
                  <label key={k} data-field={k}>
                    {names[k] || k[0].toUpperCase() + k.slice(1)}
                    {select[k] ? (
                      <select name={k}>
                        {select[k].map((v) => (
                          <option key={v} value={v}>
                            {v.toLowerCase().replaceAll("_", " ")}
                          </option>
                        ))}
                      </select>
                    ) : k === "description" ? (
                      <Textarea name={k} maxLength={4000} />
                    ) : (
                      <Input
                        name={k}
                        type={
                          k === "done"
                            ? "checkbox"
                            : ["due", "expectedCloseDate"].includes(k)
                              ? "date"
                              : k === "email"
                                ? "email"
                                : "text"
                        }
                        maxLength={180}
                      />
                    )}
                  </label>
                ))}
              </div>
              <section id="files" />
              <div id="changes" />
              <p id="error" role="alert" />
              <div className="actions">
                <Button type="button" id="archive" variant="outline">
                  Archive
                </Button>
                <Button id="save" type="submit">
                  Save
                </Button>
              </div>
            </form>
          </dialog>
          <script type="module" src="/app.js" />
        </main>
      </body>
    </html>
  );
}
export const html = "<!doctype html>" + renderToStaticMarkup(<App />);
