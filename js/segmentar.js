// Frases a partir de palavras (porte de documentos.py: _agrupar, _remover_cabecalhos, _segmentar_texto, _paginar).
export const LIMITE_FRASE = 220;   // o motor fica instável com frases muito longas
export const FRASES_POR_PAGINA = 60; // "páginas" virtuais do texto colado

const ABREVIACOES = new Set(["art.", "arts.", "inc.", "n.", "nº.", "sr.", "sra.", "dr.", "dra.", "prof.", "p.", "pp.",
  "ex.", "etc.", "obs.", "cf.", "fl.", "fls.", "id.", "ibid.", "v.", "vol.", "cap.", "séc.",
  "min.", "rel.", "des.", "ltda.", "s.a.", "i.e.", "e.g.", "al.", "par."]);
const FIM_FRASE = /[.!?;:]['")\]]*$/;
const TEM_VOGAL_OU_NUM = /[0-9A-Za-zÀ-ÿ]/;
const MARCA_DAGUA = /^==\w{4,}==$/;

const minuscula = c => c.toLowerCase() === c && c.toUpperCase() !== c;

function fimDeFrase(palavra, proxima) {
  const p = palavra.toLowerCase();
  if (!FIM_FRASE.test(p)) return false;
  if (ABREVIACOES.has(p) || /^[a-z]\.$/.test(p)) return false;   // "a." de alínea, iniciais
  if (proxima && minuscula(proxima[0]) && p.endsWith(".")) return false; // abreviação desconhecida no meio da frase
  return true;
}

// palavras: [[texto, caixa|null, bloco]] -> frases [{t, c:[caixas]}]
export function agrupar(palavras) {
  const frases = [], atual = [], caixas = [];
  let blocoAtual = null;
  const fechar = () => {
    if (atual.length) {
      const texto = atual.join(" ");
      if (TEM_VOGAL_OU_NUM.test(texto) && !MARCA_DAGUA.test(texto)) frases.push({ t: texto, c: caixas.slice() });
    }
    atual.length = 0; caixas.length = 0;
  };
  palavras.forEach(([txt, caixa, bloco], i) => {
    if (blocoAtual !== null && bloco !== blocoAtual) fechar();
    blocoAtual = bloco;
    atual.push(txt);
    if (caixa) caixas.push(caixa);
    const proxima = i + 1 < palavras.length ? palavras[i + 1][0] : "";
    const tamanho = atual.reduce((s, w) => s + w.length + 1, 0);
    if (fimDeFrase(txt, proxima)) fechar();
    else if (tamanho > LIMITE_FRASE && txt.endsWith(",")) fechar();
    else if (tamanho > LIMITE_FRASE + 120) fechar();
  });
  fechar();
  return frases;
}

// cabeçalho/rodapé que se repete em muitas páginas (nome do autor, nº da página...)
function chaveMargem(f, pag) {
  if (!f.c.length) return null;
  const y = f.c[0][1] / pag.h;
  if (y > 0.1 && y < 0.9) return null;
  return (y <= 0.1 ? "t" : "b") + "|" + f.t.toLowerCase().replace(/\d+/g, "#");
}
export function removerCabecalhos(paginas) {
  if (paginas.length < 4) return;
  const contagem = new Map();
  for (const pag of paginas)
    for (const k of new Set(pag.frases.map(f => chaveMargem(f, pag))))
      if (k !== null) contagem.set(k, (contagem.get(k) || 0) + 1);
  const limite = Math.max(3, paginas.length * 0.3);
  const repetidas = new Set([...contagem].filter(([, n]) => n >= limite).map(([k]) => k));
  for (const pag of paginas) pag.frases = pag.frases.filter(f => !repetidas.has(chaveMargem(f, pag)));
}

// Texto colado -> frases [{t, c:[], par, o, e}]. `o`/`e` = onde a frase começa/termina NO TEXTO. Cada linha é um parágrafo.
export function segmentarTexto(texto) {
  const frases = [];
  let bloco = 0;
  for (const linha of texto.matchAll(/[^\n]+/g)) {
    const palavras = [...linha[0].matchAll(/\S+/g)]
      .map(m => [m[0], [linha.index + m.index, linha.index + m.index + m[0].length], bloco + 1]);
    if (!palavras.length) continue;
    bloco++;
    for (const f of agrupar(palavras)) {
      f.o = f.c[0][0]; f.e = f.c[f.c.length - 1][1];
      f.c = []; f.par = bloco;
      frases.push(f);
    }
  }
  return frases;
}

export function paginar(frases) {
  const paginas = [];
  for (let i = 0; i < Math.max(frases.length, 1); i += FRASES_POR_PAGINA) paginas.push({ frases: frases.slice(i, i + FRASES_POR_PAGINA) });
  return paginas;
}

export function montarEstrutura(texto, rev) {
  return { tipo: "texto", rev, paginas: paginar(segmentarTexto(texto)) };
}

// (página, frase) da frase que contém a posição `o` do texto (a última que começa antes dela)
export function posPorOffset(paginas, o) {
  let achada = [0, 0];
  for (let pi = 0; pi < paginas.length; pi++)
    for (let fi = 0; fi < paginas[pi].frases.length; fi++) {
      if (paginas[pi].frases[fi].o > o) return achada;
      achada = [pi, fi];
    }
  return achada;
}
