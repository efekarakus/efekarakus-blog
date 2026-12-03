// Helpers shared by the figure scripts: building elements, hand-drawn
// shapes, and number formatting.

const SVG = "http://www.w3.org/2000/svg";

export const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// el("div", { class: "a", onclick: fn }, child, "text")
export function el(tag, attributes = {}, ...children) {
  return build(document.createElement(tag), attributes, children);
}

export function svg(tag, attributes = {}, ...children) {
  return build(document.createElementNS(SVG, tag), attributes, children);
}

function build(node, attributes, children) {
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (name === "html") node.innerHTML = value;
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// A repeatable random sequence, so a shape looks the same every time it is
// drawn instead of jittering on each redraw.
export function randomFrom(seed) {
  let state = typeof seed === "number" ? seed : hash(String(seed));
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const round = (value) => Math.round(value * 10) / 10;

// A line drawn by hand: slightly bowed, ends a little off.
export function roughLine(x1, y1, x2, y2, random, roughness = 1) {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const wobble = (amount) => (random() * 2 - 1) * amount * roughness;
  const bow = wobble(Math.min(2.2, length * 0.012));
  const mx = (x1 + x2) / 2 + ((y1 - y2) / length) * bow;
  const my = (y1 + y2) / 2 + ((x2 - x1) / length) * bow;
  return `M${round(x1 + wobble(0.8))} ${round(y1 + wobble(0.8))}Q${round(mx)} ${round(my)} ${round(x2 + wobble(0.8))} ${round(y2 + wobble(0.8))}`;
}

// A rectangle drawn in one stroke that overshoots where it started.
export function roughRect(x, y, width, height, random) {
  const j = (amount = 1.4) => (random() * 2 - 1) * amount;
  const bow = (length) => (random() * 2 - 1) * Math.min(1.8, length * 0.015);
  const corners = [
    [x + j(), y + j()],
    [x + width + j(), y + j()],
    [x + width + j(), y + height + j()],
    [x + j(), y + height + j()],
  ];
  const start = [x + Math.min(10, width * 0.08), y + j()];
  let d = `M${round(start[0])} ${round(start[1])}`;
  const sides = [corners[1], corners[2], corners[3], corners[0]];
  let previous = start;
  for (const [cx, cy] of sides) {
    const length = Math.hypot(cx - previous[0], cy - previous[1]);
    const mx = (previous[0] + cx) / 2 + ((previous[1] - cy) / (length || 1)) * bow(length);
    const my = (previous[1] + cy) / 2 + ((cx - previous[0]) / (length || 1)) * bow(length);
    d += `Q${round(mx)} ${round(my)} ${round(cx)} ${round(cy)}`;
    previous = [cx, cy];
  }
  // Run past the starting point, as a quick pen stroke does.
  d += `L${round(start[0] + Math.min(16, width * 0.14))} ${round(start[1] + j(0.8))}`;
  return d;
}

// The fill of a rough rectangle, shifted off the outline.
export function roughFill(x, y, width, height, random, shift = 2.5) {
  const j = () => (random() * 2 - 1) * 1.6;
  const points = [
    [x + shift + j(), y + shift + j()],
    [x + width + shift + j(), y + shift * 0.6 + j()],
    [x + width + shift * 0.4 + j(), y + height + shift + j()],
    [x + shift * 0.8 + j(), y + height + shift * 0.5 + j()],
  ];
  return `M${points.map(([px, py]) => `${round(px)} ${round(py)}`).join("L")}Z`;
}

// Round tick values, like 0, 20, 40, 60, covering [min, max].
export function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 0.2, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] };
  if (min === max) {
    const pad = Math.abs(min) || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? 10 * magnitude;
  const low = Math.floor(min / step + 1e-9) * step;
  const high = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let value = low; value <= high + step / 2; value += step) ticks.push(Number(value.toPrecision(12)));
  return { min: low, max: high, step, ticks };
}

// Formats a number for display. `step` is the spacing of nearby values, such
// as axis ticks, and sets the decimals; pass `exact` to show three
// significant digits instead, for read-outs such as tooltips.
export function formatNumber(value, { format = "number", unit = "", step = 1, exact = false } = {}) {
  if (!Number.isFinite(value)) return "–";
  const shown = format === "percent" ? value * 100 : value;
  let shownStep = format === "percent" ? step * 100 : step;
  if (exact) shownStep = shown === 0 ? 1 : 10 ** (Math.floor(Math.log10(Math.abs(shown))) - 2);
  // As many decimals as the step has: 0.25 needs two, 2.5 one, 20 none.
  const written = String(Number(Math.abs(shownStep).toPrecision(6)));
  const decimals = written.includes("e") ? -Math.floor(Math.log10(Math.abs(shownStep))) : (written.split(".")[1] ?? "").length;
  const digits = Math.max(0, Math.min(4, decimals));
  const text = shown.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  return `${text.replace("-", "−")}${format === "percent" ? "%" : ""}${unit ? ` ${unit}` : ""}`;
}

// Calls `callback` when the element's width changes.
export function onWidthChange(element, callback) {
  let width = element.clientWidth;
  const observer = new ResizeObserver(() => {
    if (Math.abs(element.clientWidth - width) < 1) return;
    width = element.clientWidth;
    callback(width);
  });
  observer.observe(element);
  return observer;
}
