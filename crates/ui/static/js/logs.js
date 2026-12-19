// Output of a program. The page keeps the last 20,000 lines and tells the server what it has shown.
import { stream } from "./api.js";
import { clock, count, fill, h, plain, stamp } from "./dom.js";
import { rows } from "./lists.js";

const MOST = 20000;
export function logs(el, ns, label, q, data) {
  let all = [], open = null, shown = [], follow = true, socket = null, left = false, retry = 0, last = 0, same = 0, dropped = 0, timer = 0, picked = null, words = "", half = null, end = null;
  const say = h("span", { class: "dim", role: "status" }), detail = h("pre", { class: "picked", hidden: true });
  const which = h("select", { "aria-label": "Copy", on: { change: () => begin() } }), container = h("select", { "aria-label": "Container", on: { change: () => begin() } });
  const search = h("input", { type: "search", placeholder: "Search", "aria-label": "Search in the lines", spellcheck: "false", on: { input: () => { words = search.value.toLowerCase(); draw(); } } });
  const times = h("input", { type: "checkbox", checked: innerWidth > 700, on: { change: () => draw() } });
  const tail = h("button", { hidden: true, on: { click: () => { follow = true; list.end(); draw(); } } }, "To the newest line ↓");
  const mark = (t) => {
    if (!words) return t;
    const out = [], low = t.toLowerCase();
    for (let i = 0, n = 0; n < 50; n++) {
      const at = low.indexOf(words, i);
      if (at < 0) { out.push(t.slice(i)); break; }
      out.push(t.slice(i, at), h("mark", {}, t.slice(at, at + words.length)));
      i = at + words.length;
    }
    return out;
  };
  const list = rows(20, (l) => h("div", { class: `line${l.error ? " err" : ""}${l === picked ? " at" : ""}`, on: { click: () => { picked = picked === l ? null : l; pick(); } } }, times.checked && l.at ? h("time", { title: stamp(l.at) }, clock(l.at, true)) : null, h("span", {}, l.cut ? h("em", {}, l.text) : mark(l.text.length > 2000 ? `${l.text.slice(0, 2000)}…` : l.text))));
  list.el.classList.add("logs");
  list.el.setAttribute("tabindex", "0");
  list.el.setAttribute("aria-label", "Output");
  list.el.addEventListener("scroll", () => { follow = list.atEnd(); tail.hidden = follow; });
  const pick = () => { detail.hidden = !picked; fill(detail, picked ? `${picked.at ? `${stamp(picked.at)}  ` : ""}${picked.error ? "standard error" : "standard output"}\n${picked.text}` : null); list.draw(true); };
  const draw = () => {
    timer = 0;
    shown = words ? all.filter((l) => l.text.toLowerCase().includes(words)) : all;
    list.set(shown);
    if (follow) list.end();
    list.draw(true);
    tail.hidden = follow;
    const about = words ? `${shown.length} of ${all.length} lines` : count(all.length, "line");
    fill(say, about, dropped ? `, ${dropped} older ones left the page` : "", end ? `. ${end}` : socket ? ", live" : "");
  };
  const soon = () => { timer ||= setTimeout(draw, 80); };
  const take = (m, raw) => {
    if (m.lines) {
      for (const [at, error, text] of m.lines) {
        // After a lost connection the last lines come again.
        if (skip && at && at < last) continue;
        if (skip && at === last && same-- > 0) continue;
        skip = false;
        if (half && half.error === Boolean(error)) half.text += plain(text);
        else all.push(half = { at, error: Boolean(error), text: plain(text) });
        if (text.endsWith("\n")) half = null;
        if (at > last) [last, same] = [at, 1];
        else same++;
      }
      if (all.length > MOST) { dropped += all.length - MOST; all = all.slice(-MOST); }
      soon();
      socket?.send(JSON.stringify({ took: raw.length }));
    }
    if (m.end) {
      end = m.end.why || "The program has ended";
      if (m.end.fix) end += `. ${m.end.fix}`;
      soon();
    }
  };
  let skip = false;
  const connect = () => {
    if (left) return;
    end = null;
    const mine = stream("logs", { ns, label, copy: which.value, container: container.value, tail: skip ? 2000 : 1000, follow: true }, {
      open: () => { retry = 0; },
      message: (m, raw) => { if (mine === socket) take(m, raw); },
      close: () => {
        if (mine !== socket || left) return;
        socket = null;
        // The copy may have been replaced, and the connection may be back soon.
        skip = all.length > 0;
        end ??= "The connection was lost. Trying again";
        soon();
        setTimeout(() => { if (!left && !socket) { note(); connect(); } }, Math.min(15000, 1000 * 2 ** retry++));
      },
    });
    socket = mine;
  };
  const note = () => { if (all.length && !all.at(-1).cut) all.push({ at: 0, text: `— ${end ?? "connected again"} —`, cut: true }); };
  const begin = () => {
    const old = socket;
    socket = null;
    old?.close();
    [all, shown, last, same, dropped, half, skip, retry, picked, follow] = [[], [], 0, 0, 0, null, false, 0, null, true];
    pick();
    draw();
    connect();
  };
  const choices = () => {
    const d = data();
    if (!d) return;
    const now = which.value || q.get("copy") || "", box = container.value || q.get("container") || "";
    const c = [...d.copies].sort((a, b) => b.created - a.created);
    fill(which, h("option", { value: "" }, "Copy: the one in trouble, or the newest"), c.map((x) => h("option", { value: x.id }, `${x.id.slice(-6)}  ${x.ready ? "serves" : x.state.toLowerCase()}${x.restarts ? `, ${x.restarts} restarts` : ""}`)));
    const names = Object.keys(d.object.spec?.pod?.containers ?? {});
    fill(container, h("option", { value: "" }, names.length ? "Main container" : "Container"), names.map((n) => h("option", { value: n }, n)));
    which.value = c.some((x) => x.id === now) ? now : "";
    container.value = names.includes(box) ? box : "";
    container.hidden = names.length < 2;
  };
  fill(el, h("div", { class: "tools" }, which, container, search, h("label", { class: "check" }, times, "times"), h("button", { class: "quiet", on: { click: save } }, "Save"), say, tail), list.el, detail);
  function save() {
    const url = URL.createObjectURL(new Blob([all.map((l) => `${l.at ? `${new Date(l.at).toISOString()} ` : ""}${l.text}\n`).join("")], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${label.replace("/", "-")}.log`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  let begun = false;
  return { data: () => { choices(); if (!begun) { begun = true; connect(); } }, leave: () => { left = true; list.leave(); clearTimeout(timer); socket?.close(); } };
}
