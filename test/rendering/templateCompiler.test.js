import { describe, it, expect } from "vitest";
import {
  readAttributeContext,
  scanAttributeContext,
  compileTemplate,
  locateTemplateParts,
} from "../../gui/rendering/templateCompiler.js";

describe("scanAttributeContext()", () => {
  it("retorna null fora de uma tag", () => {
    expect(scanAttributeContext("some text before ")).toBeNull();
    expect(scanAttributeContext("<div>text")).toBeNull();
  });

  it("detecta atributo completo (nome=) como não-parcial", () => {
    expect(scanAttributeContext("<div class=")).toEqual({
      name: "class",
      partial: false,
      prefix: "",
      quote: null,
    });
    expect(scanAttributeContext("<div class=\"")).toEqual({
      name: "class",
      partial: false,
      prefix: "",
      quote: '"',
    });
  });

  it("detecta interpolação dentro de valor citado como parcial", () => {
    expect(scanAttributeContext("<div class=\"btn ")).toEqual({
      name: "class",
      partial: true,
      prefix: "btn ",
      quote: '"',
    });
    expect(scanAttributeContext("<div class='btn ")).toEqual({
      name: "class",
      partial: true,
      prefix: "btn ",
      quote: "'",
    });
    expect(scanAttributeContext("<div class=\"")).toEqual({
      name: "class",
      partial: false,
      prefix: "",
      quote: '"',
    });
  });

  it("ignora > dentro de valor de atributo citado", () => {
    expect(scanAttributeContext("<div title=\"a>b\" class=\"btn ")).toEqual({
      name: "class",
      partial: true,
      prefix: "btn ",
      quote: '"',
    });
    expect(scanAttributeContext("<div title=\"a>b\" class=")).toEqual({
      name: "class",
      partial: false,
      prefix: "",
      quote: null,
    });
  });

  it("não confunde apóstrofo no texto com aspa de atributo", () => {
    expect(scanAttributeContext("<p>It's a test</p><div class=\"btn ")).toEqual({
      name: "class",
      partial: true,
      prefix: "btn ",
      quote: '"',
    });
    expect(scanAttributeContext("It's <div class=")).toEqual({
      name: "class",
      partial: false,
      prefix: "",
      quote: null,
    });
  });

  it("retorna null entre atributos completos dentro da tag", () => {
    expect(scanAttributeContext("<div id=\"x\" ")).toBeNull();
  });
});

describe("readAttributeContext()", () => {
  it("retorna null quando não está dentro de uma tag HTML", () => {
    expect(readAttributeContext("some text before ")).toBeNull();
    expect(readAttributeContext("<div>text")).toBeNull();
  });

  it("retorna o nome do atributo quando a chunk termina em nome=", () => {
    expect(readAttributeContext("<div class=")).toBe("class");
    expect(readAttributeContext("<input type=")).toBe("type");
    expect(readAttributeContext("<button on:click=")).toBe("on:click");
  });

  it("retorna o nome do atributo quando há aspas parciais (nome=\")", () => {
    expect(readAttributeContext("<div class=\"")).toBe("class");
    expect(readAttributeContext("<div class='")).toBe("class");
  });

  it("retorna o nome do atributo considerando espaços (nome = )", () => {
    expect(readAttributeContext("<div data-value = ")).toBe("data-value");
  });
});

describe("compileTemplate()", () => {
  it("compila chunks em um template element com content correto", () => {
    const strings = ["<div class=\"", "\">", "</div>"];
    // Importante: Passando raw array em vez de tagged literal simulando comportamento do html\`...\`
    const { template, parts } = compileTemplate(strings);

    expect(template instanceof HTMLTemplateElement).toBe(true);
    expect(parts.length).toBe(2);
    expect(parts[0].type).toBe("attribute");
    expect(parts[0].name).toBe("class");
    expect(parts[1].type).toBe("node");
    
    // Part 0 era attr `class` -> vira '__gui_attr_0__'
    // Part 1 era text child -> vira '<!--gui-part:1-->'
    expect(template.innerHTML).toBe('<div class="__gui_attr_0__"><!--gui-part:1--></div>');
  });

  it("identifica corretamente eventos (on:)", () => {
    const strings = ["<button on:click=", ">Click</button>"];
    const { parts } = compileTemplate(strings);
    expect(parts.length).toBe(1);
    expect(parts[0].type).toBe("event");
    expect(parts[0].name).toBe("on:click");
  });

  it("usa cache para arrays de strings iterados multiplas vezes", () => {
    const strings = ["<p>", "</p>"];
    const result1 = compileTemplate(strings);
    const result2 = compileTemplate(strings);
    expect(result1).toBe(result2); // Referência idêntica
  });
});

