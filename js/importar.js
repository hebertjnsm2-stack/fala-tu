// Traz documentos de fora para a biblioteca do aparelho: de um arquivo .falatu (Importar) ou do GitHub (nuvem.js).
// Os PDFs são lidos de novo aqui no aparelho.
import { banco } from "./banco.js";
import { montarEstrutura, posPorOffset } from "./segmentar.js";
import { extrairPdf, esquecerPdf } from "./pdf.js";
import { comparar, chaveNuvem, chaveAqui, quandoLeu } from "./plano.js";

const lerBytes = async (arq, de, ate) => new Uint8Array(await arq.slice(de, ate).arrayBuffer());

// onde a leitura parou na nuvem, nas frases deste aparelho (o PDF é relido aqui: a frase é aproximada, a página é exata)
function posDaNuvem(d, paginas) {
  if (d.info.tipo !== "pdf") {
    const o = d.o || 0, [pagina, frase] = posPorOffset(paginas, o);
    return { pagina, frase, o };
  }
  const pagina = Math.max(0, Math.min(d.info.pos?.pagina || 0, paginas.length - 1));
  const nf = paginas[pagina]?.frases.length || 0;
  return { pagina, frase: nf ? Math.min(nf - 1, Math.round((d.fracao || 0) * nf)) : 0 };
}
function marcar(info, d) {
  info.h = d.h || info.h; info.tituloOrigem = d.info.titulo;
  info.posNuvem = chaveNuvem(d.info.pos); info.posBase = chaveAqui(info.pos);
}

// d = {info, fracao, o?, texto?, pdf?}; obterPdf() devolve o Blob do PDF (só chamado se o documento for PDF)
export async function adicionarDoc(d, obterPdf, aviso, prefixo) {
  let blob, estrutura;
  if (d.info.tipo === "pdf") {
    blob = await obterPdf();
    const r = await extrairPdf(blob, (n, t) => aviso(`${prefixo} (página ${n} de ${t})`));
    estrutura = { tipo: "pdf", paginas: r.paginas, caixas: 2 };
  } else estrutura = montarEstrutura(d.texto, 1);
  const { paginas } = estrutura;
  const info = { ...d.info, paginas: paginas.length, frases: paginas.reduce((s, p) => s + p.frases.length, 0), pos: posDaNuvem(d, paginas) };
  if (!blob) info.rev = 1;
  info.copiada = true;   // a página veio junto com o documento: não é uma leitura feita aqui (progresso.js)
  marcar(info, d);
  if (blob) await banco.gravarPdf(info.id, blob);
  await banco.gravarDoc(info.id, blob ? { info, estrutura } : { info, estrutura, texto: d.texto });
}

// aplica um plano do comparar() (já só com o que o usuário deixou marcado)
export async function aplicarPlano(plano, obterPdfDe, aviso) {
  const res = { novos: 0, atualizados: 0, paginas: 0, sairam: 0, falhas: [] };
  const tentar = async (nome, fn) => { try { await fn(); return true; } catch (e) { res.falhas.push(`${nome}: ${e?.message || "o aparelho não conseguiu guardar (confira o espaço livre)"}`); return false; } };
  for (const { atual } of [...(plano.saem || []), ...(plano.soAqui || [])])
    if (await tentar(atual.titulo, async () => { esquecerPdf(atual.id); await banco.remover(atual.id); })) res.sairam++;
  const trazer = [...(plano.novos || []), ...(plano.apagadosAqui || []), ...(plano.mudaram || [])];
  for (const [i, { d, atual }] of trazer.entries()) {
    const prefixo = `${atual ? "Atualizando" : "Trazendo"} ${i + 1} de ${trazer.length}: ${d.info.titulo}`;
    aviso(prefixo + "…");
    const ok = await tentar(d.info.titulo, async () => {
      if (atual) esquecerPdf(atual.id);
      // conteúdo novo, mas a leitura continua onde estava aqui (a página é decidida à parte, em plano.paginas)
      await adicionarDoc(atual && d.info.tipo === "texto" ? { ...d, o: atual.pos?.o ?? d.o } : d, obterPdfDe(d, prefixo), aviso, prefixo);
      if (atual) await banco.alterarInfo(atual.id, x => {
        if (x.tipo === "pdf" && atual.pos) x.pos = atual.pos;
        for (const c of ["titulo", "tituloOrigem", "aberto", "pos_em", "posNuvem", "posBase", "vista", "copiada"]) if (atual[c] === undefined) delete x[c]; else x[c] = atual[c];
      });
    });
    if (ok) atual ? res.atualizados++ : res.novos++;
    await new Promise(r => setTimeout(r));
  }
  for (const { d } of plano.nomes || [])
    if (await tentar(d.info.titulo, () => banco.alterarInfo(d.info.id, x => { x.titulo = x.tituloOrigem = d.info.titulo; }))) res.atualizados++;
  for (const { d } of plano.paginas || []) {
    const ok = await tentar(d.info.titulo, async () => {
      const doc = await banco.lerDoc(d.info.id); if (!doc) return;
      doc.info.pos = posDaNuvem(d, doc.estrutura.paginas);
      delete doc.info.copiada; delete doc.info.vista;
      doc.info.pos_em = quandoLeu(d.info); doc.info.aberto = Math.max(doc.info.aberto || 0, d.info.aberto || 0);
      await banco.gravarDoc(d.info.id, doc);
    });
    if (ok) res.paginas++;
  }
  return res;
}

// depois de aplicar (ou se já estava tudo igual): guarda como a nuvem está, para notar o que mudar daqui para a frente.
// `pulados` = ids cujo conteúdo novo não entrou (falhou ou o usuário desmarcou): continuam valendo como diferentes
export async function marcarTudo(docs, pulados = new Set()) {
  for (const d of docs) await banco.alterarInfo(d.info.id, x => { const h = x.h; marcar(x, d); if (pulados.has(x.id)) x.h = h; });
}

// importar de arquivo: só acrescenta e atualiza (o arquivo pode ser antigo: não apaga nada nem mexe na página)
async function trazerDocs(docs, obterPdfDe, aviso) {
  const { novos, mudaram, nomes } = comparar(docs, await banco.listar());
  const res = await aplicarPlano({ novos, mudaram, nomes }, obterPdfDe, aviso);
  return { ...res, jaExistiam: docs.length - new Set([...novos, ...mudaram, ...nomes].map(x => x.d.info.id)).size };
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
