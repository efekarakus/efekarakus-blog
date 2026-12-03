// Diagrams of boxes and arrows, in the style of React Flow: cards on a dotted
// canvas joined by curved edges, which readers can pan, zoom, and rearrange.
// Hovering a node lights up its connections, and optional steps walk the
// reader through the diagram one part at a time.

import { el, svg, reducedMotion, onWidthChange } from "./dom.js";
import { layered } from "./layout.js";

const PADDING = 30;
const ARROW = 8;
const MAX_HEIGHT = 620;
const MIN_HEIGHT = 170;
const NORMALS = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

const ICONS = {
  in: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>',
  out: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8h9.6"/></svg>',
  fit: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 6V2.8H6M10 2.8h3.2V6M13.2 10v3.2H10M6 13.2H2.8V10"/></svg>',
};

export async function render(figure, config) {
  const diagram = new Diagram(figure, config);
  await diagram.mount();
  return diagram;
}

class Diagram {
  constructor(figure, config) {
    this.figure = figure;
    this.config = config;
    this.nodes = config.nodes;
    this.edges = config.edges;
    this.steps = config.steps ?? [];
    this.manual = this.nodes.every((node) => node.x !== undefined);
    this.direction = config.direction ?? "LR";
    this.view = { x: 0, y: 0, k: 1 };
    this.viewChanged = false; // the reader panned or zoomed
    this.dragged = new Set(); // nodes the reader moved
    this.step = -1;
    this.pinned = null;
    this.hovered = null;
    this.items = new Map(); // node id -> element
    this.links = new Map(); // edge id -> { group, path, hit, arrows, label }
    this.handles = []; // [node id, dot] where edges meet nodes
  }

  async mount() {
    this.buildStage();
    this.buildNodes();
    this.buildEdges();
    if (this.steps.length) this.buildSteps();
    this.figure.querySelector(".viz-fallback")?.classList.add("visually-hidden");

    // Measure once the fonts are in, since they change the size of the cards.
    await document.fonts?.ready;
    this.measure();
    this.chooseLayout();
    this.draw();
    this.fit();
    this.listen();
    this.figure.classList.add("is-ready");
  }

  // ---- building the page elements ------------------------------------------

  buildStage() {
    const title = this.figure.querySelector(".viz-title");
    this.stage = el("div", {
      class: "viz-stage flow-stage",
      role: "group",
      "aria-label": "Interactive diagram. Drag the background to move it, drag a box to rearrange it.",
    });
    this.viewport = el("div", { class: "flow-viewport", "aria-hidden": "true" });
    this.edgeLayer = svg("svg", { class: "flow-edges", width: 1, height: 1 });
    this.nodeLayer = el("div", { class: "flow-nodes" });
    this.overlay = svg("svg", { class: "flow-overlay", width: 1, height: 1 });
    this.labelLayer = el("div", { class: "flow-labels" });
    this.viewport.append(this.edgeLayer, this.nodeLayer, this.overlay, this.labelLayer);

    const control = (label, icon, action) =>
      el("button", { class: "flow-control", type: "button", "aria-label": label, title: label, html: icon, onclick: action });
    const controls = el(
      "div",
      { class: "viz-controls flow-controls" },
      control("Zoom in", ICONS.in, () => this.zoomBy(1.25)),
      control("Zoom out", ICONS.out, () => this.zoomBy(0.8)),
      control("Fit the diagram", ICONS.fit, () => this.reset()),
    );
    // The title and the zoom buttons share a bar above the canvas, so the
    // buttons never cover the diagram.
    const header = el("div", { class: "viz-header" });
    if (title) title.replaceWith(header);
    else this.figure.prepend(header);
    header.append(title ?? el("span"), controls);
    this.stage.append(this.viewport);
    header.after(this.stage);
  }

  buildNodes() {
    for (const node of this.nodes) {
      const item = el(
        "div",
        { class: `flow-node shape-${node.shape} color-${node.color}` },
        el("span", { class: "flow-node-label", html: node.label }),
        node.detail ? el("span", { class: "flow-node-detail", html: node.detail }) : null,
        node.shape === "database" ? el("span", { class: "flow-node-lip" }) : null,
      );
      item.addEventListener("mouseenter", () => this.hover(node.id));
      item.addEventListener("mouseleave", () => this.hover(null));
      this.nodeLayer.append(item);
      this.items.set(node.id, item);
    }
  }

