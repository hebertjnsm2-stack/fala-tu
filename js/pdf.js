// Leitura de PDF no próprio aparelho (pdf.js): frases com caixas de posição + imagem das páginas.
import * as pdfjs from "../vendor/pdfjs/pdf.min.mjs";
import { agrupar, removerCabecalhos } from "./segmentar.js";

// worker do pdf.js com um remendo nosso: diz onde cada palavra começa e termina (vendor/pdfjs/remendar.mjs)
pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.letras.min.mjs", import.meta.url).href;
const FONTES = new URL("../vendor/pdfjs/standard_fonts/", import.meta.url).href;

const fechar = d => { try { (d.loadingTask || d).destroy(); } catch {} };

async function abrirPdf(dados) {
  try {
    return await pdfjs.getDocument({ data: dados, standardFontDataUrl: FONTES, isEvalSupported: false }).promise;
  } catch (e) {
    if (e?.name === "PasswordException")
      throw new Error("Esse PDF está protegido por senha. Abra-o num leitor de PDF, salve uma cópia sem senha e envie de novo.");
    throw new Error("Não consegui abrir esse PDF: o arquivo parece danificado.");
  }
}

const ITEM_DE_LISTA = /^([●•▪◦■□○‣–—-]|\(?[a-z]\)|\(?\d{1,2}[.)]|[ivxlcIVXLC]{1,4}[.)–-])$/;

// Palavras de uma página: [[texto, [x0,y0,x1,y1], bloco]], em pontos, origem no canto superior esquerdo da página girada.
function palavrasDaPagina(itens, vp) {
  const palavras = [];
  let ultimo = null;       // {base, tam, fim, x}  linha em andamento
  let bloco = 0;
  // espaçamento típico entre linhas desta página (mediana): decide o que é "salto grande" = parágrafo novo
  const avancos = [];
  let anterior = null;
  for (const it of itens) {
    if (!it.str?.trim() || !it.transform) continue;
    const [, , c, d, , f] = pdfjs.Util.transform(vp.transform, it.transform);
    const tam = Math.hypot(c, d) || 1;
    if (anterior && Math.abs(f - anterior.f) >= Math.max(tam, anterior.tam) * 0.5 && f > anterior.f && f - anterior.f < tam * 4) avancos.push(f - anterior.f);
    anterior = { f, tam };
  }
  avancos.sort((x, y) => x - y);
  const tipico = avancos.length ? avancos[avancos.length >> 1] : 0;
  for (const it of itens) {
    if (!it.str || !it.transform) continue;
    const m = pdfjs.Util.transform(vp.transform, it.transform);
    const [a, b, c, d, e, f] = m;
    const tam = Math.hypot(c, d) || 1, lar = Math.hypot(a, b) || 1;
    const ux = a / lar, uy = b / lar;              // direção do texto
    const vx = c / tam, vy = d / tam;              // "para cima" do texto
    const total = it.width * (lar / (Math.hypot(it.transform[0], it.transform[1]) || 1)); // largura no espaço da página
    // linha nova? (linha de base mudou) -> bloco novo se o salto for grande
    let novaLinha = false;
    if (ultimo) {
      const salto = Math.abs(f - ultimo.f);
      novaLinha = salto >= Math.max(tam, ultimo.tam) * 0.5;
      if (novaLinha) {
        const avanco = f - ultimo.f;               // positivo = desceu na página
        const limite = Math.max(tipico * 1.45, Math.max(tam, ultimo.tam) * 1.7);
        if (avanco < -tam || avanco > limite || Math.abs(tam - ultimo.tam) > Math.min(tam, ultimo.tam) * 0.2) bloco++;
      }
    }
    const caixaDe = (s, t) => {
      const xs = [], ys = [];
      for (const k of [s, t]) for (const h of [-0.25, 0.95]) {
        xs.push(e + ux * k + vx * tam * h); ys.push(f + uy * k + vy * tam * h);
      }
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(n => Math.round(n * 10) / 10);
    };
    const n = it.str.length, escritas = [...it.str.matchAll(/\S+/g)];
    // onde cada palavra começa e termina ao longo da linha: medida exata; se faltar (escrita da direita para a esquerda),
    // estima dividindo a largura do trecho pelo número de letras
    const exatas = it.dir === "ltr" && it.palavras?.length === escritas.length ? it.palavras.map(([x0, y0, x1, y1]) =>
      [[x0, y0], [x1, y1]].map(([x, y]) => {
        const [, , , , px, py] = pdfjs.Util.transform(vp.transform, [1, 0, 0, 1, x, y]);
        return (px - e) * ux + (py - f) * uy;
      })) : null;
    let primeira = true;
    for (const [k, mm] of escritas.entries()) {
      if (primeira && novaLinha && ITEM_DE_LISTA.test(mm[0])) bloco++;   // marcador de lista / alínea abre um bloco novo
      const [s, t] = exatas ? exatas[k] : [total * mm.index / n, total * (mm.index + mm[0].length) / n];
      const caixa = caixaDe(s, t);
      // pedaço colado na palavra anterior da mesma linha (o PDF cortou a palavra em vários trechos)
      const colado = primeira && mm.index === 0 && ultimo && palavras.length && !ultimo.terminouEspaco
        && Math.abs(f - ultimo.f) < tam * 0.5 && (caixa[0] - ultimo.x1) < tam * 0.18 && (caixa[0] - ultimo.x1) > -tam * 0.5;
      if (colado) {
        const p = palavras[palavras.length - 1];
        p[0] += mm[0];
        p[1] = [Math.min(p[1][0], caixa[0]), Math.min(p[1][1], caixa[1]), Math.max(p[1][2], caixa[2]), Math.max(p[1][3], caixa[3])];
      } else palavras.push([mm[0], caixa, bloco]);
      primeira = false;
      ultimo = { f, tam, x1: caixa[2], terminouEspaco: false };
    }
    if (ultimo) { ultimo.f = f; ultimo.tam = tam; ultimo.terminouEspaco = /\s$/.test(it.str) || it.hasEOL; }
    if (it.hasEOL && ultimo) ultimo.terminouEspaco = true;
  }
  return palavras;
}

