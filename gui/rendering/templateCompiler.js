import { warn } from "../utils/warn.js";

const templateCache = new WeakMap();
const PARTIAL_MARKER = "__gui_attr_";

/**
 * Analisa o trecho de markup acumulado e detecta se a próxima interpolação
 * cai dentro de um atributo de uma tag aberta.
 *
 * O scanner ignora `<` e `>` dentro de valores citados (ex.: `title="a>b"`)
 * e só considera aspas quando está dentro de uma tag — um apóstrofo no texto
 * (ex.: "It's") não pode abrir um valor de atributo.
 *
 * Retorna null quando não está dentro de uma tag, ou um descritor:
 * - `{ name, partial: false, prefix: "", quote }`: o chunk termina em
 *   `nome=` (com aspa opcional) — a interpolação É o valor do atributo.
 * - `{ name, partial: true, prefix, quote }`: o chunk termina dentro de um
 *   valor citado (`nome="prefixo`) — interpolação parcial em atributo.
 */
export function scanAttributeContext(chunk) {
  let inTag = false;
  let quote = null;
  let tagStart = -1;

  for (let index = 0; index < chunk.length; index += 1) {
    const char = chunk[index];

    if (inTag && quote) {
      if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (inTag && (char === '"' || char === "'")) {
      quote = char;
      continue;
    }

    if (char === "<") {
      inTag = true;
      tagStart = index;
      continue;
    }

    if (char === ">") {
      inTag = false;
      quote = null;
    }
  }

  if (!inTag || tagStart === -1) {
    return null;
  }

  const tagContent = chunk.slice(tagStart + 1);

  const fullMatch = /([^\s<>"'=\/]+)\s*=\s*(["'])?$/.exec(tagContent);

  if (fullMatch) {
    return {
      name: fullMatch[1],
      partial: false,
      prefix: "",
      quote: fullMatch[2] ?? null,
    };
  }

  const partialMatch = /([^\s<>"'=\/]+)\s*=\s*(["'])((?:(?!\2)[\s\S])*)$/.exec(tagContent);

  if (partialMatch) {
    return {
      name: partialMatch[1],
      partial: true,
      prefix: partialMatch[3],
      quote: partialMatch[2],
    };
  }

  return null;
}

export function readAttributeContext(chunk) {
  const context = scanAttributeContext(chunk);
  return context && !context.partial ? context.name : null;
}

export function compileTemplate(strings) {
  if (templateCache.has(strings)) {
    return templateCache.get(strings);
  }

  let markup = "";
  const parts = [];

  for (let index = 0; index < strings.length - 1; index += 1) {
    const chunk = strings[index];
    markup += chunk;
    const context = scanAttributeContext(markup);

    if (context && !context.partial) {
      const attributeName = context.name;
      const marker = `__gui_attr_${index}__`;
      const nextChunk = strings[index + 1] ?? "";
      // `class="${x}"`: o próximo chunk começa com a aspa de fechamento, então
      // a interpolação É o valor inteiro. Senão (`class="${x} foo"`), o valor
      // continua depois dela — é interpolação parcial com prefixo vazio.
      const isWholeValue = context.quote === null || nextChunk.startsWith(context.quote);

      if (isWholeValue) {
        parts.push({
          index,
          type: attributeName.startsWith("on:") ? "event" : "attribute",
          name: attributeName,
          marker,
        });
      } else {
        parts.push({
          index,
          type: "attribute-partial",
          name: attributeName,
          marker,
          prefix: "",
          quote: context.quote,
        });
      }

      markup += marker;
      continue;
    }

    if (context?.partial) {
      const marker = `__gui_attr_${index}__`;
      // Uma segunda interpolação no mesmo atributo: o prefixo estático já
      // contém o marcador da primeira. v1 suporta só uma interpolação
      // reativa por valor de atributo; as demais são resolvidas uma vez
      // como texto estático (ver setupBindings).
      const isSecondInSameAttribute = context.prefix.includes(PARTIAL_MARKER);

      if (isSecondInSameAttribute) {
        warn(
          `Attribute "${context.name}" has more than one interpolation; only the first is reactive. Later interpolations are resolved once as static text.`,
          { once: true },
        );

        parts.push({
          index,
          type: "attribute-partial-static",
          name: context.name,
          marker,
          prefix: context.prefix,
          quote: context.quote,
        });
      } else {
        parts.push({
          index,
          type: "attribute-partial",
          name: context.name,
          marker,
          prefix: context.prefix,
          quote: context.quote,
        });
      }

      markup += marker;
      continue;
    }

    const marker = `gui-part:${index}`;

    parts.push({
      index,
      type: "node",
      marker,
    });

    markup += `<!--${marker}-->`;
  }

  markup += strings[strings.length - 1];

  const template = document.createElement("template");
  template.innerHTML = markup;

  const compiled = {
    template,
    parts,
  };

  // Os caminhos de cada part são calculados UMA vez aqui, em tempo de
  // compilação, e reutilizados em todas as instanciações: localizar as parts
  // seguindo índices de filhos é O(profundidade) por part, contra duas
  // passagens de TreeWalker + 3 Maps + Array.from(attributes) por instância
  // no caminho antigo. O profile dos cenários keyedReorder e scopedDisposal
  // mostrou locateTemplateParts como hotspot (5-6% do tempo acumulado) e
  // a criação/destruição de registros como dominante — cada registro novo
  // instancia um template. Sem path (part não encontrada aqui), a
  // instanciação cai no fallback por walkers.
  attachPartPaths(template.content, parts);

  templateCache.set(strings, compiled);
  return compiled;
}

/**
 * Calcula o caminho de índices de filhos da raiz até o nó: [0, 2, 1]
 * significa raiz.childNodes[0].childNodes[2].childNodes[1]. O caminho é
 * estável entre clones do mesmo template (mesma estrutura).
 */
function computeChildPath(root, node) {
  const path = [];
  let current = node;

  while (current && current !== root) {
    const parent = current.parentNode;

    if (!parent) {
      return null;
    }

    path.unshift(Array.prototype.indexOf.call(parent.childNodes, current));
    current = parent;
  }

  return current === root ? path : null;
}

function attachPartPaths(fragment, parts) {
  const commentMarkers = new Map();
  const attributeMarkers = new Map();
  const partialMarkers = new Map();

  for (const definition of parts) {
    if (definition.type === "node") {
      commentMarkers.set(definition.marker, definition);
      continue;
    }

    if (
      definition.type === "attribute-partial" ||
      definition.type === "attribute-partial-static"
    ) {
      partialMarkers.set(definition.marker, definition);
      continue;
    }

    attributeMarkers.set(definition.marker, definition);
  }

  const commentWalker = document.createTreeWalker(fragment, NodeFilter.SHOW_COMMENT);
  let currentComment = commentWalker.nextNode();

  while (currentComment) {
    const definition = commentMarkers.get(currentComment.data);

    if (definition) {
      definition.path = computeChildPath(fragment, currentComment);
    }

    currentComment = commentWalker.nextNode();
  }

  const elementWalker = document.createTreeWalker(fragment, NodeFilter.SHOW_ELEMENT);
  let currentElement = elementWalker.nextNode();

  while (currentElement) {
    for (const attribute of Array.from(currentElement.attributes)) {
      const definition = attributeMarkers.get(attribute.value);

      if (definition) {
        definition.path = computeChildPath(fragment, currentElement);
        continue;
      }

      for (const [marker, partialDefinition] of partialMarkers) {
        if (attribute.value.includes(marker)) {
          partialDefinition.path = computeChildPath(fragment, currentElement);
        }
      }
    }

    currentElement = elementWalker.nextNode();
  }
}

function nodeAtPath(root, path) {
  let node = root;

  for (let index = 0; index < path.length; index += 1) {
    node = node?.childNodes?.[path[index]];

    if (!node) {
      return null;
    }
  }

  return node;
}

/**
 * Localização rápida por caminhos pré-computados. Retorna null quando
 * qualquer part não puder ser verificada no caminho esperado — nesse caso
 * o chamador cai no fallback por walkers.
 */
function locateTemplatePartsByPaths(fragment, partDefinitions) {
  const partMap = new Array(partDefinitions.length);

  for (const definition of partDefinitions) {
    if (definition.type === "node") {
      const anchor = nodeAtPath(fragment, definition.path);

      if (!anchor || anchor.nodeType !== 8 || anchor.data !== definition.marker) {
        return null;
      }

      partMap[definition.index] = {
        ...definition,
        anchor,
        currentType: "empty",
        currentNodes: [],
        textNode: null,
      };
      continue;
    }

    const element = nodeAtPath(fragment, definition.path);

    if (!element || element.nodeType !== 1) {
      return null;
    }

    const value = element.getAttribute(definition.name);

    if (value === null || value === undefined || !value.includes(definition.marker)) {
      return null;
    }

    if (definition.type === "attribute" || definition.type === "event") {
      // Valor inteiro: o marcador é o valor completo do atributo.
      if (value !== definition.marker) {
        return null;
      }

      element.removeAttribute(definition.name);
      partMap[definition.index] = {
        ...definition,
        element,
      };
      continue;
    }

    // Interpolação parcial: o marcador é uma substring do valor; prefixo e
    // sufixo são extraídos do valor real parseado.
    const markerAt = value.indexOf(definition.marker);
    partMap[definition.index] = {
      ...definition,
      element,
      prefix: value.slice(0, markerAt),
      suffix: value.slice(markerAt + definition.marker.length),
    };
  }

  return partMap;
}

export function locateTemplateParts(fragment, partDefinitions) {
  // Template sem interpolações (ex.: subárvore estática remontada a cada
  // ciclo): não há nada para localizar — evita duas passagens de TreeWalker
  // por instanciação.
  if (partDefinitions.length === 0) {
    return [];
  }

  // Fast path: todas as definições trazem o caminho pré-computado.
  if (partDefinitions.every((definition) => Array.isArray(definition.path))) {
    const located = locateTemplatePartsByPaths(fragment, partDefinitions);

    if (located) {
      return located;
    }
  }

  return locateTemplatePartsByWalkers(fragment, partDefinitions);
}

function locateTemplatePartsByWalkers(fragment, partDefinitions) {
  const partMap = new Array(partDefinitions.length);
  const commentMarkers = new Map();
  const attributeMarkers = new Map();
  const partialMarkers = new Map();

  for (const definition of partDefinitions) {
    if (definition.type === "node") {
      commentMarkers.set(definition.marker, definition);
      continue;
    }

    if (
      definition.type === "attribute-partial" ||
      definition.type === "attribute-partial-static"
    ) {
      partialMarkers.set(definition.marker, definition);
      continue;
    }

    attributeMarkers.set(definition.marker, definition);
  }

  const commentWalker = document.createTreeWalker(fragment, NodeFilter.SHOW_COMMENT);
  let currentComment = commentWalker.nextNode();

  while (currentComment) {
    const definition = commentMarkers.get(currentComment.data);

    if (definition) {
      partMap[definition.index] = {
        ...definition,
        anchor: currentComment,
        currentType: "empty",
        currentNodes: [],
        textNode: null,
      };
    }

    currentComment = commentWalker.nextNode();
  }

  const elementWalker = document.createTreeWalker(fragment, NodeFilter.SHOW_ELEMENT);
  let currentElement = elementWalker.nextNode();

  while (currentElement) {
    for (const attribute of Array.from(currentElement.attributes)) {
      const definition = attributeMarkers.get(attribute.value);

      if (definition) {
        currentElement.removeAttribute(attribute.name);
        partMap[definition.index] = {
          ...definition,
          element: currentElement,
        };
        continue;
      }

      // Interpolação parcial: o marcador é uma substring do valor do
      // atributo. Prefixo e sufixo são extraídos do valor real parseado.
      for (const [marker, partialDefinition] of partialMarkers) {
        if (!attribute.value.includes(marker)) {
          continue;
        }

        const markerAt = attribute.value.indexOf(marker);
        partMap[partialDefinition.index] = {
          ...partialDefinition,
          element: currentElement,
          prefix: attribute.value.slice(0, markerAt),
          suffix: attribute.value.slice(markerAt + marker.length),
        };
      }
    }

    currentElement = elementWalker.nextNode();
  }

  return partMap;
}
