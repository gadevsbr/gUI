import { computed, createApp, effect, html, list, setDomUpdateHook, signal } from "../gui/index.js";
import { createInspector } from "../gui/devtools/index.js";

// The same shell is served from the repository root locally and from
// /demo/ on GitHub Pages, where the home and sibling demos live one
// level up. Normalize the cross-page links for the published layout
// without requiring a workflow rewrite for every href.
function normalizeSiteLinks() {
  const publishedDemo = /\/demo\/(?:index\.html)?$/.test(window.location.pathname);
  if (!publishedDemo) {
    return;
  }

  const hrefs = {
    home: "../index.html",
    ecommerce: "./ecommerce/",
    benchmark: "../benchmark/index.html",
  };

  for (const link of document.querySelectorAll("[data-site-link]")) {
    const href = hrefs[link.dataset.siteLink];
    if (href) {
      link.setAttribute("href", href);
    }
  }
}

normalizeSiteLinks();

function createMetric(id, label, value) {
  return { id, label, value };
}

function createInitialMetrics() {
  return [
    createMetric("latency", "Latency budget", 12),
    createMetric("events", "Event throughput", 48),
    createMetric("cache", "Cache hit ratio", 91),
    createMetric("flush", "Flush stability", 3),
  ];
}

const count = signal(0, { label: "count" });
const title = signal("High-performance DOM bindings", { label: "title" });
const theme = signal("signal", { label: "theme" });
const metrics = signal(createInitialMetrics(), { label: "metrics" });
const devtoolsEnabled = signal(true, { label: "demoDevtoolsEnabled" });
const showInspector = signal(true, { label: "showInspector" });
const rowSetups = signal(0, { label: "rowSetups" });
const activeRowScopes = signal(0, { label: "activeRowScopes" });
const disposedRowScopes = signal(0, { label: "disposedRowScopes" });
const detailMounts = signal(0, { label: "detailMounts" });
const activeDetailScopes = signal(0, { label: "activeDetailScopes" });
const disposedDetailScopes = signal(0, { label: "disposedDetailScopes" });

const double = computed(() => count.value * 2, { label: "double" });
const parity = computed(() => (count.value % 2 === 0 ? "even" : "odd"), { label: "parity" });
const badgeClass = computed(() => `badge badge--${parity.value}`, { label: "badgeClass" });
const metricOrder = computed(
  () => metrics.value.map((item) => item.id).join(" -> "),
  { label: "metricOrder" },
);
const metricTotal = computed(
  () => metrics.value.reduce((total, item) => total + item.value, 0),
  { label: "metricTotal" },
);

let appExecutions = 0;
let nextMetricId = 5;
const demoRuntimeLabels = [
  "count",
  "title",
  "theme",
  "metrics",
  "demoDevtoolsEnabled",
  "showInspector",
  "rowSetups",
  "activeRowScopes",
  "disposedRowScopes",
  "detailMounts",
  "activeDetailScopes",
  "disposedDetailScopes",
  "double",
  "parity",
  "badgeClass",
  "metricOrder",
  "metricTotal",
];

function matchesRuntimeLabels(event, labels) {
  const haystack = [
    event.node?.label,
    event.owner?.label,
    ...(event.node?.sources ?? []).map((source) => source.label),
  ]
    .filter(Boolean)
    .join(" ");

  return labels.some((label) => haystack.includes(label));
}

effect(() => {
  document.title = `gUI demo - count ${count.value}`;
});

function rotateMetrics() {
  metrics.update((current) => {
    if (current.length <= 1) {
      return current;
    }

    return [...current.slice(1), current[0]];
  });
}

function reverseMetrics() {
  metrics.update((current) => [...current].reverse());
}

function bumpMiddleMetric() {
  metrics.update((current) => {
    if (current.length === 0) {
      return current;
    }

    const next = [...current];
    const middleIndex = Math.floor(next.length / 2);
    const middle = next[middleIndex];

    next[middleIndex] = {
      ...middle,
      label: `${middle.label} tuned`,
      value: middle.value + 7,
    };

    return next;
  });
}

function prependMetric() {
  const id = `queue-${nextMetricId}`;
  nextMetricId += 1;

  metrics.update((current) => [
    createMetric(id, `Queue depth ${nextMetricId}`, 10 + nextMetricId),
    ...current,
  ]);
}

function dropTailMetric() {
  metrics.update((current) => current.slice(0, -1));
}