async function lerPagina(doc, n) {
  const pag = await doc.getPage(n);
  const vp = pag.getViewport({ scale: 1 });
  const palavras = palavrasDaPagina((await pag.getTextContent()).items, vp);
  return { w: Math.round(vp.width * 10) / 10, h: Math.round(vp.height * 10) / 10, frases: agrupar(palavras) };
}

export async function extrairPdf(blob, aoProgresso) {
  const doc = await abrirPdf(new Uint8Array(await blob.arrayBuffer()));
  try {
    const paginas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      paginas.push(await lerPagina(doc, n));
      (await doc.getPage(n)).cleanup();
      if (aoProgresso && (n % 5 === 0 || n === doc.numPages)) aoProgresso(n, doc.numPages);
      if (n % 10 === 0) await new Promise(r => setTimeout(r)); // deixa a tela respirar
    }
    let titulo = "";
    try { titulo = (await doc.getMetadata())?.info?.Title || ""; } catch {}
    removerCabecalhos(paginas);
    return { paginas, titulo };
  } finally { fechar(doc); }
}

// ---- imagem das páginas (sob demanda; guarda poucas em memória) ----
const abertos = new Map();      // id -> Promise<PDFDocumentProxy>
const imagens = new Map();      // "id:n" -> url
const MAX_IMAGENS = 14;

function aberto(id, lerPdf) {
  if (!abertos.has(id)) abertos.set(id, (async () => abrirPdf(new Uint8Array(await (await lerPdf(id)).arrayBuffer())))());
  return abertos.get(id);
}

/** PDF importado por uma versão antiga do app, que guardou as caixas das palavras tortas: relê a página e devolve as
 *  caixas certas de cada frase (o texto das frases é o mesmo), ou null para a frase que não achar. */
export async function caixasDaPagina(id, n, frases, lerPdf) {
  const novas = (await lerPagina(await aberto(id, lerPdf), n + 1)).frases;
  let k = 0;
  return frases.map(f => {
    const j = novas.findIndex((x, i) => i >= k && x.t === f.t);
    if (j < 0) return null;
    k = j + 1; return novas[j].c;
  });
}

export async function imagemPagina(id, n, lerPdf) {
  const chave = id + ":" + n;
  if (imagens.has(chave)) { const u = imagens.get(chave); imagens.delete(chave); imagens.set(chave, u); return u; }
  const doc = await aberto(id, lerPdf);
  const pag = await doc.getPage(n + 1);
  const vp = pag.getViewport({ scale: 2 });
  const cv = document.createElement("canvas");
  cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  await pag.render({ canvasContext: cv.getContext("2d"), viewport: vp, canvas: cv }).promise;
  const blob = await new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.85));
  cv.width = cv.height = 0;
  pag.cleanup();
  const url = URL.createObjectURL(blob);
  imagens.set(chave, url);
  while (imagens.size > MAX_IMAGENS) { const [k, u] = imagens.entries().next().value; imagens.delete(k); URL.revokeObjectURL(u); }
  return url;
}

export function esquecerPdf(id) {
  const p = abertos.get(id); abertos.delete(id);
  p?.then(fechar).catch(() => {});
  for (const [k, u] of [...imagens]) if (k.startsWith(id + ":")) { imagens.delete(k); URL.revokeObjectURL(u); }
}
