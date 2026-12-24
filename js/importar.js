// Traz documentos de fora para a biblioteca do aparelho: de um arquivo .falatu (Importar) ou do GitHub (nuvem.js).
// Os PDFs são lidos de novo aqui no aparelho; o ponto onde você parou é mantido (página + posição aproximada na página).
import { banco } from "./banco.js";
import { montarEstrutura, posPorOffset } from "./segmentar.js";
import { extrairPdf, esquecerPdf } from "./pdf.js";

const lerBytes = async (arq, de, ate) => new Uint8Array(await arq.slice(de, ate).arrayBuffer());

// d = {info, fracao, o?, texto?, pdf?}; obterPdf() devolve o Blob do PDF (só chamado se o documento for PDF)
export async function adicionarDoc(d, obterPdf, aviso, prefixo) {
  const info0 = d.info;
  if (info0.tipo === "pdf") {
    const blob = await obterPdf();
    const r = await extrairPdf(blob, (n, t) => aviso(`${prefixo} (página ${n} de ${t})`));
    const pagina = Math.min(info0.pos?.pagina || 0, r.paginas.length - 1);
    const nf = r.paginas[pagina]?.frases.length || 0;
    const frase = nf ? Math.min(nf - 1, Math.round((d.fracao || 0) * nf)) : 0;
    const info = { ...info0, paginas: r.paginas.length, frases: r.paginas.reduce((s, p) => s + p.frases.length, 0), pos: { pagina, frase }, h: d.h, tituloOrigem: info0.titulo };
    await banco.gravarPdf(info.id, blob);
    await banco.gravarDoc(info.id, { info, estrutura: { tipo: "pdf", paginas: r.paginas, caixas: 2 } });
  } else {
    const est = montarEstrutura(d.texto, 1);
    const o = d.o || 0, [pagina, frase] = posPorOffset(est.paginas, o);
    const info = { ...info0, paginas: est.paginas.length, frases: est.paginas.reduce((s, p) => s + p.frases.length, 0), rev: 1, pos: { pagina, frase, o }, h: d.h, tituloOrigem: info0.titulo };
    await banco.gravarDoc(info.id, { info, estrutura: est, texto: d.texto });
  }
}

// percorre a lista: traz os novos e refaz os que mudaram no computador (mantendo onde você parou no iPhone)
export async function trazerDocs(docs, obterPdfDe, aviso) {
  const existentes = new Map((await banco.listar()).map(d => [d.id, d]));
  const res = { novos: 0, atualizados: 0, jaExistiam: 0, falhas: [] };
  for (const [i, d] of docs.entries()) {
    const nome = d.info.titulo, atual = existentes.get(d.info.id);
    const mudouConteudo = !!(atual && d.h && atual.h && atual.h !== d.h);
    if (atual && !mudouConteudo) {
      const mudouTitulo = !!atual.tituloOrigem && atual.tituloOrigem !== nome;
      // guarda as marcas para notar mudanças que vierem depois
      await banco.alterarInfo(atual.id, x => { x.h = d.h || x.h; if (mudouTitulo) x.titulo = nome; x.tituloOrigem = nome; });
      mudouTitulo ? res.atualizados++ : res.jaExistiam++;
      continue;
    }
    const prefixo = `${atual ? "Atualizando" : "Importando"} ${i + 1} de ${docs.length}: ${nome}`;
    aviso(prefixo + "…");
    try {
      const novo = atual && d.info.tipo === "texto" ? { ...d, o: atual.pos?.o ?? d.o } : d;
      if (atual) esquecerPdf(atual.id);
      await adicionarDoc(novo, obterPdfDe(d, prefixo), aviso, prefixo);
      if (atual) {
        await banco.alterarInfo(atual.id, x => { if (x.tipo === "pdf" && atual.pos) x.pos = atual.pos; x.aberto = atual.aberto; });
        res.atualizados++;
      } else res.novos++;
    } catch (e) { res.falhas.push(`${nome}: ${e.message}`); }
    await new Promise(r => setTimeout(r));
  }
  return res;
}

export async function importar(arquivo, aviso = () => {}) {
  const ini = await lerBytes(arquivo, 0, 12);
  if (new TextDecoder().decode(ini.slice(0, 8)) !== "FALATU1\n")
    throw new Error("Esse arquivo não é uma biblioteca exportada do Fala tu. do computador (.falatu).");
  const tamCab = new DataView(ini.buffer).getUint32(8, true);
  const cab = JSON.parse(new TextDecoder().decode(await lerBytes(arquivo, 12, 12 + tamCab)));
  const base = 12 + tamCab;
  // cópia na memória: o arquivo escolhido na nuvem pode sumir depois que o seletor fecha
  const obterPdfDe = d => async () => new Blob([await arquivo.slice(base + d.pdf.offset, base + d.pdf.offset + d.pdf.tamanho).arrayBuffer()], { type: "application/pdf" });
  return trazerDocs(cab.docs, obterPdfDe, aviso);
}
