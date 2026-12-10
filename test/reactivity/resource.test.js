import { describe, test, expect, vi } from "vitest";
import { createResource } from "../../gui/reactivity/resource.js";
import { signal } from "../../gui/reactivity/signal.js";
import { effect } from "../../gui/reactivity/effect.js";

describe("createResource()", () => {
  test("fetches data and updates reactive state", async () => {
    const fetcher = vi.fn().mockResolvedValue("data");
    const res = createResource(fetcher);

    // Initial state
    expect(res.loading).toBe(true);
    expect(res.value).toBeUndefined();
    expect(res.error).toBeUndefined();

    // Wait for promise resolution
    await new Promise(r => setTimeout(r, 10));

    expect(fetcher).toHaveBeenCalled();
    expect(res.loading).toBe(false);
    expect(res.value).toBe("data");
  });

  test("reacts to source signal changes", async () => {
    const fetcher = vi.fn().mockImplementation(async (id) => `data:${id}`);
    const idList = signal(1);
    const res = createResource(idList, fetcher);

    // Give it a tick to resolve the first fetch
    await new Promise(r => setTimeout(r, 10));
    
    expect(fetcher.mock.calls[0][0]).toBe(1);
    expect(res.value).toBe("data:1");

    // Change source
    idList.value = 2;
    
    // Check loading after microtask (when effect runs)
    await Promise.resolve();
    expect(res.loading).toBe(true);
    
    await new Promise(r => setTimeout(r, 10));
    
    expect(fetcher.mock.calls[1][0]).toBe(2);
    expect(res.value).toBe("data:2");
    expect(res.loading).toBe(false);
  });

  test("manual refetch re-runs fetcher", async () => {
    let callCount = 0;
    const fetcher = vi.fn().mockImplementation(async () => {
      callCount++;
      return `run:${callCount}`;
    });

    const res = createResource(fetcher);

    await new Promise(r => setTimeout(r, 10));
    expect(res.value).toBe("run:1");

    res.refetch();
    
    expect(res.loading).toBe(true);
    await new Promise(r => setTimeout(r, 10));
    expect(res.value).toBe("run:2");
  });

  test("handles errors gracefully", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("failed"));
    const res = createResource(fetcher);

    await new Promise(r => setTimeout(r, 10));
    
    expect(res.loading).toBe(false);
    expect(res.value).toBeUndefined();
    expect(res.error).toBeInstanceOf(Error);
    expect(res.error.message).toBe("failed");
  });

  test("ignora a resolução de um fetch antigo quando um novo começa", async () => {
    const pending = [];
    const fetcher = vi.fn().mockImplementation(() => {
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      pending.push({ promise, resolve });
      return promise;
    });

    const res = createResource(fetcher);
    expect(pending).toHaveLength(1);

    const second = res.refetch();
    expect(pending).toHaveLength(2);
    expect(res.loading).toBe(true);

    pending[1].resolve("novo");
    await second;
    expect(res.value).toBe("novo");
    expect(res.loading).toBe(false);

    // A resolução defasada do primeiro fetch não pode sobrescrever o estado.
    pending[0].resolve("antigo");
    await pending[0].promise;
    await new Promise(r => setTimeout(r, 0));
    expect(res.value).toBe("novo");
    expect(res.loading).toBe(false);
    expect(res.error).toBeUndefined();
  });

  test("troca de fonte com fetch pendente ignora a resolução defasada", async () => {
    const pending = [];
    const fetcher = vi.fn().mockImplementation((id) => {
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      pending.push({ promise, resolve, id });
      return promise;
    });

    const idList = signal(1);
    const res = createResource(idList, fetcher);
    expect(pending).toHaveLength(1);

    idList.value = 2;
    await Promise.resolve();
    expect(pending).toHaveLength(2);
    expect(res.loading).toBe(true);

    pending[1].resolve("data:2");
    await pending[1].promise;
    await new Promise(r => setTimeout(r, 0));
    expect(res.value).toBe("data:2");
    expect(res.loading).toBe(false);

    pending[0].resolve("data:1");
    await pending[0].promise;
    await new Promise(r => setTimeout(r, 0));
    expect(res.value).toBe("data:2");
    expect(res.loading).toBe(false);
  });

  test("refetch manual com fetch pendente: só o último vale", async () => {
    const pending = [];
    const fetcher = vi.fn().mockImplementation(() => {
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      pending.push({ promise, resolve });
      return promise;
    });

    const res = createResource(fetcher);
    const first = res.refetch();
    const second = res.refetch();
    expect(pending).toHaveLength(3);

    pending[2].resolve("terceiro");
    await second;
    expect(res.value).toBe("terceiro");

    pending[1].resolve("segundo");
    await pending[1].promise;
    await new Promise(r => setTimeout(r, 0));
    expect(res.value).toBe("terceiro");

    pending[0].resolve("primeiro");
    await pending[0].promise;
    await new Promise(r => setTimeout(r, 0));
    expect(res.value).toBe("terceiro");
    expect(res.loading).toBe(false);
  });

  test("erro do fetch antigo não sobrescreve o valor do novo", async () => {
    const pending = [];
    const fetcher = vi.fn().mockImplementation(() => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      pending.push({ promise, resolve, reject });
      return promise;
    });

    const res = createResource(fetcher);
    const second = res.refetch();
    expect(pending).toHaveLength(2);

    pending[1].resolve("novo");
    await second;
    expect(res.value).toBe("novo");
    expect(res.error).toBeUndefined();

    pending[0].reject(new Error("antigo falhou"));
    await pending[0].promise.catch(() => {});
    await new Promise(r => setTimeout(r, 0));
    expect(res.value).toBe("novo");
    expect(res.error).toBeUndefined();
    expect(res.loading).toBe(false);
  });

  test("aborta o sinal do fetch antigo quando um novo começa", async () => {
    const signals = [];
    const pending = [];
    const fetcher = vi.fn().mockImplementation((value, { signal } = {}) => {
      signals.push(signal);
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      pending.push({ promise, resolve });
      return promise;
    });

    const res = createResource(fetcher);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    const second = res.refetch();
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    pending[1].resolve("ok");
    await second;
    expect(res.value).toBe("ok");
    expect(res.loading).toBe(false);
  });
});
