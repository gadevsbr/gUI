import { scheduleJob } from "../core/scheduler.js";
import { warn } from "../utils/warn.js";

let activeSubscriber = null;
let currentOwner = null;
let templateCaptureDepth = 0;
let nextId = 0;
const runtimeListeners = new Set();

const TOKEN_FLAG = Symbol("gui.reactive.token");

function getNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }

  return Date.now();
}

function measureDuration(startedAt) {
  return Number((getNow() - startedAt).toFixed(2));
}

function summarizeValue(value) {
  if (value === null) {
    return "null";
  }

  if (value === undefined) {
    return "undefined";
  }

  if (typeof value === "string") {
    return value.length > 72 ? `${value.slice(0, 69)}...` : value;
  }

  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }

  if (typeof value === "function") {
    return value.name ? `fn ${value.name}()` : "anonymous function";
  }

  if (Array.isArray(value)) {
    return `Array(${value.length})`;
  }

  if (typeof value === "object") {
    const tag = value.constructor?.name ?? "Object";
    return tag === "Object" ? "Object" : tag;
  }

  return String(value);
}

function describeOwnerSnapshot(owner) {
  if (!owner) {
    return null;
  }

  return {
    id: owner.id,
    label: owner.label,
  };
}

function describeSources(node) {
  if (!node?.sources) {
    return [];
  }

  return Array.from(node.sources).map((source) => ({
    id: source.id,
    kind: source.kind,
    label: source.label ?? source.id,
  }));
}

function describeRuntimeNode(node) {
  return {
    ...describeNode(node),
    owner: describeOwnerSnapshot(node.owner),
    sources: describeSources(node),
  };
}

function emitRuntimeEvent(payload) {
  if (runtimeListeners.size === 0) {
    return;
  }

  const event = {
    timestamp: getNow(),
    ...payload,
  };

  for (const listener of Array.from(runtimeListeners)) {
    listener(event);
  }
}

export function createNodeId(prefix) {
  nextId += 1;
  return `${prefix}:${nextId}`;
}

export function createOwner(label = "owner") {
  const parent = currentOwner && !currentOwner.disposed ? currentOwner : null;
  // Sets/Maps criados sob demanda: a maioria dos owners nunca tem filhos,
  // disposables ou contextos — alocar as 3 coleções em todo owner pesa no
  // caminho quente (montagem/descarte de subárvores).
  const owner = {
    id: createNodeId("owner"),
    label,
    parent,
    children: null,
    contexts: null,
    disposables: null,
    disposed: false,
    errorBoundary: null,
  };

  if (parent) {
    parent.children ??= new Set();
    parent.children.add(owner);
  }

  return owner;
}

/**
 * Registra um error boundary no owner informado. Quando um subscriber criado
 * sob esse owner (ou sob um descendente dele) lançar durante o flush, o
 * scheduler aciona o boundary mais próximo na cadeia de owners.
 * Retorna uma função para remover o registro.
 */
export function registerErrorBoundary(owner, record) {
  if (!owner || !record || typeof record.activate !== "function") {
    return () => {};
  }

  owner.errorBoundary = record;

  return () => {
    if (owner.errorBoundary === record) {
      owner.errorBoundary = null;
    }
  };
}

/**
 * Sobe a cadeia de owners do subscriber que falhou procurando um error
 * boundary. Retorna true quando algum boundary assumiu o erro.
 */
export function notifySubscriberError(node, error) {
  let owner = node?.owner ?? null;

  while (owner) {
    if (owner.errorBoundary) {
      owner.errorBoundary.activate(error);
      return true;
    }

    owner = owner.parent;
  }

  return false;
}

export function withOwner(owner, callback) {
  const previousOwner = currentOwner;
  currentOwner = owner ?? null;

  try {
    return callback();
  } finally {
    currentOwner = previousOwner;
  }
}

export function getCurrentOwner() {
  return currentOwner;
}

export function describeActiveExecution() {
  return activeSubscriber ? describeRuntimeNode(activeSubscriber) : null;
}

export function subscribeRuntimeEvents(listener) {
  if (typeof listener !== "function") {
    return () => {};
  }

  runtimeListeners.add(listener);

  return () => {
    runtimeListeners.delete(listener);
  };
}

export function registerDisposable(dispose) {
  const owner = currentOwner;

  if (!owner || typeof dispose !== "function") {
    return () => {};
  }

  owner.disposables ??= new Set();
  owner.disposables.add(dispose);

  return () => {
    owner.disposables?.delete(dispose);
  };
}

