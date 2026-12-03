// Automatic layout for diagrams, so posts can list nodes and edges without
// coordinates. It is the usual method for drawing flow charts:
//
//   1. Put each node in a column ("rank") after the nodes that point to it.
//   2. Order the nodes within each column to avoid crossing edges.
//   3. Place them so connected nodes line up and edges stay straight.
//
// Edges that skip columns get invisible waypoints, so they route around the
// nodes in between instead of through them.

const RANK_GAP = 56;
const NODE_GAP = 34;
const WAYPOINT_SIZE = 10;

// nodes: [{ id, rank? }], edges: [{ id, from, to }],
// sizes: Map(id -> { width, height }) for nodes and for edge labels (keyed by
// edge id), direction: "LR" or "TB".
// Returns { centers: Map(id -> {x, y}), waypoints: Map(edgeId -> [{x, y}]),
//           back: Set(edgeId), rank: Map(id -> column) }.
export function layered(nodes, edges, sizes, direction) {
  const ids = nodes.map((node) => node.id);
  const order = new Map(ids.map((id, index) => [id, index]));
  const links = edges.filter((edge) => edge.from !== edge.to);
  const back = findBackEdges(ids, links);
  const forward = links.filter((edge) => !back.has(edge.id));
  const rank = assignRanks(nodes, forward);

  // Split edges that skip ranks into segments through waypoints.
  const segments = [];
  const chains = new Map();
  for (const edge of forward) {
    const span = rank.get(edge.to) - rank.get(edge.from);
    if (span <= 1) {
      if (span === 1) segments.push([edge.from, edge.to]);
      continue;
    }
    const chain = [];
    let previous = edge.from;
    for (let r = rank.get(edge.from) + 1; r < rank.get(edge.to); r += 1) {
      const waypoint = `\u0000${edge.id}\u0000${r}`;
      rank.set(waypoint, r);
      chain.push(waypoint);
      segments.push([previous, waypoint]);
      previous = waypoint;
    }
    segments.push([previous, edge.to]);
    chains.set(edge.id, chain);
  }

  const layers = buildLayers(ids, rank, segments, order);
  orderLayers(layers, segments);

  const horizontal = direction === "LR";
  const main = (id) => {
    const size = sizes.get(id);
    return size ? (horizontal ? size.width : size.height) : WAYPOINT_SIZE;
  };
  const cross = (id) => {
    const size = sizes.get(id);
    return size ? (horizontal ? size.height : size.width) : WAYPOINT_SIZE;
  };

  // Main axis: each rank is as thick as its largest node, and the gap after
  // it is wide enough for the labels of the edges that cross it.
  const gaps = layers.map(() => RANK_GAP);
  for (const edge of forward) {
    const label = sizes.get(`edge:${edge.id}`);
    if (!label || rank.get(edge.to) - rank.get(edge.from) !== 1) continue;
    const r = rank.get(edge.from);
    gaps[r] = Math.max(gaps[r], (horizontal ? label.width : label.height) + 24);
  }
  const rankCenter = [];
  let offset = 0;
  layers.forEach((layer, r) => {
    const thickness = Math.max(...layer.map(main), 0);
    rankCenter.push(offset + thickness / 2);
    offset += thickness + gaps[r];
  });

  // Cross axis: pack, then repeatedly pull nodes toward their neighbors.
  const position = new Map();
  for (const layer of layers) {
    let cursor = 0;
    const sizesInLayer = layer.map(cross);
    const total = sizesInLayer.reduce((sum, size) => sum + size, 0) + NODE_GAP * (layer.length - 1);
    layer.forEach((id, index) => {
      position.set(id, cursor + sizesInLayer[index] / 2 - total / 2);
      cursor += sizesInLayer[index] + NODE_GAP;
    });
  }
  const neighbors = new Map();
  for (const [a, b] of segments) {
    if (!neighbors.has(a)) neighbors.set(a, []);
    if (!neighbors.has(b)) neighbors.set(b, []);
    neighbors.get(a).push(b);
    neighbors.get(b).push(a);
  }
  for (let pass = 0; pass < 12; pass += 1) {
    const sequence = pass % 2 === 0 ? layers : [...layers].reverse();
    for (const layer of sequence) {
      const targets = layer.map((id) => {
        const near = neighbors.get(id) ?? [];
        if (near.length === 0) return position.get(id);
        return near.reduce((sum, other) => sum + position.get(other), 0) / near.length;
      });
      const weights = layer.map((id) => (sizes.has(id) ? 1 : 2.5));
      const placed = placeInOrder(targets, layer.map(cross), weights, NODE_GAP);
      layer.forEach((id, index) => position.set(id, placed[index]));
    }
  }

  const point = (id) => {
    const r = rank.get(id);
    return horizontal ? { x: rankCenter[r], y: position.get(id) } : { x: position.get(id), y: rankCenter[r] };
  };
  const centers = new Map(ids.map((id) => [id, point(id)]));
  const waypoints = new Map([...chains].map(([edgeId, chain]) => [edgeId, chain.map(point)]));
  return { centers, waypoints, back, rank };
}

// Depth-first search; an edge to a node still on the stack closes a cycle.
function findBackEdges(ids, edges) {
  const outgoing = new Map(ids.map((id) => [id, []]));
  for (const edge of edges) outgoing.get(edge.from).push(edge);
  const state = new Map();
  const back = new Set();
  const visit = (id) => {
    state.set(id, "open");
    for (const edge of outgoing.get(id)) {
      const next = state.get(edge.to);
      if (next === "open") back.add(edge.id);
      else if (next === undefined) visit(edge.to);
    }
    state.set(id, "done");
  };
  for (const id of ids) if (!state.has(id)) visit(id);
  return back;
}

