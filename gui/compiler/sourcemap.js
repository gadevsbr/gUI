// Encoder VLQ mínimo (sem dependências) para gerar source maps do compilador.
// O transform só INSERE texto (`() => (` e `)`) ao redor de expressões e nunca
// remove nada nem insere quebras de linha, então cada linha gerada corresponde
// à mesma linha original e o mapa pode ser construído a partir da lista de
// inserções, sem diff.

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeVlq(value) {
  let shifted = value < 0 ? (-value << 1) + 1 : value << 1;
  let encoded = "";

  do {
    let digit = shifted & 31;
    shifted >>>= 5;

    if (shifted > 0) {
      digit |= 32;
    }

    encoded += BASE64_CHARS[digit];
  } while (shifted > 0);

  return encoded;
}

/**
 * Constrói um source map v3 a partir da lista de inserções do transform.
 *
 * @param {string} source - código original.
 * @param {Array<{ offset: number, length: number }>} edits - inserções; cada
 *   uma indica que `length` caracteres foram inseridos no código gerado
 *   imediatamente antes do caractere em `source[offset]`.
 * @param {string} [id] - nome da fonte (caminho do arquivo).
 */
export function buildSourceMap(source, edits, id) {
  const lineStarts = [0];

  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "\n") {
      lineStarts.push(index + 1);
    }
  }

  function lineAndColumn(offset) {
    let line = 0;

    while (line + 1 < lineStarts.length && lineStarts[line + 1] <= offset) {
      line += 1;
    }

    return { line, column: offset - lineStarts[line] };
  }

  const byLine = new Map();

  for (const edit of edits) {
    const { line, column } = lineAndColumn(edit.offset);

    if (!byLine.has(line)) {
      byLine.set(line, []);
    }

    byLine.get(line).push({ column, length: edit.length });
  }

  let prevSource = 0;
  let prevOrigLine = 0;
  let prevOrigCol = 0;
  const lines = [];

  for (let line = 0; line < lineStarts.length; line += 1) {
    const inserts = (byLine.get(line) ?? []).sort((a, b) => a.column - b.column);
    const segments = [];
    let prevGenCol = 0;
    let shift = 0;

    segments.push(
      encodeVlq(0 - prevGenCol) +
        encodeVlq(0 - prevSource) +
        encodeVlq(line - prevOrigLine) +
        encodeVlq(0 - prevOrigCol),
    );
    prevGenCol = 0;
    prevSource = 0;
    prevOrigLine = line;
    prevOrigCol = 0;

    for (const insert of inserts) {
      // O texto original em `column` reaparece no gerado depois da inserção.
      const genCol = insert.column + shift + insert.length;
      segments.push(
        encodeVlq(genCol - prevGenCol) +
          encodeVlq(0 - prevSource) +
          encodeVlq(line - prevOrigLine) +
          encodeVlq(insert.column - prevOrigCol),
      );
      prevGenCol = genCol;
      prevSource = 0;
      prevOrigLine = line;
      prevOrigCol = insert.column;
      shift += insert.length;
    }

    lines.push(segments.join(","));
  }

  return {
    version: 3,
    sources: [id ?? ""],
    names: [],
    mappings: lines.join(";"),
  };
}
