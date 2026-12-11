# Profile dos cenários keyedReorder e scopedDisposal

Como rodar o profiling (ferramenta em `benchmark/profile.mjs`):

```bash
# Medições com timers separados (trabalho real vs. metodologia)
SCENARIO=reorder node benchmark/profile.mjs
SCENARIO=disposal node benchmark/profile.mjs

# CPU profile do Node (gera .cpuprofile em /tmp/gui-profiles)
SCENARIO=reorder node --cpu-prof --cpu-prof-dir=/tmp/gui-profiles benchmark/profile.mjs
SCENARIO=disposal node --cpu-prof --cpu-prof-dir=/tmp/gui-profiles benchmark/profile.mjs
# Analisar: node /tmp/analyze-cpuprofile.mjs /tmp/gui-profiles/*.cpuprofile
```

Ambiente: Node v24 + happy-dom, mesma VM do comparativo. Números abaixo
são de 2026-12-10, branch `perf/profile-reorder-disposal` (sobre o PR #2).

## Achado 1 — o keyedReorder não mede reordenação

O cenário inverte um array de 240 linhas e mostra só as 10 primeiras
(`rows.value.slice(0, 10)`). Cada reverso troca a janela visível inteira:
10 registros são descartados e 10 novos são criados. O custo medido é
**criação/destruição de registros**, não reordenação — confirmado pelo
profile (`createRecord` = 33,4% do tempo acumulado, `syncRecordOrder` =
8,1%). Por isso foi criado o cenário `keyedReorderPure` no comparativo
(inverte só a janela visível, mesmas 10 chaves): lá o gUI mede 0,57–1,22 ms,
na mesma faixa de Solid (0,48–0,54 ms) e React (0,47–0,85 ms) — a
maquinaria de reorder em si nunca foi lenta.

## Achado 2 — GC domina o reorder (23–30% do tempo próprio)

CPU profile do reorder (1500 iterações, código aquecido):

| Função | % acumulado | % próprio |
|---|---|---|
| garbage collector | — | 23,2% (antes) → 29,8% (depois do locator) |
| `flushJobs` | 49,1% → 47,4% | — |
| `reconcileRecords` | 48,6% → 46,9% | 0,8–1,0% |
| `createRecord` | 33,4% → 28,7% | — |
| `html` (template) | 31,2% → 25,7% | 0,6–0,8% |
| `syncRecordOrder` | 8,1% → 10,1% | — |
| `setupBindings` | 8,8% → 8,5% | 1,0–1,2% |
| `locateTemplateParts` | 6,4% → fora do top 25 | 3,1% (disposal) → fora do top 25 |

Cada iteração cria e destrói 20 registros (10 por atualização × 2
atualizações); cada registro carrega uma subárvore DOM (~10 nós), um owner,
2 signals e 3 efeitos com Sets/Maps/strings. O GC é consequência desse
churn — e é por isso que micro-otimizações no caminho quente não movem o
número: não há uma função quente isolada, há volume de alocação.

## Achado 3 — o disposal é dominado pela remontagem, não pelo descarte

CPU profile do disposal (300 rodadas × 80 ciclos):

| Função | % acumulado |
|---|---|
| `flushJobs` / `executeSubscriber` | 54,5% / 52,1% |
| efeito de branch (`bindings.js:126`) | 49,8% |
| `Detail` → `html` | 29,4% / 27,0% |
| `updateNodePart` / `writeNodePart` | 14,3% / 13,9% |
| `insertNodesBefore` | 8,3% |
| `locateTemplateParts` | 5,6% |
| `clearPart` / `removeNodes` | 4,9% / 4,4% |
| `disposeOwner` | 1,0% próprio |

Cada ciclo remonta `Detail()` do zero (template + efeito) e desmonta. O
descarte em si (`disposeOwner`, `removeNodes`) é ~5–10% do total; o grosso
é instanciar o template de novo. O template do `Detail` não tem nenhuma
interpolação — e mesmo assim `locateTemplateParts` percorria o fragmento
duas vezes por montagem. O early return para templates sem parts resolve
isso.

## Achado 4 — a metodologia do comparativo custa pouco; o código frio custa muito

Separação medida no profiling (reorder, por iteração):

| Parte | Mediana |
|---|---|
| escrita síncrona (signal + invalidação) | 0,008 ms |
| espera do flush (trabalho reativo + DOM) | 0,88–0,94 ms |
| checagem de DOM (querySelector + textContent) | 0,07–0,08 ms |
| trabalho só de array (spread+reverse+map) | 0,009–0,015 ms |
| `await Promise.resolve()` | ~115–350 ns por await |
| variante `waitFor` (metodologia exata do comparativo) | 0,97–1,02 ms |
| variante `waitFor` + MutationObserver | 0,95–1,07 ms |
| variante fresh-app por iteração | 1,10–1,19 ms |

Nem `waitFor`, nem `flushTicks(10)`, nem o MutationObserver, nem montar um
app novo explicam a diferença entre o loop aquecido (~1,0 ms/iteração) e o
comparativo (~2,3–2,9 ms/rodada): em processo novo, com exatamente a
metodologia do comparativo (2 aquecimentos + 7 rodadas), a mediana é
2,43 ms. O comparativo mede código majoritariamente **frio** (poucas
invocações para o JIT otimizar) — e código frio penaliza quem executa mais
maquinário por operação, que é o caso do gUI. As contagens de escritas são
determinísticas; os tempos variam 2–3× entre execuções na VM compartilhada.

Disposal, por rodada de 80 ciclos: escrita síncrona 0,06 ms; flush
1,52–1,73 ms; `flushTicks(10)` não adiciona nada vs. awaits mínimos;
MutationObserver adiciona ~0,3–0,5 ms; fresh-app por rodada 3,1–4,1 ms
(vs. 1,5–1,8 ms reutilizando o app).

## O que foi implementado com base no profile

**Localização de parts por caminho pré-computado**
(`gui/rendering/templateCompiler.js`): `compileTemplate` calcula uma vez
o caminho de índices de filhos até cada part; `locateTemplateParts`
segue os caminhos (O(profundidade) por part) em vez de duas passagens de
TreeWalker + 3 Maps + `Array.from(attributes)` por instanciação. Retorno
imediato `[]` quando o template não tem parts. Fallback por walkers quando
alguma definição não traz caminho ou a verificação falha — comportamento
idêntico, coberto por testes (caminho, fallback sem caminho, caminho
adulterado, parcial com prefixo/sufixo).

Efeito medido (loop aquecido, mediano):

| Medida | Antes | Depois |
|---|---|---|
| reorder, total por iteração | 0,96–1,02 ms | 0,97 ms |
| reorder, variante waitFor | 0,97–1,02 ms | 0,83–0,99 ms |
| disposal, total por rodada (80 ciclos) | 1,74–1,79 ms | 1,50–1,58 ms |
| disposal, fresh-app por rodada | 4,00–4,12 ms | 3,11–3,21 ms |
| `locateTemplateParts` no CPU profile | 6,4% acumulado | fora do top 25 |

Leitura honesta: o hotspot sumiu do profile e o disposal em regime
estacionário melhorou ~10% (fresh-app ~20%), mas o reorder não se moveu
— o cenário é dominado pelo GC do churn de registros (29,8% do tempo
próprio), não pela localização de parts. No comparativo
(`npm run benchmark:compare`, 4 execuções), os números do gUI ficaram
dentro da variância (reorder 2,73 ms de mediana vs. 2,76 ms antes;
disposal 7,83 ms vs. 5,42 ms antes — o disposal é o cenário mais ruidoso,
com rodadas de 4,5 a 10,2 ms na mesma metodologia).

## Descartado com base no profile (não implementado)

- **IDs internos numéricos** (`createNodeId`): não aparece nos hotspots
  e mudaria o formato de `inspect()` (string → número). Ganho estimado
  ~1%, sem sustentação no profile.
- **Índice da lista sem signal próprio**: quebraria a API pública da
  `list` (o render recebe `indexSignal`). É decisão de design, não
  otimização — registrada aqui para discussão futura.
- **Reutilizar Map/Set em `reconcileRecords`**: 4 coleções pequenas por
  rodada (~0,2% do tempo); o profile não as isola e a semântica de cópia
  do `staleRecords` é frágil. Não vale o risco.
- **Reutilizar o branch owner entre execuções** (`setupNodeBinding`):
  `disposeOwner` é 1,0% do tempo próprio; um primitivo novo (`clearOwner`)
  economizaria ~1–2% com risco semântico. Não vale.
- **Efeito de texto especializado (single-source)**: o custo por efeito
  está espalhado (sem smoking gun isolado) e bifurcaria a maquinaria
  central. Futuro, se o profile apontar.
- **Compilador otimizador (P2)** e **SSR/hidratação**: fora de escopo,
  como antes.

## Ciclo de vida dos registros (branch `perf/record-lifecycle`, 2026-12-10)

`profile.mjs` ganhou os cenários `SCENARIO=addremove` e `SCENARIO=filter`
(loops aquecidos, 1500 iterações, mesmo padrão dos cenários existentes).
Baselines do loop aquecido (mediana, sobre `bench/cenarios-realistas`):

| Cenário | ms/ciclo ou ms/iteração |
|---|---|
| add/remove one | 0,337 ms/ciclo |
| filter toggle | 0,748 ms/ciclo |
| keyed reorder | 0,881 ms/iteração |

### Achado 5 — o filter é dominado por GC; add/remove e reorder, por churn

CPU profile do loop aquecido (baseline):

| Cenário | GC (% próprio) | leitura |
|---|---|---|
| filter | 21,5% | `createRecord` ~30% do tempo acumulado; o cenário cria/destrói registros a cada toggle |
| add/remove | 8,0% | GC moderado; o custo está espalhado |
| reorder | ~29,8% | já conhecido (Achado 2); churn de 20 registros/iteração |

O profile sustentou atacar **alocação por registro** (closures e
objetos por signal/effect/binding), não o caminho de reconciliação:
`reconcileRecords` é 0,7–1,2% próprio e `disposeOwner` ~1% próprio —
o descarte em si é barato e foi revisado sem mudança (ver README).

### O que foi implementado (M1–M5, medido isoladamente)

| Mudança | add/remove | filter | reorder |
|---|---|---|---|
| baseline | 0,337 | 0,748 | 0,881 |
| M1 — signal/computed com métodos compartilhados | 0,313 | 0,706 | 0,848 |
| M2 — dispose registrado direto no owner | ~0,31 | 0,695 | ~0,90 (ruído) |
| M3 — scheduler guarda o nó, não a closure `job` | **0,276** | **0,648** | **0,715** |
| M4+M5 — dispose de template sem closure por instanciação | 0,282 | 0,641 | 0,710 |

GC após M1–M5 (% próprio, loop aquecido): filter 21,5% → ~6–7%
(4 execuções: 6,2 / 5,6 / 5,5 / 7,0); reorder ~30% (sem mudança —
continua dominado pelo churn); add/remove ~8–11% (sem mudança).
Detalhes por mudança e arquivos em `README.md` (seção "Ciclo de vida
dos registros").

### Descartado nesta branch (com medida)

- **M6 — owner do registro como owner do template** (ambient
  `withTemplateOwner`): loop aquecido sem movimento (0,276 → 0,28 /
  0,648 → 0,65 / 0,715 → 0,696) com GC% já baixo — mecanismo ambiente
  novo no core sem ganho. Revertido.
- **M7 — `insertNodesBefore` com DocumentFragment**: piorou no loop
  aquecido (+22% add/remove, +34% filter, +35% reorder) no happy-dom.
  Revertido; em navegador real pode diferir — não afirmar sem medir lá.
- **Owner de branch por execução de binding**: 1 owner + closure por
  flush de texto economizados, mas o mecanismo lazy exigiria mudar o
  core para um ganho pequeno. Não implementado.
- **Reutilizar Map/Set em `reconcileRecords`**: re-confirmado o
  descarte do PR #3 — `reconcileRecords` é 0,7–1,2% próprio.

## Próximos passos sugeridos (não feitos aqui)

- Reduzir alocações por registro é o único caminho para o cenário de
  reorder como desenhado — as opções são invasivas (nós-âncora de texto
  sem comentário, como o Solid faz; efeitos mais leves) e merecem
  decisão de design antes de implementação.
- Aumentar o aquecimento do comparativo (WARMUP 2 → 10+) para medir
  código mais próximo do estado otimizado e reduzir a variância; ou
  rodar o comparativo no `benchmark/browser-harness` (Chromium real,
  com layout/paint) para afirmar qualquer vitória com autoridade.
