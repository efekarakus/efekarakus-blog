// Line and bar charts drawn like a careful sketch: pencil axes, ink lines,
// highlighter fills. Sliders change the parameters of the formulas, so a
// reader can see how a curve responds instead of taking the text's word.

import { el, svg, randomFrom, roughLine, roughRect, roughFill, niceTicks, formatNumber, onWidthChange } from "./dom.js";
import { compile } from "./expr.js";

const MARGIN = { top: 30, right: 20, bottom: 46 };

export async function render(figure, config) {
  const chart = new Chart(figure, config);
  chart.mount();
  return chart;
}

class Chart {
  constructor(figure, config) {
    this.figure = figure;
    this.config = config;
    this.type = config.type ?? "line";
    this.params = Object.fromEntries((config.params ?? []).map((param) => [param.name, param.value]));
    this.hidden = new Set();
    const names = ["x", ...Object.keys(this.params)];
    const formula = (value, label) => {
      if (value === undefined) return null;
      try {
        return compile(value, names.filter((name) => name !== "x"));
      } catch (error) {
        throw new Error(`${label}: ${error.message}`);
      }
    };
    this.series = config.series.map((series) => ({
      ...series,
      fn: series.fn ? (() => {
        try {
          return compile(series.fn, names);
        } catch (error) {
          throw new Error(`series “${series.name}”: ${error.message}`);
        }
      })() : null,
    }));
    this.axis = {
      x: { ...config.x, min: formula(config.x?.min, "x min"), max: formula(config.x?.max, "x max") },
      y: { ...config.y, min: formula(config.y?.min, "y min"), max: formula(config.y?.max, "y max") },
    };
    this.annotations = (config.annotations ?? []).map((note, index) => ({
      ...note,
      at: formula(note.x ?? note.y, `annotation ${index + 1}`),
      vertical: note.x !== undefined,
    }));
  }

  mount() {
    const title = this.figure.querySelector(".viz-title");
    this.stage = el("div", { class: "viz-stage chart-stage" });
    if (this.series.length > 1) this.stage.append(this.buildLegend());
    this.plot = el("div", { class: "chart-plot" });
    this.svg = svg("svg", { class: "chart-svg", role: "img", "aria-label": this.describe() });
    this.tooltip = el("div", { class: "chart-tooltip", "aria-hidden": "true", hidden: true });
    this.plot.append(this.svg, this.tooltip);
    this.stage.append(this.plot);
    if (this.config.params?.length) this.stage.append(this.buildSliders());
    if (title) title.after(this.stage);
    else this.figure.prepend(this.stage);
    this.figure.querySelector(".viz-fallback")?.classList.add("visually-hidden");

    this.yRange = this.type === "line" ? this.autoRange() : null;
    this.draw();
    onWidthChange(this.plot, () => this.draw());
    this.listen();
    this.figure.classList.add("is-ready");
  }

  describe() {
    const names = this.series.map((series) => series.name).join(", ");
    return `${this.type === "bar" ? "Bar" : "Line"} chart of ${names}`;
  }

  buildLegend() {
    return el(
      "div",
      { class: "chart-legend" },
      this.series.map((series, index) =>
        el(
          "button",
          {
            class: `chart-legend-item color-${series.color}`,
            type: "button",
            "aria-pressed": "true",
            onclick: (event) => {
              if (this.hidden.has(index)) this.hidden.delete(index);
              else if (this.hidden.size < this.series.length - 1) this.hidden.add(index);
              event.currentTarget.setAttribute("aria-pressed", String(!this.hidden.has(index)));
              this.draw();
            },
          },
          el("span", { class: `chart-swatch style-${series.style}` }),
          series.name,
        ),
      ),
    );
  }