  buildEdges() {
    for (const edge of this.edges) {
      const classes = ["flow-edge", `style-${edge.style}`];
      if (edge.animated) classes.push("is-animated");
      const path = svg("path", { class: "flow-edge-path" });
      const hit = svg("path", { class: "flow-edge-hit" });
      const arrows = [];
      if (edge.arrow !== "none") arrows.push(svg("path", { class: "flow-edge-arrow" }));
      if (edge.arrow === "both") arrows.push(svg("path", { class: "flow-edge-arrow" }));
      const group = svg("g", { class: classes.join(" ") }, path, ...arrows, hit);
      group.addEventListener("mouseenter", () => this.hover(`edge:${edge.id}`));
      group.addEventListener("mouseleave", () => this.hover(null));
      this.edgeLayer.append(group);
      const label = edge.label ? el("div", { class: "flow-edge-label", html: edge.label }) : null;
      if (label) this.labelLayer.append(label);
      this.links.set(edge.id, { group, path, hit, arrows, label });
    }
  }

  buildSteps() {
    this.stepText = el("p", { class: "viz-step-text", "aria-live": "polite" });
    this.previous = el("button", {
      class: "button button-quiet viz-step-previous",
      type: "button",
      "aria-label": "Previous step",
      onclick: () => this.go(this.step - 1),
    }, "←");
    this.next = el("button", {
      class: "button viz-step-next",
      type: "button",
      onclick: () => this.go(this.step + 1 >= this.steps.length ? -1 : this.step + 1),
    });
    this.dots = this.steps.map((_, index) =>
      el("button", {
        class: "viz-step-dot",
        type: "button",
        "aria-label": `Step ${index + 1}`,
        onclick: () => this.go(index),
      }),
    );
    const bar = el(
      "div",
      { class: "viz-steps" },
      this.previous,
      el("div", { class: "viz-step-body" }, this.stepText, el("div", { class: "viz-step-dots" }, this.dots)),
      this.next,
    );
    this.stage.after(bar);
    this.figure.addEventListener("keydown", (event) => {
      if (event.target.closest("input, textarea")) return;
      if (event.key === "ArrowRight") this.go(Math.min(this.step + 1, this.steps.length - 1));
      else if (event.key === "ArrowLeft") this.go(Math.max(this.step - 1, -1));
      else return;
      event.preventDefault();
    });
    this.go(-1);
  }

  // ---- layout ---------------------------------------------------------------

  measure() {
    this.sizes = new Map();
    for (const node of this.nodes) {
      const item = this.items.get(node.id);
      if (node.shape === "circle") {
        const side = Math.max(item.offsetWidth, item.offsetHeight);
        item.style.width = item.style.height = `${side}px`;
      }
      this.sizes.set(node.id, { width: item.offsetWidth, height: item.offsetHeight });
    }
    for (const [id, { label }] of this.links) {
      if (label) this.sizes.set(`edge:${id}`, { width: label.offsetWidth, height: label.offsetHeight });
    }
  }

  // Lays the diagram out in the direction the post asks for, unless that
  // would shrink it until it can't be read: on a phone, a wide left-to-right
  // chain is redrawn top to bottom instead.
  chooseLayout() {
    if (this.manual) {
      this.layout = {
        centers: new Map(this.nodes.map((node) => [node.id, { x: node.x, y: node.y }])),
        waypoints: new Map(),
        back: new Set(),
        rank: null,
      };
      this.centers = new Map(this.layout.centers);
      return;
    }
    const width = this.stage.clientWidth;
    let direction = this.config.direction ?? "LR";
    let layout = layered(this.nodes, this.edges, this.sizes, direction);
    const scale = this.scaleFor(layout, width);
    if ((width < 600 && scale < 0.8) || scale < 0.55) {
      const other = direction === "LR" ? "TB" : "LR";
      const alternative = layered(this.nodes, this.edges, this.sizes, other);
      if (this.scaleFor(alternative, width) > scale * 1.3) {
        direction = other;
        layout = alternative;
      }
    }
    this.direction = direction;
    this.layout = layout;
    this.centers = new Map(layout.centers);
  }

