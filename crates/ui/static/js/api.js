// Questions to the console's server. The token is sent by this file and by nothing else.
import { toast } from "./dom.js";

const KEY = "kermanich-session";
export const token = () => localStorage.getItem(KEY) ?? "";
export class Fault extends Error {
  constructor(code, text, fix) {
    super(text);
    Object.assign(this, { code, text, fix });
  }
}
let leave = () => {};
export const onSignedOut = (f) => { leave = f; };
export function signedOut() {
  localStorage.removeItem(KEY);
  leave();
}

export async function ask(what, body = {}, signal) {
  let r;
  try {
    r = await fetch(`/api/${what}`, {
      method: "POST", signal, credentials: "omit", cache: "no-store",
      headers: { "content-type": "application/json", authorization: `Bearer ${token()}` },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new Fault("Offline", "the console does not answer", "is the SSH connection still open? On the server: systemctl status kermanich-ui");
  }
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  if (r.status === 401 && what !== "login" && !what.startsWith("signin")) signedOut();
  throw new Fault(j.code ?? "Odd", j.text ?? `the console answered ${r.status}`, j.fix);
}
export const keep = (t) => localStorage.setItem(KEY, t);
export async function signIn(code) {
  const j = await ask("login", { code });
  keep(j.token);
  return j;
}
/** Changes something, and says what came of it. */
export async function change(what, body) {
  const j = await ask(what, body);
  toast(j.text);
  return j;
}
/** A WebSocket whose first message says who we are. */
export function stream(what, first, on) {
  const at = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${what}`;
  const s = new WebSocket(at);
  s.binaryType = "arraybuffer";
  s.onopen = () => {
    s.send(JSON.stringify({ ...first, token: token() }));
    on.open?.();
  };
  s.onmessage = (e) => on.message(typeof e.data === "string" ? JSON.parse(e.data) : new Uint8Array(e.data), e.data);
  s.onclose = (e) => {
    if (e.code === 4001) signedOut();
    else on.close?.();
  };
  return s;
}
