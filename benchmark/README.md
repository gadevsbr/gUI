# Benchmark comparativo

7 cenários implementados para **gUI, SolidJS, React 18 e Vue 3**, rodando de
verdade em Node + happy-dom: os 4 do `benchmark/browser-harness` (que mede
só o gUI no navegador) + 3 cenários realistas, adicionados na branch
`bench/cenarios-realistas` para medir padrões de trabalho comuns em apps
reais em vez de churn total.

## Como rodar

```bash
npm run benchmark:compare
# = NODE_ENV=production node --expose-gc --conditions=browser benchmark/compare.mjs
```

`--conditions=browser` é necessário para o `solid-js/web` resolver o build de
cliente; `NODE_ENV=production` faz o React carregar o build de produção.
`--expose-gc` habilita `global.gc()` para a métrica de memória (ver abaixo).
Os frameworks comparados são devDependencies do benchmark (não vão para o
pacote publicado).

Métricas por cenário e framework em `results.json`: `ms` (mediana das 7
rodadas), `p95` (percentil 95 das 7 rodadas — com n=7 é praticamente o
máximo, então leia como "pior rodada típica", não como cauda estatística),
`times` (as 7 rodadas), `memoryMB` (mediana do heapUsed após `global.gc()`
entre as rodadas — pegada retida em regime estacionário, não pico) e
`writes` (texto/atributo/estrutura, mediana). **GC não é reportado por
rodada**: atribuir entradas `gc` do PerformanceObserver à janela curta da
rodada dá ~0, e o total do cenário dá ~10–14 ms por rodada em TODOS os
frameworks e cenários (o custo fixo do `gc()` forçado afoga o sinal).
GC é medido onde é confiável: no CPU profile do loop aquecido
(`profile.mjs` + `--cpu-prof`, % próprio do garbage collector) — ver
`profile.md`. O `heapMB` cresce ao longo do processo (de ~22 MB no
primeiro cenário a ~45–100 MB no último), então ele só é comparável
antes/depois para o MESMO framework+cenário (mesma posição na ordem de
execução), não entre frameworks.

## Cenários (idênticos nos 4 frameworks)

1. **Batched text burst** — 5000 escritas síncronas num único contador,
   descarregadas num único flush. (Solid usa `batch()` — o equivalente
   idiomático; sem ele, o Solid descarrega o effect a cada escrita.
   React usa `flushSync` com o loop dentro, pelo mesmo motivo.)
2. **Keyed reorder** — lista com chave de 240 linhas (só as 10 primeiras
   renderizadas): inverte a ordem e depois atualiza 1 linha (label + value).
   Atenção: como a janela visível é só um slice, cada reverso troca as 10
   linhas da janela — o cenário mede **criação/destruição de registros**,
   não reordenação (ver `profile.md`).
3. **Keyed reorder, visible window only** — igual ao anterior, mas inverte
   só a janela visível (as mesmas 10 chaves): mede a reordenação em si,
   com reutilização dos registros.
4. **Scoped disposal** — subárvore condicional ligada/desligada 80 vezes;
   um effect com cleanup conta escopos ativos e descartados (devem terminar
   em 1 ativo / 80 descartados).

### Cenários realistas (branch `bench/cenarios-realistas`)

Mesmos dados base (240 linhas, janela visível de 10) e mesma metodologia.
A motivação: os cenários 2 e 4 medem churn total e remontagem, não o
trabalho típico de um app — atualizar dado existente, adicionar/remover
um item, filtrar uma lista.

5. **Update in place** — lista estável de 10 linhas; atualiza label +
   value de 4 linhas existentes (2 por passada), sem criar nem destruir
   nenhum registro. Mede o custo de atualizar o que já está montado — o
   padrão mais comum em apps reais (preço que muda, status que vira).
6. **Add/remove one** — insere 1 linha no meio da janela visível
   (posição 6) e depois a remove. Uma única criação e uma única
   destruição por rodada: o padrão real de "chegou um item novo / saiu
   um item", em vez do churn de 10 registros do `keyedReorder`.
7. **Filter toggle** — alterna um filtro (todas as linhas ↔ só valores
   pares) que troca metade da janela visível: 5 registros ficam, 5 saem
   e 5 entram por toggle, sem recriar a lista do zero.

O profile dos cenários 2 e 3 (funções quentes, metodologia e o que foi
otimizado com base nele) está documentado em
[`profile.md`](./profile.md); o harness está em
[`profile.mjs`](./profile.mjs).

Métrica de escritas: `MutationObserver`, igual para os 4 frameworks
(`characterData` = texto, `attributes` = atributo, `childList` = estrutura;
um nó movido dentro do mesmo pai conta como 1 remoção + 1 inserção).
Metodologia: 2 aquecimentos + 7 rodadas por cenário por framework; o valor
reportado é a **mediana** das 7 rodadas (o `p95` das 7 também está em
`results.json`). Cada rodada monta um container novo
(o custo de montagem não entra na medida). Os cenários de lista verificam
a coluna de índice (`assertRowIndex`, em `compare.mjs`): a posição+1
exibida tem que acompanhar a posição real da linha — ver a auditoria de
equivalência abaixo.