  scaleFor(layout, width) {
    let low = Infinity;
    let high = -Infinity;
    for (const [id, center] of layout.centers) {
      const { width: w } = this.sizes.get(id);
      low = Math.min(low, center.x - w / 2);
      high = Math.max(high, center.x + w / 2);
    }
    return Math.min(1, (width - 2 * PADDING) / (high - low || 1));
  }

  // ---- drawing ----------------------------------------------------------------

  draw() {
    for (const node of this.nodes) this.place(node.id);
    for (const edge of this.edges) this.drawEdge(edge);
    this.drawHandles();
  }

  place(id) {
    const { x, y } = this.centers.get(id);
    const { width, height } = this.sizes.get(id);
    this.items.get(id).style.transform = `translate(${x - width / 2}px, ${y - height / 2}px)`;
  }

  drawEdge(edge) {
    const route = this.route(edge);
    const link = this.links.get(edge.id);
    link.route = route;
    link.path.setAttribute("d", route.d);
    link.hit.setAttribute("d", route.d);
    route.arrows.forEach((arrow, index) => link.arrows[index]?.setAttribute("d", arrow));
    if (link.label) {
      const length = link.path.getTotalLength();
      const middle = link.path.getPointAtLength(length / 2);
      link.label.style.transform = `translate(${middle.x}px, ${middle.y}px) translate(-50%, -50%)`;
    }
  }

  // Small dots where edges meet their nodes, like React Flow's handles.
  drawHandles() {
    this.overlay.querySelectorAll(".flow-handle").forEach((handle) => handle.remove());
    this.handles = [];
    const seen = new Set();
    for (const edge of this.edges) {
      const { route } = this.links.get(edge.id);
      for (const [id, side, point] of [[edge.from, route.fromSide, route.start], [edge.to, route.toSide, route.end]]) {
        const node = this.nodes.find((n) => n.id === id);
        const key = `${id}:${side}`;
        if (seen.has(key) || node.shape === "text" || node.shape === "note") continue;
        seen.add(key);
        const handle = svg("circle", { class: "flow-handle", cx: point.x, cy: point.y, r: 3.4 });
        this.handles.push([id, handle]);
        this.overlay.append(handle);
      }
    }
  }

  sidesFor(edge, a, b, from, to) {
    const moved = this.dragged.has(edge.from) || this.dragged.has(edge.to);
    const horizontal = this.direction === "LR";
    if (!this.manual && !moved) {
      if (this.layout.back.has(edge.id)) return horizontal ? ["bottom", "bottom"] : ["right", "right"];
      const rank = this.layout.rank;
      if (rank.get(edge.from) !== rank.get(edge.to)) return horizontal ? ["right", "left"] : ["bottom", "top"];
    }
    // Otherwise pick the sides that face each other.
    const gapX = Math.abs(b.x - a.x) - (from.width + to.width) / 2;
    const gapY = Math.abs(b.y - a.y) - (from.height + to.height) / 2;
    const sideways = gapX > 0 && (gapY <= 0 || (horizontal ? gapX * 1.5 >= gapY : gapX >= gapY * 1.5));
    if (sideways) return b.x >= a.x ? ["right", "left"] : ["left", "right"];
    return b.y >= a.y ? ["bottom", "top"] : ["top", "bottom"];
  }