  buildSliders() {
    const box = el("div", { class: "viz-params" });
    for (const param of this.config.params) {
      const output = el("output", { class: "viz-param-value" });
      const show = () => {
        output.textContent = formatNumber(this.params[param.name], { unit: param.unit, step: param.step });
      };
      const input = el("input", {
        type: "range",
        min: param.min,
        max: param.max,
        step: param.step,
        value: param.value,
        oninput: (event) => {
          this.params[param.name] = Number(event.target.value);
          show();
          this.draw();
        },
      });
      show();
      box.append(
        el(
          "label",
          { class: "viz-param" },
          el("span", { class: "viz-param-name" }, el("span", { html: param.label }), output),
          input,
        ),
      );
    }
    return box;
  }

  // ---- scales -----------------------------------------------------------------

  scope(x) {
    return { ...this.params, x };
  }

  xDomain() {
    const scope = this.scope(0);
    let low = this.axis.x.min?.(scope);
    let high = this.axis.x.max?.(scope);
    if (low === undefined || high === undefined) {
      const xs = this.series.flatMap((series) => (series.data ?? []).map(([x]) => x));
      low ??= xs.length ? Math.min(...xs) : 0;
      high ??= xs.length ? Math.max(...xs) : 10;
    }
    return [low, high];
  }

  // The y range stays put while sliders move, so the curve changes and not
  // the axis. It covers the values at each slider's minimum, start, and
  // maximum, unless the post sets y min and max.
  autoRange() {
    const params = this.config.params ?? [];
    let combos = [{ ...this.params }];
    for (const param of params.slice(0, 3)) {
      combos = combos.flatMap((combo) => [param.min, param.value, param.max].map((value) => ({ ...combo, [param.name]: value })));
    }
    let low = Infinity;
    let high = -Infinity;
    const saved = this.params;
    for (const combo of combos) {
      this.params = combo;
      for (const [, y] of this.samples(80)) {
        if (Number.isFinite(y)) {
          low = Math.min(low, y);
          high = Math.max(high, y);
        }
      }
    }
    this.params = saved;
    if (!Number.isFinite(low)) return [0, 1];
    return [Math.min(0, low), high];
  }

  samples(count, series = null) {
    const [low, high] = this.xDomain();
    const list = series ? [series] : this.series;
    const points = [];
    for (const item of list) {
      if (item.data) points.push(...item.data);
      else {
        for (let i = 0; i <= count; i += 1) {
          const x = low + ((high - low) * i) / count;
          points.push([x, item.fn(this.scope(x))]);
        }
      }
    }
    return points;
  }

  yDomain() {
    const scope = this.scope(0);
    let [low, high] = this.type === "bar"
      ? [0, Math.max(0, ...this.series.flatMap((series) => series.data.map(([, y]) => y)))]
      : this.yRange;
    low = this.axis.y.min?.(scope) ?? low;
    high = this.axis.y.max?.(scope) ?? high;
    return [low, high];
  }

  // ---- drawing ------------------------------------------------------------------

