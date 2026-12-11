// Comparativo honesto entre gUI, SolidJS, React 18 e Vue 3 nos cenários do
// benchmark/browser-harness (text burst, keyed reorder, scoped disposal)
// MAIS 3 cenários realistas (update-in-place, add-remove-one, filter-toggle),
// que medem padrões de trabalho comuns em apps reais em vez de churn total.
//
// Uso:
//   npm run benchmark:compare
//   # que é: NODE_ENV=production node --conditions=browser benchmark/compare.mjs
//
// --conditions=browser é necessário para o solid-js/web resolver o build de
// cliente (sem ele, o Node resolve o build de servidor e render() lança).
// NODE_ENV=production faz o React carregar o build de produção (sem warnings
// de dev e sem o custo do modo de desenvolvimento).
//
// Ambiente: Node + happy-dom. O que é medido aqui é custo de JS + mutações
// DOM — NÃO há layout, paint ou compositing. Os números NÃO são comparáveis
// com o benchmark/browser-harness (navegador real) nem com produção.
// Métrica de escritas: MutationObserver, igual para os 4 frameworks
// (characterData = texto, attributes = atributo, childList = estrutura;
// um nó movido dentro do mesmo pai conta como 1 remoção + 1 inserção).
//
// Metodologia: 2 aquecimentos + 7 rodadas por cenário por framework;
// o valor reportado é a MEDIANA das 7 rodadas. Cada rodada monta um
// container novo do zero (o custo de montagem NÃO entra na medida).

import { Window } from "happy-dom";
import { performance } from "node:perf_hooks";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

// ---------------------------------------------------------------------------
// Ambiente DOM (happy-dom) — globais instaladas ANTES dos imports dinâmicos.
// ---------------------------------------------------------------------------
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
const solid = await import("solid-js");
const solidWeb = await import("solid-js/web");
const solidH = (await import("solid-js/h")).default;
const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const vue = await import("vue");

// ---------------------------------------------------------------------------
// Utilidades comuns
// ---------------------------------------------------------------------------
const WARMUP = 2;
const RUNS = 7;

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

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

// ---------------------------------------------------------------------------
// Memória (requer --expose-gc; ver package.json): heapUsed após global.gc()
// entre as rodadas (fora da janela medida) — pegada retida em regime
// estacionário, não pico. O gc() forçado entre rodadas pode reduzir o GC
// dentro da rodada seguinte; por isso "antes" e "depois" só são
// comparáveis dentro deste mesmo harness.
//
// GC: NÃO medido por rodada aqui. Tentativa descartada: atribuir entradas
// 'gc' do PerformanceObserver à janela da rodada dá ~0 (as rodadas são
// curtas e o heap é limpo entre elas), e somar o GC do cenário inteiro
// dá ~10–14 ms por rodada em TODOS os frameworks e cenários — o custo
// fixo do gc() forçado (full GC de ~23 MB de heap vivo) afoga qualquer
// sinal do cenário. GC é medido onde é confiável: no CPU profile do
// profile.mjs (`--cpu-prof`, % próprio do garbage collector no loop
// aquecido) — ver profile.md.
// ---------------------------------------------------------------------------
const canForceGc = typeof globalThis.gc === "function";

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

function startObserving(container) {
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

  return {
    records,
    stop() {
      observer.disconnect();
    },
  };
}

function countWrites(records) {
  const counts = { text: 0, attribute: 0, structure: 0 };

  for (const record of records) {
    if (record.type === "characterData") {
      counts.text += 1;
    } else if (record.type === "attributes") {
      counts.attribute += 1;
    } else if (record.type === "childList") {
      counts.structure += record.addedNodes.length + record.removedNodes.length;
    }
  }

  return counts;
}

function assertRowIndex(container, position, expected, label) {
  // A coluna de índice (posição+1) tem que acompanhar a posição real da
  // linha: é o que garante que os cenários medem o mesmo trabalho lógico
  // nos 4 frameworks (ver README — auditoria de equivalência: o Solid
  // com h() exibia índices travados aqui antes do thunk eager — ver o
  // comentário no início da seção do SolidJS).
  // Travessia direta (sem querySelectorAll) para não pesar na janela
  // medida: a asserção roda dentro dela, entre o waitFor e o `ms`.
  const row = container.querySelector("ul")?.children[position];
  const actual = row?.firstElementChild?.textContent;
  if (actual !== String(expected)) {
    throw new Error(
      `${label}: índice da linha na posição ${position + 1} é "${actual}", esperado "${expected}"`,
    );
  }
}

function mountContainer() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  return container;
}

function packageVersion(name) {
  return JSON.parse(readFileSync(join(rootDir, "node_modules", name, "package.json"), "utf8"))
    .version;
}

const guiVersion = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")).version;