function DetailSurface() {
  detailMounts.update((current) => current + 1);

  effect(() => {
    activeDetailScopes.update((current) => current + 1);

    return () => {
      activeDetailScopes.update((current) => current - 1);
      disposedDetailScopes.update((current) => current + 1);
    };
  }, {
    label: "detail-scope",
  });

  return html`
    <div class="detail-card" data-label="detail-surface">
      <p class="panel-kicker">Scoped disposal</p>
      <h3 data-label="detail-title">This subtree is mounted on demand.</h3>
      <p>
        Toggle it off and gUI disposes nested effects before the DOM nodes leave the tree.
        Its live bindings below keep tracking count and theme while it is mounted — and stop
        the moment it is disposed.
      </p>

      <div class="detail-grid">
        <div class="detail-stat">
          <span class="metric-label">Live count</span>
          <strong data-label="detail-count">${() => count.value}</strong>
        </div>

        <div class="detail-stat">
          <span class="metric-label">Theme</span>
          <strong data-label="detail-theme">${() => theme.value}</strong>
        </div>
      </div>
    </div>
  `;
}

function renderMetricRow(item, index, key) {
  rowSetups.update((current) => current + 1);

  effect(() => {
    activeRowScopes.update((current) => current + 1);

    return () => {
      activeRowScopes.update((current) => current - 1);
      disposedRowScopes.update((current) => current + 1);
    };
  }, {
    label: `metric-row:${String(key)}`,
  });

  return html`
    <li class="queue-item" data-label="list-row">
      <span class="queue-index" data-label="list-index">${() => index.value + 1}</span>

      <div class="queue-copy">
        <strong data-label="list-label">${() => item.value.label}</strong>
        <span data-label="list-key">${String(key)}</span>
      </div>

      <strong class="queue-value" data-label="list-value">${() => item.value.value}</strong>
    </li>
  `;
}

