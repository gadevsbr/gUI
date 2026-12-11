// Ferramenta de profiling dos cenários keyedReorder e scopedDisposal (gUI).
// Uso:
//   SCENARIO=reorder node benchmark/profile.mjs
//   SCENARIO=disposal node benchmark/profile.mjs
//   SCENARIO=reorder node --cpu-prof --cpu-prof-dir=/tmp/gui-profiles benchmark/profile.mjs
//
// O script separa o custo real do trabalho (escrita síncrona + flush) do
// custo da metodologia do comparativo (polling waitFor, flushTicks(10),
// MutationObserver). Sem isso, qualquer otimização seria chute: o número do
// benchmark mistura trabalho do framework com espera e observação.
//
// Ambiente: Node + happy-dom (mesmo do benchmark/compare.mjs).

import { Window } from "happy-dom";
import { performance } from "node:perf_hooks";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

const window = new Window({ url: "http://localhost/" });
for (const key of [
  "document",
  "Node",
  "NodeFilter",
  "Element",
  "HTMLElement",
  "SVGElement",
  "Text",
  "Comment",
  "DocumentFragment",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
]) {
  globalThis[key] = window[key];
}
globalThis.window = window;
globalThis.self = window;

const gui = await import("../gui/index.js");

const SCENARIO = process.env.SCENARIO ?? "reorder";
// Iterações grandes por padrão: o profile de CPU amostra a ~1 kHz, então
// rodadas curtas não dão amostras suficientes para identificar funções quentes.
const REORDER_N = Number(process.env.REORDER_N ?? 1500);
const DISPOSAL_ROUNDS = Number(process.env.DISPOSAL_ROUNDS ?? 300);

function createRow(index) {
  return { id: `row-${index + 1}`, label: `Row ${index + 1}`, value: (index + 1) * 3 };
}

function createRows(size) {
  return Array.from({ length: size }, (_, index) => createRow(index));
}

