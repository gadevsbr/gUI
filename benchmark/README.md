# Benchmark comparativo

Os mesmos 3 cenários do `benchmark/browser-harness` (que mede só o gUI no
navegador), implementados para **gUI, SolidJS, React 18 e Vue 3**, rodando de
verdade em Node + happy-dom.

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
3. **Scoped disposal** — subárvore condicional ligada/desligada 80 vezes;
   um effect com cleanup conta escopos ativos e descartados (devem terminar
   em 1 ativo / 80 descartados).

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
