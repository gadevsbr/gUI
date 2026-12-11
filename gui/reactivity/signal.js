import {
  createSignalNode,
  describeNode,
  peekNode,
  readReactiveSource,
  writeSignalNode,
} from "./dependencyGraph.js";

// Métodos compartilhados entre todas as instâncias de signal: antes, cada
// signal() alocava 6 closures (get/set value, set, update, peek, inspect)
// no literal do objeto — 12 closures por registro de lista (2 signals).
// As funções abaixo usam `this.__node` (a API é sempre chamada como método
// do objeto, como nas demais APIs do runtime) e são referenciadas, não
// recriadas, por instância. A forma pública não muda: mesmas chaves próprias
// enumeráveis, na mesma ordem (value, set, update, peek, inspect), e
// `__node` continua não-enumerável.
function signalGetValue() {
  return readReactiveSource(this, this.__node);
}

function signalSetValue(nextValue) {
  writeSignalNode(this.__node, nextValue);
}

function signalSet(nextValue) {
  writeSignalNode(this.__node, nextValue);
  return this.peek();
}

function signalUpdate(updater) {
  const node = this.__node;
  const nextValue = updater(node.current);
  writeSignalNode(node, nextValue);
  return this.peek();
}

function signalPeek() {
  return peekNode(this.__node);
}

function signalInspect() {
  return describeNode(this.__node);
}

export function signal(initialValue, options = {}) {
  const node = createSignalNode(initialValue, options.label);

  const api = {};
  Object.defineProperty(api, "value", {
    get: signalGetValue,
    set: signalSetValue,
    enumerable: true,
    configurable: true,
  });
  api.set = signalSet;
  api.update = signalUpdate;
  api.peek = signalPeek;
  api.inspect = signalInspect;

  Object.defineProperty(api, "__node", {
    value: node,
    enumerable: false,
  });

  return api;
}