export function disposeOwner(owner) {
  if (!owner || owner.disposed) {
    return;
  }

  // Evento lazy: o payload (describe + contagens) só é montado quando há
  // alguém ouvindo; sem listeners, o descarte não aloca nada aqui.
  if (runtimeListeners.size > 0) {
    emitRuntimeEvent({
      type: "owner:dispose",
      owner: describeOwnerSnapshot(owner),
      childCount: owner.children?.size ?? 0,
      disposableCount: owner.disposables?.size ?? 0,
    });
  }

  owner.disposed = true;

  // Iteração direta nos Sets (sem Array.from): descartar o filho atual o
  // remove do Set do pai durante a iteração, o que é seguro no iterador
  // de Set — o próximo elemento não é afetado.
  if (owner.children) {
    for (const child of owner.children) {
      disposeOwner(child);
    }

    owner.children.clear();
  }

  if (owner.disposables) {
    for (const dispose of owner.disposables) {
      owner.disposables.delete(dispose);
      dispose();
    }
  }

  if (owner.parent) {
    owner.parent.children?.delete(owner);
    owner.parent = null;
  }
}

export function runWithTemplateCapture(callback) {
  templateCaptureDepth += 1;

  try {
    return callback();
  } finally {
    templateCaptureDepth -= 1;
  }
}

export function isTemplateCaptureActive() {
  return templateCaptureDepth > 0;
}

function createReactiveToken(source) {
  return {
    [TOKEN_FLAG]: true,
    source,
    valueOf() {
      return source.peek();
    },
    toString() {
      return String(source.peek());
    },
    [Symbol.toPrimitive]() {
      return source.peek();
    },
  };
}

export function isReactiveToken(value) {
  return Boolean(value && value[TOKEN_FLAG]);
}

export function createSignalNode(initialValue, label) {
  return {
    id: createNodeId("signal"),
    kind: "signal",
    label,
    current: initialValue,
    version: 0,
    subscribers: new Set(),
  };
}

export function createComputedNode(compute, label) {
  return {
    id: createNodeId("computed"),
    kind: "computed",
    label,
    owner: currentOwner,
    compute,
    current: undefined,
    version: 0,
    dirty: true,
    initialized: false,
    running: false,
    subscribers: new Set(),
    sources: new Set(),
    sourceVersions: new Map(),
    disposed: false,
  };
}

export function createSubscriberNode(kind, run, label) {
  const node = {
    id: createNodeId(kind),
    kind,
    label,
    owner: currentOwner,
    run,
    sources: new Set(),
    sourceVersions: new Map(),
    pending: false,
    initialized: false,
    running: false,
    cleanup: null,
    disposed: false,
  };

  return node;
}

export function describeNode(node) {
  return {
    id: node.id,
    kind: node.kind,
    label: node.label,
    version: node.version ?? 0,
    dirty: node.dirty ?? false,
    initialized: node.initialized ?? false,
    sourceCount: node.sources ? node.sources.size : 0,
    subscriberCount: node.subscribers ? node.subscribers.size : 0,
  };
}

export function readReactiveSource(sourceApi, node) {
  if (activeSubscriber) {
    trackDependency(node);

    if (node.kind === "computed") {
      refreshComputed(node);
    }

    return node.current;
  }

  if (isTemplateCaptureActive()) {
    return createReactiveToken(sourceApi);
  }

  if (node.kind === "computed") {
    refreshComputed(node);
  }

  return node.current;
}

export function peekNode(node) {
  if (node.kind === "computed") {
    refreshComputed(node);
  }

  return node.current;
}

export function writeSignalNode(node, nextValue) {
  if (Object.is(node.current, nextValue)) {
    return nextValue;
  }

  node.current = nextValue;
  node.version += 1;
  // Evento lazy: montar o payload (describe + summarize) a cada escrita
  // custava alocações no caminho quente mesmo sem nenhum listener. Sem
  // listeners, a escrita é só bump de versão + invalidação.
  if (runtimeListeners.size > 0) {
    emitRuntimeEvent({
      type: "signal:write",
      node: describeRuntimeNode(node),
      valueSummary: summarizeValue(nextValue),
    });
  }
  invalidateSubscribers(node.subscribers);
  return nextValue;
}

export function refreshComputed(node) {
  if (!node.dirty || node.disposed) {
    return node.current;
  }

  if (node.running) {
    warn(`Circular computed dependency detected in "${node.label ?? node.id}".`, { once: true });
    return node.current;
  }

  cleanupSources(node);

  const previousSubscriber = activeSubscriber;
  const previousOwner = currentOwner;
  activeSubscriber = node;
  currentOwner = node.owner ?? null;
  node.running = true;
  // performance.now() só é chamado quando há listeners: sem eles, medir
  // a duração do refresh seria custo puro no caminho quente.
  const startedAt = runtimeListeners.size > 0 ? getNow() : 0;

  try {
    const nextValue = node.compute();
    const changed = !node.initialized || !Object.is(node.current, nextValue);

    node.current = nextValue;
    node.initialized = true;
    node.dirty = false;

    if (changed) {
      node.version += 1;
    }

    captureSourceVersions(node);
    if (runtimeListeners.size > 0) {
      emitRuntimeEvent({
        type: "computed:refresh",
        node: describeRuntimeNode(node),
        changed,
        durationMs: measureDuration(startedAt),
        valueSummary: summarizeValue(nextValue),
      });
    }
    return node.current;
  } finally {
    node.running = false;
    activeSubscriber = previousSubscriber;
    currentOwner = previousOwner;
  }
}