async function tick(times = 2) {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

async function flushTicks(times = 10) {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

async function waitFor(check, label) {
  for (let index = 0; index < 500; index += 1) {
    if (check()) {
      return;
    }

    await Promise.resolve();
  }

  throw new Error(`timeout aguardando: ${label}`);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function fmt(ms) {
  return `${ms.toFixed(3)} ms`;
}

// ---------------------------------------------------------------------------
// Fase 0 — custo-base dos mecanismos de espera (não é trabalho do framework)
// ---------------------------------------------------------------------------
async function measureAwaitCost() {
  const N = 100000;
  const startedAt = performance.now();
  for (let index = 0; index < N; index += 1) {
    await Promise.resolve();
  }
  const total = performance.now() - startedAt;
  console.log(`  await Promise.resolve(): ${total.toFixed(2)} ms / ${N} awaits = ${(total / N * 1e6).toFixed(1)} ns por await`);
  return total / N;
}

// ---------------------------------------------------------------------------
// Cenário keyedReorder (gUI)
// ---------------------------------------------------------------------------
async function profileReorder() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rows = gui.signal(createRows(240));
  const visibleRows = gui.computed(() => rows.value.slice(0, 10));
  const app = gui.createApp(
    container,
    () =>
      gui.html`<ul>
        ${gui.list(visibleRows, "id", (item, index) =>
          gui.html`<li>
            <span>${() => index.value + 1}</span>
            <span>${() => item.value.label}</span>
            <strong>${() => item.value.value}</strong>
          </li>`,
        )}
      </ul>`,
  );
  await tick();

  // Aquecimento.
  for (let index = 0; index < 20; index += 1) {
    rows.value = [...rows.value].reverse();
    await tick();
    rows.value = rows.value.map((row, i) =>
      i === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    await tick();
  }

  // (a) Só o trabalho de array, sem tocar no signal — separa alocação de
  // array do custo reativo/DOM.
  let arrayMs = 0;
  {
    const startedAt = performance.now();
    let current = rows.value;
    for (let index = 0; index < REORDER_N; index += 1) {
      current = [...current].reverse();
      current = current.map((row, i) =>
        i === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
      );
    }
    arrayMs = performance.now() - startedAt;
  }
  console.log(`  trabalho só de array (spread+reverse+map, ${REORDER_N} iterações): ${fmt(arrayMs)} (${fmt(arrayMs / REORDER_N)} por iteração)`);

  // (b) Loop com awaits mínimos (2 por atualização): escrita síncrona,
  // espera do flush e checagem de DOM medidas separadamente. Cada iteração
  // inverte a ordem de novo, então a primeira linha alterna Row 240 / Row 1
  // (o aquecimento termina em ordem original, após 20 reversos).
  const syncTimes = [];
  const flushTimes = [];
  const queryTimes = [];
  for (let index = 0; index < REORDER_N; index += 1) {
    const expectedFirst = index % 2 === 0 ? "Row 240" : "Row 1";
    let t0 = performance.now();
    rows.value = [...rows.value].reverse();
    let t1 = performance.now();
    await tick();
    let t2 = performance.now();
    const ok1 = container.querySelector("li")?.textContent.includes(expectedFirst);
    let t3 = performance.now();
    rows.value = rows.value.map((row, i) =>
      i === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    let t4 = performance.now();
    await tick();
    let t5 = performance.now();
    const ok2 = container.querySelectorAll("li")[2]?.textContent.includes("updated");
    let t6 = performance.now();
    if (!ok1 || !ok2) {
      throw new Error("estado do DOM inesperado durante o profiling de reorder");
    }
    syncTimes.push((t1 - t0) + (t4 - t3));
    flushTimes.push((t2 - t1) + (t5 - t4));
    queryTimes.push((t3 - t2) + (t6 - t5));
  }
  const sync = median(syncTimes);
  const flush = median(flushTimes);
  const query = median(queryTimes);
  console.log(`  por iteração (mediana de ${REORDER_N}, reverse + update):`);
  console.log(`    escrita síncrona (signal + invalidação): ${fmt(sync)}`);
  console.log(`    espera do flush (2 awaits por atualização): ${fmt(flush)}`);
  console.log(`    checagem de DOM (querySelector + textContent): ${fmt(query)}`);
  console.log(`    total por iteração: ${fmt(sync + flush + query)}`);

  // (c) Variante com a metodologia exata do comparativo (waitFor com
  // polling): quanto do número do benchmark é polling?
  const waitForTimes = [];
  for (let index = 0; index < 200; index += 1) {
    const expectedFirst = index % 2 === 0 ? "Row 240" : "Row 1";
    const startedAt = performance.now();
    rows.value = [...rows.value].reverse();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes(expectedFirst),
      "gUI reverse",
    );
    rows.value = rows.value.map((row, i) =>
      i === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "gUI update row",
    );
    waitForTimes.push(performance.now() - startedAt);
  }
  console.log(`  variante waitFor (metodologia do comparativo, mediana de 200): ${fmt(median(waitForTimes))} por iteração`);

  // (d) Variante com MutationObserver ativo (metodologia do comparativo):
  // quanto do número do benchmark é custo de observação?
  const observerTimes = [];
  for (let index = 0; index < 200; index += 1) {
    const records = [];
    const observer = new MutationObserver((mutations) => {
      records.push(...mutations);
    });
    observer.observe(container, {
      childList: true,
      attributes: true,
      characterData: true,
      subtree: true,
    });
    const startedAt = performance.now();
    rows.value = [...rows.value].reverse();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes(index % 2 === 0 ? "Row 240" : "Row 1"),
      "gUI reverse",
    );
    rows.value = rows.value.map((row, i) =>
      i === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "gUI update row",
    );
    observerTimes.push(performance.now() - startedAt);
    observer.disconnect();
  }
  console.log(`  variante waitFor + MutationObserver (mediana de 200): ${fmt(median(observerTimes))} por iteração`);

  // (e) Variante fresh-app por iteração (metodologia do comparativo: cada
  // rodada monta um app novo): isola o efeito de montar do zero + GC.
  const freshTimes = [];
  for (let index = 0; index < 50; index += 1) {
    const freshContainer = document.createElement("div");
    document.body.appendChild(freshContainer);
    const freshRows = gui.signal(createRows(240));
    const freshVisible = gui.computed(() => freshRows.value.slice(0, 10));
    const freshApp = gui.createApp(
      freshContainer,
      () =>
        gui.html`<ul>
          ${gui.list(freshVisible, "id", (item, idx) =>
            gui.html`<li>
              <span>${() => idx.value + 1}</span>
              <span>${() => item.value.label}</span>
              <strong>${() => item.value.value}</strong>
            </li>`,
          )}
        </ul>`,
    );
    await flushTicks();
    const startedAt = performance.now();
    freshRows.value = [...freshRows.value].reverse();
    await waitFor(
      () => freshContainer.querySelector("li")?.textContent.includes("Row 240"),
      "gUI reverse",
    );
    freshRows.value = freshRows.value.map((row, i) =>
      i === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    await waitFor(
      () => freshContainer.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "gUI update row",
    );
    freshTimes.push(performance.now() - startedAt);
    freshApp.unmount();
    freshContainer.remove();
  }
  console.log(`  variante fresh-app por iteração (mediana de 50): ${fmt(median(freshTimes))} por iteração`);

  app.unmount();
  container.remove();
  return { sync, flush, query, arrayPerIteration: arrayMs / REORDER_N };
}

// ---------------------------------------------------------------------------
// Cenário scopedDisposal (gUI)
// ---------------------------------------------------------------------------
async function profileDisposal() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const visible = gui.signal(true);
  let active = 0;
  let disposed = 0;

  function Detail() {
    gui.effect(() => {
      active += 1;
      return () => {
        active -= 1;
        disposed += 1;
      };
    });
    return gui.html`<div class="detail-box"><span>Conditional subtree</span></div>`;
  }

  const app = gui.createApp(
    container,
    () => gui.html`<div>${() => (visible.value ? Detail() : null)}</div>`,
  );
  await tick();

  // Aquecimento.
  for (let index = 0; index < 5; index += 1) {
    for (let cycle = 0; cycle < 80; cycle += 1) {
      visible.value = false;
      await tick();
      visible.value = true;
      await tick();
    }
  }
  if (active !== 1 || disposed !== 400) {
    throw new Error(`aquecimento inesperado: active=${active} disposed=${disposed}`);
  }

  // (a) Loop com awaits mínimos (2 por toggle), escrita e espera separadas.
  const syncTimes = [];
  const flushTimes = [];
  const rounds = DISPOSAL_ROUNDS;
  for (let index = 0; index < rounds; index += 1) {
    let sync = 0;
    let flush = 0;
    for (let cycle = 0; cycle < 80; cycle += 1) {
      let t0 = performance.now();
      visible.value = false;
      let t1 = performance.now();
      await tick();
      let t2 = performance.now();
      visible.value = true;
      let t3 = performance.now();
      await tick();
      let t4 = performance.now();
      sync += (t1 - t0) + (t3 - t2);
      flush += (t2 - t1) + (t4 - t3);
    }
    syncTimes.push(sync);
    flushTimes.push(flush);
  }
  const sync = median(syncTimes);
  const flush = median(flushTimes);
  console.log(`  por rodada de 80 ciclos (mediana de ${rounds} rodadas, awaits mínimos):`);
  console.log(`    escrita síncrona: ${fmt(sync)} (${fmt(sync / 80)} por ciclo)`);
  console.log(`    espera do flush: ${fmt(flush)} (${fmt(flush / 80)} por ciclo)`);
  console.log(`    total por rodada: ${fmt(sync + flush)}`);

  // (b) Variante com flushTicks(10) por toggle (metodologia do comparativo).
  const flushTicksTimes = [];
  for (let index = 0; index < 30; index += 1) {
    const startedAt = performance.now();
    for (let cycle = 0; cycle < 80; cycle += 1) {
      visible.value = false;
      await flushTicks();
      visible.value = true;
      await flushTicks();
    }
    flushTicksTimes.push(performance.now() - startedAt);
  }
  console.log(`  variante flushTicks(10) (metodologia do comparativo, mediana de 30 rodadas): ${fmt(median(flushTicksTimes))} por rodada`);

  // (c) Variante com MutationObserver ativo (metodologia do comparativo).
  const observerTimes = [];
  for (let index = 0; index < 30; index += 1) {
    const records = [];
    const observer = new MutationObserver((mutations) => {
      records.push(...mutations);
    });
    observer.observe(container, {
      childList: true,
      attributes: true,
      characterData: true,
      subtree: true,
    });
    const startedAt = performance.now();
    for (let cycle = 0; cycle < 80; cycle += 1) {
      visible.value = false;
      await flushTicks();
      visible.value = true;
      await flushTicks();
    }
    observerTimes.push(performance.now() - startedAt);
    observer.disconnect();
  }
  console.log(`  variante flushTicks(10) + MutationObserver (mediana de 30 rodadas): ${fmt(median(observerTimes))} por rodada`);

  // (d) Variante fresh-app por rodada (metodologia do comparativo: cada
  // rodada monta um app novo): isola o efeito de montar do zero + GC.
  const freshTimes = [];
  for (let index = 0; index < 30; index += 1) {
    const freshContainer = document.createElement("div");
    document.body.appendChild(freshContainer);
    const freshVisible = gui.signal(true);
    let freshActive = 0;
    let freshDisposed = 0;
    function FreshDetail() {
      gui.effect(() => {
        freshActive += 1;
        return () => {
          freshActive -= 1;
          freshDisposed += 1;
        };
      });
      return gui.html`<div class="detail-box"><span>Conditional subtree</span></div>`;
    }
    const freshApp = gui.createApp(
      freshContainer,
      () => gui.html`<div>${() => (freshVisible.value ? FreshDetail() : null)}</div>`,
    );
    await flushTicks();
    const startedAt = performance.now();
    for (let cycle = 0; cycle < 80; cycle += 1) {
      freshVisible.value = false;
      await flushTicks();
      freshVisible.value = true;
      await flushTicks();
    }
    freshTimes.push(performance.now() - startedAt);
    if (freshActive !== 1 || freshDisposed !== 80) {
      throw new Error(`fresh-app inesperado: active=${freshActive} disposed=${freshDisposed}`);
    }
    freshApp.unmount();
    freshContainer.remove();
  }
  console.log(`  variante fresh-app por rodada (mediana de 30): ${fmt(median(freshTimes))} por rodada`);

  if (active !== 1) {
    throw new Error(`estado final inesperado: active=${active} disposed=${disposed}`);
  }

  app.unmount();
  container.remove();
  return { sync, flush };
}

// ---------------------------------------------------------------------------
// Cenário addRemoveOne (gUI) — criação/destruição de 1 registro por ciclo
// ---------------------------------------------------------------------------
async function profileAddRemove() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rows = gui.signal(createRows(240));
  const visibleRows = gui.computed(() => rows.value.slice(0, 10));
  const app = gui.createApp(
    container,
    () =>
      gui.html`<ul>
        ${gui.list(visibleRows, "id", (item, index) =>
          gui.html`<li>
            <span>${() => index.value + 1}</span>
            <span>${() => item.value.label}</span>
            <strong>${() => item.value.value}</strong>
          </li>`,
        )}
      </ul>`,
  );
  await tick();

  const newRow = { id: "row-241", label: "Row 241", value: 723 };
  const N = Number(process.env.ADDREMOVE_N ?? 1500);

  // Aquecimento.
  for (let index = 0; index < 20; index += 1) {
    rows.value = [...rows.value.slice(0, 5), newRow, ...rows.value.slice(5)];
    await tick();
    rows.value = rows.value.filter((row) => row.id !== "row-241");
    await tick();
  }

  const syncTimes = [];
  const flushTimes = [];
  for (let index = 0; index < N; index += 1) {
    let t0 = performance.now();
    rows.value = [...rows.value.slice(0, 5), newRow, ...rows.value.slice(5)];
    let t1 = performance.now();
    await tick();
    let t2 = performance.now();
    const ok1 = container.querySelectorAll("li")[5]?.textContent.includes("Row 241");
    rows.value = rows.value.filter((row) => row.id !== "row-241");
    let t3 = performance.now();
    await tick();
    let t4 = performance.now();
    const ok2 = ![...container.querySelectorAll("li")].some((li) =>
      li.textContent.includes("Row 241"),
    );
    if (!ok1 || !ok2) {
      throw new Error("estado do DOM inesperado durante o profiling de add/remove");
    }
    syncTimes.push((t1 - t0) + (t3 - t2));
    flushTimes.push((t2 - t1) + (t4 - t3));
  }
  console.log(`  por ciclo add+remove (mediana de ${N}, awaits mínimos):`);
  console.log(`    escrita síncrona (signal + invalidação): ${fmt(median(syncTimes))}`);
  console.log(`    espera do flush: ${fmt(median(flushTimes))}`);
  console.log(`    total por ciclo: ${fmt(median(syncTimes) + median(flushTimes))}`);

  app.unmount();
  container.remove();
}

// ---------------------------------------------------------------------------
// Cenário filterToggle (gUI) — 5 registros saem + 5 entram por toggle
// ---------------------------------------------------------------------------
async function profileFilter() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rows = gui.signal(createRows(240));
  const showAll = gui.signal(true);
  const visibleRows = gui.computed(() =>
    showAll.value
      ? rows.value.slice(0, 10)
      : rows.value.filter((row) => row.value % 2 === 0).slice(0, 10),
  );
  const app = gui.createApp(
    container,
    () =>
      gui.html`<ul>
        ${gui.list(visibleRows, "id", (item, index) =>
          gui.html`<li>
            <span>${() => index.value + 1}</span>
            <span>${() => item.value.label}</span>
            <strong>${() => item.value.value}</strong>
          </li>`,
        )}
      </ul>`,
  );
  await tick();

  const N = Number(process.env.FILTER_N ?? 1500);

  // Aquecimento.
  for (let index = 0; index < 20; index += 1) {
    showAll.value = false;
    await tick();
    showAll.value = true;
    await tick();
  }

  const syncTimes = [];
  const flushTimes = [];
  for (let index = 0; index < N; index += 1) {
    // Cada ciclo termina com showAll=true, então o primeiro item após
    // false é sempre "Row 2" e após true é sempre "Row 1".
    let t0 = performance.now();
    showAll.value = false;
    let t1 = performance.now();
    await tick();
    let t2 = performance.now();
    const ok1 = container.querySelector("li")?.textContent.includes("Row 2");
    showAll.value = true;
    let t3 = performance.now();
    await tick();
    let t4 = performance.now();
    const ok2 = container.querySelector("li")?.textContent.includes("Row 1");
    if (!ok1 || !ok2) {
      throw new Error("estado do DOM inesperado durante o profiling de filter");
    }
    syncTimes.push((t1 - t0) + (t3 - t2));
    flushTimes.push((t2 - t1) + (t4 - t3));
  }
  console.log(`  por ciclo filter on+off (mediana de ${N}, awaits mínimos):`);
  console.log(`    escrita síncrona (signal + invalidação): ${fmt(median(syncTimes))}`);
  console.log(`    espera do flush: ${fmt(median(flushTimes))}`);
  console.log(`    total por ciclo: ${fmt(median(syncTimes) + median(flushTimes))}`);

  app.unmount();
  container.remove();
}

// ---------------------------------------------------------------------------
console.log(`== profile: ${SCENARIO} (Node ${process.version}, happy-dom) ==`);
await measureAwaitCost();
if (SCENARIO === "reorder") {
  await profileReorder();
} else if (SCENARIO === "disposal") {
  await profileDisposal();
} else if (SCENARIO === "addremove") {
  await profileAddRemove();
} else if (SCENARIO === "filter") {
  await profileFilter();
} else {
  throw new Error(`SCENARIO desconhecido: ${SCENARIO} (use reorder, disposal, addremove ou filter)`);
}
