// The browser's picture of the installation. The server sends all of it once, and then only changes.
import { stream } from "./api.js";

export const now = {
  objects: new Map(), // id -> brief
  named: new Map(), // "/shop Service/shop" -> id
  users: new Map(), // "/shop Service/shop" -> set of ids
  status: null,
  core: { up: false, known: false, since: 0 },
  online: false,
  complete: false, // every object has arrived
};
export const label = (o) => `${o.kind}/${o.name}`;
export const key = (ns, l) => `${ns} ${l}`;
export const find = (ns, l) => now.objects.get(now.named.get(key(ns, l)));

/** ok, busy, bad, wait or off. The same five everywhere. */
export function look(o) {
  if (o.waits) return "wait";
  if (o.state === "Detached") return "off";
  if (o.state === "Retiring") return o.ready === "no" && !calm(o) ? "bad" : "busy";
  if (o.ready === "yes") return "ok";
  return o.ready === "no" && !calm(o) ? "bad" : "busy";
}
// `Working` is a rollout or a rotation that goes on by itself. If a copy of it is in trouble, the core
// puts the code of that trouble into the text: `the first new copy has to get ready: Crashed: …`.
const calm = (o) => /^(Waiting|Working)$/.test(o.reason) && !/: [A-Z][A-Za-z]+: /.test(o.text ?? "") || /^waits for/.test(o.text ?? "");
/** What the core calls a problem, without what only takes its time or waits for a person anyway. */
export const problems = () => (now.status?.problems ?? []).filter((p) => {
  const o = find(p.namespace, p.object);
  return !o || o.ready === "yes" || look(o) === "bad";
});
export const word = (o) => {
  const l = look(o);
  if (o.state === "Retiring") return l === "wait" ? "delete waits" : "being deleted";
  return { ok: "ready", busy: "in progress", bad: "broken", wait: "waits for you", off: "detached" }[l];
};

const listeners = new Set();
/** Called at most once a frame, with what changed: a set of "objects", "status" and "core". */
export function listen(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
let changed = new Set();
function tell(what) {
  if (!changed.size) {
    // Not `requestAnimationFrame`: that never fires in a tab in the background.
    setTimeout(() => {
      const c = changed;
      changed = new Set();
      for (const f of [...listeners]) f(c);
    }, 30);
  }
  changed.add(what);
}

let next = null; // a complete list that is still arriving
function put(all, o) {
  const old = all.objects.get(o.id);
  if (old) drop(all, old);
  all.objects.set(o.id, o);
  all.named.set(key(o.ns, label(o)), o.id);
  for (const u of o.uses ?? []) {
    const k = key(o.ns, u);
    if (!all.users.has(k)) all.users.set(k, new Set());
    all.users.get(k).add(o.id);
  }
}
function drop(all, o) {
  all.objects.delete(o.id);
  const k = key(o.ns, label(o));
  if (all.named.get(k) === o.id) all.named.delete(k);
  for (const u of o.uses ?? []) all.users.get(key(o.ns, u))?.delete(o.id);
}
function take(m) {
  if (m.t === "core") {
    now.core = m;
    tell("core");
  } else if (m.t === "status") {
    now.status = m.status;
    now.core.at = m.at;
    tell("status");
  } else if (m.t === "objects") {
    if (m.restart) next = { objects: new Map(), named: new Map(), users: new Map() };
    const all = next ?? now;
    for (const o of m.objects) put(all, o);
    for (const id of m.gone) if (all.objects.has(id)) drop(all, all.objects.get(id));
    if (next && !m.more) {
      Object.assign(now, next, { complete: true });
      next = null;
    }
    tell("objects");
  }
}
let socket = null, retry = 0, stopped = true;
export function connect() {
  stopped = false;
  if (socket) return;
  socket = stream("live", {}, {
    open: () => { retry = 0; now.online = true; tell("core"); },
    message: take,
    close: () => {
      socket = null;
      now.online = false;
      tell("core");
      if (!stopped) setTimeout(() => !stopped && connect(), Math.min(10000, 500 * 2 ** retry++) * (0.7 + Math.random() * 0.6));
    },
  });
}
export function disconnect() {
  stopped = true;
  socket?.close();
}
