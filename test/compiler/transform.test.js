import { describe, it, expect } from "vitest";
import { transformGuiTemplates } from "../../gui/compiler/transform.js";

function compile(code) {
  return transformGuiTemplates(code);
}

describe("transformGuiTemplates (compiler)", () => {
  it("não wrapa nada que não tenha tags html", () => {
    const code = "const a = 1;";
    const result = compile(code);
    expect(result.code).toBe(code);
    expect(result.changed).toBe(false);
  });

  it("wrapa interpolações que resolvem com valores comuns dentro do html``", () => {
    const code = "html`<span>${count.value}</span>`";
    const result = compile(code);
    expect(result.code).toBe("html`<span>${() => (count.value)}</span>`");
    expect(result.changed).toBe(true);
  });

  it("preserva literals puros (primitivos) mas os encerra em wrappers por padrão pois não pode ter certeza do tipo", () => {
    const code = "html`<p>${1}</p>`";
    const result = compile(code);
    expect(result.code).toBe("html`<p>${() => (1)}</p>`");
  });

  it("ignora (não double-wrapa) => functions", () => {
    const code = "html`<div>${() => state.val}</div>`";
    const result = compile(code);
    expect(result.code).toBe(code); // sem change
  });

  it("ignora 'function () {}' tradicionais", () => {
    const code = "html`<div>${function() { return 1; }}</div>`";
    const result = compile(code);
    expect(result.code).toBe(code);
  });

  it("não wrapa valores on:xxxx", () => {
    const code = "html`<button on:click=${handleClick}>click</button>`";
    const result = compile(code);
    expect(result.code).toBe("html`<button on:click=${handleClick}>click</button>`");
  });

  it("bloqueia wrapping de awaits top-level dentro de exp", () => {
    const code = "html`<div>${await fetchVal()}</div>`";
    const result = compile(code);
    expect(result.code).toBe("html`<div>${await fetchVal()}</div>`"); // sem arrow wrapping, ia dar await Syntax error se virar arrow padrao s/ async.
  });

  it("template literal aninhados não quebram parse", () => {
    const code = "html`<div>${html`<span>hi</span>`}</div>`";
    const result = compile(code);
    // Inner HTML is transformed and outer HTML gets inner wrapped
    expect(result.code).toBe("html`<div>${() => (html`<span>hi</span>`)}</div>`");
  });
  
  it("lidar apropriamente com comentários dentro do scope / expression parser state", () => {
    // Parser n deve corromper no index se tem block comment dentro exp
    const code = "html`<p>${ /* num */ 123 }</p>`";
    const result = compile(code);
    expect(result.code).toBe("html`<p>${() => ( /* num */ 123 )}</p>`");
  });

  it("lidar com expressões com strings complexas q contenham } sem errar parser tree delimiter", () => {
    const code = "html`<img alt=${ 'text}' }>`";
    const result = compile(code);
    expect(result.code).toBe("html`<img alt=${() => ( 'text}' )}>`");
  });

  it("não wrapa expressões com comentário de opt-out /* gui:ignore */", () => {
    const code = "html`<p>${ /* gui:ignore */ track() }</p>`";
    const result = compile(code);
    
    // Continua literalmente o mesmo, não cria arrow function
    expect(result.code).toBe("html`<p>${ /* gui:ignore */ track() }</p>`");
  });

  it("não wrapa expressões com comentário de opt-out /* gui:skip */", () => {
    const code = "html`<p>${/*  gui:skip  */  track() }</p>`";
    const result = compile(code);
    expect(result.code).toBe("html`<p>${/*  gui:skip  */  track() }</p>`");
  });

  it("falha com SyntaxError indicativo e exibe o Code Frame visual", () => {
    const code = `
const a = 1;

html\`<div>\${ \`;
    `;
    
    expect(() => compile(code)).toThrow(/Unterminated template literal at/);
    
    try {
      compile(code);
    } catch (e) {
      expect(e.message).toMatch(/html`<div>\${ \`;/); // Linha apontada no code frame
      expect(e.message).toMatch(/> 5 | html`<div>\${ \`;/); // Prefix do erro na view
      expect(e.message).toMatch(/   \| {14}\^/); // Ponteiro na coluna!
    }
  });

  it("não wrapa await aninhado dentro de parênteses", () => {
    const code = "html`<div>${Promise.resolve(await fetchVal())}</div>`";
    const result = compile(code);
    expect(result.code).toBe(code); // embrulhar geraria await numa arrow síncrona
  });

  it("distingue regex de divisão dentro da expressão", () => {
    const regex = "html`<p>${/a\\/b/.test(x)}</p>`";
    const regexResult = compile(regex);
    expect(regexResult.code).toBe("html`<p>${() => (/a\\/b/.test(x))}</p>`");

    const division = "html`<p>${a / b}</p>`";
    const divisionResult = compile(division);
    expect(divisionResult.code).toBe("html`<p>${() => (a / b)}</p>`");
  });

  it("lida com template literal com ${} escapado dentro da expressão", () => {
    const code = "html`<p>${`a\\${b}c`}</p>`";
    const result = compile(code);
    expect(result.code).toBe("html`<p>${() => (`a\\${b}c`)}</p>`");
  });

  it("lida com comentário contendo backtick dentro da expressão", () => {
    const code = "html`<p>${/* ` */ 1}</p>`";
    const result = compile(code);
    expect(result.code).toBe("html`<p>${() => (/* ` */ 1)}</p>`");
  });

  it("não toca em `html` usado como identificador fora de template", () => {
    const code = "const x = html;\nconst y = someHtml`not a tag`;";
    const result = compile(code);
    expect(result.code).toBe(code);
    expect(result.changed).toBe(false);
  });
});

describe("transformGuiTemplates source maps", () => {
  const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function decodeVlq(str, index) {
    let result = 0;
    let shift = 0;
    let digit;

    do {
      digit = BASE64.indexOf(str[index]);
      index += 1;
      result += (digit & 31) << shift;
      shift += 5;
    } while (digit & 32);

    const negative = result & 1;
    result >>= 1;
    return { value: negative ? -result : result, next: index };
  }

  function decodeMappings(mappings) {
    const lines = mappings.split(";");
    let prevSource = 0;
    let prevLine = 0;
    let prevCol = 0;

    return lines.map((lineStr) => {
      const segments = [];
      let prevGenCol = 0;

      if (!lineStr) {
        return segments;
      }

      for (const segment of lineStr.split(",")) {
        let index = 0;
        const fields = [];

        while (index < segment.length) {
          const decoded = decodeVlq(segment, index);
          fields.push(decoded.value);
          index = decoded.next;
        }

        prevGenCol += fields[0];
        prevSource += fields[1];
        prevLine += fields[2];
        prevCol += fields[3];
        segments.push({ genCol: prevGenCol, source: prevSource, line: prevLine, col: prevCol });
      }

      return segments;
    });
  }

  it("retorna map null quando nada mudou", () => {
    const result = compile("const a = 1;");
    expect(result.changed).toBe(false);
    expect(result.map).toBeNull();
  });

  it("gera mapa v3 com sources e mappings quando transforma", () => {
    const result = compile("html`<span>${count.value}</span>`");
    expect(result.changed).toBe(true);
    expect(result.map).not.toBeNull();
    expect(result.map.version).toBe(3);
    expect(result.map.names).toEqual([]);
    expect(typeof result.map.mappings).toBe("string");
    expect(result.map.mappings.length).toBeGreaterThan(0);
  });

  it("mapeia a expressão transformada de volta para a posição original", () => {
    const source = "const el = html`<span>${count.value}</span>`;";
    const result = compile(source);
    const segments = decodeMappings(result.map.mappings)[0];

    // `count` começa na coluna 24 no original e na 31 no gerado (após `() => (`).
    const countSegment = segments.find((segment) => segment.genCol === 31);
    expect(countSegment).toBeDefined();
    expect(countSegment.line).toBe(0);
    expect(countSegment.col).toBe(24);

    // O `}` de fechamento: coluna 35 no original, 43 no gerado.
    const closeSegment = segments.find((segment) => segment.genCol === 43);
    expect(closeSegment).toBeDefined();
    expect(closeSegment.col).toBe(35);
  });

  it("usa o id como sources quando informado", () => {
    const result = transformGuiTemplates("html`<p>${x}</p>`", { id: "src/app.js" });
    expect(result.map.sources).toEqual(["src/app.js"]);
  });

  it("mapeia corretamente expressões aninhadas", () => {
    const source = "html`<div>${html`<span>${x}</span>`}</div>`";
    const result = compile(source);
    const segments = decodeMappings(result.map.mappings)[0];

    // `x` no original está na coluna 24; no gerado, após os dois wrappers.
    const originalX = source.indexOf("x", source.indexOf("span"));
    const generatedX = result.code.indexOf("x", result.code.indexOf("span"));
    const xSegment = segments.find((segment) => segment.genCol === generatedX);
    expect(xSegment).toBeDefined();
    expect(xSegment.col).toBe(originalX);
  });
});
