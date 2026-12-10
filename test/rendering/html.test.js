import { describe, it, expect, vi } from "vitest";
import { html, toTemplateNodes } from "../../gui/rendering/html.js";
import { createApp } from "../../gui/core/createApp.js";
import { signal } from "../../gui/reactivity/signal.js";
import { disposeTemplateResult } from "../../gui/rendering/templateResult.js";

describe("html() template engine", () => {
  it("renderiza template estático", () => {
    const view = html`<div>hello</div>`;
    const nodes = toTemplateNodes(view);

    expect(nodes).toHaveLength(1);
    expect(nodes[0].tagName).toBe("DIV");
    expect(nodes[0].textContent).toBe("hello");
  });

  it("renderiza interpolação textual estática", () => {
    const text = "world";
    const view = html`<span>hello ${text}</span>`;
    const nodes = toTemplateNodes(view);

    expect(nodes[0].textContent).toBe("hello world");
  });

  it("renderiza atributo estático", () => {
    const view = html`<div id=${"meu-id"}></div>`;
    const nodes = toTemplateNodes(view);
    const div = nodes[0];

    expect(div.getAttribute("id")).toBe("meu-id");
  });

  it("renderiza boolean attributes estáticos", () => {
    const view1 = html`<button disabled=${true}></button>`;
    const view2 = html`<button disabled=${false}></button>`;

    expect(toTemplateNodes(view1)[0].disabled).toBe(true);
    expect(toTemplateNodes(view2)[0].disabled).toBe(false);
  });

  it("associa eventos nativamente com on:", () => {
    const spy = vi.fn();
    const view = html`<button on:click=${spy}>Click</button>`;
    const button = toTemplateNodes(view)[0];

    button.dispatchEvent(new Event("click"));
    expect(spy).toHaveBeenCalledTimes(1);
    
    // Testa limpeza
    disposeTemplateResult(view);
    button.dispatchEvent(new Event("click"));
    expect(spy).toHaveBeenCalledTimes(1); // não deve ter sido chamado de novo
  });

  it("renderiza template aninhado", () => {
    const child = html`<strong>inner</strong>`;
    const parent = html`<div>${child}</div>`;
    
    const div = toTemplateNodes(parent)[0];
    const innerNode = div.childNodes[0]; // element is first, comment anchor is second
    
    expect(innerNode.tagName).toBe("STRONG");
    expect(innerNode.textContent).toBe("inner");
  });

  it("renderiza array aninhado de templates e strings", () => {
    const list = ["a", html`<b>b</b>`];
    const view = html`<ul>${list}</ul>`;
    
    const ul = toTemplateNodes(view)[0];
    
    // anchor comment, text("a"), element B, anchor comment
    expect(ul.textContent).toBe("ab");
    expect(ul.querySelector("b")).toBeDefined();
  });

  it("reatividade: atualiza texto via closure binding", async () => {
    const s = signal("antes");
    // html() cria o owner, passa as depedências para bindings.js que as encapsula em functions
    const view = html`<p>${() => s.value}</p>`;
    const p = toTemplateNodes(view)[0];

    expect(p.textContent).toBe("antes");

    s.value = "depois";
    await Promise.resolve();

    expect(p.textContent).toBe("depois");
  });

  it("reatividade: atualiza atributo via closure binding", async () => {
    const s = signal("foo");
    const view = html`<div class=${() => s.value}></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.className).toBe("foo");

    s.value = "bar";
    await Promise.resolve();

    expect(div.className).toBe("bar");
  });
  
  it("reatividade: limpa os effects do template on dispose", async () => {
    const s = signal("foo");
    const view = html`<p>${() => s.value}</p>`;
    const p = toTemplateNodes(view)[0];

    disposeTemplateResult(view);
    
    // Modifica dps do dispose
    s.value = "bar";
    await Promise.resolve();

    expect(p.textContent).toBe("foo"); // não atualizou
  });

});

describe("html() interpolação parcial em atributo", () => {
  it("renderiza class com prefixo estático e valor reativo", async () => {
    const active = signal(false);
    const view = html`<div class="btn ${() => (active.value ? "on" : "off")}"></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.className).toBe("btn off");

    active.value = true;
    await Promise.resolve();

    expect(div.className).toBe("btn on");
  });

  it("preserva prefixo e sufixo estáticos ao atualizar", async () => {
    const size = signal("sm");
    const view = html`<div class="btn ${() => size.value} rounded"></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.className).toBe("btn sm rounded");

    size.value = "lg";
    await Promise.resolve();

    expect(div.className).toBe("btn lg rounded");
  });

  it("interpolação parcial com valor estático resolve uma vez", () => {
    const view = html`<div class="btn ${"primary"}"></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.className).toBe("btn primary");
    expect(div.getAttribute("class")).not.toContain("__gui_attr_");
  });

  it("interpolação parcial com signal direto (token reativo)", async () => {
    // O token reativo só é criado dentro de captura de template (createApp,
    // list, Show...); fora dela, `theme.value` seria lido como string comum.
    const container = document.createElement("div");
    document.body.appendChild(container);
    const theme = signal("dark");
    const app = createApp(container, () => html`<div class="theme-${theme.value}"></div>`);
    const div = container.querySelector("div");

    expect(div.className).toBe("theme-dark");

    theme.value = "light";
    await Promise.resolve();

    expect(div.className).toBe("theme-light");
    app.unmount();
  });

  it("não vaza o marcador quando o valor parcial é null", async () => {
    const label = signal(null);
    const view = html`<div data-label="prefix-${() => label.value}"></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.getAttribute("data-label")).toBe("prefix-");
    expect(div.getAttribute("data-label")).not.toContain("__gui_attr_");

    label.value = "x";
    await Promise.resolve();

    expect(div.getAttribute("data-label")).toBe("prefix-x");
  });

  it("segunda interpolação no mesmo atributo é estática e avisa", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = signal("a");
    const second = signal("b");
    const view = html`<div class="${() => first.value} ${() => second.value}"></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.className).toBe("a b");
    expect(div.getAttribute("class")).not.toContain("__gui_attr_");
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Attribute "class" has more than one interpolation'),
    );

    warnSpy.mockRestore();
  });

  it("segunda interpolação estática não acompanha mudanças do signal", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = signal("a");
    const second = signal("b");
    const view = html`<div class="${() => first.value} ${() => second.value}"></div>`;
    const div = toTemplateNodes(view)[0];

    second.value = "B2";
    await Promise.resolve();
    expect(div.className).toBe("a b");

    first.value = "A2";
    await Promise.resolve();
    expect(div.className).toBe("A2 b");

    warnSpy.mockRestore();
  });

  it("atributo com > no valor antes da interpolação parcial", async () => {
    const mode = signal("x");
    const view = html`<div title="a>b" class="btn ${() => mode.value}"></div>`;
    const div = toTemplateNodes(view)[0];

    expect(div.getAttribute("title")).toBe("a>b");
    expect(div.className).toBe("btn x");

    mode.value = "y";
    await Promise.resolve();

    expect(div.className).toBe("btn y");
  });

  it("avisa quando a interpolação cai num contexto sem suporte", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const value = "some";
    const view = html`<div><!-- ${value} --></div>`;
    const div = toTemplateNodes(view)[0];

    // O valor some dentro do comentário (o parser não cria o nó da part) e
    // o aviso explícito substitui a falha silenciosa anterior.
    expect(div.textContent).not.toContain("some");
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("was not found in the rendered template"),
    );

    warnSpy.mockRestore();
  });
});