function App() {
  appExecutions += 1;

  return html`
    <main class="demo-shell" data-label="shell" data-theme=${theme.value}>
      <section class="hero" aria-label="Runtime overview">
        <p class="eyebrow">Fine-grained runtime · zero-build · inspector on</p>
        <h1 class="title" data-label="title">${title.value}</h1>
        <p class="lede">
          Component setup runs exactly once. After that, signals write straight to the nodes
          bound to them — no Virtual DOM diff, no rerender pass. Keyed rows stay stable across
          reorders, and swapped subtrees dispose their nested effects cleanly.
        </p>
        <p class="watch-note">
          <span class="watch-label">What to watch:</span> use every control on this page and
          check that “App executions” never leaves 1, while the DOM update stream lists only
          the writes each change actually needs.
        </p>

        <div class="setup-metric">
          <span class="metric-label">App executions (stays 1)</span>
          <strong class="metric-value" data-label="setup-count">${appExecutions}</strong>
        </div>

        <div class="controls controls--dense">
          <button
            type="button"
            class="action"
            aria-pressed=${() => String(devtoolsEnabled.value)}
            on:click=${() => {
              devtoolsEnabled.value = !devtoolsEnabled.value;
            }}
          >
            ${() =>
              devtoolsEnabled.value
                ? "Disable inspector (devtools)"
                : "Enable inspector (devtools)"}
          </button>
        </div>
      </section>

      <section class="panel panel--live" aria-label="Reactive text and attribute bindings">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Reactive surface</p>
            <h2>Only bound nodes move</h2>
          </div>
          <span class=${badgeClass.value} data-label="badge">${parity.value}</span>
        </div>

        <p class="watch-note">
          <span class="watch-label">What to watch:</span> Increment writes count, double, and
          parity as isolated text updates (plus the badge class when parity flips). Swapping the
          title is a single text write. Toggling the theme is a single
          <code>data-theme</code> attribute write on the shell — and it re-skins the accent
          color you see here.
        </p>

        <div class="stat-grid">
          <article class="stat">
            <span class="stat-label">Count</span>
            <strong class="stat-value" data-label="count">${count.value}</strong>
          </article>

          <article class="stat">
            <span class="stat-label">Double</span>
            <strong class="stat-value" data-label="double">${double.value}</strong>
          </article>

          <article class="stat">
            <span class="stat-label">Parity</span>
            <strong class="stat-value" data-label="parity">${parity.value}</strong>
          </article>
        </div>

        <div class="controls">
          <button type="button" class="action action--primary" on:click=${() => (count.value += 1)}>
            Increment count
          </button>
          <button type="button" class="action" on:click=${() => (count.value -= 1)}>
            Decrement count
          </button>
          <button
            type="button"
            class="action"
            on:click=${() => {
              title.value =
                title.value === "High-performance DOM bindings"
                  ? "Stable ownership, not rerender churn"
                  : "High-performance DOM bindings";
            }}
          >
            Swap title text
          </button>
          <button
            type="button"
            class="action"
            on:click=${() => {
              theme.value = theme.value === "signal" ? "computed" : "signal";
            }}
          >
            Toggle data-theme attribute
          </button>
        </div>
      </section>

      <section class="panel panel--list" aria-label="Keyed list reconciliation">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Keyed reconciliation</p>
            <h2>Rows survive reorder and update in place</h2>
          </div>
          <div class="panel-meta">
            <span>Total value</span>
            <strong data-label="list-total">${() => metricTotal.value}</strong>
          </div>
        </div>

        <p class="panel-copy">
          The list helper creates one owned subtree per key. Reorders move existing nodes.
          Value changes for the same key update only the bindings inside that row.
        </p>

        <p class="watch-note">
          <span class="watch-label">What to watch:</span> Rotate and Reverse move the same row
          nodes — “Row setups” does not grow. Update middle rewrites only that row's label and
          value. Add head creates exactly one new scope; Drop tail disposes exactly one.
        </p>

        <div class="mini-grid">
          <article class="mini-stat">
            <span class="metric-label">Row setups</span>
            <strong data-label="row-setups">${rowSetups.value}</strong>
          </article>

          <article class="mini-stat">
            <span class="metric-label">Live row scopes</span>
            <strong data-label="active-row-scopes">${activeRowScopes.value}</strong>
          </article>

          <article class="mini-stat">
            <span class="metric-label">Disposed row scopes</span>
            <strong data-label="disposed-row-scopes">${disposedRowScopes.value}</strong>
          </article>
        </div>

        <p class="order-strip">
          <span>Current key order</span>
          <strong data-label="list-order">${() => metricOrder.value}</strong>
        </p>

        <div class="controls controls--dense">
          <button type="button" class="action action--primary" on:click=${rotateMetrics}>
            Rotate keys
          </button>
          <button type="button" class="action" on:click=${reverseMetrics}>Reverse order</button>
          <button type="button" class="action" on:click=${bumpMiddleMetric}>
            Update middle row
          </button>
          <button type="button" class="action" on:click=${prependMetric}>Add row at head</button>
          <button type="button" class="action" on:click=${dropTailMetric}>Drop tail row</button>
        </div>

        <ul class="queue-list">
          ${list(metrics, "id", renderMetricRow, { label: "metrics" })}
        </ul>
      </section>

      <section class="panel panel--disposal" aria-label="Dynamic subtree disposal">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Dynamic subtree disposal</p>
            <h2>Swapped content releases nested effects</h2>
          </div>
          <div class="panel-meta">
            <span>Mounted detail surfaces</span>
            <strong data-label="detail-mounts">${detailMounts.value}</strong>
          </div>
        </div>

        <p class="watch-note">
          <span class="watch-label">What to watch:</span> hide the detail subtree and “Live
          detail scopes” drops while “Disposed detail scopes” climbs — the nested effects are
          released before the nodes leave. Show it again and a fresh scope mounts, already
          tracking the current count and theme.
        </p>

        <div class="mini-grid">
          <article class="mini-stat">
            <span class="metric-label">Live detail scopes</span>
            <strong data-label="active-detail-scopes">${activeDetailScopes.value}</strong>
          </article>

          <article class="mini-stat">
            <span class="metric-label">Disposed detail scopes</span>
            <strong data-label="disposed-detail-scopes">${disposedDetailScopes.value}</strong>
          </article>
        </div>

        <div class="controls controls--dense">
          <button
            type="button"
            class="action action--primary"
            aria-pressed=${() => String(showInspector.value)}
            on:click=${() => {
              showInspector.value = !showInspector.value;
            }}
          >
            ${() => (showInspector.value ? "Hide detail subtree" : "Show detail subtree")}
          </button>
        </div>

        ${() => (showInspector.value ? DetailSurface() : null)}
      </section>

      <section class="panel panel--static" aria-label="Static subtree">
        <p class="panel-kicker">Static subtree</p>
        <h2>Never re-created on count or list changes</h2>
        <p>
          This panel has no bindings, so nothing here is ever rewritten. That is the whole
          model: the DOM update stream beside this demo should only ever show the text writes,
          attribute writes, and structural inserts or removals that a change actually needs —
          nothing for panels like this one.
        </p>
      </section>
    </main>
  `;
}

