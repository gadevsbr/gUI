import {
  createOwner,
  disposeOwner,
  registerErrorBoundary,
  runWithTemplateCapture,
  withOwner,
} from "../reactivity/dependencyGraph.js";
import { signal } from "../reactivity/signal.js";

function resolveBranch(branch, payload) {
  if (typeof branch !== "function") {
    return branch ?? null;
  }

  return runWithTemplateCapture(() => branch(payload));
}

/**
 * Isola falhas de um trecho da UI: se a renderização dos `children` lançar
 * (sincronamente ou dentro de um effect do trecho), o trecho é descartado e
 * o `fallback` é renderizado no lugar. O `fallback` pode ser um valor
 * estático ou uma função que recebe o erro.
 *
 * Uso dentro de templates:
 *
 *   ${ErrorBoundary({
 *     fallback: html`<p>Algo deu errado.</p>`,
 *     children: () => ComponenteArriscado(),
 *   })}
 *
 * Sem boundary, um erro num effect é apenas reportado no console e o lote
 * continua (ver scheduler). Com boundary, o erro aciona o fallback e o
 * trecho falho é descartado.
 */
export function ErrorBoundary({ fallback, children }) {
  const failed = signal(null, { label: "error-boundary" });
  let boundaryOwner = null;

  const record = {
    activate(error) {
      if (failed.peek() !== null) {
        return;
      }

      if (boundaryOwner) {
        disposeOwner(boundaryOwner);
        boundaryOwner = null;
      }

      failed.set(error);
    },
  };

  return () => {
    if (failed.value) {
      return resolveBranch(fallback, failed.value);
    }

    const owner = createOwner("error-boundary");
    boundaryOwner = owner;
    registerErrorBoundary(owner, record);

    try {
      return withOwner(owner, () => resolveBranch(children));
    } catch (error) {
      disposeOwner(owner);
      boundaryOwner = null;
      failed.set(error);
      return resolveBranch(fallback, error);
    }
  };
}
