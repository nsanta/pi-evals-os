// The single served annotation page: no build step, no framework, keyboard first.
// All trace text is inserted with textContent; nothing from a trace is parsed as HTML.

export const ANNOTATION_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>evals — annotate</title>
<style>
  :root { --bg:#f8f8f6; --surface:#fff; --muted:#f0efe9; --border:#e2e0d8; --text:#18181b; --dim:#57534e; --accent:#003f5c; --pass:#166534; --fail:#b91c1c; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:Inter,system-ui,sans-serif; background:var(--bg); color:var(--text); height:100vh; display:flex; flex-direction:column; }
  header { padding:8px 14px; border-bottom:1px solid var(--border); background:var(--surface); display:flex; gap:14px; align-items:center; font-size:13px; }
  header strong { font-size:14px; }
  header .grow { flex:1; }
  button, select, input, textarea { font:inherit; }
  button { padding:4px 10px; border:1px solid var(--border); border-radius:6px; background:var(--muted); cursor:pointer; }
  button.primary { background:var(--accent); color:#fff; border-color:var(--accent); }
  button.pass { color:var(--pass); font-weight:600; }
  button.fail { color:var(--fail); font-weight:600; }
  kbd { border:1px solid var(--border); border-radius:4px; padding:0 4px; font-size:11px; background:var(--muted); }
  main { flex:1; display:grid; grid-template-columns:280px 1fr 320px; min-height:0; }
  aside, section { min-height:0; overflow:auto; }
  aside { border-right:1px solid var(--border); background:var(--surface); padding:8px; }
  #trace { padding:16px; }
  .msg { background:var(--surface); border:1px solid var(--border); border-radius:8px; margin-bottom:10px; }
  .msg summary { cursor:pointer; padding:8px 10px; font-size:12px; color:var(--dim); display:flex; gap:8px; }
  .msg .body { padding:0 10px 10px; white-space:pre-wrap; font-family:ui-monospace,monospace; font-size:12px; overflow:auto; }
  .msg .body.clamp { max-height:420px; }
  .role { font-weight:600; text-transform:uppercase; letter-spacing:.03em; }
  .list-item { padding:6px 8px; border-radius:6px; cursor:pointer; font-size:12px; border:1px solid transparent; margin-bottom:3px; }
  .list-item.active { border-color:var(--accent); background:var(--muted); }
  .list-item.done::after { content:" ✓"; color:var(--pass); }
  .muted { color:var(--dim); font-size:12px; }
  .row { display:flex; gap:8px; align-items:center; margin:6px 0; flex-wrap:wrap; }
  textarea, input, select { width:100%; padding:5px 7px; border:1px solid var(--border); border-radius:6px; background:var(--surface); }
  textarea { min-height:80px; resize:vertical; }
  pre { white-space:pre-wrap; font-family:ui-monospace,monospace; font-size:12px; }
  .pill { display:inline-block; padding:1px 6px; border-radius:99px; background:var(--muted); font-size:11px; }
</style>
</head>
<body>
<header>
  <strong>evals annotate</strong>
  <span id="progress">loading…</span>
  <span class="grow"></span>
  <span class="muted"><kbd>j</kbd>/<kbd>k</kbd> move · <kbd>p</kbd> pass · <kbd>f</kbd> fail · <kbd>o</kbd> note · <kbd>s</kbd> split</span>
  <button id="stop">Stop server</button>
</header>
<main>
  <aside>
    <div class="row"><input id="filter" placeholder="filter traces…" /></div>
    <div id="traces"></div>
  </aside>
  <section id="trace"><p class="muted">Loading…</p></section>
  <aside id="panel">
    <h3>Label</h3>
    <div class="row"><label>Failure mode / check <input id="check" list="checks" /></label></div>
    <datalist id="checks"></datalist>
    <div class="row">
      <label>Split
        <select id="split">
          <option value="">auto</option>
          <option value="train">train</option>
          <option value="dev">dev</option>
          <option value="test">test</option>
        </select>
      </label>
    </div>
    <div class="row">
      <button class="pass" id="pass">Pass (p)</button>
      <button class="fail" id="fail">Fail (f)</button>
    </div>
    <div class="row"><label>Note <textarea id="label-note" placeholder="optional note for this label"></textarea></label></div>
    <h3>Open note</h3>
    <textarea id="open-note" placeholder="What would make a user of this job unhappy?"></textarea>
    <div class="row"><button id="save-open">Save open note</button></div>
    <h3>Sugerencias (no son etiquetas)</h3>
    <div id="suggestions" class="muted"></div>
    <h3>Existing labels</h3>
    <div id="labels" class="muted"></div>
    <h3>Open notes</h3>
    <div id="open-notes" class="muted"></div>
  </aside>
</main>
<script>
const token = new URLSearchParams(location.search).get("token") || "";
const state = { traces: [], checks: [], current: -1, trace: null, selectedCheck: "" };
const $ = (id) => document.getElementById(id);
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { "content-type": "application/json", "x-evals-token": token, ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") node.className = v; else node.setAttribute(k, v); }
  if (text !== undefined) node.textContent = text;
  return node;
}
function renderProgress() {
  const labeled = state.traces.filter((t) => t.labels && Object.keys(t.labels).length).length;
  $("progress").textContent = (state.current + 1) + " of " + state.traces.length + " · labeled " + labeled;
}
function renderList() {
  const q = $("filter").value.toLowerCase();
  const box = $("traces");
  box.textContent = "";
  state.traces.forEach((t, i) => {
    if (q && !t.id.toLowerCase().includes(q) && !(t.outcome && JSON.stringify(t.outcome).toLowerCase().includes(q))) return;
    const item = el("div", { class: "list-item" + (i === state.current ? " active" : "") + (t.labels && Object.keys(t.labels).length ? " done" : "") });
    item.textContent = t.id;
    item.onclick = () => select(i);
    box.appendChild(item);
  });
  renderProgress();
}
function renderTrace() {
  const root = $("trace");
  root.textContent = "";
  const t = state.trace;
  if (!t) return;
  const head = el("div", { class: "row" });
  head.appendChild(el("strong", {}, t.id));
  head.appendChild(el("span", { class: "pill" }, t.source));
  if (t.role) head.appendChild(el("span", { class: "pill" }, t.role));
  if (t.segments && t.segments.length) head.appendChild(el("span", { class: "pill" }, t.segments.join(" + ")));
  root.appendChild(head);
  const outcome = el("pre", { class: "muted" }, JSON.stringify(t.outcome || {}, null, 2));
  root.appendChild(outcome);
  for (const m of t.messages || []) {
    const details = el("details", { class: "msg" });
    const summary = el("summary");
    summary.appendChild(el("span", { class: "role" }, m.role));
    if (m.name) summary.appendChild(el("span", {}, m.name));
    if (m.at) summary.appendChild(el("span", {}, m.at));
    if (m.segment) summary.appendChild(el("span", {}, m.segment));
    if (m.toolCalls && m.toolCalls.length) summary.appendChild(el("span", {}, "tools: " + m.toolCalls.join(", ")));
    summary.appendChild(el("span", {}, "(" + m.content.length + " chars)"));
    details.appendChild(summary);
    const body = el("div", { class: "body clamp" }, m.content);
    body.style.display = "none";
    details.appendChild(body);
    details.addEventListener("toggle", () => { body.style.display = details.open ? "block" : "none"; });
    root.appendChild(details);
  }
  const files = Object.entries(t.files || {});
  for (const [path, body] of files) {
    const details = el("details", { class: "msg" });
    details.appendChild(el("summary", {}, "file: " + path));
    details.appendChild(el("pre", { class: "body" }, body));
    root.appendChild(details);
  }
  $("suggestions").textContent = "";
  const suggestions = t.suggestions || [];
  if (!suggestions.length) $("suggestions").textContent = "none yet";
  for (const suggestion of suggestions) {
    const row = el("div", {}, suggestion.check + ": " + suggestion.verdict + " — " + suggestion.evidence.slice(0, 140));
    const use = el("button", {}, "Prellenar");
    use.onclick = () => { $("check").value = suggestion.check; $("label-note").value = suggestion.evidence; };
    row.appendChild(use);
    $("suggestions").appendChild(row);
  }
  $("labels").textContent = "";
  const labels = Object.values((t.labels || {}));
  if (!labels.length) $("labels").textContent = "none yet";
  for (const label of labels) {
    $("labels").appendChild(el("div", {}, label.check + ": " + label.verdict + " (" + label.split + ")"));
  }
  $("open-notes").textContent = "";
  const notes = (t.openNotes || []);
  if (!notes.length) $("open-notes").textContent = "none yet";
  for (const note of notes) $("open-notes").appendChild(el("div", {}, note.at + " — " + note.note));
}
async function select(index) {
  if (index < 0 || index >= state.traces.length) return;
  state.current = index;
  renderList();
  const summary = state.traces[index];
  state.trace = await api("/api/trace?id=" + encodeURIComponent(summary.id));
  if (!state.selectedCheck) {
    state.selectedCheck = state.checks[0] || "";
    $("check").value = state.selectedCheck;
  }
  renderTrace();
  renderProgress();
}
async function refresh() {
  const data = await api("/api/state");
  state.traces = data.traces;
  state.checks = data.checks;
  const list = $("checks");
  list.textContent = "";
  for (const c of state.checks) { const o = el("option"); o.value = c; list.appendChild(o); }
  renderList();
  if (state.current < 0 && state.traces.length) await select(0);
  else if (state.trace) {
    state.trace = await api("/api/trace?id=" + encodeURIComponent(state.trace.id));
    renderTrace();
  }
}
async function saveLabel(verdict) {
  if (!state.trace) return;
  const check = ($("check").value || state.selectedCheck || "").trim();
  if (!check) { alert("Name the failure mode / check first."); return; }
  await api("/api/label", { method: "POST", body: JSON.stringify({ trace: state.trace.id, check, verdict, split: $("split").value || undefined, note: $("label-note").value || undefined }) });
  await refresh();
  if (state.current < state.traces.length - 1) await select(state.current + 1);
}
async function saveOpen() {
  if (!state.trace) return;
  const note = $("open-note").value.trim();
  if (!note) return;
  await api("/api/open", { method: "POST", body: JSON.stringify({ trace: state.trace.id, note }) });
  $("open-note").value = "";
  await refresh();
}
$("pass").onclick = () => saveLabel("pass");
$("fail").onclick = () => saveLabel("fail");
$("save-open").onclick = saveOpen;
$("filter").oninput = renderList;
$("stop").onclick = async () => { await api("/api/stop", { method: "POST" }); document.body.textContent = "Server stopped. You can close this tab."; };
document.addEventListener("keydown", (e) => {
  const tag = (e.target && e.target.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.key === "j") select(state.current + 1);
  else if (e.key === "k") select(state.current - 1);
  else if (e.key === "p") saveLabel("pass");
  else if (e.key === "f") saveLabel("fail");
  else if (e.key === "o") { e.preventDefault(); $("open-note").focus(); }
  else if (e.key === "s") { const sel = $("split"); sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length; }
});
refresh().catch((err) => { $("trace").textContent = "Error: " + err.message; });
</script>
</body>
</html>
`;