  route(edge) {
    const a = this.centers.get(edge.from);
    const b = this.centers.get(edge.to);
    const from = this.sizes.get(edge.from);
    const to = this.sizes.get(edge.to);
    const moved = this.dragged.has(edge.from) || this.dragged.has(edge.to);
    const waypoints = moved ? [] : (this.layout.waypoints.get(edge.id) ?? []);
    const [fromSide, toSide] = this.sidesFor(edge, a, b, from, to);
    const start = port(a, from, fromSide);
    const end = port(b, to, toSide);
    const startNormal = NORMALS[fromSide];
    const endNormal = NORMALS[toSide];
    const arrows = [];

    if (edge.curve === "straight") {
      const direction = unit(start, end);
      const tail = edge.arrow === "both" ? along(start, direction, ARROW) : start;
      const head = edge.arrow === "none" ? end : along(end, direction, -ARROW);
      if (edge.arrow !== "none") arrows.push(arrowhead(end, { x: -direction.x, y: -direction.y }));
      if (edge.arrow === "both") arrows.push(arrowhead(start, direction));
      return { d: `M${pt(tail)}L${pt(head)}`, start, end, fromSide, toSide, arrows };
    }

    const tail = edge.arrow === "both" ? along(start, startNormal, ARROW) : start;
    const head = edge.arrow === "none" ? end : along(end, endNormal, ARROW);
    if (edge.arrow !== "none") arrows.push(arrowhead(end, endNormal));
    if (edge.arrow === "both") arrows.push(arrowhead(start, startNormal));

    const opposite = startNormal.x === -endNormal.x && startNormal.y === -endNormal.y;
    const forwards = (head.x - tail.x) * startNormal.x + (head.y - tail.y) * startNormal.y > 0;
    let d;
    if (edge.curve === "step" && waypoints.length === 0 && opposite && forwards) {
      d = stepPath(tail, head, startNormal);
    } else {
      d = curveThrough([tail, ...waypoints, head], startNormal, endNormal, this.direction === "LR");
    }
    return { d, start, end, fromSide, toSide, arrows };
  }

  // ---- fitting the diagram to the page ----------------------------------------

