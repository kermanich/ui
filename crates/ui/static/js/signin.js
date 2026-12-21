// Signing in with a provider, and letting another computer in. The word that proves that the answer of the
// provider belongs to this browser stays in this tab.
import { ask, keep } from "./api.js";
import { act, dialog, fault, fill, h, when } from "./dom.js";

const WORD = "kermanich-signin";
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** The button, if there is a provider. */
export async function offer(el, now) {
  const o = await ask("signin").catch(() => null);
  if (!o?.issuer) return;
  const name = o.issuer.replace(/^https?:\/\//, "");
  const go = async () => {
    // The provider sends the browser to this address, and only a page of the same address knows the word.
    if (location.origin !== o.console) return location.assign(`${o.console}/#signin`);
    const word = hex(crypto.getRandomValues(new Uint8Array(32)));
    const proof = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(word))));
    const { address } = await ask("signin-begin", { proof });
    sessionStorage.setItem(WORD, word);
    location.assign(address);
  };
  const b = act(`Sign in with ${name}`, go, { class: "main" });
  fill(el, h("p", {}, b), h("p", { class: "dim" }, "Or without it:"));
  if (now) b.click();
}
/** The provider has sent the browser back. `null`: it is signed in now. */
export async function back() {
  const q = new URLSearchParams(location.search);
  const proof = sessionStorage.getItem(WORD) ?? "";
  sessionStorage.removeItem(WORD);
  // Nothing of it stays in the address or in the history.
  history.replaceState(null, "", "/");
  if (q.has("error")) return { why: q.get("error") === "access_denied" ? "You have not signed in" : `The provider said no: ${q.get("error").slice(0, 60)}` };
  if (!proof) return { why: "This sign-in began in another window or was used already" };
  try {
    const j = await ask("signin-finish", { state: q.get("state") ?? "", code: q.get("code") ?? "", proof, issuer: q.get("iss") });
    if (j.waits) return { waits: j.waits };
    keep(j.token);
    return null;
  } catch (e) { return { why: `${e.text}. ${e.fix ?? ""}` }; }
}
export function waits(code) {
  return [h("p", {}, "The provider knows you, and this installation does not yet. Send this to an owner of it:"),
    h("pre", {}, `kermanich person accept ${code} --as <your name>`), h("p", {}, "It works for a day. Sign in again afterwards.")];
}

export function computer(token) {
  const code = h("input", { placeholder: "BCDF-GHJK", "aria-label": "Code of the computer", spellcheck: "false", autocomplete: "off", autocapitalize: "characters" });
  const more = h("div");
  const look = async () => {
    const typed = code.value.trim();
    try {
      const c = await ask("computer", { code: typed });
      fill(more, h("dl", { class: "keys" }, h("dt", {}, "Computer"), h("dd", {}, c.name || "without a name"), h("dt", {}, "Key"), h("dd", {}, h("code", {}, c.key))),
        h("p", {}, "It may do everything that you may, until this sign-in ends. Allow it only if you see the same key there now. If somebody sent you the code, it is theirs."),
        h("div", { class: "buttons" }, act("Allow this computer", async () => {
          const r = await ask("computer-allow", { code: typed });
          fill(more, h("p", {}, `It is ${r.person} until `, when(r.until), "."));
        }, { class: "main" })));
    } catch (e) { fill(more, fault(e)); }
  };
  const d = dialog("Another computer", h("p", {}, "There, with the program ", h("code", {}, "kermanich"), ":"),
    h("pre", {}, token ? `kermanich signin ${token}` : "kermanich signin"), h("p", {}, "It shows a code. Type it here:"),
    h("form", { class: "code", on: { submit: (e) => { e.preventDefault(); look(); } } }, code, h("button", {}, "Look")), more);
  code.focus();
  return d;
}
