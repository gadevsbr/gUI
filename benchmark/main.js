import { computed, createApp, effect, html, list, setDomUpdateHook, signal } from "../gui/index.js";
import { createInspector } from "../gui/devtools/index.js";

// ---------------------------------------------------------------------------
// Fixture data: 240 keyed rows, of which a window of 10 is rendered.
// Every scenario resets this state first, so runs stay comparable.
// ---------------------------------------------------------------------------
function createRow(index) {
  return {
    id: `row-${index + 1}`,
    label: `Row ${index + 1}`,
    value: (index + 1) * 3,
  };
}

function createRows(size) {
  return Array.from({ length: size }, (_, index) => createRow(index));
}

function tick() {
  return Promise.resolve();
}

const HARNESS_SIZE = 240;
const VISIBLE_WINDOW = 10;

const benchCount = signal(0, { label: "benchCount" });
const benchRows = signal(createRows(HARNESS_SIZE), { label: "benchRows" });
const benchVisible = signal(true, { label: "benchVisible" });
const benchFilter = signal(false, { label: "benchFilter" });
const benchResults = signal([], { label: "benchResults" });
const benchDevtoolsEnabled = signal(true, { label: "benchDevtoolsEnabled" });
const runState = signal("idle", { label: "runState" });
const activeDetailScopes = signal(0, { label: "benchActiveDetailScopes" });
const disposedDetailScopes = signal(0, { label: "benchDisposedDetailScopes" });
const benchRowSetups = signal(0, { label: "benchRowSetups" });

// The rendered window: first 10 rows, or first 10 even-positioned rows when
// the filter toggle is on. Keyed by row id, so rows that survive a filter
// change keep their DOM nodes and scopes.
const visibleRows = computed(
  () => {
    const rows = benchFilter.value
      ? benchRows.value.filter((_, index) => index % 2 === 0)
      : benchRows.value;
    return rows.slice(0, VISIBLE_WINDOW);
  },
  { label: "visibleRows" },
);
const rowTotal = computed(
  () => benchRows.value.reduce((total, row) => total + row.value, 0),
  { label: "rowTotal" },
);
const isRunning = computed(() => runState.value !== "idle", { label: "isRunning" });