  draw() {
    const width = this.plot.clientWidth;
    const height = this.config.height ?? (width < 520 ? 270 : 340);
    const [yLow, yHigh] = this.yDomain();
    const yTicks = niceTicks(yLow, yHigh, height < 300 ? 4 : 5);
    // Bounds the post sets are kept exactly; only computed ones are rounded.
    const scope = this.scope(0);
    if (this.axis.y.min) yTicks.min = this.axis.y.min(scope);
    if (this.axis.y.max) yTicks.max = this.axis.y.max(scope);
    yTicks.ticks = yTicks.ticks.filter((tick) => tick >= yTicks.min - 1e-9 && tick <= yTicks.max + 1e-9);
    const yFormat = { format: this.axis.y.format, step: yTicks.step };
    const labelWidth = Math.max(...yTicks.ticks.map((tick) => formatNumber(tick, yFormat).length)) * 8.5;
    const margin = { ...MARGIN, left: Math.max(34, labelWidth + 16) };
    const plotWidth = Math.max(60, width - margin.left - margin.right);
    const plotHeight = height - margin.top - margin.bottom;
    const yScale = (y) => margin.top + plotHeight - ((y - yTicks.min) / (yTicks.max - yTicks.min)) * plotHeight;

    this.layout = { width, height, margin, plotWidth, plotHeight, yScale, yTicks, yFormat };
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.setAttribute("width", width);
    this.svg.setAttribute("height", height);
    this.svg.replaceChildren();

    const random = randomFrom(this.config.title ?? "chart");
    const clip = `clip-${Math.random().toString(36).slice(2, 8)}`;
    this.svg.append(
      svg("defs", {}, svg("clipPath", { id: clip }, svg("rect", { x: margin.left, y: margin.top - 4, width: plotWidth, height: plotHeight + 8 }))),
    );

    // Grid and y axis labels.
    const grid = svg("g", { class: "chart-grid" });
    for (const tick of yTicks.ticks) {
      const y = yScale(tick);
      if (tick !== yTicks.min) grid.append(svg("line", { x1: margin.left, x2: margin.left + plotWidth, y1: y, y2: y }));
      grid.append(svg("text", { class: "chart-tick", x: margin.left - 10, y: y + 4.5, "text-anchor": "end" }, formatNumber(tick, yFormat)));
    }
    this.svg.append(grid);

    if (this.type === "bar") this.drawBars(random, clip);
    else this.drawLines(random, clip);

    // Pencil axes.
    const axes = svg("g", { class: "chart-axes" });
    axes.append(svg("path", { d: roughLine(margin.left, margin.top + plotHeight, margin.left + plotWidth + 6, margin.top + plotHeight, random) }));
    axes.append(svg("path", { d: roughLine(margin.left, margin.top + plotHeight + 4, margin.left, margin.top - 8, random) }));
    this.svg.append(axes);

    if (this.axis.y.label) {
      this.svg.append(
        svg("foreignObject", { x: 0, y: 0, width: Math.min(width, 420), height: 24 }, el("div", { class: "chart-axis-label", html: this.axis.y.label })),
      );
    }
    if (this.axis.x.label) {
      this.svg.append(
        svg("foreignObject", { x: margin.left, y: height - 22, width: plotWidth, height: 24 }, el("div", { class: "chart-axis-label chart-axis-label-x", html: this.axis.x.label })),
      );
    }
  }