// ---------------------------------------------------------------------------
// gUI
// ---------------------------------------------------------------------------
const guiImpl = {
  name: "gUI",
  version: guiVersion,

  async textBurst() {
    const container = mountContainer();
    const count = gui.signal(0);
    const app = gui.createApp(container, () => gui.html`<strong>${count.value}</strong>`);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    for (let index = 0; index < 5000; index += 1) {
      count.value = index;
    }
    await waitFor(() => container.textContent === "4999", "gUI text burst");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async keyedReorder() {
    const container = mountContainer();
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
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    rows.value = [...rows.value].reverse();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 240"),
      "gUI reverse",
    );
    assertRowIndex(container, 0, 1, "gUI reverse");
    rows.value = rows.value.map((row, index) =>
      index === 2
        ? { ...row, label: `${row.label} updated`, value: row.value + 17 }
        : row,
    );
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "gUI update row",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async keyedReorderPure() {
    const container = mountContainer();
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
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    // Inverte SÓ a janela visível: as mesmas 10 chaves continuam visíveis,
    // então os registros são reutilizados e o custo medido é o da
    // reordenação em si (syncRecordOrder + efeitos de índice) — não o de
    // criar/destruir registros, que é o que o keyedReorder mede.
    rows.value = [...rows.value.slice(0, 10).reverse(), ...rows.value.slice(10)];
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 10"),
      "gUI reverse visible",
    );
    assertRowIndex(container, 0, 1, "gUI reverse visible");
    assertRowIndex(container, 9, 10, "gUI reverse visible");
    rows.value = rows.value.map((row, index) =>
      index === 2
        ? { ...row, label: `${row.label} updated`, value: row.value + 17 }
        : row,
    );
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "gUI update row",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async updateInPlace() {
    const container = mountContainer();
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
    await flushTicks();

    // Atualiza 4 linhas EXISTENTES (2 por passada), sem criar nem destruir
    // nenhum registro: mesmos ids, novos objetos. Mede o custo de atualizar
    // o que já está montado — o padrão mais comum em apps reais (ex.: preço
    // que muda, status que vira, contador que incrementa).
    const update = (indices) =>
      rows.value.map((row, index) =>
        indices.includes(index)
          ? { ...row, label: `${row.label} updated`, value: row.value + 17 }
          : row,
      );

    const observer = startObserving(container);
    const startedAt = performance.now();
    rows.value = update([2, 7]);
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "gUI update rows 2,7",
    );
    await waitFor(
      () => container.querySelectorAll("li")[7]?.textContent.includes("updated"),
      "gUI update rows 2,7 (2)",
    );
    rows.value = update([1, 8]);
    await waitFor(
      () => container.querySelectorAll("li")[1]?.textContent.includes("updated"),
      "gUI update rows 1,8",
    );
    await waitFor(
      () => container.querySelectorAll("li")[8]?.textContent.includes("updated"),
      "gUI update rows 1,8 (2)",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async addRemoveOne() {
    const container = mountContainer();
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
    await flushTicks();

    // Adiciona 1 linha no meio da janela visível e depois a remove: o
    // padrão real de "chegou um item novo / saiu um item". Uma única
    // criação e uma única destruição por rodada — não o churn de 10
    // registros do keyedReorder.
    const newRow = { id: "row-241", label: "Row 241", value: 723 };

    const observer = startObserving(container);
    const startedAt = performance.now();
    rows.value = [...rows.value.slice(0, 5), newRow, ...rows.value.slice(5)];
    await waitFor(
      () => container.querySelectorAll("li")[5]?.textContent.includes("Row 241"),
      "gUI add row",
    );
    assertRowIndex(container, 6, 7, "gUI add row");
    rows.value = rows.value.filter((row) => row.id !== "row-241");
    await waitFor(
      () => ![...container.querySelectorAll("li")].some((li) =>
        li.textContent.includes("Row 241"),
      ),
      "gUI remove row",
    );
    assertRowIndex(container, 5, 6, "gUI remove row");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async filterToggle() {
    const container = mountContainer();
    const rows = gui.signal(createRows(240));
    const showAll = gui.signal(true);
    // Filtro por valor par: value = (i+1)*3, então valores pares são as
    // linhas 2, 4, 6, ... — alternar o filtro troca metade da janela
    // visível (5 registros ficam, 5 saem, 5 entram), sem recriar a lista.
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
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    showAll.value = false;
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 2"),
      "gUI filter on",
    );
    assertRowIndex(container, 0, 1, "gUI filter on");
    assertRowIndex(container, 4, 5, "gUI filter on");
    showAll.value = true;
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 1"),
      "gUI filter off",
    );
    assertRowIndex(container, 0, 1, "gUI filter off");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async scopedDisposal() {
    const container = mountContainer();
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
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    for (let index = 0; index < 80; index += 1) {
      visible.value = false;
      await flushTicks();
      visible.value = true;
      await flushTicks();
    }
    await waitFor(() => active === 1 && disposed === 80, "gUI disposal");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes, extra: { active, disposed } };
  },
};

// ---------------------------------------------------------------------------
// SolidJS (h() hyperscript — sem JSX; `each` como getter para reatividade)
// ---------------------------------------------------------------------------
// ATENÇÃO — as linhas do <For> são construídas com o thunk do h() INVOCADO
// dentro do mapFn: `solidH("li", ...)()` (ver os 5 cenários de lista).
// O h() é lazy: sem o `()`, ele devolve um thunk `$ELEMENT` que só é
// avaliado durante o `insert` do pai — e o efeito de texto do índice
// criado pelo `insert` fica owned pelo efeito de insert do pai; no re-run
// do pai, o `cleanNode` recursivo o mata (state=0) e o índice exibido
// congela no valor inicial (ex.: após inserir uma linha no meio, duas
// linhas mostravam "6" e nenhuma mostrava "10"). O sinal de índice em si
// atualiza (efeitos comuns observam o valor novo); o problema é só o
// efeito de texto do h(). Invocando o thunk no mapFn, o `insert` roda
// dentro do `mapper` (owner = root do mapping) e sobrevive — é o mesmo
// caminho que o JSX compilado usa. Ver README (auditoria de equivalência).
// (Uma variante com span manual + createEffect/createRenderEffect foi
// testada e descartada: funciona, mas o efeito de usuário custava ~2× no
// update-in-place frio e o manual dispara o texto após a inserção.)

const solidImpl = {
  name: "SolidJS",
  version: packageVersion("solid-js"),

  async textBurst() {
    const container = mountContainer();
    const [count, setCount] = solid.createSignal(0);
    solidWeb.render(() => solidH("strong", {}, () => count()), container);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    // batch() é o equivalente idiomático ao "5000 writes em um flush" do
    // harness: sem ele, o Solid descarrega o effect a cada escrita.
    solid.batch(() => {
      for (let index = 0; index < 5000; index += 1) {
        setCount(index);
      }
    });
    await waitFor(() => container.textContent === "4999", "Solid text burst");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes };
  },

  async keyedReorder() {
    const container = mountContainer();
    const [rows, setRows] = solid.createSignal(createRows(240));
    const visible = solid.createMemo(() => rows().slice(0, 10));

    solidWeb.render(
      () =>
        solidH(
          "ul",
          {},
          solidH(solid.For, {
            get each() {
              return visible();
            },
            children: (item, index) =>
              solidH(
                "li",
                {},
                solidH("span", {}, () => index() + 1),
                " ",
                solidH("span", {}, () => item.label),
                " ",
                solidH("strong", {}, () => item.value),
              )(),
          }),
        ),
      container,
    );
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    setRows((prev) => [...prev].reverse());
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 240"),
      "Solid reverse",
    );
    assertRowIndex(container, 0, 1, "Solid reverse");
    setRows((prev) =>
      prev.map((row, index) =>
        index === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
      ),
    );
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "Solid update row",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes };
  },

  async keyedReorderPure() {
    const container = mountContainer();
    const [rows, setRows] = solid.createSignal(createRows(240));
    const visible = solid.createMemo(() => rows().slice(0, 10));

    solidWeb.render(
      () =>
        solidH(
          "ul",
          {},
          solidH(solid.For, {
            get each() {
              return visible();
            },
            children: (item, index) =>
              solidH(
                "li",
                {},
                solidH("span", {}, () => index() + 1),
                " ",
                solidH("span", {}, () => item.label),
                " ",
                solidH("strong", {}, () => item.value),
              )(),
          }),
        ),
      container,
    );
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    // Inverte SÓ a janela visível (mesmas 10 chaves): mede a reordenação
    // em si, não a criação/destruição de linhas.
    setRows((prev) => [...prev.slice(0, 10).reverse(), ...prev.slice(10)]);
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 10"),
      "Solid reverse visible",
    );
    assertRowIndex(container, 0, 1, "Solid reverse visible");
    assertRowIndex(container, 9, 10, "Solid reverse visible");
    setRows((prev) =>
      prev.map((row, index) =>
        index === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
      ),
    );
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "Solid update row",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes };
  },

  async updateInPlace() {
    const container = mountContainer();
    const [rows, setRows] = solid.createSignal(createRows(240));
    const visible = solid.createMemo(() => rows().slice(0, 10));

    solidWeb.render(
      () =>
        solidH(
          "ul",
          {},
          solidH(solid.For, {
            get each() {
              return visible();
            },
            children: (item, index) =>
              solidH(
                "li",
                {},
                solidH("span", {}, () => index() + 1),
                " ",
                solidH("span", {}, () => item.label),
                " ",
                solidH("strong", {}, () => item.value),
              )(),
          }),
        ),
      container,
    );
    await flushTicks();

    // Atualiza 4 linhas EXISTENTES (2 por passada), sem criar nem destruir
    // nenhum registro: mesmos ids, novos objetos.
    const update = (indices) => (prev) =>
      prev.map((row, index) =>
        indices.includes(index)
          ? { ...row, label: `${row.label} updated`, value: row.value + 17 }
          : row,
      );

    const observer = startObserving(container);
    const startedAt = performance.now();
    setRows(update([2, 7]));
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "Solid update rows 2,7",
    );
    await waitFor(
      () => container.querySelectorAll("li")[7]?.textContent.includes("updated"),
      "Solid update rows 2,7 (2)",
    );
    setRows(update([1, 8]));
    await waitFor(
      () => container.querySelectorAll("li")[1]?.textContent.includes("updated"),
      "Solid update rows 1,8",
    );
    await waitFor(
      () => container.querySelectorAll("li")[8]?.textContent.includes("updated"),
      "Solid update rows 1,8 (2)",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes };
  },

  async addRemoveOne() {
    const container = mountContainer();
    const [rows, setRows] = solid.createSignal(createRows(240));
    const visible = solid.createMemo(() => rows().slice(0, 10));

    solidWeb.render(
      () =>
        solidH(
          "ul",
          {},
          solidH(solid.For, {
            get each() {
              return visible();
            },
            children: (item, index) =>
              solidH(
                "li",
                {},
                solidH("span", {}, () => index() + 1),
                " ",
                solidH("span", {}, () => item.label),
                " ",
                solidH("strong", {}, () => item.value),
              )(),
          }),
        ),
      container,
    );
    await flushTicks();

    const newRow = { id: "row-241", label: "Row 241", value: 723 };

    const observer = startObserving(container);
    const startedAt = performance.now();
    setRows((prev) => [...prev.slice(0, 5), newRow, ...prev.slice(5)]);
    await waitFor(
      () => container.querySelectorAll("li")[5]?.textContent.includes("Row 241"),
      "Solid add row",
    );
    assertRowIndex(container, 6, 7, "Solid add row");
    setRows((prev) => prev.filter((row) => row.id !== "row-241"));
    await waitFor(
      () => ![...container.querySelectorAll("li")].some((li) =>
        li.textContent.includes("Row 241"),
      ),
      "Solid remove row",
    );
    assertRowIndex(container, 5, 6, "Solid remove row");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes };
  },

  async filterToggle() {
    const container = mountContainer();
    const [rows, setRows] = solid.createSignal(createRows(240));
    const [showAll, setShowAll] = solid.createSignal(true);
    const visible = solid.createMemo(() =>
      showAll() ? rows().slice(0, 10) : rows().filter((row) => row.value % 2 === 0).slice(0, 10),
    );

    solidWeb.render(
      () =>
        solidH(
          "ul",
          {},
          solidH(solid.For, {
            get each() {
              return visible();
            },
            children: (item, index) =>
              solidH(
                "li",
                {},
                solidH("span", {}, () => index() + 1),
                " ",
                solidH("span", {}, () => item.label),
                " ",
                solidH("strong", {}, () => item.value),
              )(),
          }),
        ),
      container,
    );
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    setShowAll(false);
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 2"),
      "Solid filter on",
    );
    assertRowIndex(container, 0, 1, "Solid filter on");
    assertRowIndex(container, 4, 5, "Solid filter on");
    setShowAll(true);
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 1"),
      "Solid filter off",
    );
    assertRowIndex(container, 0, 1, "Solid filter off");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes };
  },

  async scopedDisposal() {
    const container = mountContainer();
    const [visible, setVisible] = solid.createSignal(true);
    let active = 0;
    let disposed = 0;

    function Detail() {
      solid.createEffect(() => {
        active += 1;
        solid.onCleanup(() => {
          active -= 1;
          disposed += 1;
        });
      });

      return solidH("div", { class: "detail-box" }, solidH("span", {}, "Conditional subtree"));
    }

    solidWeb.render(
      () => solidH("div", {}, () => (visible() ? solidH(Detail) : null)),
      container,
    );
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    for (let index = 0; index < 80; index += 1) {
      setVisible(false);
      await flushTicks();
      setVisible(true);
      await flushTicks();
    }
    await waitFor(() => active === 1 && disposed === 80, "Solid disposal");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    container.remove();
    return { ms, writes, extra: { active, disposed } };
  },
};

