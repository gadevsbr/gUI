import {
  createComputedNode,
  describeNode,
  disposeComputed,
  peekNode,
  readReactiveSource,
  refreshComputed,
} from "./dependencyGraph.js";

// Métodos de leitura compartilhados (mesmo motivo que em signal.js: antes,
// cada computed() alocava 3 closures só para get/peek/inspect). O `dispose`
// continua sendo uma closure própria (M2 trata o registro no owner).
function computedGetValue() {
  return readReactiveSource(this, this.__node);
}

function computedPeek() {
  return peekNode(this.__node);
}

function computedInspect() {
  refreshComputed(this.__node);
  return describeNode(this.__node);
}

// dispose compartilhado: chamado como `c.dispose()`, então `this` é a api
// e `this.__node` é o nó. Remove o disposer do Set do owner (o que o
// remover de registerDisposable fazia) e descarta o computed.
function computedDispose() {
  const node = this.__node;
  node.owner?.disposables?.delete(node.disposer);
  disposeComputed(node);
}

export function computed(compute, options = {}) {
  const node = createComputedNode(compute, options.label);

  const api = {};
  Object.defineProperty(api, "value", {
    get: computedGetValue,
    enumerable: true,
    configurable: true,
  });
  api.peek = computedPeek;
  api.inspect = computedInspect;

  Object.defineProperty(api, "__node", {
    value: node,
    enumerable: false,
  });

  // Registro direto no Set de disposables do owner, sem registerDisposable
  // (mesmo motivo que em effect.js): o disposer é guardado no nó para o
  // dispose compartilhado poder removê-lo do Set.
  const disposer = () => disposeComputed(node);
  node.disposer = disposer;
  const owner = node.owner;
  if (owner) {
    owner.disposables ??= new Set();
    owner.disposables.add(disposer);
  }

  Object.defineProperty(api, "dispose", {
    value: computedDispose,
    enumerable: false,
  });

  return api;
}
