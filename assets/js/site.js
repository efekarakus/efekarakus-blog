// Reading aids for every page. The site works without this script: the home
// page lists every article, and footnotes stay at the end of articles.

const wideScreen = window.matchMedia("(min-width: 76rem)");

filterTopics();
for (const content of document.querySelectorAll(".post-content")) {
  addSectionLinks(content);
  setUpFootnotes(content);
}
const article = document.querySelector(".post .post-content");
if (article) buildContents(article);
addCopyButtons();

// ---- home page: filter articles by topic --------------------------------------

function filterTopics() {
  const filter = document.querySelector("[data-topic-filter]");
  if (!filter) return;

  const chips = [...filter.querySelectorAll("[data-topic]")];
  const entries = [...document.querySelectorAll(".entry[data-topic]")];
  const years = [...document.querySelectorAll(".index-year")];
  const notes = [...document.querySelectorAll("[data-topic-note]")];
  const empties = [...document.querySelectorAll("[data-topic-empty]")];
  const topics = new Set(chips.map((chip) => chip.dataset.topic));

  const topicInAddress = () => {
    const topic = new URLSearchParams(location.search).get("topic") ?? "";
    return topics.has(topic) ? topic : "";
  };

  const show = (topic) => {
    for (const chip of chips) {
      chip.setAttribute("aria-current", String(chip.dataset.topic === topic));
    }
    let shown = 0;
    for (const entry of entries) {
      entry.hidden = topic !== "" && entry.dataset.topic !== topic;
      if (!entry.hidden) shown += 1;
    }
    for (const year of years) {
      year.hidden = !year.querySelector(".entry:not([hidden])");
    }
    for (const note of notes) {
      note.hidden = note.dataset.topicNote !== topic;
    }
    for (const empty of empties) {
      empty.hidden = shown > 0 || empty.dataset.topicEmpty !== topic;
    }
  };

  filter.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-topic]");
    if (!chip || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(location.href);
    if (chip.dataset.topic) url.searchParams.set("topic", chip.dataset.topic);
    else url.searchParams.delete("topic");
    history.pushState(null, "", url);
    show(chip.dataset.topic);
  });
  window.addEventListener("popstate", () => show(topicInAddress()));
  show(topicInAddress());
}

// ---- articles: a § link beside each section heading -----------------------------

function addSectionLinks(content) {
  for (const heading of content.querySelectorAll("h2[id], h3[id]")) {
    // Some older posts already link their headings by hand.
    if (heading.querySelector(`a[href="#${CSS.escape(heading.id)}"]`)) continue;
    const link = document.createElement("a");
    link.className = "heading-anchor";
    link.href = `#${heading.id}`;
    link.textContent = "§";
    link.setAttribute("aria-label", `Link to the section “${headingText(heading)}”`);
    heading.prepend(link);
  }
}

function headingText(heading) {
  const copy = heading.cloneNode(true);
  copy.querySelectorAll(".heading-anchor, a[href^='#']").forEach((link) => link.remove());
  return copy.textContent.replace(/\s+/g, " ").trim();
}

// ---- articles: table of contents ----------------------------------------------