## Ambiente

- Node v24.22.1 + happy-dom (versão em `results.json`)
- **O que é medido aqui é custo de JS + mutações DOM — NÃO há layout, paint
  ou compositing.** Os números não são comparáveis com o
  `benchmark/browser-harness` (navegador real) nem com produção.
- Os tempos são da ordem de milissegundos em VM compartilhada: variam 2–3×
  entre execuções. As contagens de escritas são determinísticas e estáveis.

## Resultados (medianas de 4 execuções, 2026-12-10, branch `perf/profile-reorder-disposal`)

| Framework | Versão | text burst (ms) | keyed reorder (ms) | pure reorder (ms) | scoped disposal (ms) | escritas burst (t/a/e) | escritas reorder (t/a/e) | escritas pure (t/a/e) | escritas disposal (t/a/e) |
|---|---|---|---|---|---|---|---|---|---|
| gUI | 1.3.0 | 0,80 | 2,73 | 0,72 | 7,83 | 1/0/0 | 2/0/20 | 12/0/18 | 0/0/160 |
| SolidJS | 1.9.20 | 0,47 | 1,39 | 0,53 | 4,09 | 1/0/0 | 0/0/22 | 0/0/20 | 0/0/320 |
| React 18 | 18.3.1 | 0,73 | 1,36 | 0,58 | 5,25 | 1/0/0 | 2/0/20 | 12/0/18 | 0/0/160 |
| Vue 3 | 3.5.47 | 0,57 | 1,62 | 0,92 | 5,44 | 0/0/2 | 0/0/24 | 0/0/42 | 0/0/160 |

Faixas observadas nas 4 execuções (mesma máquina, mesma metodologia):

| Cenário | gUI | SolidJS | React 18 | Vue 3 |
|---|---|---|---|---|
| text burst | 0,64–1,06 ms | 0,33–0,61 ms | 0,57–1,15 ms | 0,34–0,76 ms |
| keyed reorder | 2,38–2,85 ms | 1,35–1,47 ms | 1,10–1,63 ms | 1,56–2,15 ms |
| pure reorder | 0,57–1,22 ms | 0,48–0,54 ms | 0,47–0,85 ms | 0,89–0,93 ms |
| scoped disposal | 6,11–10,15 ms | 3,66–5,49 ms | 4,90–6,11 ms | 4,89–5,95 ms |

