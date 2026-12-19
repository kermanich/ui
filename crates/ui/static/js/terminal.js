// A terminal inside a copy. It ends when this page goes away, with everything that was started in it.
import { stream } from "./api.js";
import { clean, fill, h } from "./dom.js";

let parts = null;
async function load() {
  // xterm makes style elements. Our policy lets only those in that carry the number of this page.
  const nonce = document.querySelector("meta[name=nonce]").content, make = document.createElement;
  document.createElement = function (tag, ...more) {
    const e = make.call(this, tag, ...more);
    if (String(tag).toLowerCase() === "style") e.nonce = nonce;
    return e;
  };
  const [x, f] = await Promise.all([import("/vendor/xterm.mjs"), import("/vendor/addon-fit.mjs")]);
  return { Terminal: x.Terminal, FitAddon: f.FitAddon };
}
const THEME = { background: "#12171a", foreground: "#dfe6e3", cursor: "#9fd3c0", selectionBackground: "#3a5560" };

export function terminal(el, ns, label, q, data) {
  let socket = null, term = null, fit = null, left = false;
  const which = h("select", { "aria-label": "Copy" }), container = h("select", { "aria-label": "Container" });
  const command = h("input", { value: "sh", "aria-label": "Command", spellcheck: "false", autocomplete: "off" });
  const go = h("button", { class: "main" }, "Open"), say = h("span", { class: "dim", role: "status" }), box = h("div", { class: "screen", hidden: true });
  const form = h("form", { class: "tools", on: { submit: (e) => { e.preventDefault(); if (socket) stop(); else start(); } } }, which, container, command, go, say);
  const hint = h("p", { class: "dim" }, "Opening a terminal is written into the audit log with your name. What you type there is not. Changes inside a copy are gone with the copy: lasting changes belong into Git.");
  fill(el, form, hint, box);
  const size = new ResizeObserver(() => { if (term && !box.hidden) fit.fit(); });
  const stop = () => { socket?.close(); };
  const ended = (why) => {
    socket = null;
    go.textContent = "Open again";
    fill(say, why);
    if (term) term.options.disableStdin = true;
    term?.options && (term.options.cursorBlink = false);
  };
  const start = async () => {
    parts ??= load();
    const { Terminal, FitAddon } = await parts;
    if (left) return;
    term?.dispose();
    fill(box);
    box.hidden = false;
    term = new Terminal({ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: 13, scrollback: 5000, cursorBlink: true, theme: THEME,
      // A program can print links that say one thing and lead to another. They are not opened.
      linkHandler: { activate: () => {} }, allowProposedApi: false });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box);
    fit.fit();
    size.observe(box);
    fill(say, "connecting…");
    const words = command.value.trim().match(/"[^"]*"|'[^']*'|\S+/g)?.map((w) => w.replace(/^(["'])(.*)\1$/, "$2")) ?? [];
    let why = null;
    const text = new TextEncoder();
    const mine = stream("terminal", { ns, label, copy: which.value, container: container.value, command: words, rows: term.rows, cols: term.cols }, {
      open: () => { fill(say, "connected"); go.textContent = "Close"; term.focus(); },
      message: (m) => {
        if (m instanceof Uint8Array) term.write(m, () => { if (mine.readyState === 1) mine.send(JSON.stringify({ took: m.length })); });
        else if (m.end) why = m.end.why ? `${clean(m.end.why)}${m.end.fix ? `. ${clean(m.end.fix)}` : ""}` : `ended with code ${m.end.code ?? "unknown"}`;
      },
      close: () => { if (socket === mine) ended(why ?? "closed"); },
    });
    socket = mine;
    term.onData((t) => {
      if (mine.readyState !== 1) return;
      const b = text.encode(t);
      for (let i = 0; i < b.length; i += 8192) mine.send(b.slice(i, i + 8192));
    });
    term.onBinary((t) => { if (mine.readyState === 1) mine.send(Uint8Array.from(t, (c) => c.charCodeAt(0))); });
    term.onResize(({ rows, cols }) => { if (mine.readyState === 1) mine.send(JSON.stringify({ rows, cols })); });
  };
  const warn = (e) => { if (socket) e.preventDefault(); };
  addEventListener("beforeunload", warn);
  return { data: () => {
    const d = data(), now = which.value || q.get("copy") || "", box2 = container.value;
    const running = d.copies.filter((c) => c.state === "Running");
    fill(which, h("option", { value: "" }, running.length ? "Copy: one that works" : "No copy runs"), running.map((c) => h("option", { value: c.id }, `${c.id.slice(-6)}  ${c.ready ? "serves" : "not ready"}`)));
    which.value = running.some((c) => c.id === now) ? now : "";
    const names = Object.keys(d.object.spec?.pod?.containers ?? {});
    fill(container, h("option", { value: "" }, "Main container"), names.map((n) => h("option", { value: n }, n)));
    container.value = names.includes(box2) ? box2 : "";
    container.hidden = names.length < 2;
    if (!socket) go.disabled = !running.length;
  }, leave: () => { left = true; removeEventListener("beforeunload", warn); size.disconnect(); socket?.close(); term?.dispose(); } };
}
