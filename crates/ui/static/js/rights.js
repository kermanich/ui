// What the signed-in person may do. This only explains: the core decides, and refuses when the page is wrong.
import { ask } from "./api.js";
import { toast } from "./dom.js";

const ORDER = ["viewer", "tester", "developer", "operator", "owner"];
let mine = null; // null: not known, so nothing is switched off
/** Called after signing in, and again when the installation changes. */
export async function learn() {
  try { mine = await ask("rights"); } catch { mine = null; }
}
export const person = () => mine?.person ?? "";
const covers = (above, ns) => above === "/" || ns === above || ns.startsWith(`${above}/`);
/** The best role in this namespace, or "everything" when there are no roles. */
export function role(ns) {
  if (!mine || mine.open) return "everything";
  return mine.grants.filter((g) => covers(g.namespace, ns)).map((g) => g.role).sort((a, b) => ORDER.indexOf(b) - ORDER.indexOf(a))[0] ?? "nothing";
}
export function may(need, ns) {
  const r = role(ns);
  return r === "everything" || ORDER.indexOf(r) >= ORDER.indexOf(need);
}
export const roles = () => (!mine ? null : mine.open ? [] : mine.grants);
export const hasRoles = () => Boolean(mine && !mine.open);
/** A button that the role does not allow stays in sight and in reach of the keyboard, and says who can help. */
export function guard(button, need, ns) {
  if (!button || may(need, ns)) return button;
  const text = `This needs the role ${need} in ${ns}`;
  button.setAttribute("aria-disabled", "true");
  button.classList.add("denied");
  button.title = text;
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    toast(text, `You have ${role(ns) === "nothing" ? "no role" : `the role ${role(ns)}`} there. An owner of / can give it: \`kermanich role grant ${mine.person} ${need} --namespace ${ns}\``, true);
  }, { capture: true });
  return button;
}
