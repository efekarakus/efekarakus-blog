---
title: "A guide to writing on this site"
tagline: "Every element a post can use, from highlights and callouts to interactive diagrams and charts."
permalink: /guide/
---

This draft is a reference for writing posts. Like every draft, it only shows up with `make serve`, at [/guide/](/guide/), and is never published. Each section shows an element and the markdown that produces it.

## Front matter

A post is a markdown file in `_posts/` named `YYYY-MM-DD-title.md`:

```yaml
---
title: "Goodput degradation in rate-limited systems"
tagline: "Throttle at the entry to preserve useful work."
topic: craft      # optional: craft (the default) or life, see _data/topics.yml
favorite: true    # optional: a star next to the title on the home page
---
```

The tagline appears under the title, on the home page, and in search results and link previews.

## Text

Wrap a passage in `<mark>` to <mark>highlight it like a marker on paper</mark>; the older `<span class="text-highlight">` does the same. Links get a [pencil underline](https://example.com) and a highlight when the pointer is over them.

Footnotes are written the usual way.[^margin] On wide screens they move into the margin beside the line that cites them; on phones they open under the paragraph.

[^margin]: Like this one. Tufte's books put notes in the margin so the reader never loses their place.

> Quotations get a pencil line down their side.
> — An attribution

A horizontal rule (`---` on its own line) is drawn as a faint pencil line:

---

## Callouts

Callouts use GitHub's alert syntax. The kinds are `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, and `CAUTION`; words after the marker replace the title.

> [!TIP] Rule of thumb
> Throttle at the entry point, not at the dependency.

```markdown
> [!TIP] Rule of thumb
> Throttle at the entry point, not at the dependency.
```

> [!WARNING]
> Retrying every failed call multiplies the load on the dependency you are trying to protect.

## Diagrams

A fenced block with the language `flow` draws a diagram. List the nodes and the edges; the layout is automatic. Readers can drag the canvas, rearrange boxes, and zoom with the buttons or a pinch.

```flow
title: A worker processing a queue
nodes:
  - id: producer
    label: Producer
    shape: pill
  - id: queue
    label: Queue
    shape: database
    color: yellow
  - id: worker
    label: Worker
    detail: scales elastically
    color: sky
  - id: dependency
    label: Dependency
    detail: 60 requests/second
    color: rose
edges:
  - producer -> queue: messages
  - queue -> worker: polls
  - from: worker
    to: dependency
    label: n calls per message
    animated: true
caption: The worker needs $$n$$ successful calls to the dependency for each message.
```

The block behind it:

````markdown
```flow
title: A worker processing a queue
nodes:
  - id: producer
    label: Producer
    shape: pill
  - id: queue
    label: Queue
    shape: database
    color: yellow
  - id: worker
    label: Worker
    detail: scales elastically
    color: sky
  - id: dependency
    label: Dependency
    detail: 60 requests/second
    color: rose
edges:
  - producer -> queue: messages
  - queue -> worker: polls
  - from: worker
    to: dependency
    label: n calls per message
    animated: true
caption: The worker needs $$n$$ successful calls to the dependency for each message.
```
````

### Walking through a diagram

Add `steps:` to let readers go through the diagram one part at a time. Each step has text and the nodes or edges to light up; edges between two lit nodes light up too.

```flow
title: What happens to one message
direction: TB
nodes:
  - id: arrive
    label: Message arrives
    shape: pill
  - id: call
    label: Call the dependency
    color: sky
  - id: throttled
    label: Throttled?
    shape: circle
    color: peach
  - id: done
    label: Work done
    color: mint
  - id: retry
    label: Retry later
    color: rose
  - id: why
    label: every retry is another call against the same limit
    shape: text
edges:
  - arrive -> call
  - call -> throttled
  - throttled -> done: no
  - throttled -> retry: yes
  - from: retry
    to: call
    style: dashed
  - retry -- why
steps:
  - text: A message arrives and the worker calls the dependency.
    focus: [arrive, call]
  - text: The dependency either accepts the call or **throttles** it.
    focus: [call, throttled]
  - text: An accepted call completes a unit of work, which counts toward goodput.
    focus: [throttled, done]
  - text: A throttled call is retried, which adds load on the dependency.
    focus: [throttled, retry, retry -> call]
```

The options, all optional except `nodes`:

| Option | Values |
|---|---|
| `direction` | `LR` (left to right, the default) or `TB` (top to bottom). Wide diagrams switch to `TB` on phones. |
| node `shape` | `box` (default), `pill`, `circle`, `database`, `note`, `text` |
| node `color` | `paper` (default), `yellow`, `rose`, `sky`, `mint`, `lilac`, `peach` |
| node `detail` | a second, smaller line of text |
| node `x`, `y` | place every node by hand (centers, in pixels) instead of the automatic layout |
| node `rank` | the column a node goes in, counting from 0, to adjust the automatic layout |
| edge shorthand | `a -> b`, `a <-> b` (two arrowheads), `a -- b` (none), optionally `: label` |
| edge `style` | `solid` (default), `dashed`, `dotted` |
| edge `curve` | `bezier` (default), `step`, `straight` |
| edge `animated` | `true` for moving dashes along the edge |
| `steps` | a list of `text:` and `focus:` (node ids, or edges like `a -> b`) |
| `height` | the height in pixels; by default it fits the diagram |
| `wide` | `true` to let the figure reach into the margins |
| `title`, `caption` | text above and below; markdown and math work |

## Charts

A `chart` block draws a line or bar chart. A series is either `data:` or `fn:`, a formula of `x`. Sliders under `params:` change the formulas while the reader watches; formulas and axis bounds can use them.

```chart
title: Goodput when each message needs n parallel calls
x:
  label: Arrival rate (messages/second)
  min: 0
  max: 120
y:
  label: Goodput (messages/second)
  min: 0
  max: 65
params:
  - name: n
    label: Calls per message
    min: 1
    max: 5
    step: 1
    value: 3
  - name: capacity
    label: Rate limit of the dependency
    min: 20
    max: 60
    step: 5
    value: 60
    unit: rps
series:
  - name: Goodput
    color: rose
    fill: true
    fn: "x * n <= capacity ? x : x * (capacity / (x * n)) ^ n"
  - name: Throttled at the entry
    color: sky
    style: dashed
    fn: "min(x, capacity / n)"
annotations:
  - x: "capacity / n"
    label: "peak at capacity ÷ n"
caption: Past the peak, extra load lowers goodput. Throttling at the entry keeps it at the peak.
```

````markdown
```chart
title: Goodput when each message needs n parallel calls
x:
  label: Arrival rate (messages/second)
  min: 0
  max: 120
y:
  label: Goodput (messages/second)
  min: 0
  max: 65
params:
  - name: n
    label: Calls per message
    min: 1
    max: 5
    step: 1
    value: 3
series:
  - name: Goodput
    color: rose
    fill: true
    fn: "x * n <= 60 ? x : x * (60 / (x * n)) ^ n"
annotations:
  - x: "60 / n"
    label: "peak at 60 ÷ n"
```
````

Formulas use `+ - * / % ^`, comparisons, `&&`, `||`, `a ? b : c`, the constants `pi` and `e`, and the functions `min`, `max`, `abs`, `sqrt`, `exp`, `log`, `log2`, `log10`, `pow`, `floor`, `ceil`, `round`, `sin`, `cos`, `tan`, and `clamp`.

A bar chart takes `data:` as `label: value` pairs:

```chart
type: bar
title: Where the time went in a quarter
y:
  label: Weeks of engineering
series:
  - name: Planned
    color: sky
    data:
      Features: 18
      Paper cuts: 4
      Operations: 6
  - name: Actual
    color: peach
    data:
      Features: 12
      Paper cuts: 7
      Operations: 9
```

The options:

| Option | Values |
|---|---|
| `type` | `line` (default) or `bar` |
| `x`, `y` | `label`, `min`, `max` (numbers or formulas), `unit`, `format: percent` |
| `params` | sliders: `name`, `label`, `min`, `max`, `step`, `value`, `unit` |
| series | `name`, `fn` or `data`, `color`, `style` (`solid`, `dashed`, `dotted`), `fill: true` |
| `annotations` | `x:` for a vertical line or `y:` for a horizontal one, with a `label` |
| `height`, `wide`, `title`, `caption` | as for diagrams |

## Mistakes

A typo in a figure, such as an edge to a node that doesn't exist, shows up as a red box in its place while you preview. `make build` fails with the same message, so a broken figure can't be published. The same goes for a `topic:` that isn't in `_data/topics.yml`.

## Anything else

Posts can still include raw HTML, and a post can load its own script for a one-off visualization:

```html
<div id="my-visualization"></div>
<script type="module" src="/assets/posts/my-post/visualization.js"></script>
```

Using the colors from the stylesheet, such as `var(--hl-rose)` or `var(--ink-sky)`, keeps it consistent with the rest of the site.