// Longest path from the sources, respecting `rank:` given in the post, then
// sources are moved right next to the first node they point to.
function assignRanks(nodes, edges) {
  const rank = new Map();
  const incoming = new Map(nodes.map((node) => [node.id, []]));
  const outgoing = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    incoming.get(edge.to).push(edge.from);
    outgoing.get(edge.from).push(edge.to);
  }
  const pending = new Map(nodes.map((node) => [node.id, incoming.get(node.id).length]));
  const queue = nodes.filter((node) => pending.get(node.id) === 0).map((node) => node.id);
  const fixed = new Map(nodes.filter((node) => Number.isInteger(node.rank)).map((node) => [node.id, node.rank]));
  for (const node of nodes) rank.set(node.id, fixed.get(node.id) ?? 0);
  while (queue.length > 0) {
    const id = queue.shift();
    for (const next of outgoing.get(id)) {
      rank.set(next, Math.max(rank.get(next), rank.get(id) + 1, fixed.get(next) ?? 0));
      pending.set(next, pending.get(next) - 1);
      if (pending.get(next) === 0) queue.push(next);
    }
  }
  for (const node of nodes) {
    if (incoming.get(node.id).length > 0 || fixed.has(node.id)) continue;
    const next = outgoing.get(node.id).map((id) => rank.get(id));
    if (next.length > 0) rank.set(node.id, Math.max(0, Math.min(...next) - 1));
  }
  const lowest = Math.min(...rank.values());
  for (const [id, value] of rank) rank.set(id, value - lowest);
  return rank;
}

function buildLayers(ids, rank, segments, order) {
  const count = Math.max(...rank.values()) + 1;
  const layers = Array.from({ length: count }, () => []);
  // Start from the order of the post, with each waypoint after its source.
  const sortKey = new Map(ids.map((id) => [id, order.get(id)]));
  for (const [from, to] of segments) {
    if (!sortKey.has(to)) sortKey.set(to, sortKey.get(from) + 0.5);
  }
  for (const [id, r] of rank) layers[r].push(id);
  for (const layer of layers) layer.sort((a, b) => sortKey.get(a) - sortKey.get(b));
  return layers;
}

// Sort each column by the average position of each node's neighbors in the
// column before it (or after it), keeping the order with the fewest crossings.
function orderLayers(layers, segments) {
  const up = new Map();
  const down = new Map();
  for (const [a, b] of segments) {
    if (!down.has(a)) down.set(a, []);
    if (!up.has(b)) up.set(b, []);
    down.get(a).push(b);
    up.get(b).push(a);
  }
  const indexOf = () => {
    const index = new Map();
    for (const layer of layers) layer.forEach((id, i) => index.set(id, i));
    return index;
  };
  const crossings = () => {
    const index = indexOf();
    let total = 0;
    for (const layer of layers) {
      const edges = [];
      for (const id of layer) for (const next of down.get(id) ?? []) edges.push([index.get(id), index.get(next)]);
      for (let i = 0; i < edges.length; i += 1) {
        for (let j = i + 1; j < edges.length; j += 1) {
          if ((edges[i][0] - edges[j][0]) * (edges[i][1] - edges[j][1]) < 0) total += 1;
        }
      }
    }
    return total;
  };
  let best = layers.map((layer) => [...layer]);
  let bestCrossings = crossings();
  for (let pass = 0; pass < 16 && bestCrossings > 0; pass += 1) {
    const downward = pass % 2 === 0;
    const sequence = downward ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const layer of sequence) {
      const index = indexOf();
      const neighbors = downward ? up : down;
      const key = new Map(
        layer.map((id, i) => {
          const near = neighbors.get(id) ?? [];
          return [id, near.length ? near.reduce((sum, other) => sum + index.get(other), 0) / near.length : i];
        }),
      );
      layer.sort((a, b) => key.get(a) - key.get(b));
    }
    const current = crossings();
    if (current < bestCrossings) {
      bestCrossings = current;
      best = layers.map((layer) => [...layer]);
    }
  }
  best.forEach((layer, i) => {
    layers[i] = layer;
  });
}

// Positions as close to `targets` as possible while keeping the order and the
// gaps between neighbors: a weighted isotonic regression (pool adjacent
// violators) on the targets shifted by each node's minimum offset.
function placeInOrder(targets, sizes, weights, gap) {
  const offsets = [0];
  for (let i = 1; i < sizes.length; i += 1) {
    offsets.push(offsets[i - 1] + (sizes[i - 1] + sizes[i]) / 2 + gap);
  }
  const blocks = [];
  targets.forEach((target, i) => {
    blocks.push({ value: target - offsets[i], weight: weights[i], count: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].value > blocks[blocks.length - 1].value) {
      const last = blocks.pop();
      const previous = blocks.pop();
      const weight = previous.weight + last.weight;
      blocks.push({
        value: (previous.value * previous.weight + last.value * last.weight) / weight,
        weight,
        count: previous.count + last.count,
      });
    }
  });
  const placed = [];
  for (const block of blocks) {
    for (let k = 0; k < block.count; k += 1) placed.push(block.value + offsets[placed.length]);
  }
  return placed;
}