  bounds() {
    let box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const [id, center] of this.centers) {
      const { width, height } = this.sizes.get(id);
      box = union(box, center.x - width / 2, center.y - height / 2, center.x + width / 2, center.y + height / 2);
    }
    for (const { path, label } of this.links.values()) {
      const area = path.getBBox();
      box = union(box, area.x, area.y, area.x + area.width, area.y + area.height);
      if (label) {
        const width = label.offsetWidth;
        const height = label.offsetHeight;
        const middle = path.getPointAtLength(path.getTotalLength() / 2);
        box = union(box, middle.x - width / 2, middle.y - height / 2, middle.x + width / 2, middle.y + height / 2);
      }
    }
    return { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top };
  }

  fit() {
    const width = this.stage.clientWidth;
    const box = this.bounds();
    let k = Math.min(1, (width - 2 * PADDING) / box.width);
    let height = this.config.height;
    if (height) {
      k = Math.min(k, (height - 2 * PADDING) / box.height);
    } else {
      height = box.height * k + 2 * PADDING;
      if (height > MAX_HEIGHT) {
        k = (MAX_HEIGHT - 2 * PADDING) / box.height;
        height = MAX_HEIGHT;
      }
      height = Math.max(height, MIN_HEIGHT);
    }
    k = Math.max(k, 0.25);
    this.stage.style.height = `${Math.round(height)}px`;
    this.view = {
      k,
      x: (width - box.width * k) / 2 - box.x * k,
      y: (height - box.height * k) / 2 - box.y * k,
    };
    this.applyView();
  }

  reset() {
    this.viewChanged = false;
    if (this.dragged.size) {
      this.dragged.clear();
      this.chooseLayout();
      this.draw();
    }
    this.fit();
  }

  applyView() {
    const { x, y, k } = this.view;
    this.viewport.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
    this.stage.style.setProperty("--grid-x", `${x}px`);
    this.stage.style.setProperty("--grid-y", `${y}px`);
    this.stage.style.setProperty("--grid-size", `${20 * k}px`);
  }

  zoomBy(factor, originX = this.stage.clientWidth / 2, originY = this.stage.clientHeight / 2) {
    const k = Math.min(2.5, Math.max(0.25, this.view.k * factor));
    const ratio = k / this.view.k;
    this.view = { k, x: originX - (originX - this.view.x) * ratio, y: originY - (originY - this.view.y) * ratio };
    this.viewChanged = true;
    this.applyView();
  }

  // ---- interaction ----------------------------------------------------------------

  listen() {
    let gesture = null;
    this.stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest(".viz-controls")) return;
      const item = event.target.closest(".flow-node");
      const id = item ? this.idOf(item) : null;
      gesture = {
        id,
        pointer: event.pointerId,
        touch: event.pointerType === "touch",
        x: event.clientX,
        y: event.clientY,
        origin: id ? { ...this.centers.get(id) } : { x: this.view.x, y: this.view.y },
        moved: false,
      };
      // On touch screens a drag scrolls the page; only taps are handled.
      if (!gesture.touch) {
        this.stage.setPointerCapture(event.pointerId);
        this.stage.classList.add(id ? "is-dragging-node" : "is-panning");
        event.preventDefault();
      }
    });
    this.stage.addEventListener("pointermove", (event) => {
      if (!gesture || gesture.pointer !== event.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) gesture.moved = true;
      if (gesture.touch || !gesture.moved) return;
      if (gesture.id) {
        this.centers.set(gesture.id, { x: gesture.origin.x + dx / this.view.k, y: gesture.origin.y + dy / this.view.k });
        this.dragged.add(gesture.id);
        this.place(gesture.id);
        for (const edge of this.edges) {
          if (edge.from === gesture.id || edge.to === gesture.id) this.drawEdge(edge);
        }
        this.drawHandles();
        this.highlight();
      } else {
        this.view = { ...this.view, x: gesture.origin.x + dx, y: gesture.origin.y + dy };
        this.viewChanged = true;
        this.applyView();
      }
    });
    const finish = (event) => {
      if (!gesture || gesture.pointer !== event.pointerId) return;
      if (!gesture.moved && gesture.id) this.pin(gesture.id);
      else if (!gesture.moved && !gesture.id) this.pin(null);
      this.stage.classList.remove("is-dragging-node", "is-panning");
      gesture = null;
    };
    this.stage.addEventListener("pointerup", finish);
    this.stage.addEventListener("pointercancel", (event) => {
      if (gesture?.pointer === event.pointerId) gesture = null;
      this.stage.classList.remove("is-dragging-node", "is-panning");
    });
    // Zoom with a pinch on a trackpad, or Ctrl/⌘ and the scroll wheel. A plain
    // scroll keeps scrolling the article.
    this.stage.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const box = this.stage.getBoundingClientRect();
        this.zoomBy(Math.exp(-event.deltaY * 0.01), event.clientX - box.left, event.clientY - box.top);
      },
      { passive: false },
    );
    onWidthChange(this.stage, () => {
      if (this.viewChanged || this.dragged.size) return;
      this.chooseLayout();
      this.draw();
      this.fit();
    });
  }

  idOf(item) {
    for (const [id, element] of this.items) if (element === item) return id;
    return null;
  }

  hover(id) {
    this.hovered = id;
    this.highlight();
  }

  pin(id) {
    this.pinned = this.pinned === id ? null : id;
    this.highlight();
  }

  go(index) {
    this.step = index;
    this.pinned = null;
    const count = this.steps.length;
    if (index < 0) {
      this.stepText.innerHTML = `<span class="viz-step-count">${count} steps</span> Walk through the diagram one part at a time.`;
      this.next.textContent = "Start →";
    } else {
      this.stepText.innerHTML = `<span class="viz-step-count">${index + 1} of ${count}</span> ${this.steps[index].text}`;
      this.next.textContent = index === count - 1 ? "Start over" : "Next →";
      window.MathJax?.typesetPromise?.([this.stepText]);
    }
    this.previous.disabled = index < 0;
    this.dots.forEach((dot, i) => dot.setAttribute("aria-current", String(i === index)));
    this.highlight();
  }

  // What to light up: the current step, else a tapped node, else the node or
  // edge under the pointer.
  focus() {
    if (this.step >= 0) {
      const ids = new Set(this.steps[this.step].focus);
      const nodes = new Set(this.nodes.filter((node) => ids.has(node.id)).map((node) => node.id));
      const edges = new Set(
        this.edges.filter((edge) => ids.has(edge.id) || (nodes.has(edge.from) && nodes.has(edge.to))).map((edge) => edge.id),
      );
      for (const id of edges) {
        const edge = this.edges.find((e) => e.id === id);
        nodes.add(edge.from);
        nodes.add(edge.to);
      }
      return { nodes, edges, travel: true };
    }
    const target = this.pinned ?? this.hovered;
    if (!target) return null;
    if (target.startsWith?.("edge:")) {
      const edge = this.edges.find((e) => e.id === target.slice(5));
      return { nodes: new Set([edge.from, edge.to]), edges: new Set([edge.id]), travel: false };
    }
    const edges = this.edges.filter((edge) => edge.from === target || edge.to === target);
    const nodes = new Set([target, ...edges.flatMap((edge) => [edge.from, edge.to])]);
    return { nodes, edges: new Set(edges.map((edge) => edge.id)), travel: false };
  }

  highlight() {
    const focus = this.focus();
    this.stage.classList.toggle("is-focusing", Boolean(focus));
    for (const [id, item] of this.items) item.classList.toggle("is-focus", Boolean(focus?.nodes.has(id)));
    for (const [id, handle] of this.handles) handle.classList.toggle("is-focus", Boolean(focus?.nodes.has(id)));
    for (const [id, link] of this.links) {
      const on = Boolean(focus?.edges.has(id));
      link.group.classList.toggle("is-focus", on);
      link.label?.classList.toggle("is-focus", on);
    }
    this.travel(focus?.travel ? [...focus.edges] : []);
  }

  // Dots that run along the edges of the current step, showing direction.
  travel(edgeIds) {
    cancelAnimationFrame(this.frame);
    this.overlay.querySelectorAll(".flow-traveller").forEach((dot) => dot.remove());
    if (edgeIds.length === 0 || reducedMotion.matches) return;
    const runners = edgeIds.map((id) => {
      const dot = svg("circle", { class: "flow-traveller", r: 4.2 });
      this.overlay.append(dot);
      return { dot, path: this.links.get(id).path };
    });
    const tick = (now) => {
      for (const { dot, path } of runners) {
        const length = path.getTotalLength();
        const point = path.getPointAtLength(((now / 1600) % 1) * length);
        dot.setAttribute("cx", point.x);
        dot.setAttribute("cy", point.y);
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }
}

// ---- geometry ------------------------------------------------------------------

function port(center, size, side) {
  const normal = NORMALS[side];
  return { x: center.x + (normal.x * size.width) / 2, y: center.y + (normal.y * size.height) / 2 };
}

function along(point, direction, distance) {
  return { x: point.x + direction.x * distance, y: point.y + direction.y * distance };
}

function unit(a, b) {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
}

const pt = (p) => `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`;

// A filled triangle with its tip on `tip`, pointing against `outward`.
function arrowhead(tip, outward) {
  const base = along(tip, outward, ARROW);
  const side = { x: -outward.y, y: outward.x };
  return `M${pt(tip)}L${pt(along(base, side, 4.6))}L${pt(along(base, side, -4.6))}Z`;
}

// Bezier curves through the points, leaving and entering along the normals
// and crossing waypoints along the main axis.
function curveThrough(points, startNormal, endNormal, horizontal) {
  const forward = horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 };
  let d = `M${pt(points[0])}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const out = i === 0 ? startNormal : forward;
    const into = i === points.length - 2 ? endNormal : { x: -forward.x, y: -forward.y };
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const loop = out.x === into.x && out.y === into.y;
    const reach = loop ? 40 + distance * 0.25 : Math.max(26, Math.min(distance * 0.45, 170));
    d += `C${pt(along(a, out, reach))} ${pt(along(b, into, reach))} ${pt(b)}`;
  }
  return d;
}

// Right angles with rounded corners, React Flow's "smoothstep" edge.
function stepPath(a, b, normal) {
  const horizontal = normal.x !== 0;
  const corners = horizontal
    ? [a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, b]
    : [a, { x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }, b];
  if (Math.abs(horizontal ? a.y - b.y : a.x - b.x) < 1) return `M${pt(a)}L${pt(b)}`;
  let d = `M${pt(a)}`;
  for (let i = 1; i < corners.length - 1; i += 1) {
    const corner = corners[i];
    const before = corners[i - 1];
    const after = corners[i + 1];
    const radius = Math.min(10, Math.hypot(corner.x - before.x, corner.y - before.y) / 2, Math.hypot(after.x - corner.x, after.y - corner.y) / 2);
    const enter = along(corner, unit(corner, before), radius);
    const leave = along(corner, unit(corner, after), radius);
    d += `L${pt(enter)}Q${pt(corner)} ${pt(leave)}`;
  }
  return `${d}L${pt(b)}`;
}

function union(box, left, top, right, bottom) {
  return {
    left: Math.min(box.left, left),
    top: Math.min(box.top, top),
    right: Math.max(box.right, right),
    bottom: Math.max(box.bottom, bottom),
  };
}
