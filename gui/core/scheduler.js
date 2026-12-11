import { createQueue } from "../utils/queue.js";
import {
  flushSubscriber,
  notifySubscriberError,
} from "../reactivity/dependencyGraph.js";

const queue = createQueue();
let scheduled = false;
let flushing = false;
let batchDepth = 0;

// A fila guarda nós subscriber (não closures): cada nó é agendado no
// máximo uma vez por flush (o Set da fila dedupa por identidade, como
// antes com `node.job`). O scheduler executa o nó com flushSubscriber.
// O import circular com dependencyGraph (que importa scheduleJob daqui) já
// existia via notifySubscriberError e só é usado em tempo de execução.
export function scheduleJob(node) {
  if (!queue.add(node)) {
    return;
  }

  if (!scheduled && batchDepth === 0) {
    scheduled = true;
    queueMicrotask(flushJobs);
  }
}

export function batch(fn) {
  batchDepth += 1;
  try {
    return fn();
  } finally {
    batchDepth -= 1;
    if (batchDepth === 0 && queue.size > 0 && !scheduled && !flushing) {
      flushJobs();
    }
  }
}

export function flushJobs() {
  if (flushing) {
    return;
  }

  scheduled = false;
  flushing = true;

  try {
    while (queue.size > 0) {
      const batch = queue.drain();

      for (const node of batch) {
        try {
          flushSubscriber(node);
        } catch (error) {
          // Uma exceção num subscriber não pode cancelar o restante do lote:
          // o erro é reportado e o flush continua com os próximos jobs.
          console.error(
            `[gUI] Erro no subscriber "${node?.label ?? node?.id ?? "unknown"}":`,
            error,
          );
          notifySubscriberError(node ?? null, error);
        }
      }
    }
  } finally {
    flushing = false;

    if (queue.size > 0 && !scheduled) {
      scheduled = true;
      queueMicrotask(flushJobs);
    }
  }
}