  drawLines(random, clip) {
    const { margin, plotWidth, plotHeight, yScale } = this.layout;
    const [xLow, xHigh] = this.xDomain();
    const xTicks = niceTicks(xLow, xHigh, plotWidth < 360 ? 4 : 6);
    const xFormat = { format: this.axis.x.format, step: xTicks.step };
    const xScale = (x) => margin.left + ((x - xLow) / (xHigh - xLow || 1)) * plotWidth;
    this.layout.xScale = xScale;
    this.layout.xDomain = [xLow, xHigh];
    this.layout.xFormat = xFormat;

    const ticks = svg("g", { class: "chart-grid" });
    for (const tick of xTicks.ticks) {
      if (tick < xLow - 1e-9 || tick > xHigh + 1e-9) continue;
      const x = xScale(tick);
      ticks.append(svg("line", { class: "chart-tick-mark", x1: x, x2: x, y1: margin.top + plotHeight, y2: margin.top + plotHeight + 5 }));
      ticks.append(svg("text", { class: "chart-tick", x, y: margin.top + plotHeight + 21, "text-anchor": "middle" }, formatNumber(tick, xFormat)));
    }
    this.svg.append(ticks);

    const lines = svg("g", { class: "chart-lines", "clip-path": `url(#${clip})` });
    const base = yScale(Math.max(this.layout.yTicks.min, Math.min(0, this.layout.yTicks.max)));
    const count = Math.min(600, Math.max(120, Math.round(plotWidth)));
    this.series.forEach((series, index) => {
      if (this.hidden.has(index)) return;
      const points = this.samples(count, series).sort((a, b) => a[0] - b[0]);
      let d = "";
      let open = false;
      let first = null;
      let last = null;
      for (const [x, y] of points) {
        if (!Number.isFinite(y)) {
          open = false;
          continue;
        }
        const px = xScale(x).toFixed(1);
        const py = yScale(y).toFixed(1);
        d += `${open ? "L" : "M"}${px} ${py}`;
        open = true;
        first ??= px;
        last = px;
      }
      if (series.fill && d) {
        lines.append(svg("path", { class: `chart-area fill-${series.color}`, d: `${d}L${last} ${base}L${first} ${base}Z` }));
      }
      lines.append(svg("path", { class: `chart-line stroke-${series.color} style-${series.style}`, d }));
    });
    this.svg.append(lines);

    // Annotations: a dashed line and a handwritten note.
    for (const note of this.annotations) {
      const value = note.at(this.scope(0));
      if (!Number.isFinite(value)) continue;
      const group = svg("g", { class: "chart-annotation" });
      if (note.vertical) {
        if (value < xLow || value > xHigh) continue;
        const x = xScale(value);
        group.append(svg("path", { d: roughLine(x, margin.top + plotHeight, x, margin.top + 6, random, 0.6) }));
        if (note.label) {
          const right = x < margin.left + plotWidth * 0.7;
          group.append(
            svg("foreignObject", { x: right ? x + 6 : x - 186, y: margin.top - 2, width: 180, height: 40 },
              el("div", { class: `chart-note${right ? "" : " is-left"}`, html: note.label })),
          );
        }
      } else {
        const y = yScale(value);
        if (y < margin.top - 1 || y > margin.top + plotHeight + 1) continue;
        group.append(svg("path", { d: roughLine(margin.left, y, margin.left + plotWidth, y, random, 0.6) }));
        if (note.label) {
          group.append(
            svg("foreignObject", { x: margin.left + plotWidth - 186, y: y - 30, width: 180, height: 28 },
              el("div", { class: "chart-note is-left", html: note.label })),
          );
        }
      }
      this.svg.append(group);
    }

    // Shown on hover: a guide line and a dot on each curve.
    this.guide = svg("line", { class: "chart-guide", y1: margin.top, y2: margin.top + plotHeight, hidden: true });
    this.dots = this.series.map((series) => svg("circle", { class: `chart-dot stroke-${series.color}`, r: 4.5, hidden: true }));
    this.svg.append(this.guide, ...this.dots);
  }

  drawBars(random, clip) {
    const { margin, plotWidth, plotHeight, yScale } = this.layout;
    const categories = [];
    for (const series of this.series) for (const [label] of series.data) if (!categories.includes(label)) categories.push(label);
    const visible = this.series.map((series, index) => ({ series, index })).filter(({ index }) => !this.hidden.has(index));
    const band = plotWidth / categories.length;
    const groupWidth = band * 0.72;
    const barWidth = groupWidth / visible.length;
    const base = yScale(0);
    this.bars = [];

    const group = svg("g", { class: "chart-bars", "clip-path": `url(#${clip})` });
    const labels = svg("g", { class: "chart-grid" });
    categories.forEach((category, c) => {
      const left = margin.left + band * c + (band - groupWidth) / 2;
      labels.append(svg("text", { class: "chart-tick", x: margin.left + band * (c + 0.5), y: margin.top + plotHeight + 21, "text-anchor": "middle" }, category));
      visible.forEach(({ series }, s) => {
        const entry = series.data.find(([label]) => label === category);
        if (!entry) return;
        const value = entry[1];
        const x = left + barWidth * s + 2;
        const w = barWidth - 4;
        const top = yScale(value);
        const shape = randomFrom(`${category}/${series.name}`);
        const bar = svg(
          "g",
          { class: `chart-bar color-${series.color}` },
          svg("path", { class: `chart-bar-fill fill-${series.color}`, d: roughFill(x, top, w, base - top, shape, 3) }),
          svg("path", { class: `chart-bar-outline stroke-${series.color}`, d: roughRect(x, top, w, base - top, shape) }),
        );
        if (categories.length * visible.length <= 14) {
          bar.append(svg("text", { class: "chart-bar-value", x: x + w / 2, y: top - 8, "text-anchor": "middle" }, formatNumber(value, this.layout.yFormat)));
        }
        group.append(bar);
        this.bars.push({ element: bar, x, w, top, category, series, value });
      });
    });
    this.svg.append(labels, group);
  }

