import { disposeOwner } from "../reactivity/dependencyGraph.js";

const TEMPLATE_RESULT = Symbol("gui.template.result");

export function createTemplateResult(fragment, nodes, owner, dispose) {
  return {
    [TEMPLATE_RESULT]: true,
    fragment,
    nodes,
    owner,
    dispose,
  };
}

// dispose compartilhado para resultados cujo descarte é só o owner do
// template (caso do html()): chamado como `result.dispose()`, então `this`
// é o próprio resultado. Antes, cada html() alocava uma closure para isso.
export function disposeTemplateOwner() {
  if (this.owner) {
    disposeOwner(this.owner);
  }
}

export function isTemplateResult(value) {
  return Boolean(value && value[TEMPLATE_RESULT]);
}

export function toTemplateNodes(templateResult) {
  return templateResult.nodes;
}

export function disposeTemplateResult(templateResult) {
  if (templateResult && typeof templateResult.dispose === "function") {
    templateResult.dispose();
  }
}
