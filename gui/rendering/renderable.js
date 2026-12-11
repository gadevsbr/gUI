import { isArray, isDocumentFragment, isNode } from "../utils/is.js";
import { disposeTemplateResult, isTemplateResult, toTemplateNodes } from "./templateResult.js";

function combineTemplateDisposers(templateResults) {
  if (templateResults.length === 0) {
    return null;
  }

  // Uma única closure por normalizeRenderable: antes, cada template result
  // ganhava uma closure própria (`() => disposeTemplateResult(value)`) e
  // outra closure combinava todas — agora a lista guarda os resultados e
  // a closure combinada descarta cada um direto.
  return () => {
    for (const templateResult of templateResults) {
      disposeTemplateResult(templateResult);
    }
  };
}

function appendRenderable(value, nodes, templateResults) {
  if (value === null || value === undefined || value === false) {
    return;
  }

  if (isTemplateResult(value)) {
    nodes.push(...toTemplateNodes(value));
    templateResults.push(value);
    return;
  }

  if (isDocumentFragment(value)) {
    nodes.push(...Array.from(value.childNodes));
    return;
  }

  if (isNode(value)) {
    nodes.push(value);
    return;
  }

  if (isArray(value)) {
    for (const item of value) {
      appendRenderable(item, nodes, templateResults);
    }

    return;
  }

  nodes.push(document.createTextNode(String(value)));
}

export function normalizeRenderable(
  value,
  {
    preserveEmptyComment = false,
    commentLabel = "gui-empty",
  } = {},
) {
  const nodes = [];
  const templateResults = [];

  appendRenderable(value, nodes, templateResults);

  if (nodes.length === 0 && preserveEmptyComment) {
    nodes.push(document.createComment(commentLabel));
  }

  return {
    nodes,
    cleanup: combineTemplateDisposers(templateResults),
  };
}

export function sameNodeSequence(currentNodes, nextNodes) {
  if (currentNodes.length !== nextNodes.length) {
    return false;
  }

  for (let index = 0; index < currentNodes.length; index += 1) {
    if (currentNodes[index] !== nextNodes[index]) {
      return false;
    }
  }

  return true;
}
