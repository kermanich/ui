// Pull requests, with what each of them would do to this installation. Made before the merge, and compared after it.
import { ask } from "./api.js";
import { count, h, short, sign, ticks, when } from "./dom.js";
import { steady } from "./rollouts.js";

function target(t) {
  const bad = t.broken.length > 0, loses = t.loses.length > 0;
  return h("div", {}, h("h3", {}, sign(bad ? "bad" : loses ? "wait" : "ok", null, true), " ", t.folder, h("span", { class: "dim" }, bad ? " has no plan" : t.lines.length ? ` ${count(t.lines.length, "change")}` : " nothing changes")),
    bad ? h("ul", { class: "errors" }, t.broken.map((x) => h("li", {}, ticks(x)))) : null,
    loses ? [h("b", {}, "Loses:"), h("ul", { class: "loses" }, t.loses.map((x) => h("li", {}, x)))] : null,
    t.lines.length ? h("details", { open: t.lines.length <= 8 }, h("summary", {}, "The plan"), h("ul", { class: "plain" }, t.lines.slice(0, 200).map((x) => h("li", {}, h("code", {}, x)))), t.lines.length > 200 ? h("p", { class: "dim" }, `and ${t.lines.length - 200} more`) : null) : null,
    t.happened.length ? [h("b", {}, "What happened after the merge:"), h("ul", { class: "plain" }, t.happened.map((x) => h("li", {}, ticks(x))))] : null);
}
function pull(p) {
  // The address is only made when the name can be nothing else than a name.
  const name = `${p.repository} #${p.number}`, safe = /^[\w.-]+\/[\w.-]+$/.test(p.repository);
  return h("section", { class: "card" }, h("div", {}, sign(p.merged ? "ok" : "busy", p.merged ? "merged" : "open"), safe ? h("a", { href: `https://github.com/${p.repository}/pull/${p.number}`, target: "_blank", rel: "noreferrer noopener" }, name) : h("b", {}, name), h("span", { class: "dim cut" }, p.branch), h("span", { class: "dim right" }, "planned ", when(p.planned_at))),
    h("p", { class: "facts" }, h("span", {}, "commit ", h("code", { title: p.head }, short(p.head))), p.merged ? h("span", {}, "merged as ", h("code", { title: p.merged }, short(p.merged)), " ", when(p.merged_at)) : null), p.targets.map(target));
}
export function pulls(el) {
  let gone = false, timer = 0;
  const draw = steady(el);
  const load = async () => {
    // Without GitHub there is nothing to say, and the commits below are what counts.
    const l = await ask("pulls").catch(() => null);
    if (gone) return;
    if (l) draw(l, () => (l.length ? [h("h2", {}, "Pull requests"), h("p", { class: "dim" }, "What each of them would do here. Other installations show their own plans. A merge is planned again, so what nobody has seen still waits for a person."), [...l].sort((a, b) => Number(Boolean(a.merged)) - Number(Boolean(b.merged)) || b.number - a.number).map(pull)] : null));
    timer = setTimeout(load, 15000);
  };
  load();
  return { leave: () => { gone = true; clearTimeout(timer); } };
}
