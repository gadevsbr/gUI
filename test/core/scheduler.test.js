import { describe, it, expect, vi, afterEach } from "vitest";
import { signal } from "../../gui/reactivity/signal.js";
import { effect } from "../../gui/reactivity/effect.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("flushJobs com exceção num effect", () => {
  it("a exceção de um effect não cancela os outros effects do lote", async () => {
    const s = signal(0);
    const calls = [];

    effect(() => {
      const value = s.value;
      calls.push(`primeiro:${value}`);
      if (value > 0) {
        throw new Error("falha no primeiro effect");
      }
    });

    effect(() => {
      calls.push(`segundo:${s.value}`);
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    s.value = 1;
    await Promise.resolve();
    await Promise.resolve();

    expect(calls).toContain("segundo:1");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("o effect que falhou volta a executar na próxima atualização", async () => {
    const s = signal(0);
    const calls = [];

    effect(() => {
      const value = s.value;
      calls.push(value);
      if (value === 1) {
        throw new Error("falha transitória");
      }
    });

    vi.spyOn(console, "error").mockImplementation(() => {});

    s.value = 1;
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([0, 1]);

    s.value = 2;
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([0, 1, 2]);
  });

  it("o erro é reportado no console com identificação do subscriber", async () => {
    const s = signal(0);

    effect(
      () => {
        if (s.value > 0) {
          throw new Error("boom");
        }
      },
      { label: "effect-que-falha" },
    );

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    s.value = 1;
    await Promise.resolve();
    await Promise.resolve();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0][0]).toContain("effect-que-falha");
    expect(errorSpy.mock.calls[0][1]).toBeInstanceOf(Error);
  });

  it("vários effects com erro no mesmo lote: todos reportados, nenhum perdido", async () => {
    const s = signal(0);
    const survivors = [];

    effect(() => {
      if (s.value > 0) throw new Error("erro A");
    });
    effect(() => {
      if (s.value > 0) throw new Error("erro B");
    });
    effect(() => {
      survivors.push(s.value);
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    s.value = 1;
    await Promise.resolve();
    await Promise.resolve();

    expect(survivors).toEqual([0, 1]);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });
});