// ---------------------------------------------------------------------------
// React 18 (createElement — sem JSX; flushSync para medir o flush)
// ---------------------------------------------------------------------------
const reactImpl = {
  name: "React 18",
  version: packageVersion("react"),

  async textBurst() {
    const container = mountContainer();
    let setCount;
    function App() {
      const [count, setCountState] = React.useState(0);
      setCount = setCountState;
      return React.createElement("strong", null, count);
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    const observer = startObserving(container);
    const startedAt = performance.now();
    // flushSync com o loop dentro: as 5000 atualizações entram em lote e
    // renderizam uma única vez (fora do callback, o flushSync vazio não
    // descarrega atualizações agendadas antes dele).
    flushSync(() => {
      for (let index = 0; index < 5000; index += 1) {
        setCount(index);
      }
    });
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    if (container.textContent !== "4999") {
      throw new Error(`React text burst: esperado 4999, obtido ${container.textContent}`);
    }

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes };
  },

  async keyedReorder() {
    const container = mountContainer();
    let setRows;
    function App() {
      const [rows, setRowsState] = React.useState(() => createRows(240));
      setRows = setRowsState;
      return React.createElement(
        "ul",
        null,
        rows.slice(0, 10).map((row, index) =>
          React.createElement(
            "li",
            { key: row.id },
            React.createElement("span", null, index + 1),
            " ",
            React.createElement("span", null, row.label),
            " ",
            React.createElement("strong", null, row.value),
          ),
        ),
      );
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    const observer = startObserving(container);
    const startedAt = performance.now();
    flushSync(() => setRows((prev) => [...prev].reverse()));
    if (!container.querySelector("li")?.textContent.includes("Row 240")) {
      throw new Error("React reverse: primeiro item não é Row 240");
    }
    assertRowIndex(container, 0, 1, "React reverse");
    flushSync(() =>
      setRows((prev) =>
        prev.map((row, index) =>
          index === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
        ),
      ),
    );
    if (!container.querySelectorAll("li")[2]?.textContent.includes("updated")) {
      throw new Error("React update row: terceiro item não foi atualizado");
    }
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes };
  },

  async keyedReorderPure() {
    const container = mountContainer();
    let setRows;
    function App() {
      const [rows, setRowsState] = React.useState(() => createRows(240));
      setRows = setRowsState;
      return React.createElement(
        "ul",
        null,
        rows.slice(0, 10).map((row, index) =>
          React.createElement(
            "li",
            { key: row.id },
            React.createElement("span", null, index + 1),
            " ",
            React.createElement("span", null, row.label),
            " ",
            React.createElement("strong", null, row.value),
          ),
        ),
      );
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    const observer = startObserving(container);
    const startedAt = performance.now();
    // Inverte SÓ a janela visível (mesmas 10 chaves): mede a reordenação
    // em si, não a criação/destruição de linhas.
    flushSync(() =>
      setRows((prev) => [...prev.slice(0, 10).reverse(), ...prev.slice(10)]),
    );
    if (!container.querySelector("li")?.textContent.includes("Row 10")) {
      throw new Error("React reverse visible: primeiro item não é Row 10");
    }
    assertRowIndex(container, 0, 1, "React reverse visible");
    assertRowIndex(container, 9, 10, "React reverse visible");
    flushSync(() =>
      setRows((prev) =>
        prev.map((row, index) =>
          index === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
        ),
      ),
    );
    if (!container.querySelectorAll("li")[2]?.textContent.includes("updated")) {
      throw new Error("React update row: terceiro item não foi atualizado");
    }
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes };
  },

  async updateInPlace() {
    const container = mountContainer();
    let setRows;
    function App() {
      const [rows, setRowsState] = React.useState(() => createRows(240));
      setRows = setRowsState;
      return React.createElement(
        "ul",
        null,
        rows.slice(0, 10).map((row, index) =>
          React.createElement(
            "li",
            { key: row.id },
            React.createElement("span", null, index + 1),
            " ",
            React.createElement("span", null, row.label),
            " ",
            React.createElement("strong", null, row.value),
          ),
        ),
      );
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    // Atualiza 4 linhas EXISTENTES (2 por passada), sem criar nem destruir
    // nenhum registro: mesmos ids, novos objetos.
    const update = (indices) => (prev) =>
      prev.map((row, index) =>
        indices.includes(index)
          ? { ...row, label: `${row.label} updated`, value: row.value + 17 }
          : row,
      );

    const observer = startObserving(container);
    const startedAt = performance.now();
    flushSync(() => setRows(update([2, 7])));
    if (!container.querySelectorAll("li")[2]?.textContent.includes("updated")) {
      throw new Error("React update rows 2,7: terceiro item não foi atualizado");
    }
    if (!container.querySelectorAll("li")[7]?.textContent.includes("updated")) {
      throw new Error("React update rows 2,7: oitavo item não foi atualizado");
    }
    flushSync(() => setRows(update([1, 8])));
    if (!container.querySelectorAll("li")[1]?.textContent.includes("updated")) {
      throw new Error("React update rows 1,8: segundo item não foi atualizado");
    }
    if (!container.querySelectorAll("li")[8]?.textContent.includes("updated")) {
      throw new Error("React update rows 1,8: nono item não foi atualizado");
    }
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes };
  },

  async addRemoveOne() {
    const container = mountContainer();
    let setRows;
    function App() {
      const [rows, setRowsState] = React.useState(() => createRows(240));
      setRows = setRowsState;
      return React.createElement(
        "ul",
        null,
        rows.slice(0, 10).map((row, index) =>
          React.createElement(
            "li",
            { key: row.id },
            React.createElement("span", null, index + 1),
            " ",
            React.createElement("span", null, row.label),
            " ",
            React.createElement("strong", null, row.value),
          ),
        ),
      );
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    const newRow = { id: "row-241", label: "Row 241", value: 723 };

    const observer = startObserving(container);
    const startedAt = performance.now();
    flushSync(() =>
      setRows((prev) => [...prev.slice(0, 5), newRow, ...prev.slice(5)]),
    );
    if (!container.querySelectorAll("li")[5]?.textContent.includes("Row 241")) {
      throw new Error("React add row: linha nova não está na posição 6");
    }
    assertRowIndex(container, 6, 7, "React add row");
    flushSync(() => setRows((prev) => prev.filter((row) => row.id !== "row-241")));
    if (
      [...container.querySelectorAll("li")].some((li) => li.textContent.includes("Row 241"))
    ) {
      throw new Error("React remove row: linha nova continua presente");
    }
    assertRowIndex(container, 5, 6, "React remove row");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes };
  },

  async filterToggle() {
    const container = mountContainer();
    let setShowAll;
    function App() {
      const [rows] = React.useState(() => createRows(240));
      const [showAll, setShowAllState] = React.useState(true);
      setShowAll = setShowAllState;
      const visible = showAll
        ? rows.slice(0, 10)
        : rows.filter((row) => row.value % 2 === 0).slice(0, 10);
      return React.createElement(
        "ul",
        null,
        visible.map((row, index) =>
          React.createElement(
            "li",
            { key: row.id },
            React.createElement("span", null, index + 1),
            " ",
            React.createElement("span", null, row.label),
            " ",
            React.createElement("strong", null, row.value),
          ),
        ),
      );
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    const observer = startObserving(container);
    const startedAt = performance.now();
    flushSync(() => setShowAll(false));
    if (!container.querySelector("li")?.textContent.includes("Row 2")) {
      throw new Error("React filter on: primeiro item não é Row 2");
    }
    assertRowIndex(container, 0, 1, "React filter on");
    assertRowIndex(container, 4, 5, "React filter on");
    flushSync(() => setShowAll(true));
    if (!container.querySelector("li")?.textContent.includes("Row 1")) {
      throw new Error("React filter off: primeiro item não é Row 1");
    }
    assertRowIndex(container, 0, 1, "React filter off");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes };
  },

  async scopedDisposal() {
    const container = mountContainer();
    let setVisible;
    let active = 0;
    let disposed = 0;

    function Detail() {
      React.useEffect(() => {
        active += 1;
        return () => {
          active -= 1;
          disposed += 1;
        };
      }, []);

      return React.createElement(
        "div",
        { className: "detail-box" },
        React.createElement("span", null, "Conditional subtree"),
      );
    }

    function App() {
      const [visible, setVisibleState] = React.useState(true);
      setVisible = setVisibleState;
      return React.createElement(
        "div",
        null,
        visible ? React.createElement(Detail) : null,
      );
    }

    const root = createRoot(container);
    flushSync(() => root.render(React.createElement(App)));

    const observer = startObserving(container);
    const startedAt = performance.now();
    for (let index = 0; index < 80; index += 1) {
      flushSync(() => setVisible(false));
      flushSync(() => setVisible(true));
    }
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    if (active !== 1 || disposed !== 80) {
      throw new Error(`React disposal: active=${active} disposed=${disposed}`);
    }

    const writes = countWrites(observer.records);
    flushSync(() => root.unmount());
    container.remove();
    return { ms, writes, extra: { active, disposed } };
  },
};