export function executeSubscriber(node) {
  if (node.disposed) {
    return;
  }

  if (node.running) {
    warn(`Skipping re-entrant execution for "${node.label ?? node.id}".`, { once: true });
    return;
  }

  if (node.initialized && !subscriberNeedsExecution(node)) {
    node.pending = false;
    return;
  }

  node.pending = false;
  node.running = true;
  const startedAt = runtimeListeners.size > 0 ? getNow() : 0;

  if (node.cleanup) {
    if (runtimeListeners.size > 0) {
      emitRuntimeEvent({
        type: "subscriber:cleanup",
        node: describeRuntimeNode(node),
      });
    }
    node.cleanup();
    node.cleanup = null;
  }

  cleanupSources(node);

  const previousSubscriber = activeSubscriber;
  const previousOwner = currentOwner;
  activeSubscriber = node;
  currentOwner = node.owner ?? null;

  try {
    const cleanup = node.run();
    node.cleanup = typeof cleanup === "function" ? cleanup : null;
    node.initialized = true;
    captureSourceVersions(node);
    if (runtimeListeners.size > 0) {
      emitRuntimeEvent({
        type: "subscriber:flush",
        node: describeRuntimeNode(node),
        durationMs: measureDuration(startedAt),
        hasCleanup: Boolean(node.cleanup),
      });
    }
  } finally {
    activeSubscriber = previousSubscriber;
    currentOwner = previousOwner;
    node.running = false;
  }
}

export function disposeSubscriber(node) {
  if (!node || node.disposed) {
    return;
  }

  if (runtimeListeners.size > 0) {
    emitRuntimeEvent({
      type: "subscriber:dispose",
      node: describeRuntimeNode(node),
    });
  }

  node.disposed = true;
  node.pending = false;

  if (node.cleanup) {
    node.cleanup();
    node.cleanup = null;
  }

  cleanupSources(node);
}

export function disposeComputed(node) {
  if (!node || node.disposed) {
    return;
  }

  node.disposed = true;
  node.dirty = true;
  cleanupSources(node);
  node.subscribers.clear();
}

export function flushSubscriber(node) {
  executeSubscriber(node);
}

function subscriberNeedsExecution(node) {
  if (node.sources.size === 0) {
    return true;
  }

  for (const source of node.sources) {
    const previousVersion = node.sourceVersions.get(source);
    const currentVersion = getSourceVersion(source);

    if (previousVersion !== currentVersion) {
      return true;
    }
  }

  return false;
}

function getSourceVersion(source) {
  if (source.kind === "computed") {
    refreshComputed(source);
  }

  return source.version;
}

function trackDependency(source) {
  if (!activeSubscriber) {
    return;
  }

  if (!activeSubscriber.sources.has(source)) {
    activeSubscriber.sources.add(source);
    source.subscribers.add(activeSubscriber);
  }
}

function captureSourceVersions(node) {
  // Reconciliação em vez de reconstrução: o Map sobrevive entre execuções
  // (cleanupSources não o limpa mais), então só removemos entradas de fontes
  // que deixaram de ser rastreadas e atualizamos as versões que mudaram.
  // Com dependências estáveis — o caso comum — isso evita limpar e remontar
  // o Map inteiro a cada execução.
  for (const source of node.sourceVersions.keys()) {
    if (!node.sources.has(source)) {
      node.sourceVersions.delete(source);
    }
  }

  for (const source of node.sources) {
    const version = getSourceVersion(source);

    if (node.sourceVersions.get(source) !== version) {
      node.sourceVersions.set(source, version);
    }
  }
}

function cleanupSources(node) {
  if (!node.sources) {
    return;
  }

  for (const source of node.sources) {
    source.subscribers.delete(node);
  }

  node.sources.clear();
  // sourceVersions é preservado de propósito: captureSourceVersions o
  // reconcilia após a execução. Limpá-lo aqui (e de novo lá) era trabalho
  // duplicado a cada execução. Em nós descartados o Map retido nunca é
  // lido — executeSubscriber/refreshComputed checam `disposed` antes.
}

function invalidateSubscribers(subscribers) {
  // Iteração direta no Set (sem Array.from): invalidar um subscriber não
  // adiciona nem remove entradas do Set que está sendo percorrido — o
  // subscriber só marca `pending` e agenda o job — então a cópia era
  // alocação pura no caminho quente (uma por escrita de signal).
  for (const subscriber of subscribers) {
    invalidateSubscriber(subscriber);
  }
}

function invalidateSubscriber(node) {
  if (node.disposed) {
    return;
  }

  if (node.kind === "computed") {
    if (node.dirty) {
      return;
    }

    node.dirty = true;
    if (runtimeListeners.size > 0) {
      emitRuntimeEvent({
        type: "computed:invalidate",
        node: describeRuntimeNode(node),
      });
    }
    invalidateSubscribers(node.subscribers);
    return;
  }

  if (node.pending) {
    return;
  }

  node.pending = true;
  // A fila guarda o próprio nó (não uma closure `job` por subscriber):
  // o scheduler chama flushSubscriber(nó). Ver scheduler.js.
  scheduleJob(node);
}
