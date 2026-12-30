// Tempo de leitura em voz alta: o que é um registro e como os aparelhos chegam ao mesmo total. Só conta, sem rede nem banco.
// ESTE ARQUIVO É O MESMO na ponte (src/tempo.mjs) e no app do iPhone (js/tempo-regras.js). O par em Python é o tempo.py.
//
// bloco = { id, doc, dia, ini, t, v, c, m, ap }: um pedaço da leitura, escrito por UM aparelho e que só cresce
//   doc   impressão digital do PDF (texto colado: o código dele), a mesma em todos os aparelhos
//   dia   AAAA-MM-DD, no horário local de quem leu; um bloco nunca passa da meia-noite
//   ini   começo, em ms; t = [[quanto depois de ini, duração], ...]: só os momentos em que a voz tocou de verdade
//   v     total medido até aqui, em ms. Entre duas cópias do mesmo bloco vale a de v maior: repetir um envio não soma nada
//   c, m  letras lidas e ms de fala a 1x (para calcular quanto falta para terminar)
// marca = { doc, dia, ate }: "zerado". Não vale mais o que foi lido até `ate` (dia "" = todos os dias). Fica guardada para
//   sempre: um registro antigo que chegue depois, de um aparelho que estava sem internet, também sai

const inteiro = (x, max) => Number.isFinite(x) && x >= 0 && x <= max ? Math.round(x) : null;
const DOC = /^[0-9a-f]{6,40}$/, DIA = /^\d{4}-\d\d-\d\d$/, UM_DIA = 26 * 3600e3;   // 26 h: o dia em que o relógio muda de horário

/** Confere um bloco. Devolve só os campos conhecidos, ou null se estiver errado. */
export function limparBloco(b) {
  if (!b || !/^[\w-]{8,40}$/.test(b.id || "") || !DOC.test(b.doc || "") || !DIA.test(b.dia || "")) return null;
  const ini = inteiro(b.ini, 1e14), v = inteiro(b.v, UM_DIA);
  if (ini === null || !v || !Array.isArray(b.t) || !b.t.length || b.t.length > 400) return null;
  const t = []; let fim = 0;
  for (const x of b.t) {
    const o = inteiro(x?.[0], UM_DIA), d = inteiro(x?.[1], UM_DIA);
    if (o === null || d === null || o < fim) return null;
    if (d) t.push([o, d]);
    fim = o + d;
  }
  return t.length ? { id: b.id, doc: b.doc, dia: b.dia, ini, t, v, c: inteiro(b.c, 1e8) ?? 0, m: inteiro(b.m, 1e10) ?? 0, ap: String(b.ap || "").slice(0, 20) } : null;
}

/** `agora`: uma marca não vale para o futuro (o relógio de quem zerou podia estar adiantado). */
export function limparMarca(z, agora) {
  const ate = inteiro(z?.ate, 1e14);
  return ate !== null && DOC.test(z.doc || "") && (z.dia === "" || DIA.test(z.dia || "")) ? { doc: z.doc, dia: z.dia, ate: Math.min(ate, agora) } : null;
}

/** O bloco sem o que foi zerado: ele mesmo se nada muda, null se não sobra nada. */
export function cortar(b, marcas) {
  const ate = Math.max(0, ...marcas.filter(z => z.doc === b.doc && (!z.dia || z.dia === b.dia)).map(z => z.ate));
  if (b.ini + b.t[0][0] >= ate) return b;
  const t = [];
  for (const [o, d] of b.t) { const de = Math.max(o, ate - b.ini); if (o + d > de) t.push([de, o + d - de]); }
  return t.length ? { ...b, t } : null;
}

/** O que fica guardado depois de chegar `novo` (já limpo): o `atual` se nada muda, null se tudo dele já foi zerado. */
export const juntar = (atual, novo, marcas) => atual && atual.v >= novo.v ? atual : cortar(novo, marcas);
