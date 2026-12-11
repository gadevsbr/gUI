# Benchmark comparativo

7 cenários implementados para **gUI, SolidJS, React 18 e Vue 3**, rodando de
verdade em Node + happy-dom: os 4 do `benchmark/browser-harness` (que mede
só o gUI no navegador) + 3 cenários realistas, adicionados na branch
`bench/cenarios-realistas` para medir padrões de trabalho comuns em apps
reais em vez de churn total.

## Como rodar

```bash
npm run benchmark:compare
# = NODE_ENV=production node --conditions=browser benchmark/compare.mjs
```

`--conditions=browser` é necessário para o `solid-js/web` resolver o build de
cliente; `NODE_ENV=production` faz o React carregar o build de produção.
Os frameworks comparados são devDependencies do benchmark (não vão para o
pacote publicado).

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
reportado é a **mediana** das 7 rodadas. Cada rodada monta um container novo
(o custo de montagem não entra na medida).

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