  // ---- hover --------------------------------------------------------------------

  listen() {
    const move = (event) => {
      const box = this.svg.getBoundingClientRect();
      this.inspect(event.clientX - box.left, event.clientY - box.top);
    };
    this.svg.addEventListener("pointermove", move);
    this.svg.addEventListener("pointerdown", move);
    this.svg.addEventListener("pointerleave", () => this.inspect(null));
  }

  inspect(px, py) {
    const { margin, plotWidth, plotHeight } = this.layout;
    const inside = px !== null && px >= margin.left && px <= margin.left + plotWidth && py >= margin.top - 10 && py <= margin.top + plotHeight + 10;
    if (this.type === "bar") return this.inspectBar(inside ? px : null);
    if (!inside) {
      this.tooltip.hidden = true;
      this.guide?.setAttribute("hidden", "");
      this.dots?.forEach((dot) => dot.setAttribute("hidden", ""));
      return;
    }
    const { xScale, yScale, xDomain, xFormat, yFormat } = this.layout;
    const x = xDomain[0] + ((px - margin.left) / plotWidth) * (xDomain[1] - xDomain[0]);
    const rows = [];
    this.series.forEach((series, index) => {
      const dot = this.dots[index];
      if (this.hidden.has(index)) {
        dot.setAttribute("hidden", "");
        return;
      }
      const y = series.fn ? series.fn(this.scope(x)) : interpolate(series.data, x);
      if (!Number.isFinite(y)) {
        dot.setAttribute("hidden", "");
        return;
      }
      dot.removeAttribute("hidden");
      dot.setAttribute("cx", xScale(x));
      dot.setAttribute("cy", Math.max(margin.top, Math.min(margin.top + plotHeight, yScale(y))));
      rows.push(`<li class="color-${series.color}"><span>${escape(series.name)}</span><b>${formatNumber(y, { ...yFormat, unit: this.axis.y.unit, exact: true })}</b></li>`);
    });
    this.guide.removeAttribute("hidden");
    this.guide.setAttribute("x1", xScale(x));
    this.guide.setAttribute("x2", xScale(x));
    const heading = `${this.axis.x.label ? `${strip(this.axis.x.label)}: ` : "x = "}${formatNumber(x, { ...xFormat, unit: this.axis.x.unit, exact: true })}`;
    this.showTooltip(xScale(x), heading, rows);
  }

  inspectBar(px) {
    const hit = px === null ? null : this.bars.find((bar) => px >= bar.x - 2 && px <= bar.x + bar.w + 2);
    for (const bar of this.bars) bar.element.classList.toggle("is-dim", Boolean(hit) && bar !== hit);
    if (!hit) {
      this.tooltip.hidden = true;
      return;
    }
    const value = formatNumber(hit.value, { ...this.layout.yFormat, unit: this.axis.y.unit });
    this.showTooltip(hit.x + hit.w / 2, hit.category, [`<li class="color-${hit.series.color}"><span>${escape(hit.series.name)}</span><b>${value}</b></li>`]);
  }

  showTooltip(x, heading, rows) {
    this.tooltip.innerHTML = `<p>${escape(heading)}</p><ul>${rows.join("")}</ul>`;
    this.tooltip.hidden = false;
    const width = this.tooltip.offsetWidth;
    const left = x + 14 + width > this.layout.width ? x - 14 - width : x + 14;
    this.tooltip.style.transform = `translate(${Math.max(0, left)}px, ${this.layout.margin.top}px)`;
  }
}

function interpolate(data, x) {
  const points = [...data].sort((a, b) => a[0] - b[0]);
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    if (x <= points[i][0]) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
    }
  }
  return points[points.length - 1][1];
}

function strip(html) {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.textContent;
}

function escape(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