Números completos (todas as 7 rodadas da última execução, já com os 3
cenários realistas) em [`results.json`](./results.json). Os resultados
antigos (pré-PR #2, execução de referência de 2026-12-10) estão nas seções
abaixo para comparação.

## Cenários realistas (medianas de 4 execuções, 2026-12-10, branch `bench/cenarios-realistas`)

Mesma metodologia (2 aquecimentos + 7 rodadas, mediana), mesma VM, happy-dom.
Os 4 cenários antigos foram re-medidos no mesmo lote — os valores deles
nesta tabela vêm destas 4 execuções, não da tabela acima.

| Framework | Versão | update in place (ms) | add/remove one (ms) | filter toggle (ms) | escritas in-place (t/a/e) | escritas add/rem (t/a/e) | escritas filter (t/a/e) |
|---|---|---|---|---|---|---|---|
| gUI | 1.3.0 | **0,19** | 0,96 | 1,91 | 8/0/0 | 8/0/4 | 10/0/20 |
| SolidJS | 1.9.20 | 0,49 | **0,55** | 1,24 | 0/0/8 | 0/0/4 | 0/0/30 |
| React 18 | 18.3.1 | 0,25 | **0,53** | **1,01** | 8/0/0 | 8/0/4 | 10/0/20 |
| Vue 3 | 3.5.47 | 0,50 | 0,81 | 1,23 | 0/0/16 | 0/0/20 | 0/0/40 |

Faixas observadas nas 4 execuções (mesma máquina, mesma metodologia):

| Cenário | gUI | SolidJS | React 18 | Vue 3 |
|---|---|---|---|---|
| update in place | 0,17–0,19 ms | 0,42–0,52 ms | 0,24–0,33 ms | 0,47–0,57 ms |
| add/remove one | 0,70–1,12 ms | 0,35–0,74 ms | 0,42–0,74 ms | 0,71–0,82 ms |
| filter toggle | 1,65–2,91 ms | 1,18–1,79 ms | 0,90–1,74 ms | 1,19–1,37 ms |

Para referência, os 4 cenários antigos nestas mesmas 4 execuções:

| Framework | text burst (ms) | keyed reorder (ms) | pure reorder (ms) | scoped disposal (ms) |
|---|---|---|---|---|
| gUI | 0,81 | 2,68 | 0,64 | 5,91 |
| SolidJS | 0,54 | 1,40 | 0,42 | 6,38 |
| React 18 | 1,19 | 2,44 | 0,87 | 3,68 |
| Vue 3 | 0,41 | 1,58 | 1,10 | 4,90 |

Leitura honesta — a diferença encolhe com padrões realistas? **Depende do
padrão. Não é um sim ou não único:**

- **Update in place: não só encolhe — inverte. O gUI é o mais rápido.**
  0,19 ms contra 0,49 do Solid, 0,50 do Vue e 0,25 do React — e as faixas
  nem se sobrepõem com Solid/Vue (gUI 0,17–0,19 vs Solid 0,42–0,52). É o
  cenário que mais se parece com o trabalho real de um app, e é exatamente
  onde o modelo fine-grained paga: só os 8 textos mudam no lugar
  (8/0/0), sem re-render, sem recriar nó. Solid e Vue recriam nós de
  texto (0/0/8 e 0/0/16) e o React re-renderiza a lista inteira para
  atualizar 4 linhas.
- **Add/remove one: a diferença persiste, mas o valor absoluto é pequeno.**
  gUI 0,96 ms contra 0,53–0,55 de React/Solid e 0,81 do Vue. Uma criação
  e uma destruição por rodada já bastam para o custo de alocação por
  registro aparecer (owner + 2 signals + 3 efeitos + template por linha
  nova) — é a mesma história do `keyedReorder`, em escala realista. Mas
  a diferença absoluta é ~0,4 ms por um add + um remove.
- **Filter toggle: a diferença persiste.** gUI 1,91 ms contra 1,01–1,24
  dos demais. O filtro troca metade da janela (5 cria + 5 destrói por
  toggle, 10 + 10 por rodada), então o cenário continua sendo
  churn-dominado — menos extremo que o `keyedReorder` (20 registros por
  iteração), mas ainda churn. As faixas se sobrepõem nas bordas (gUI
  1,65 vs React 1,74 no pior caso), então a diferença de ~1,6× é real
  mas não é folgada.
- **O que isto muda na conclusão geral:** o `keyedReorder` original
  (gUI 2,68 ms vs 1,40–2,44) exagerava o problema porque impõe churn
  total; num padrão de atualização — o mais comum — o gUI vence. Onde
  há criação de registros, o gUI ainda paga mais por registro que os
  demais. A pergunta "o gUI é lento?" continua sem resposta única: é o
  mais rápido atualizando e o mais lento criando. Para um app típico,
  que atualiza muito mais do que cria, o balanço é favorável ao gUI —
  mas isso é leitura sobre estes cenários, não medida de app real.
  Continua valendo: nada aqui prova layout, paint ou produção; o
  próximo passo para afirmar com autoridade segue sendo o
  browser-harness.

## Ciclo de vida dos registros (branch `perf/record-lifecycle`, 2026-12-10)

Preservar a arquitetura e otimizar criação/alocação/descarte de registros
de lista, sem tocar na vantagem em update in place. Cada mudança foi
medida isoladamente no loop aquecido (`profile.mjs`, 1500 iterações,
mediana) e no comparativo (3 execuções, mediana das medianas); o loop
aquecido é o instrumento confiável aqui — o comparativo mede código
majoritariamente frio e sua variância (±20–30% entre execuções) engole
ganhos de ~15%.

### O que mudou no runtime (sem mudar API pública)

- **M1 — métodos de signal/computed compartilhados** (`gui/reactivity/signal.js`,
  `gui/reactivity/computed.js`): cada `signal()` alocava 6 closures
  (get/set value, set, update, peek, inspect) e cada `computed()` 3 —
  12 closures por registro de lista só nos 2 signals. Agora são funções
  de módulo compartilhadas via `this.__node` (a API continua sendo
  chamada como método; mesmas chaves próprias enumeráveis, na mesma
  ordem; `__node` continua não-enumerável).
- **M2 — registro do dispose direto no owner** (`gui/reactivity/effect.js`,
  `gui/reactivity/computed.js`): `registerDisposable` devolvia uma
  closure removedora por efeito/computed cuja única função era apagar o
  dispose do Set — o dispose faz isso direto via `node.owner`. `inspect`
  do dispose virou função compartilhada (`this.node`). 2 closures a
  menos por efeito.
- **M3 — a fila do scheduler guarda o nó, não uma closure `job`**
  (`gui/core/scheduler.js`, `gui/reactivity/dependencyGraph.js`):
  cada subscriber alocava `node.job = () => flushSubscriber(node)` (+
  `job.node`). O scheduler agora recebe o nó e chama `flushSubscriber`
  direto (o import circular com `dependencyGraph` já existia via
  `notifySubscriberError`). 1 closure a menos por subscriber, e um
  nível a menos de chamada por job no flush.
- **M4 — `normalizeRenderable` sem closure por template**
  (`gui/rendering/renderable.js`): cada template result ganhava uma
  closure própria (`() => disposeTemplateResult(value)`) mais a closure
  combinada — agora a lista guarda os resultados e uma única closure
  combinada descarta cada um.
- **M5 — dispose do template compartilhado** (`gui/rendering/templateResult.js`,
  `gui/rendering/html.js`): o dispose do `html()` era uma closure por
  instanciação (`() => disposeOwner(owner)`) — agora é a função
  compartilhada `disposeTemplateOwner`, chamada como método do resultado
  (`this.owner`). Os disposers de `context.js` e `portal.js` fazem mais
  que descartar o owner e mantêm as closures próprias.

### Antes/depois por mudança — loop aquecido (ms por ciclo/iteração)

| Estado | add/remove | filter | keyed reorder |
|---|---|---|---|
| baseline (`bench/cenarios-realistas`) | 0,337 | 0,748 | 0,881 |
| + M1 | 0,313 | 0,706 | 0,848 |
| + M2 | ~0,31 | 0,695 | ~0,90 (ruído) |
| + M3 | **0,276** | **0,648** | **0,715** |
| + M4+M5 (final) | 0,282 | 0,641 | 0,710 |

GC no CPU profile (% próprio do garbage collector, loop aquecido):
filter 21,5% → ~6–7% (3 execuções: 6,2 / 5,6 / 5,5 / 7,0);
reorder ~30% (sem mudança — continua dominado pelo churn de 20
registros/iteração); add/remove ~8–11% (sem mudança). O ganho de GC
está no filter, o cenário que o profile apontava como dominado por GC.

### Antes/depois — comparativo (mediana de 3 execuções, happy-dom)

| Framework | burst | reorder | pure | in-place | add/rem | filter | disposal |
|---|---|---|---|---|---|---|---|
| gUI antes | 0,96 | 2,07 | 0,91 | 0,41 | 0,89 | 1,68 | 4,59 |
| gUI depois | 0,42 | 2,40 | 0,92 | 0,46 | 1,00 | 1,99 | 4,77 |
| SolidJS* | 0,27 | 1,56 | 0,93 | 1,34 | 1,22 | 1,45 | 4,40 |
| React 18 | 1,47 | 1,69 | 1,09 | 0,51 | 1,13 | 2,28 | 8,06 |
| Vue 3 | 1,29 | 1,82 | 1,66 | 1,15 | 1,77 | 2,15 | 8,12 |

\* SolidJS mudou de construção (ver auditoria abaixo) — os números dele
não são comparáveis com a tabela do PR #4.
Leitura honesta: **o comparativo não se moveu além da variância** — os
ganhos do loop aquecido (−12 a −19%) não aparecem aqui, porque o
comparativo mede código frio e a variância entre execuções (±20–30%) é
maior que o ganho. Nesta bateria o gUI segue o mais rápido atualizando
in place (0,46 ms; React 0,51, Vue 1,15, Solid 1,34) e fica no meio do
pelotão em add/remove (1,00 ms) e filter (1,99 ms); continua o mais
lento no keyed reorder (2,40 ms — cenário dominado pelo churn de 20
registros por rodada), mesma conclusão do PR #4. O `heapMB` retido do
gUI não mudou (burst 22,51 MB antes e depois; filter 43,55 → 43,58 MB):
as mudanças reduzem alocação transiente (lixo por registro), não pegada
retida — coerente com a queda do GC% no loop aquecido.
p95 (mediana de 3 execuções) está em `results.json`: com n=7 o p95 é
praticamente o pior round, e no VM compartilhado rounds isolados chegam
a 40–60 ms (pausas de GC/roubo de CPU) em qualquer framework — não é
sinal de framework e não deve ser lido como tal.

### Descarte (revisado, não mexido)

`disposeOwner` continua ~1% do tempo próprio no profile; o grosso do
custo de descarte é `removeNodes` (DOM) e a remontagem. Nenhuma mudança
aqui — não havia dado novo sustentando mexer.

### Revertido e por quê

- **M6 — owner do registro como owner do template** (ambient
  `withTemplateOwner`): 1 owner a menos por registro, mas o loop
  aquecido não se moveu (add/remove 0,276 → 0,28; filter 0,648 → 0,65;
  reorder 0,715 → 0,696) e o GC% já estava baixo. O ganho não
  compensava um novo mecanismo ambiente no core — revertido.
- **M7 — `insertNodesBefore` com DocumentFragment** (`domUpdater.js`):
  1 insert por registro em vez de ~10. **Piorou** no loop aquecido
  (+22% add/remove, +34% filter, +35% reorder) — o fragmento é mais
  caro que os inserts diretos no happy-dom. Revertido. Em navegador
  real o resultado pode diferir; não afirmar sem medir lá.

Também descartado sem implementar (ver `profile.md`): owner de branch
por execução de binding (1 owner + closure por flush de texto — o
mecanismo lazy exigiria mudar o core, ganho pequeno); ids internos
preguiçosos; reutilizar Map/Set em `reconcileRecords` (já descartado no
PR #3, re-confirmado: `reconcileRecords` é 0,7–1,2% próprio).

## Auditoria de equivalência dos cenários (2026-12-10)

**Achado — o Solid media menos trabalho que os demais (e exibia índice
errado).** Nos cenários em que as posições mudam com mappings
reutilizados (pure reorder, add/remove, filter toggle), a coluna de
índice (`index() + 1`) do Solid ficava travada no valor inicial: após
inserir uma linha no meio, duas linhas mostravam "6" e nenhuma mostrava
"10"; após filtrar, as 5 linhas sobreviventes mostravam 2/4/6/8/10 em
vez de 1/2/3/4/5; após inverter a janela, a primeira linha (Row 10)
mostrava "10" em vez de "1". (Keyed reorder e update in place não eram
afetados: no primeiro a janela inteira é trocada por mappings novos,
no segundo os índices não mudam.) Os `waitFor` do comparativo só
verificavam rótulos ("Row 241", "Row 2"), então o benchmark passava
medindo um Solid que fazia menos trabalho de DOM (0 escritas de texto
no add/remove, contra 8 do gUI/React) e renderizava o resultado errado.

Causa (verificada em 3 experimentos isolados + leitura do código do
Solid 1.9.20): o sinal de índice em si atualiza corretamente — efeitos
comuns observam o valor novo, e um `createEffect` manual atualizando o
texto exibe os índices certos. O problema é específico ao filho-função
do `solid-js/h` dentro de `<For>`: o `h()` é lazy (devolve um thunk
`$ELEMENT`), o thunk só é invocado durante o `insert` do pai, e o
efeito de texto criado pelo `insert` fica owned pelo efeito de insert
do pai; no re-run do pai, o `cleanNode` recursivo o mata (`state = 0`)
e ele nunca mais roda. Em JSX compilado o `insert` roda dentro do
`mapper` (owner = root do mapping) e sobrevive — a construção com `h()`
do benchmark não era equivalente ao JSX.

**Correção aplicada em `compare.mjs`:** as linhas do `<For>` agora são
construídas com o thunk do `h()` invocado **dentro do `mapFn`** —
`solidH("li", ...)()` em vez de `solidH("li", ...)` (ver o comentário
no início da seção do SolidJS em `compare.mjs`). O thunk avaliado no
`mapFn` faz o `insert` rodar dentro do `mapper` (owner = root do
mapping, como no JSX compilado) e o efeito de texto do índice
sobrevive às reconciliações — o índice é atualizado no lugar
(`text.data`, characterData — mesmo perfil de escrita do gUI/React).
Uma variante com span manual + `createEffect`/`createRenderEffect` foi
testada e descartada: funciona, mas desvia do caminho do `h()` (o
efeito de usuário dispara o texto após a inserção, mudando o perfil de
escrita) sem vantagem medida. E `assertRowIndex` agora verifica a
coluna de índice nos 4 frameworks em todos os cenários que mudam
posição (traversal direta, sem `querySelectorAll`, para não pesar na
janela medida — a primeira versão com `querySelectorAll` custava
~0,1 ms por rodada e inflou os números do gUI).

Escritas do Solid antes → depois da correção (mediana):

| Cenário | antes (t/a/e) | depois (t/a/e) |
|---|---|---|
| keyed reorder | 0/0/22 | 0/0/22 (não afetado — mappings novos) |
| pure reorder | 0/0/20 | 10/0/20 |
| update in place | 0/0/8 | 0/0/8 (não afetado — índices não mudam) |
| add/remove one | 0/0/4 | 8/0/4 |
| filter toggle | 0/0/30 | 10/0/30 |

(O `update in place` do Solid mede mais lento que no PR #4 nesta
bateria (0,49 → ~0,9–1,3 ms), mas **não é efeito da correção**: no
in-place os índices não mudam e as escritas são idênticas antes e
depois (0/0/8). Um teste A/B isolado (thunk lazy vs. thunk eager, 7
rodadas cada, 2 alternâncias) mediu ambas as variantes entre 0,40 e
1,06 ms conforme o momento — ou seja, a diferença é ruído do VM
compartilhado, não do fix. Reportado aqui por honestidade: o número
do Solid nesse cenário tem banda larga nesta VM.)

**Diferenças estruturais inevitáveis (documentadas, não equalizadas):**

- **Texto vs. estrutura não é comparável 1:1.** gUI e React atualizam
  `node.data` no lugar (1 escrita de texto); Vue recria o nó de texto
  (`textContent` no pai = 1 remoção + 1 inserção = 2 escritas de
  estrutura por texto); Solid, no update in place, recria o mapping da
  linha alterada (o objeto muda de identidade) — o texto do rótulo/valor
  some como estrutura, e o índice é definido na criação do mapping
  (antes da inserção — sem escrita de texto).
  O total de mutações e o trabalho lógico são os comparáveis; a divisão
  texto/estrutura reflete detalhe de implementação.
- **Update in place:** gUI 8/0/0, React 8/0/0, Vue 0/0/16, Solid 0/0/8.
  Mesmo trabalho lógico (4 linhas, rótulo + valor), 4 mecanismos.
- **Add/remove one:** gUI/React/Solid 8/0/4, Vue 0/0/20. Os 8 textos
  são os 4 índices que mudam por operação (×2 operações); a linha nova
  tem o índice definido na criação. Vue: 4 índices × 2 escritas de
  estrutura × 2 operações + 4 de estrutura da linha = 20.
- **Filter toggle:** gUI/React 10/0/20, Vue 0/0/40, Solid 10/0/30.
  Mesma leitura: 10 índices que mudam (5 por toggle × 2) + 10 criações
  + 10 destruições; o Solid tem 10 escritas de estrutura a mais que
  gUI/React (perfil de escrita ao remover/criar mappings — não
  investigado a fundo).
- **Disposal:** Solid faz 320 mutações de estrutura contra 160 dos
  demais (placeholder de texto vazio removido/inserido a cada ciclo).
  Comportamento correto, não bug — mas o dobro de trabalho no DOM.
- **gUI tem 2 nós de texto de whitespace a mais por linha** que Solid
  (template indentado) — só afeta o custo de clonagem na montagem, fora
  da janela medida.

Conclusão da auditoria: com a correção do Solid e as asserções de
índice, os 7 cenários medem o mesmo trabalho lógico nos 4 frameworks.
O que continua diferindo é o perfil de escrita no DOM (texto no lugar
vs. recriação de nó), documentado acima.

## Otimização por profile (branch `perf/profile-reorder-disposal`, 2026-12-10)

Perfilado com `benchmark/profile.mjs` + CPU profile do Node antes de
mexer em código (detalhes e números em `profile.md`). O que o profile
mostrou:

- O `keyedReorder` não mede reordenação: inverte 240 linhas e só mostra
  10 — cada reverso descarta 10 registros e cria 10 novos. `createRecord`
  é 33,4% do tempo acumulado; `syncRecordOrder` só 8,1%.
- GC é o maior custo próprio do reorder (23,2%): o cenário cria/destrói
  20 registros por iteração, cada um com subárvore DOM (~10 nós), owner,
  2 signals e 3 efeitos. Não há função quente isolada — há volume de
  alocação.
- No disposal, o descarte em si é barato (`disposeOwner` 1,0% próprio;
  `removeNodes` 4,4%): o grosso é remontar `Detail()` do zero a cada
  ciclo (`html` 27,0% acumulado). O template não tem interpolações — e
  `locateTemplateParts` mesmo assim percorria o fragmento duas vezes por
  montagem (5,6% acumulado).
- O comparativo mede código majoritariamente **frio**: com a metodologia
  exata (2 aquecimentos + 7 rodadas) em processo novo a mediana é
  2,43 ms, contra ~1,0 ms em loop aquecido. `waitFor`, `flushTicks(10)`,
  MutationObserver e montar app novo somam no máximo ~0,2 ms por
  iteração — o resto é JIT frio e GC.

O que mudou no runtime (sem mudar API pública):

- **Localização de parts por caminho pré-computado**
  (`gui/rendering/templateCompiler.js`): `compileTemplate` calcula uma
  vez o caminho de índices de filhos até cada part; `locateTemplateParts`
  segue os caminhos (O(profundidade) por part) em vez de duas passagens
  de TreeWalker + 3 Maps + `Array.from(attributes)` por instanciação.
  Retorno imediato `[]` quando o template não tem parts. Fallback por
  walkers quando alguma definição não traz caminho ou a verificação
  falha. 6 testes novos em `test/rendering/templateCompiler.test.js`.

Antes/depois — mediana de 4 execuções (cada uma, mediana de 7 rodadas),
mesma metodologia e mesma VM (antes = PR #2):

| Cenário | gUI antes (ms) | gUI depois (ms) | Veredito |
|---|---|---|---|
| text burst | 0,75 | 0,80 | sem mudança (não tocado) |
| keyed reorder | 2,76 | 2,73 | **sem mudança — dentro da variância** |
| pure reorder | — (novo) | 0,72 | novo cenário: na mesma faixa de Solid (0,53) e React (0,58), à frente de Vue (0,92) |
| scoped disposal | 5,42 | 7,83 | **sem mudança mensurável no comparativo** — o disposal é o cenário mais ruidoso (rodadas de 4,5 a 10,2 ms na mesma metodologia); em regime estacionário o profile loop mostra 1,74–1,79 → 1,50–1,58 ms por rodada (~10–14%) e fresh-app 4,00–4,12 → 3,11–3,21 ms (~20%) |

Leitura honesta:

- **O hotspot sumiu do profile** (`locateTemplateParts` passou de 6,4%
  acumulado para fora do top 25) e o disposal estacionário melhorou
  ~10–20% — mas os números do comparativo não se moveram além da
  variância, porque o cenário de reorder é dominado pelo GC do churn de
  registros (29,8% do tempo próprio depois da otimização). Não dá para
  afirmar ganho no comparativo.
- **A reordenação em si nunca foi lenta.** No novo cenário puro (mesmas
  10 chaves), o gUI fica na mesma faixa de Solid e React. O que o
  `keyedReorder` original mede é a troca da janela visível — e isso é
  custo de criação de registros, não de reconciliação.
- **Descartado com base no profile** (detalhes em `profile.md`): IDs
  internos numéricos (~1%, mudaria `inspect()`); índice da lista sem
  signal (quebra a API pública da `list`); reutilizar Map/Set em
  `reconcileRecords` (~0,2%, semântica frágil); reutilizar branch owner
  (~1–2%, risco semântico); efeito de texto especializado (sem smoking
  gun isolado, bifurca o core). Para ganhar mais no reorder, o trabalho
  teria de reduzir alocações por registro (âncoras sem comentário,
  efeitos mais leves) — decisão de design, fora deste escopo.

## Resultados (execução de referência, 2026-12-10)

| Framework | Versão | text burst (ms) | keyed reorder (ms) | scoped disposal (ms) | escritas burst (t/a/e) | escritas reorder (t/a/e) | escritas disposal (t/a/e) |
|---|---|---|---|---|---|---|---|
| gUI | 1.3.0 | 3,87 | 4,36 | 11,58 | 1/0/0 | 2/0/20 | 0/0/160 |
| SolidJS | 1.9.20 | 0,27 | 2,20 | 3,83 | 1/0/0 | 0/0/22 | 0/0/320 |
| React 18 | 18.3.1 | 0,67 | 2,15 | 7,73 | 1/0/0 | 2/0/20 | 0/0/160 |
| Vue 3 | 3.5.47 | 0,40 | 1,44 | 3,49 | 0/0/2 | 0/0/24 | 0/0/160 |

Faixa observada em 4 execuções seguidas (mesma máquina, mesma metodologia):

| Cenário | gUI | SolidJS | React 18 | Vue 3 |
|---|---|---|---|---|
| text burst | 1,94–3,87 ms | 0,27–1,38 ms | 0,47–0,85 ms | 0,40–0,82 ms |
| keyed reorder | 2,97–4,36 ms | 1,99–2,20 ms | 1,38–2,67 ms | 1,44–3,08 ms |
| scoped disposal | 6,61–11,58 ms | 3,83–5,27 ms | 6,67–9,81 ms | 3,49–10,95 ms |

Números completos (todas as 7 rodadas) em [`results.json`](./results.json).

## Otimizações do caminho quente (branch `perf/caminho-quente`, 2026-12-10)

O que mudou no runtime (sem mudar API pública nem formato dos eventos):

- **Eventos de runtime lazy** (`gui/reactivity/dependencyGraph.js`): o
  payload de `signal:write` / `computed:refresh` / `subscriber:flush` /
  `subscriber:cleanup` / `computed:invalidate` / `owner:dispose` /
  `subscriber:dispose` só é montado quando há listeners — antes, cada
  escrita de signal alocava `describeRuntimeNode` + `Array.from` + map
  mesmo sem ninguém ouvindo. `performance.now()` para medir duração
  também só é chamado com listeners ativos.
- **Sem `Array.from` no caminho quente**: `invalidateSubscribers` itera
  o Set direto; `disposeOwner` itera filhos e disposables direto
  (descartar o item atual durante a iteração de Set é seguro).
- **`captureSourceVersions` por reconciliação**: o Map de versões
  sobrevive entre execuções (antes era limpo e remontado 2 vezes por
  execução); só entram dele saem as fontes que deixaram de ser
  rastreadas e só são atualizadas as versões que mudaram.
- **Owners com coleções lazy**: `children` / `disposables` / `contexts`
  nascem `null` e só são alocados no primeiro uso.
- **Emit de DOM com guarda no call site** (`gui/rendering/domUpdater.js`):
  sem instrumentação, nem o literal do payload é alocado.

Antes/depois — mediana de 4 execuções (cada uma, mediana de 7 rodadas),
mesma metodologia e mesma VM:

| Cenário | gUI antes (ms) | gUI depois (ms) | Ganho | Estimativa dada antes | Veredito |
|---|---|---|---|---|---|
| text burst | 1,99 | 0,75 | **2,65×** | 0,5–1,0 ms | **confirmada** |
| keyed reorder | 2,75 | 2,76 | 1,00× | −20–40% | **refutada — não moveu** |
| scoped disposal | 6,44 | 5,42 | 1,19× | −30–50% | **parcial — menor que o estimado** |

Faixas observadas nas 4 execuções de cada lado:

| Cenário | gUI antes | gUI depois | SolidJS | React 18 | Vue 3 |
|---|---|---|---|---|---|
| text burst | 1,90–2,53 ms | 0,72–0,80 ms | 0,29–0,93 ms | 0,41–0,79 ms | 0,31–0,76 ms |
| keyed reorder | 2,37–5,20 ms | 2,33–3,13 ms | 1,23–2,52 ms | 1,26–2,36 ms | 1,12–2,46 ms |
| scoped disposal | 6,10–8,47 ms | 4,70–6,44 ms | 3,63–8,84 ms | 4,98–7,41 ms | 3,90–6,48 ms |

Leitura honesta do antes/depois:

- **Text burst: ganho real e grande.** De ~2,0 ms para ~0,75 ms — o gUI
  saiu de 4–7× mais lento que os demais para a mesma faixa deles
  (0,4–0,9 ms). O custo dominante era mesmo a alocação do payload de
  evento por escrita, como diagnosticado. As contagens de escritas não
  mudaram (1/0/0): o mesmo trabalho de DOM, menos overhead.
- **Keyed reorder: não moveu.** O custo dominante aqui é mover nós no DOM
  e reconciliar a lista, não a invalidação/eventos. A estimativa de
  −20–40% estava errada. Para ganhar aqui, o trabalho teria de ser na
  reconciliação da lista ou no compilador — fora deste escopo.
- **Scoped disposal: ganho pequeno, inconclusivo.** De ~6,4 ms para
  ~5,4 ms (−16%), mas a variância entre execuções é maior que o ganho
  (o próprio Solid variou 3,63–8,84 ms entre execuções). Não dá para
  afirmar o ganho com estes números; precisaria de medição em navegador
  real.
- **Piso de ruído:** a mediana do próprio Solid no burst foi 0,45 ms
  num lote e 0,86 ms no outro, sem nenhuma mudança no Solid — a VM
  compartilhada move os tempos. Diferenças menores que ~2× entre
  execuções não são conclusivas em happy-dom.

## Leitura honesta

- **Ninguém está numa liga diferente.** Nos 3 cenários, os 4 ficam entre
  ~0,3 e ~10 ms em happy-dom. Não há ordem de magnitude separando o gUI
  dos demais — nem a favor nem contra.
- **Text burst: o gUI é o mais lento, de forma consistente.** Em 4
  execuções ficou entre 1,94 e 3,87 ms, contra 0,27–1,38 ms (Solid),
  0,47–0,85 ms (React) e 0,40–0,82 ms (Vue). O cenário estressa 5000
  escritas síncronas: cada escrita invalida assinantes e agenda o flush
  (com dedup), e o custo por escrita — incluindo uma cópia da lista de
  assinantes a cada invalidação — soma. O flush em si é 1 só. Possível
  trabalho futuro: baratear o caminho de escrita quando o valor muda
  muitas vezes antes do flush.
- **Keyed reorder: todos empatados na prática.** 1,4–3,7 ms e 20–24
  mutações de estrutura. gUI e React movem os nós existentes e atualizam
  o texto da linha alterada no lugar (2 escritas de texto); Solid e Vue
  recriam os nós da linha alterada (0 escritas de texto, 2–4 mutações de
  estrutura a mais). O total de mutações é o mesmo na prática.
- **Scoped disposal: empate em tempo, diferença real em mutações.**
  Solid faz 320 mutações de estrutura contra 160 dos demais — o dobro —
  porque a inserção dinâmica do Solid mantém um nó de texto vazio como
  placeholder quando o conteúdo é nulo (remove + insere o placeholder a
  cada ciclo). É comportamento correto, não bug — mas é o dobro de trabalho
  no DOM por ciclo.
- **Texto vs. estrutura não é comparável 1:1 entre frameworks.** O Vue
  atualiza texto de elemento com `textContent` no pai (remove o nó de
  texto antigo e insere um novo = 2 mutações de estrutura, 0 de texto);
  gUI e React atualizam `node.data` no lugar (1 mutação de texto).
  O total de mutações é o número comparável; a divisão texto/estrutura
  reflete detalhe de implementação.
- **O que isto NÃO prova:** nada sobre layout, paint, tempo de primeira
  renderização, hidratação, tamanho de bundle ou experiência em navegador
  real. Para afirmar "performance-first" com autoridade, o próximo passo é
  o mesmo comparativo no `benchmark/browser-harness`, com layout e paint.