// ---------------------------------------------------------------------------
// Vue 3 (render functions — sem SFC)
// ---------------------------------------------------------------------------
const vueImpl = {
  name: "Vue 3",
  version: packageVersion("vue"),

  async textBurst() {
    const container = mountContainer();
    const count = vue.ref(0);
    const app = vue.createApp({ render: () => vue.h("strong", null, count.value) });
    app.mount(container);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    for (let index = 0; index < 5000; index += 1) {
      count.value = index;
    }
    await vue.nextTick();
    await waitFor(() => container.textContent === "4999", "Vue text burst");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async keyedReorder() {
    const container = mountContainer();
    const rows = vue.ref(createRows(240));
    const visible = vue.computed(() => rows.value.slice(0, 10));
    const app = vue.createApp({
      render: () =>
        vue.h(
          "ul",
          null,
          visible.value.map((row, index) =>
            vue.h(
              "li",
              { key: row.id },
              [
                vue.h("span", null, index + 1),
                " ",
                vue.h("span", null, row.label),
                " ",
                vue.h("strong", null, row.value),
              ],
            ),
          ),
        ),
    });
    app.mount(container);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    rows.value = [...rows.value].reverse();
    await vue.nextTick();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 240"),
      "Vue reverse",
    );
    assertRowIndex(container, 0, 1, "Vue reverse");
    rows.value = rows.value.map((row, index) =>
      index === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    await vue.nextTick();
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "Vue update row",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async keyedReorderPure() {
    const container = mountContainer();
    const rows = vue.ref(createRows(240));
    const visible = vue.computed(() => rows.value.slice(0, 10));
    const app = vue.createApp({
      render: () =>
        vue.h(
          "ul",
          null,
          visible.value.map((row, index) =>
            vue.h(
              "li",
              { key: row.id },
              [
                vue.h("span", null, index + 1),
                " ",
                vue.h("span", null, row.label),
                " ",
                vue.h("strong", null, row.value),
              ],
            ),
          ),
        ),
    });
    app.mount(container);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    // Inverte SÓ a janela visível (mesmas 10 chaves): mede a reordenação
    // em si, não a criação/destruição de linhas.
    rows.value = [...rows.value.slice(0, 10).reverse(), ...rows.value.slice(10)];
    await vue.nextTick();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 10"),
      "Vue reverse visible",
    );
    assertRowIndex(container, 0, 1, "Vue reverse visible");
    assertRowIndex(container, 9, 10, "Vue reverse visible");
    rows.value = rows.value.map((row, index) =>
      index === 2 ? { ...row, label: `${row.label} updated`, value: row.value + 17 } : row,
    );
    await vue.nextTick();
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "Vue update row",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async updateInPlace() {
    const container = mountContainer();
    const rows = vue.ref(createRows(240));
    const visible = vue.computed(() => rows.value.slice(0, 10));
    const app = vue.createApp({
      render: () =>
        vue.h(
          "ul",
          null,
          visible.value.map((row, index) =>
            vue.h(
              "li",
              { key: row.id },
              [
                vue.h("span", null, index + 1),
                " ",
                vue.h("span", null, row.label),
                " ",
                vue.h("strong", null, row.value),
              ],
            ),
          ),
        ),
    });
    app.mount(container);
    await flushTicks();

    // Atualiza 4 linhas EXISTENTES (2 por passada), sem criar nem destruir
    // nenhum registro: mesmos ids, novos objetos.
    const update = (indices) =>
      rows.value.map((row, index) =>
        indices.includes(index)
          ? { ...row, label: `${row.label} updated`, value: row.value + 17 }
          : row,
      );

    const observer = startObserving(container);
    const startedAt = performance.now();
    rows.value = update([2, 7]);
    await vue.nextTick();
    await waitFor(
      () => container.querySelectorAll("li")[2]?.textContent.includes("updated"),
      "Vue update rows 2,7",
    );
    await waitFor(
      () => container.querySelectorAll("li")[7]?.textContent.includes("updated"),
      "Vue update rows 2,7 (2)",
    );
    rows.value = update([1, 8]);
    await vue.nextTick();
    await waitFor(
      () => container.querySelectorAll("li")[1]?.textContent.includes("updated"),
      "Vue update rows 1,8",
    );
    await waitFor(
      () => container.querySelectorAll("li")[8]?.textContent.includes("updated"),
      "Vue update rows 1,8 (2)",
    );
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async addRemoveOne() {
    const container = mountContainer();
    const rows = vue.ref(createRows(240));
    const visible = vue.computed(() => rows.value.slice(0, 10));
    const app = vue.createApp({
      render: () =>
        vue.h(
          "ul",
          null,
          visible.value.map((row, index) =>
            vue.h(
              "li",
              { key: row.id },
              [
                vue.h("span", null, index + 1),
                " ",
                vue.h("span", null, row.label),
                " ",
                vue.h("strong", null, row.value),
              ],
            ),
          ),
        ),
    });
    app.mount(container);
    await flushTicks();

    const newRow = { id: "row-241", label: "Row 241", value: 723 };

    const observer = startObserving(container);
    const startedAt = performance.now();
    rows.value = [...rows.value.slice(0, 5), newRow, ...rows.value.slice(5)];
    await vue.nextTick();
    await waitFor(
      () => container.querySelectorAll("li")[5]?.textContent.includes("Row 241"),
      "Vue add row",
    );
    assertRowIndex(container, 6, 7, "Vue add row");
    rows.value = rows.value.filter((row) => row.id !== "row-241");
    await vue.nextTick();
    await waitFor(
      () => ![...container.querySelectorAll("li")].some((li) =>
        li.textContent.includes("Row 241"),
      ),
      "Vue remove row",
    );
    assertRowIndex(container, 5, 6, "Vue remove row");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async filterToggle() {
    const container = mountContainer();
    const rows = vue.ref(createRows(240));
    const showAll = vue.ref(true);
    const visible = vue.computed(() =>
      showAll.value
        ? rows.value.slice(0, 10)
        : rows.value.filter((row) => row.value % 2 === 0).slice(0, 10),
    );
    const app = vue.createApp({
      render: () =>
        vue.h(
          "ul",
          null,
          visible.value.map((row, index) =>
            vue.h(
              "li",
              { key: row.id },
              [
                vue.h("span", null, index + 1),
                " ",
                vue.h("span", null, row.label),
                " ",
                vue.h("strong", null, row.value),
              ],
            ),
          ),
        ),
    });
    app.mount(container);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    showAll.value = false;
    await vue.nextTick();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 2"),
      "Vue filter on",
    );
    assertRowIndex(container, 0, 1, "Vue filter on");
    assertRowIndex(container, 4, 5, "Vue filter on");
    showAll.value = true;
    await vue.nextTick();
    await waitFor(
      () => container.querySelector("li")?.textContent.includes("Row 1"),
      "Vue filter off",
    );
    assertRowIndex(container, 0, 1, "Vue filter off");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes };
  },

  async scopedDisposal() {
    const container = mountContainer();
    const visible = vue.ref(true);
    let active = 0;
    let disposed = 0;

    const Detail = vue.defineComponent({
      setup() {
        vue.onMounted(() => {
          active += 1;
        });
        vue.onUnmounted(() => {
          active -= 1;
          disposed += 1;
        });
        return () => vue.h("div", { class: "detail-box" }, vue.h("span", null, "Conditional subtree"));
      },
    });

    const app = vue.createApp({
      render: () => vue.h("div", null, visible.value ? vue.h(Detail) : null),
    });
    app.mount(container);
    await flushTicks();

    const observer = startObserving(container);
    const startedAt = performance.now();
    for (let index = 0; index < 80; index += 1) {
      visible.value = false;
      await vue.nextTick();
      visible.value = true;
      await vue.nextTick();
    }
    await waitFor(() => active === 1 && disposed === 80, "Vue disposal");
    const ms = performance.now() - startedAt;
    await flushTicks();
    observer.stop();

    const writes = countWrites(observer.records);
    app.unmount();
    container.remove();
    return { ms, writes, extra: { active, disposed } };
  },
};

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------
const scenarios = [
  { key: "textBurst", name: "Batched text burst (5000 writes → 1 flush)" },
  { key: "keyedReorder", name: "Keyed reorder (240 rows, reverse + update 1)" },
  { key: "keyedReorderPure", name: "Keyed reorder, visible window only (10 rows, reverse + update 1)" },
  { key: "updateInPlace", name: "Update in place (10 rows, update 4 existing rows, no create/destroy)" },
  { key: "addRemoveOne", name: "Add/remove one row (insert 1 row at index 5, then remove it)" },
  { key: "filterToggle", name: "Filter toggle (show all ↔ even values, half the visible window changes)" },
  { key: "scopedDisposal", name: "Scoped disposal (80 mount/unmount cycles)" },
];

const impls = [guiImpl, solidImpl, reactImpl, vueImpl];

async function runScenario(impl, scenario) {
  const times = [];
  const writesList = [];
  const heapMBList = [];
  let extra = null;

  for (let index = 0; index < WARMUP + RUNS; index += 1) {
    const result = await impl[scenario.key]();
    if (index >= WARMUP) {
      times.push(result.ms);
      writesList.push(result.writes);
      extra = result.extra ?? extra;
      if (canForceGc) {
        globalThis.gc();
        heapMBList.push(process.memoryUsage().heapUsed / 1048576);
      }
    }
  }

  const medianWrites = {
    text: median(writesList.map((writes) => writes.text)),
    attribute: median(writesList.map((writes) => writes.attribute)),
    structure: median(writesList.map((writes) => writes.structure)),
  };

  return {
    ms: median(times),
    p95: percentile(times, 95),
    times: times.map((time) => Number(time.toFixed(3))),
    memoryMB:
      heapMBList.length > 0 ? Number(median(heapMBList).toFixed(2)) : null,
    writes: medianWrites,
    extra,
  };
}

const results = {
  environment: {
    runtime: `Node ${process.version}`,
    dom: `happy-dom ${packageVersion("happy-dom")}`,
    note: "JS + DOM mutation cost only — no layout, paint or compositing. Numbers are NOT comparable to the browser harness or to production.",
  },
  methodology: {
    warmup: WARMUP,
    runs: RUNS,
    reported: "median of runs",
    p95: "95th percentile of the 7 round times",
    memoryMB:
      "median heapUsed (MB) after global.gc() between rounds (requires --expose-gc); steady-state retained heap, not peak",
    gcNote:
      "GC time is NOT reported per round here: attributing PerformanceObserver 'gc' entries to the short measured window gives ~0, and the whole-scenario total is ~10-14 ms per round for every framework and scenario (the fixed cost of the forced full GC of ~23 MB live heap drowns any scenario signal). GC is measured where it is reliable: CPU profile of the heated loop in profile.mjs (--cpu-prof, garbage-collector self %); see profile.md",
    writesMetric: "MutationObserver (characterData=text, attributes=attribute, childList=structure; a node moved within the same parent counts as 1 removal + 1 insertion)",
  },
  frameworks: {},
};

for (const impl of impls) {
  results.frameworks[impl.name] = {
    version: impl.version,
    scenarios: {},
  };

  for (const scenario of scenarios) {
    process.stdout.write(`  ${impl.name} — ${scenario.key} ... `);
    const result = await runScenario(impl, scenario);
    results.frameworks[impl.name].scenarios[scenario.key] = result;
    process.stdout.write(`${result.ms.toFixed(2)} ms\n`);
  }
}

const resultsPath = join(__dirname, "results.json");
writeFileSync(resultsPath, JSON.stringify(results, null, 2));

console.log("\n== Resultados (mediana de 7 rodadas, happy-dom) ==\n");
const fmtMs = (value) => value.toFixed(2).padStart(7);
const fmtW = (writes) => `${writes.text}/${writes.attribute}/${writes.structure}`;
console.log(
  "Framework      |   burst | reorder |   pure  | in-place | add/rem | filter  | disposal",
);
console.log(
  "---------------|---------|---------|---------|----------|---------|---------|----------",
);
for (const impl of impls) {
  const s = results.frameworks[impl.name].scenarios;
  console.log(
    `${impl.name.padEnd(14)} | ${fmtMs(s.textBurst.ms)} | ${fmtMs(s.keyedReorder.ms)} | ${fmtMs(s.keyedReorderPure.ms)} | ${fmtMs(s.updateInPlace.ms)} | ${fmtMs(s.addRemoveOne.ms)} | ${fmtMs(s.filterToggle.ms)} | ${fmtMs(s.scopedDisposal.ms)}`,
  );
}
console.log("\n== Escritas (texto/atributo/estrutura, mediana) ==\n");
console.log(
  "Framework      |   burst | reorder |   pure  | in-place | add/rem | filter  | disposal",
);
console.log(
  "---------------|---------|---------|---------|----------|---------|---------|----------",
);
for (const impl of impls) {
  const s = results.frameworks[impl.name].scenarios;
  console.log(
    `${impl.name.padEnd(14)} | ${fmtW(s.textBurst.writes).padStart(7)} | ${fmtW(s.keyedReorder.writes).padStart(7)} | ${fmtW(s.keyedReorderPure.writes).padStart(7)} | ${fmtW(s.updateInPlace.writes).padStart(8)} | ${fmtW(s.addRemoveOne.writes).padStart(7)} | ${fmtW(s.filterToggle.writes).padStart(7)} | ${fmtW(s.scopedDisposal.writes).padStart(8)}`,
  );
}

console.log(`\nResultados detalhados em benchmark/results.json`);

console.log("\n== p95 (ms) / memória retida (MB) ==\n");
console.log(
  "Framework      |   burst | reorder |   pure  | in-place | add/rem | filter  | disposal",
);
console.log(
  "---------------|---------|---------|---------|----------|---------|---------|----------",
);
for (const impl of impls) {
  const s = results.frameworks[impl.name].scenarios;
  console.log(
    `${impl.name.padEnd(14)} | ${`${s.textBurst.ms.toFixed(2)}/${s.textBurst.p95.toFixed(2)}`.padStart(7)} | ${`${s.keyedReorder.ms.toFixed(2)}/${s.keyedReorder.p95.toFixed(2)}`.padStart(7)} | ${`${s.keyedReorderPure.ms.toFixed(2)}/${s.keyedReorderPure.p95.toFixed(2)}`.padStart(7)} | ${`${s.updateInPlace.ms.toFixed(2)}/${s.updateInPlace.p95.toFixed(2)}`.padStart(8)} | ${`${s.addRemoveOne.ms.toFixed(2)}/${s.addRemoveOne.p95.toFixed(2)}`.padStart(7)} | ${`${s.filterToggle.ms.toFixed(2)}/${s.filterToggle.p95.toFixed(2)}`.padStart(7)} | ${`${s.scopedDisposal.ms.toFixed(2)}/${s.scopedDisposal.p95.toFixed(2)}`.padStart(8)}`,
  );
}
console.log("  (mediana/p95 por cenário)");
for (const impl of impls) {
  const s = results.frameworks[impl.name].scenarios;
  const mem = (key) => (s[key].memoryMB === null ? "n/d" : s[key].memoryMB.toFixed(1));
  console.log(
    `  ${impl.name}: heap MB [burst ${mem("textBurst")}, reorder ${mem("keyedReorder")}, pure ${mem("keyedReorderPure")}, in-place ${mem("updateInPlace")}, add/rem ${mem("addRemoveOne")}, filter ${mem("filterToggle")}, disposal ${mem("scopedDisposal")}]`,
  );
}
