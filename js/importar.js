// Traz documentos de fora para a biblioteca do aparelho: de um arquivo .falatu (Importar) ou do GitHub (nuvem.js).
// Os PDFs são lidos de novo aqui no aparelho; o ponto onde você parou é mantido (página + posição aproximada na página).
import { banco } from "./banco.js";
import { montarEstrutura, posPorOffset } from "./segmentar.js";
import { extrairPdf } from "./pdf.js";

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
    const info = { ...info0, paginas: r.paginas.length, frases: r.paginas.reduce((s, p) => s + p.frases.length, 0), pos: { pagina, frase } };
    await banco.gravarPdf(info.id, blob);
    await banco.gravarDoc(info.id, { info, estrutura: { tipo: "pdf", paginas: r.paginas } });
  } else {
    const est = montarEstrutura(d.texto, 1);
    const o = d.o || 0, [pagina, frase] = posPorOffset(est.paginas, o);
    const info = { ...info0, paginas: est.paginas.length, frases: est.paginas.reduce((s, p) => s + p.frases.length, 0), rev: 1, pos: { pagina, frase, o } };
    await banco.gravarDoc(info.id, { info, estrutura: est, texto: d.texto });
  }
}

// percorre a lista de documentos, pulando os que já existem
export async function trazerDocs(docs, obterPdfDe, aviso) {
  const existentes = new Set((await banco.listar()).map(d => d.id));
  const res = { novos: 0, jaExistiam: 0, falhas: [] };
  for (const [i, d] of docs.entries()) {
    const nome = d.info.titulo;
    if (existentes.has(d.info.id)) { res.jaExistiam++; continue; }
    const prefixo = `Importando ${i + 1} de ${docs.length}: ${nome}`;
    aviso(prefixo + "…");
    try { await adicionarDoc(d, obterPdfDe(d, prefixo), aviso, prefixo); res.novos++; }
    catch (e) { res.falhas.push(`${nome}: ${e.message}`); }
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
