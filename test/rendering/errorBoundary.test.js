import { describe, it, expect, vi, afterEach } from "vitest";
import { createApp } from "../../gui/core/createApp.js";
import { html } from "../../gui/rendering/html.js";
import { ErrorBoundary } from "../../gui/rendering/errorBoundary.js";
import { effect } from "../../gui/reactivity/effect.js";
import { signal } from "../../gui/reactivity/signal.js";

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mountApp(render) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const app = createApp(container, render);
  return { container, app };
}

describe("ErrorBoundary()", () => {
  it("renderiza o fallback quando a renderização dos children lança", () => {
    function Boom() {
      throw new Error("render falhou");
    }

    const { container } = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: html`<p>algo deu errado</p>`,
          children: () => Boom(),
        })}
        <span>depois</span>
      </div>`,
    );

    expect(container.textContent).toContain("algo deu errado");
    expect(container.textContent).toContain("depois");
    expect(container.textContent).not.toContain("render falhou");
  });

  it("o fallback pode ser uma função que recebe o erro", () => {
    function Boom() {
      throw new Error("detalhe do erro");
    }

    const { container } = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: (error) => html`<p>erro: ${error.message}</p>`,
          children: () => Boom(),
        })}
      </div>`,
    );

    expect(container.textContent).toContain("erro: detalhe do erro");
  });

  it("aciona o fallback quando um effect dentro do boundary lança", async () => {
    const boom = signal(false);

    function Child() {
      effect(() => {
        if (boom.value) {
          throw new Error("efeito falhou");
        }
      });

      return html`<p>filho ok</p>`;
    }

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: html`<p>caiu o trecho</p>`,
          children: () => Child(),
        })}
      </div>`,
    );

    expect(container.textContent).toContain("filho ok");

    boom.value = true;
    await tick();
    await tick();

    expect(container.textContent).toContain("caiu o trecho");
    expect(container.textContent).not.toContain("filho ok");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("erro fora do boundary não aciona o fallback", async () => {
    const boom = signal(false);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { container } = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: html`<p>caiu o trecho</p>`,
          children: () => html`<p>dentro ok</p>`,
        })}
        <p>
          ${() => {
            if (boom.value) {
              throw new Error("fora do boundary");
            }

            return "fora ok";
          }}
        </p>
      </div>`,
    );

    expect(container.textContent).toContain("dentro ok");

    boom.value = true;
    await tick();
    await tick();

    expect(container.textContent).toContain("dentro ok");
    expect(container.textContent).not.toContain("caiu o trecho");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("o trecho falho é descartado: o effect não volta a executar", async () => {
    const boom = signal(false);
    const runs = [];

    function Child() {
      effect(() => {
        runs.push(boom.value);
        if (boom.value) {
          throw new Error("efeito falhou");
        }
      });

      return html`<p>filho</p>`;
    }

    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: html`<p>fallback</p>`,
          children: () => Child(),
        })}
      </div>`,
    );

    boom.value = true;
    await tick();
    await tick();
    expect(container.textContent).toContain("fallback");
    expect(runs).toEqual([false, true]);

    // O effect descartado não reage mais ao signal.
    boom.value = false;
    await tick();
    await tick();
    expect(runs).toEqual([false, true]);
  });

  it("remontagem funciona: um novo boundary renderiza os children de novo", () => {
    function Boom() {
      throw new Error("sempre falha");
    }

    const first = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: html`<p>fallback</p>`,
          children: () => Boom(),
        })}
      </div>`,
    );
    expect(first.container.textContent).toContain("fallback");
    first.app.unmount();

    const second = mountApp(() =>
      html`<div>
        ${ErrorBoundary({
          fallback: html`<p>fallback</p>`,
          children: () => html`<p>ok de novo</p>`,
        })}
      </div>`,
    );
    expect(second.container.textContent).toContain("ok de novo");
  });
});