createApp("#app", App);

let demoInspector = null;

effect(() => {
  if (!devtoolsEnabled.value) {
    if (demoInspector) {
      demoInspector.destroy();
      demoInspector = null;
    }

    return;
  }

  if (demoInspector) {
    return;
  }

  demoInspector = createInspector({
    title: "Runtime Inspector",
    subtitle: "Overlay exact writes, keyed movement, cleanup, and reactive flushes.",
    target: "#app",
    position: "bottom-right",
    maxEntries: 18,
    runtimeEventFilter: (event) => matchesRuntimeLabels(event, demoRuntimeLabels),
    onDestroy() {
      demoInspector = null;

      if (devtoolsEnabled.peek()) {
        devtoolsEnabled.value = false;
      }
    },
  });
});

const updatesElement = document.querySelector("#updates");
const updateCountElement = document.querySelector("#update-count");
const streamStatusElement = document.querySelector("#stream-status");
const clearUpdatesButton = document.querySelector("#clear-updates");
const writeCountElements = {
  text: document.querySelector("#update-count-text"),
  attribute: document.querySelector("#update-count-attribute"),
  structure: document.querySelector("#update-count-structure"),
};
const writeCounts = { total: 0, text: 0, attribute: 0, structure: 0 };
const MAX_STREAM_ENTRIES = 12;

function labelForEvent(event) {
  if (event.type === "text") {
    return event.node.parentElement?.dataset.label ?? "text-node";
  }

  if (event.type === "attribute") {
    return event.element.dataset.label ?? event.name;
  }

  return event.node.parentElement?.dataset.label ?? event.action;
}

function describeEvent(event) {
  if (event.type === "text") {
    return `text -> ${JSON.stringify(event.value)}`;
  }

  if (event.type === "attribute") {
    return `attribute ${event.name} -> ${JSON.stringify(event.value)}`;
  }

  return `${event.action} node`;
}

function kindForEvent(event) {
  if (event.type === "text" || event.type === "attribute") {
    return event.type;
  }

  return "structure";
}

function renderWriteCounts() {
  if (updateCountElement) {
    updateCountElement.textContent = String(writeCounts.total);
  }

  for (const kind of Object.keys(writeCountElements)) {
    const element = writeCountElements[kind];

    if (element) {
      element.textContent = String(writeCounts[kind]);
    }
  }
}

function showStreamPlaceholder(message) {
  if (!updatesElement) {
    return;
  }

  const placeholder = document.createElement("li");
  placeholder.className = "update-empty";
  placeholder.textContent = message;
  updatesElement.replaceChildren(placeholder);
}

clearUpdatesButton?.addEventListener("click", () => {
  writeCounts.total = 0;
  writeCounts.text = 0;
  writeCounts.attribute = 0;
  writeCounts.structure = 0;
  renderWriteCounts();
  showStreamPlaceholder(
    "Stream cleared. The next control you click starts a fresh count of exact DOM writes.",
  );

  if (streamStatusElement) {
    streamStatusElement.textContent = "DOM update stream cleared. Counters reset to zero.";
  }
});

setDomUpdateHook((event) => {
  const host =
    event.type === "text"
      ? event.node.parentElement?.closest("#app")
      : event.element?.closest?.("#app") ?? event.node?.parentElement?.closest("#app");

  if (!host || !updatesElement) {
    return;
  }

  const kind = kindForEvent(event);
  writeCounts.total += 1;
  writeCounts[kind] += 1;
  renderWriteCounts();

  updatesElement.querySelector(".update-empty")?.remove();

  // Built with textContent only: labels and values from the runtime are
  // data, never markup.
  const item = document.createElement("li");
  item.className = `update-item update-item--${kind}`;

  const head = document.createElement("span");
  head.className = "update-item-head";

  const label = document.createElement("strong");
  label.className = "update-item-label";
  label.textContent = labelForEvent(event);

  const sequence = document.createElement("span");
  sequence.className = "update-item-seq";
  sequence.textContent = `#${writeCounts.total} · ${kind}`;

  head.append(label, sequence);

  const detail = document.createElement("span");
  detail.className = "update-item-detail";
  detail.textContent = describeEvent(event);

  item.append(head, detail);
  updatesElement.prepend(item);

  while (updatesElement.children.length > MAX_STREAM_ENTRIES) {
    updatesElement.removeChild(updatesElement.lastChild);
  }
});
