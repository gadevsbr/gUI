import {
  createSubscriberNode,
  describeNode,
  disposeSubscriber,
  executeSubscriber,
} from "./dependencyGraph.js";

// inspect compartilhado: chamado como `stop.inspect()`, então `this` é a
// própria função dispose e `this.node` é o nó do subscriber.
function disposeInspect() {
  return describeNode(this.node);
}

function createEffectRunner(run, kind, options = {}) {
  const node = createSubscriberNode(kind, run, options.label);

  // Registro direto no Set de disposables do owner, sem registerDisposable:
  // o remover que ele devolve era uma closure por efeito cuja única função
  // era apagar o dispose do Set — o dispose faz isso direto via node.owner.
  // node.owner é o mesmo currentOwner que registerDisposable usaria.
  const owner = node.owner;
  if (owner) {
    owner.disposables ??= new Set();
    owner.disposables.add(dispose);
  }

  executeSubscriber(node);

  function dispose() {
    node.owner?.disposables?.delete(dispose);
    disposeSubscriber(node);
  }

  dispose.node = node;
  dispose.inspect = disposeInspect;

  return dispose;
}

export function effect(run, options = {}) {
  return createEffectRunner(run, "effect", options);
}

export function createBindingEffect(run, options = {}) {
  return createEffectRunner(run, "binding", options);
}
