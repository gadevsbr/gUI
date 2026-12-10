import { effect } from "./effect.js";
import { createStore } from "./store.js";
import { isFunction } from "../utils/is.js";

function isSignal(s) {
  return s && typeof s === "object" && "value" in s && isFunction(s.inspect);
}

export function createResource(source, fetcher, options = {}) {
  let actualFetcher = fetcher;
  let readSource = source;

  if (arguments.length === 1 || (arguments.length === 2 && !isFunction(fetcher))) {
    actualFetcher = source;
    readSource = () => undefined;
    if (arguments.length === 2) {
      options = fetcher;
    }
  }

  const state = createStore({
    value: options?.initialValue,
    loading: false,
    error: undefined,
  });

  let requestId = 0;
  let currentController = null;

  const refetch = async (currentSourceValue) => {
    const id = ++requestId;

    if (currentController) {
      currentController.abort();
    }

    const controller = new AbortController();
    currentController = controller;

    state.loading = true;
    state.error = undefined;

    try {
      const data = await actualFetcher(currentSourceValue, { signal: controller.signal });

      // A resolução chegou depois que outra busca começou (ou foi abortada):
      // o resultado é descartado e o estado pertence à busca mais recente.
      if (id !== requestId || controller.signal.aborted) {
        return data;
      }

      state.value = data;
      return data;
    } catch (err) {
      // Erro de uma busca defasada ou abortada não pode sobrescrever o estado
      // da busca mais recente; ele só é propagado para quem aguardava a promise.
      if (id !== requestId || controller.signal.aborted) {
        throw err;
      }

      state.error = err;
      throw err;
    } finally {
      if (id === requestId && !controller.signal.aborted) {
        state.loading = false;
      }
    }
  };

  let lastSourceValue;

  effect(() => {
    let currentVal;

    if (isFunction(readSource)) {
      currentVal = readSource();
    } else if (isSignal(readSource)) {
      currentVal = readSource.value;
    } else {
      currentVal = readSource;
    }

    lastSourceValue = currentVal;
    refetch(currentVal).catch(() => {});

    return () => {
      if (currentController) {
        currentController.abort();
      }
    };
  }, { label: "resource:fetcher" });

  return {
    get value() { return state.value; },
    get loading() { return state.loading; },
    get error() { return state.error; },
    refetch: () => refetch(lastSourceValue),
  };
}
