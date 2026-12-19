// One small chart for one line. The newest value is written out, the rest is under the pointer.
import { clock, h } from "./dom.js";

/** points: [[ms, number or null]], most: limit to draw or null, show: number -> text */
export function chart(title, points, show, most, limitName = "limit") {
  const W = 320, H = 72, known = points.filter((p) => p[1] !== null);
  const last = known.at(-1);
  const box = h("figure", { class: "chart" }, h("figcaption", {}, h("span", {}, title), h("b", {}, last ? show(last[1]) : "unknown"),
    most ? h("span", { class: "dim" }, `${limitName} ${show(most)}`) : null));
  if (known.length < 2) {
    box.append(h("p", { class: "empty" }, known.length ? "The line begins after a minute" : "Nothing measured yet"));
    return box;
  }
  const peak = Math.max(...known.map((p) => p[1]), 1e-9);
  // The limit is drawn when the line comes near it. Otherwise it would only flatten the line.
  const near = most && peak > most * 0.4;
  const top = near ? Math.max(most, peak) * 1.08 : peak * 1.15;
  const from = points[0][0], to = points.at(-1)[0];
  const x = (t) => ((t - from) / Math.max(1, to - from)) * W, y = (v) => H - 2 - (v / top) * (H - 6);
  // A gap in the numbers stays a gap.
  const runs = [[]];
  for (const p of points) {
    const r = runs.at(-1);
    if (p[1] === null || (r.length && p[0] - r.at(-1)[0] > 60000)) runs.push([]);
    if (p[1] !== null) runs.at(-1).push(p);
  }
  const line = (r) => r.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const drawn = runs.filter((r) => r.length > 1);
  const hair = h("line", { class: "hair", x1: 0, x2: 0, y1: 0, y2: H, visibility: "hidden" });
  const tip = h("div", { class: "tip", hidden: true });
  const svg = h("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": `${title}: ${show(last[1])} now, at most ${show(peak)} since ${clock(from)}` },
    h("line", { class: "base", x1: 0, x2: W, y1: H - 1, y2: H - 1 }),
    near ? h("line", { class: "limit", x1: 0, x2: W, y1: y(most), y2: y(most) }) : null,
    drawn.map((r) => h("polygon", { points: `${x(r[0][0])},${H} ${line(r)} ${x(r.at(-1)[0])},${H}` })), drawn.map((r) => h("polyline", { points: line(r) })), hair);
  const place = h("div", { class: "plot", on: {
    pointermove: (e) => {
      const b = svg.getBoundingClientRect(), t = from + ((e.clientX - b.left) / b.width) * (to - from);
      const p = known.reduce((a, c) => (Math.abs(c[0] - t) < Math.abs(a[0] - t) ? c : a));
      hair.setAttribute("x1", x(p[0]));
      hair.setAttribute("x2", x(p[0]));
      hair.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.textContent = `${clock(p[0])}  ${show(p[1])}`;
      tip.style.setProperty("left", `${Math.min(70, (x(p[0]) / W) * 100)}%`);
    },
    pointerleave: () => { tip.hidden = true; hair.setAttribute("visibility", "hidden"); },
  } }, svg, tip);
  box.append(place, h("div", { class: "ends dim" }, h("span", {}, clock(from)), h("span", {}, `peak ${show(peak)}`), h("span", {}, clock(to))));
  return box;
}
export const column = (p, k) => p.at.map((t, i) => [t, p[k][i]]);