describe("locateTemplateParts()", () => {
  it("localiza e associa corretamente parts iterando o DocumentFragment", () => {
    const strings = ["<div id=\"", "\">", "</div>"];
    const { template, parts } = compileTemplate(strings);
    const fragment = template.content.cloneNode(true);

    const located = locateTemplateParts(fragment, parts);

    expect(located.length).toBe(2);

    // Part 0 é attribute
    expect(located[0].type).toBe("attribute");
    expect(located[0].name).toBe("id");
    expect(located[0].element).toBeInstanceOf(Element);

    // Part 1 é node
    expect(located[1].type).toBe("node");
    expect(located[1].anchor).toBeInstanceOf(Comment);
    expect(located[1].currentType).toBe("empty");
    expect(located[1].currentNodes).toEqual([]);

    // Confirma que os atributos __gui_attr_*__ foram removidos dos elementos
    expect(located[0].element.hasAttribute("id")).toBe(false);
  });

  it("compileTemplate anexa o caminho de cada part", () => {
    const strings = ["<ul><li><span>", "</span><strong>", "</strong></li></ul>"];
    const { parts } = compileTemplate(strings);

    expect(parts.length).toBe(2);
    for (const part of parts) {
      expect(Array.isArray(part.path)).toBe(true);
      expect(part.path.length).toBeGreaterThan(0);
    }
  });

  it("localiza parts aninhadas seguindo os caminhos pré-computados", () => {
    const strings = ["<ul><li><span>", "</span><strong>", "</strong></li></ul>"];
    const { template, parts } = compileTemplate(strings);
    const fragment = template.content.cloneNode(true);

    const located = locateTemplateParts(fragment, parts);

    expect(located.length).toBe(2);
    expect(located[0].anchor).toBeInstanceOf(Comment);
    expect(located[0].anchor.parentNode.tagName).toBe("SPAN");
    expect(located[1].anchor).toBeInstanceOf(Comment);
    expect(located[1].anchor.parentNode.tagName).toBe("STRONG");
  });

  it("localiza atributo parcial seguindo o caminho, com prefixo e sufixo", () => {
    const strings = ["<div class=\"btn ", "\">", "</div>"];
    const { template, parts } = compileTemplate(strings);
    const fragment = template.content.cloneNode(true);

    const located = locateTemplateParts(fragment, parts);

    expect(located[0].type).toBe("attribute-partial");
    expect(located[0].element).toBeInstanceOf(Element);
    expect(located[0].prefix).toBe("btn ");
    expect(located[0].suffix).toBe("");
    // O valor do atributo ainda carrega o marcador aqui — é o setupBindings
    // que compõe o valor final; a localização só extrai prefixo/sufixo.
    expect(located[0].element.getAttribute("class")).toContain("__gui_attr_0__");
  });

  it("retorna lista vazia sem percorrer o fragmento quando não há parts", () => {
    const strings = ["<div class=\"detail-box\"><span>Texto</span></div>"];
    const { template, parts } = compileTemplate(strings);

    expect(parts.length).toBe(0);
    const fragment = template.content.cloneNode(true);
    expect(locateTemplateParts(fragment, parts)).toEqual([]);
  });

  it("cai no fallback por walkers quando as definições não trazem caminho", () => {
    const strings = ["<div id=\"", "\">", "</div>"];
    const { template, parts } = compileTemplate(strings);
    const withoutPaths = parts.map(({ path, ...rest }) => rest);
    const fragment = template.content.cloneNode(true);

    const located = locateTemplateParts(fragment, withoutPaths);

    expect(located.length).toBe(2);
    expect(located[0].type).toBe("attribute");
    expect(located[0].element).toBeInstanceOf(Element);
    expect(located[1].type).toBe("node");
    expect(located[1].anchor).toBeInstanceOf(Comment);
  });

  it("cai no fallback por walkers quando um caminho está adulterado", () => {
    const strings = ["<ul><li><span>", "</span><strong>", "</strong></li></ul>"];
    const { template, parts } = compileTemplate(strings);
    const tampered = parts.map((part, index) =>
      index === 0 ? { ...part, path: [99, 99] } : part,
    );
    const fragment = template.content.cloneNode(true);

    const located = locateTemplateParts(fragment, tampered);

    expect(located.length).toBe(2);
    expect(located[0].anchor).toBeInstanceOf(Comment);
    expect(located[0].anchor.parentNode.tagName).toBe("SPAN");
    expect(located[1].anchor).toBeInstanceOf(Comment);
  });
});