// ---------------------------------------------------------------------------
// Write collector: counts real DOM writes inside the fixture (#bench-app)
// through the runtime's own instrumentation hook.
// ---------------------------------------------------------------------------
let nextResultId = 1;
let collector = null;
const benchmarkRuntimeLabels = [
  "benchCount",
  "benchRows",
  "benchVisible",
  "benchFilter",
  "benchResults",
  "benchDevtoolsEnabled",
  "runState",
  "benchActiveDetailScopes",
  "benchDisposedDetailScopes",
  "benchRowSetups",
  "visibleRows",
  "rowTotal",
  "benchmark",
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

function eventHost(event) {
  return event.type === "text"
    ? event.node.parentElement?.closest("#bench-app")
    : event.element?.closest?.("#bench-app") ?? event.node?.parentElement?.closest("#bench-app");
}

setDomUpdateHook((event) => {
  if (!collector || !eventHost(event)) {
    return;
  }

  collector(event);
});

function appendResult(name, summary) {
  const result = {
    id: `result-${nextResultId}`,
    name,
    ...summary,
  };

  nextResultId += 1;
  benchResults.update((current) => [result, ...current]);
}

async function measureScenario(name, run) {
  runState.value = `running ${name}`;

  const counts = {
    text: 0,
    attribute: 0,
    structure: 0,
  };

  collector = (event) => {
    counts[event.type] += 1;
  };

  const startedAt = performance.now();
  const details = await run();
  await tick();
  const duration = performance.now() - startedAt;
  collector = null;

  const result = {
    durationMs: duration.toFixed(2),
    textWrites: counts.text,
    attributeWrites: counts.attribute,
    structureWrites: counts.structure,
    note: details?.note ?? "",
  };

  appendResult(name, result);
  runState.value = "idle";
  return result;
}

// Reset every piece of fixture state and let the reset flush settle BEFORE
// the collector starts, so reset writes never pollute a scenario's counts.
async function prepareScenario(name) {
  runState.value = `running ${name}`;
  benchCount.value = 0;
  benchRows.value = createRows(HARNESS_SIZE);
  benchVisible.value = true;
  benchFilter.value = false;
  await tick();
  await tick();
}

function canRun() {
  return runState.peek() === "idle";
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
async function runTextBurst() {
  if (!canRun()) return;
  await prepareScenario("batched text burst");

  return measureScenario("batched text burst", async () => {
    for (let index = 0; index < 5000; index += 1) {
      benchCount.value = index;
    }

    await tick();

    return {
      note: "5000 synchronous signal writes into one flush.",
    };
  });
}

async function runUpdateInPlace() {
  if (!canRun()) return;
  await prepareScenario("update in place");

  return measureScenario("update in place", async () => {
    const setupsBefore = benchRowSetups.peek();

    // Every row gets a new object with a bumped value, same ids: the keyed
    // list must update the existing DOM nodes instead of recreating them.
    benchRows.value = benchRows.value.map((row) => ({
      ...row,
      value: row.value + 1,
    }));
    await tick();

    const newSetups = benchRowSetups.peek() - setupsBefore;
    return {
      note: `${HARNESS_SIZE} row values updated, ${VISIBLE_WINDOW} visible; ${newSetups} new row setups — existing nodes patched in place.`,
    };
  });
}

async function runAddRemoveOne() {
  if (!canRun()) return;
  await prepareScenario("add/remove one");

  return measureScenario("add/remove one", async () => {
    const setupsBefore = benchRowSetups.peek();
    const inserted = { id: "row-inserted", label: "Inserted row", value: 999 };

    // Insert at the top of the visible window, then remove the same row:
    // siblings should keep their nodes throughout.
    benchRows.value = [inserted, ...benchRows.value];
    await tick();

    benchRows.value = benchRows.value.filter((row) => row.id !== inserted.id);
    await tick();

    const newSetups = benchRowSetups.peek() - setupsBefore;
    return {
      note: `One row mounted and unmounted at the top of the window; ${newSetups} row setups (inserted row + the row returning to the window).`,
    };
  });
}

async function runFilterToggle() {
  if (!canRun()) return;
  await prepareScenario("filter toggle");

  return measureScenario("filter toggle", async () => {
    const setupsBefore = benchRowSetups.peek();

    // Filter down to even-positioned rows, then back to the full window.
    // Rows present in both views keep their DOM nodes and scopes.
    benchFilter.value = true;
    await tick();

    benchFilter.value = false;
    await tick();

    const newSetups = benchRowSetups.peek() - setupsBefore;
    return {
      note: `Window filtered to even rows and back; ${newSetups} row setups for rows entering the window.`,
    };
  });
}

async function runKeyedReorder() {
  if (!canRun()) return;
  await prepareScenario("keyed reorder");

  return measureScenario("keyed reorder", async () => {
    benchRows.value = [...benchRows.value].reverse();
    await tick();

    benchRows.value = benchRows.value.map((row, index) =>
      index === 2
        ? {
            ...row,
            label: `${row.label} updated`,
            value: row.value + 17,
          }
        : row,
    );
    await tick();

    return {
      note: "Reverse the keyed list, then update one row without replacing sibling ownership.",
    };
  });
}

async function runScopedDisposal() {
  if (!canRun()) return;
  await prepareScenario("scoped disposal");

  return measureScenario("scoped disposal", async () => {
    const disposedBefore = disposedDetailScopes.peek();

    for (let index = 0; index < 80; index += 1) {
      benchVisible.value = false;
      await tick();
      benchVisible.value = true;
      await tick();
    }

    return {
      note: `${disposedDetailScopes.peek() - disposedBefore} scoped cleanups after 80 unmount cycles.`,
    };
  });
}

async function runSuite() {
  if (!canRun()) return;
  benchResults.value = [];
  await runTextBurst();
  await runUpdateInPlace();
  await runAddRemoveOne();
  await runFilterToggle();
  await runKeyedReorder();
  await runScopedDisposal();
}

// Scenario catalog driving the control buttons.
const scenarios = [
  {
    name: "Run text burst",
    description: "5000 writes, one flush",
    run: runTextBurst,
  },
  {
    name: "Run update in place",
    description: "Patch existing rows, recreate none",
    run: runUpdateInPlace,
  },
  {
    name: "Run add/remove one",
    description: "Mount and unmount a single row",
    run: runAddRemoveOne,
  },
  {
    name: "Run filter toggle",
    description: "Filter the window and back",
    run: runFilterToggle,
  },
  {
    name: "Run keyed reorder",
    description: "Reverse 240 keyed rows",
    run: runKeyedReorder,
  },
  {
    name: "Run scoped disposal",
    description: "80 mount/unmount cycles",
    run: runScopedDisposal,
  },
];

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function renderBenchRow(item, index) {
  benchRowSetups.update((current) => current + 1);

  return html`
    <li class="preview-row">
      <span class="preview-index">${() => index.value + 1}</span>
      <span class="preview-label">${() => item.value.label}</span>
      <strong class="preview-value">${() => item.value.value}</strong>
    </li>
  `;
}

function renderResultRow(item) {
  return html`
    <li class="result-row">
      <div class="result-head">
        <strong>${() => item.value.name}</strong>
        <span class="result-duration">${() => item.value.durationMs} ms</span>
      </div>

      <div class="result-grid">
        <div>
          <span>Text</span>
          <strong>${() => item.value.textWrites}</strong>
        </div>

        <div>
          <span>Attr</span>
          <strong>${() => item.value.attributeWrites}</strong>
        </div>

        <div>
          <span>Structure</span>
          <strong>${() => item.value.structureWrites}</strong>
        </div>

        <div>
          <span>Total writes</span>
          <strong>${() =>
            item.value.textWrites + item.value.attributeWrites + item.value.structureWrites}</strong>
        </div>
      </div>

      <p>${() => item.value.note}</p>
    </li>
  `;
}

function HarnessDetail() {
  effect(() => {
    activeDetailScopes.update((current) => current + 1);

    return () => {
      activeDetailScopes.update((current) => current - 1);
      disposedDetailScopes.update((current) => current + 1);
    };
  }, {
    label: "benchmark-detail-scope",
  });

  return html`
    <div class="detail-box">
      <span>Conditional subtree</span>
      <strong>${() => benchCount.value}</strong>
      <p>Mount and unmount cycles should leave zero active leaked scopes.</p>
    </div>
  `;
}

function App() {
  return html`
    <div class="bench-shell">
      <header class="site-nav">
        <a class="brand" href="../" aria-label="gUI site home">
          <span class="brand-mark" aria-hidden="true">g</span>
          <span class="brand-name">gUI</span>
          <span class="brand-tag">benchmark</span>
        </a>
        <nav class="site-links" aria-label="gUI site">
          <a href="../">Site home</a>
          <a href="../demo/">Runtime demo</a>
          <a href="../demo/ecommerce/">E-commerce demo</a>
        </nav>
      </header>

      <main class="bench-main">
        <section class="hero-panel">
          <p class="eyebrow">Benchmark harness · local browser run</p>
          <h1>Repeatable browser <em>microcases</em> for gUI.</h1>
          <p class="hero-copy">
            This page measures the runtime against the cases that matter for gUI's
            architecture: batched text writes, in-place row updates, single-row
            insertion, filtering, keyed structural movement, and cleanup when
            dynamic subtrees leave the DOM. Each scenario resets the fixture
            first and counts the real DOM writes it causes.
          </p>

          <div class="harness-note" role="note">
            <strong>Local harness, not a framework shootout.</strong>
            <span>
              Numbers are measured live in your browser, on this machine, against
              this fixture only. The cross-framework comparative suite runs
              separately under happy-dom and is not reproduced here — no
              cross-framework numbers are claimed on this page.
            </span>
          </div>

          <div class="hero-actions">
            <button
              class="action action--primary"
              disabled=${() => isRunning.value}
              on:click=${runSuite}
            >
              Run full suite
            </button>
            <button
              class="action action--ghost"
              on:click=${() => {
                benchDevtoolsEnabled.value = !benchDevtoolsEnabled.value;
              }}
            >
              ${() => (benchDevtoolsEnabled.value ? "Disable devtools" : "Enable devtools")}
            </button>
            <span class="run-status" role="status" aria-live="polite">
              ${() => runState.value}
            </span>
          </div>

          <div class="scenario-grid" role="group" aria-label="Individual scenarios">
            ${scenarios.map((scenario) => html`
              <button
                class="scenario-card"
                disabled=${() => isRunning.value}
                on:click=${scenario.run}
              >
                <strong>${scenario.name}</strong>
                <span>${scenario.description}</span>
              </button>
            `)}
          </div>
        </section>

        <div class="content-grid">
          <section class="bench-panel bench-panel--workspace" id="bench-app" aria-labelledby="fixture-heading">
            <div class="panel-head">
              <div>
                <p class="eyebrow">Harness state</p>
                <h2 id="fixture-heading">Live fixture</h2>
              </div>
              <span class="status-chip">${() => runState.value}</span>
            </div>

            <p class="panel-copy">
              The fixture below is what the collector watches: writes inside it are
              counted, chrome and results are not. Poke it manually or run a
              scenario and watch the metrics settle.
            </p>

            <div class="metric-grid">
              <article class="metric-card">
                <span>Total rows</span>
                <strong>${() => benchRows.value.length}</strong>
              </article>

              <article class="metric-card">
                <span>Visible rows</span>
                <strong>${() => visibleRows.value.length}</strong>
              </article>

              <article class="metric-card">
                <span>Row value total</span>
                <strong>${() => rowTotal.value}</strong>
              </article>

              <article class="metric-card">
                <span>Row setups</span>
                <strong>${() => benchRowSetups.value}</strong>
              </article>

              <article class="metric-card">
                <span>Active detail scopes</span>
                <strong>${() => activeDetailScopes.value}</strong>
              </article>

              <article class="metric-card">
                <span>Disposed detail scopes</span>
                <strong>${() => disposedDetailScopes.value}</strong>
              </article>
            </div>

            <div class="fixture-grid">
              <div class="fixture-card fixture-card--counter">
                <p class="eyebrow">Batched text fixture</p>
                <p class="fixture-copy">
                  One counter surface used to observe microtask batching and exact text writes.
                </p>
                <strong class="fixture-value">${() => benchCount.value}</strong>
                <button class="action action--ghost" on:click=${() => (benchCount.value += 1)}>
                  Increment once
                </button>
              </div>

              <div class="fixture-card fixture-card--preview">
                <div class="fixture-head">
                  <div>
                    <p class="eyebrow">Keyed list fixture</p>
                    <p class="fixture-copy">
                      ${() => benchFilter.value
                        ? "Filtered: first ten even-positioned rows."
                        : "Preview of the first ten rows."}
                      Reorders, updates and filters should reuse existing DOM nodes
                      for surviving rows, not rebuild the whole slice.
                    </p>
                  </div>
                  <button
                    class="action action--ghost"
                    aria-pressed=${() => (benchFilter.value ? "true" : "false")}
                    on:click=${() => {
                      benchFilter.value = !benchFilter.value;
                    }}
                  >
                    ${() => (benchFilter.value ? "Show all rows" : "Filter even rows")}
                  </button>
                </div>
                <div class="preview-shell">
                  <ul class="preview-list">
                    ${list(visibleRows, "id", renderBenchRow, { label: "benchmark-preview" })}
                  </ul>
                </div>
              </div>
            </div>

            <div class="fixture-card fixture-card--branch">
              <div class="panel-head">
                <div>
                  <p class="eyebrow">Scoped disposal fixture</p>
                  <h2>Conditional branch</h2>
                </div>
                <button
                  class="action action--ghost"
                  aria-expanded=${() => (benchVisible.value ? "true" : "false")}
                  on:click=${() => {
                    benchVisible.value = !benchVisible.value;
                  }}
                >
                  ${() => (benchVisible.value ? "Hide subtree" : "Show subtree")}
                </button>
              </div>

              <p class="fixture-copy">
                Toggle the subtree and confirm that active scopes drop to zero when the branch is
                removed, while disposed scopes keep climbing.
              </p>

              ${() => (benchVisible.value ? HarnessDetail() : null)}
            </div>
          </section>

          <section class="bench-panel bench-panel--results" aria-labelledby="results-heading">
            <div class="panel-head">
              <div>
                <p class="eyebrow">Results</p>
                <h2 id="results-heading">Latest runs</h2>
              </div>
              <button
                class="action action--ghost"
                on:click=${() => {
                  benchResults.value = [];
                }}
              >
                Clear
              </button>
            </div>

            <p class="panel-copy">
              Each result captures elapsed time plus real text, attribute, and structural writes
              observed inside the fixture during the scenario. Newest first; rerun to
              compare against the previous attempt on this machine.
            </p>

            <div class="result-stack">
              ${() =>
                (benchResults.value.length === 0
                  ? html`
                      <div class="empty-state">
                        <strong>No runs yet.</strong>
                        <p>Run the full suite (six scenarios) or trigger an individual scenario to populate results.</p>
                      </div>
                    `
                  : null)}

              <ul class="result-list">
                ${list(benchResults, "id", renderResultRow, { label: "benchmark-results" })}
              </ul>
            </div>
          </section>
        </div>
      </main>

      <footer class="site-footer">
        <p>
          Measured with the runtime's own DOM-write instrumentation.
          <a href="../">Site home</a> ·
          <a href="../demo/">Runtime demo</a> ·
          <a href="../demo/ecommerce/">E-commerce demo</a>
        </p>
      </footer>
    </div>
  `;
}

createApp("#app", App);

let benchmarkInspector = null;

effect(() => {
  if (!benchDevtoolsEnabled.value) {
    if (benchmarkInspector) {
      benchmarkInspector.destroy();
      benchmarkInspector = null;
    }

    return;
  }

  if (benchmarkInspector) {
    return;
  }

  benchmarkInspector = createInspector({
    title: "Harness Inspector",
    subtitle: "Track batching, in-place updates, filtering, keyed movement, scope disposal, and flush cadence.",
    target: "#bench-app",
    position: "bottom-left",
    maxEntries: 20,
    runtimeEventFilter: (event) => matchesRuntimeLabels(event, benchmarkRuntimeLabels),
    onDestroy() {
      benchmarkInspector = null;

      if (benchDevtoolsEnabled.peek()) {
        benchDevtoolsEnabled.value = false;
      }
    },
  });
});

// Public page API: the original four runners, plus the realistic scenarios.
window.guiBenchmark = {
  runSuite,
  runTextBurst,
  runUpdateInPlace,
  runAddRemoveOne,
  runFilterToggle,
  runKeyedReorder,
  runScopedDisposal,
  results: () => benchResults.peek(),
};