function buildContents(content) {
  const nav = document.querySelector(".toc");
  const headings = [...content.querySelectorAll("h2[id], h3[id]")];
  if (!nav || headings.length < 3) return;

  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Contents";
  const list = document.createElement("ol");
  details.append(summary, list);

  // Nest subsections under sections. Posts that only use ### headings get a
  // flat list.
  const top = headings.some((heading) => heading.tagName === "H2") ? "H2" : "H3";
  let section = null;
  for (const heading of headings) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = `#${heading.id}`;
    link.textContent = headingText(heading);
    item.append(link);
    if (heading.tagName !== top && section) {
      let sublist = section.querySelector("ol");
      if (!sublist) {
        sublist = document.createElement("ol");
        section.append(sublist);
      }
      sublist.append(item);
    } else {
      list.append(item);
      section = item;
    }
  }
  nav.append(details);
  nav.hidden = false;

  // In the margin the contents are always open; above the article they start
  // closed so they don't push the text down.
  const syncOpen = () => {
    details.open = wideScreen.matches;
  };
  syncOpen();
  wideScreen.addEventListener("change", syncOpen);

  // Highlight the section being read.
  const links = headings.map((heading) => nav.querySelector(`a[href="#${CSS.escape(heading.id)}"]`));
  let scheduled = false;
  const markCurrent = () => {
    scheduled = false;
    let current = -1;
    headings.forEach((heading, index) => {
      if (heading.getBoundingClientRect().top < window.innerHeight * 0.3) current = index;
    });
    links.forEach((link, index) => {
      if (index === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  window.addEventListener(
    "scroll",
    () => {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(markCurrent);
      }
    },
    { passive: true },
  );
  markCurrent();
}

// ---- footnotes: sidenotes on wide screens, pop-ups elsewhere ---------------------

function setUpFootnotes(content) {
  const list = content.querySelector(".footnotes");
  if (!list) return;

  const notes = [];
  for (const ref of content.querySelectorAll("a.footnote[href^='#fn']")) {
    const item = document.getElementById(decodeURIComponent(ref.hash.slice(1)));
    if (!item) continue;
    const body = item.cloneNode(true);
    body.querySelectorAll(".reversefootnote").forEach((link) => link.remove());
    notes.push({ ref, number: ref.textContent.trim(), html: body.innerHTML.trim() });
  }

  const sidenotes = notes.map((note) => {
    const aside = document.createElement("aside");
    aside.className = "sidenote";
    aside.hidden = true;
    aside.innerHTML = note.html;
    const number = document.createElement("span");
    number.className = "sidenote-number";
    number.textContent = note.number;
    (aside.querySelector("p") ?? aside).prepend(number);
    content.append(aside);
    for (const [target, other] of [[note.ref, aside], [aside, note.ref]]) {
      target.addEventListener("mouseenter", () => other.classList.add("is-active"));
      target.addEventListener("mouseleave", () => other.classList.remove("is-active"));
    }
    return aside;
  });

  // Each sidenote sits beside the line that cites it, pushed down when it
  // would overlap the note above it or a wide figure.
  const place = () => {
    const wide = wideScreen.matches;
    document.body.classList.toggle("has-sidenotes", wide);
    sidenotes.forEach((aside) => {
      aside.hidden = !wide;
    });
    if (!wide) return;
    closePopovers(content);
    const origin = content.getBoundingClientRect().top;
    const figures = [...content.querySelectorAll(".viz-wide")].map((figure) => {
      const box = figure.getBoundingClientRect();
      return [box.top - origin, box.bottom - origin];
    });
    let floor = 0;
    notes.forEach((note, index) => {
      const aside = sidenotes[index];
      const height = aside.offsetHeight;
      let top = Math.max(note.ref.closest("sup, a").getBoundingClientRect().top - origin - 4, floor);
      for (const [start, end] of figures) {
        if (top < end && top + height > start) top = end + 16;
      }
      aside.style.top = `${top}px`;
      floor = top + height + 14;
    });
  };

  for (const [index, note] of notes.entries()) {
    note.ref.setAttribute("aria-expanded", "false");
    note.ref.addEventListener("click", (event) => {
      event.preventDefault();
      if (wideScreen.matches) {
        const aside = sidenotes[index];
        aside.classList.add("is-active");
        setTimeout(() => aside.classList.remove("is-active"), 1400);
      } else {
        togglePopover(content, note);
      }
    });
  }

  new ResizeObserver(place).observe(content);
  wideScreen.addEventListener("change", place);
  document.fonts?.ready.then(place);
  place();
}

function togglePopover(content, note) {
  const id = `note-${note.number}`;
  const open = content.querySelector(`#${CSS.escape(id)}`);
  closePopovers(content);
  if (open) return;

  const popover = document.createElement("div");
  popover.className = "footnote-popover";
  popover.id = id;
  popover.setAttribute("role", "note");
  popover.innerHTML = note.html;
  const number = document.createElement("span");
  number.className = "footnote-popover-number";
  number.textContent = note.number;
  (popover.querySelector("p") ?? popover).prepend(number);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "footnote-popover-close";
  close.setAttribute("aria-label", "Close the note");
  close.textContent = "×";
  close.addEventListener("click", () => {
    closePopovers(content);
    note.ref.focus();
  });
  popover.append(close);

  // Show the note right below the paragraph or list item that cites it.
  const block = note.ref.closest("li, p, blockquote, td, dd, h2, h3, h4") ?? note.ref.parentElement;
  if (block.tagName === "LI" || block.tagName === "TD" || block.tagName === "DD") block.append(popover);
  else block.after(popover);
  note.ref.setAttribute("aria-expanded", "true");
  note.ref.setAttribute("aria-controls", id);
}

function closePopovers(content) {
  content.querySelectorAll(".footnote-popover").forEach((popover) => popover.remove());
  content.querySelectorAll("a.footnote[aria-expanded='true']").forEach((ref) => {
    ref.setAttribute("aria-expanded", "false");
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  document.querySelectorAll(".post-content").forEach(closePopovers);
});

// ---- code blocks: a copy button -------------------------------------------------

function addCopyButtons() {
  if (!navigator.clipboard) return;
  for (const block of document.querySelectorAll(".prose div.highlighter-rouge")) {
    const code = block.querySelector("pre code");
    if (!code) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.textContent = "Copy";
    button.setAttribute("aria-label", "Copy the code");
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.innerText.replace(/\n$/, ""));
        button.textContent = "Copied";
      } catch {
        button.textContent = "Press ⌘C";
      }
      button.classList.add("is-copied");
      setTimeout(() => {
        button.textContent = "Copy";
        button.classList.remove("is-copied");
      }, 1600);
    });
    block.append(button);
  }
}
