// O "servidor" do Fala tu dentro do navegador: o app.js continua chamando /api/..., mas aqui quem responde é o
// próprio iPhone (biblioteca em IndexedDB, PDF via pdf.js, voz do iPhone ou Kokoro em WASM). Nenhum dado sai do aparelho.
import { banco } from "./banco.js";
import { agrupar, montarEstrutura, posPorOffset } from "./segmentar.js";
import { extrairPdf, imagemPagina, esquecerPdf } from "./pdf.js";
import { kokoro, VOZES_NATURAIS } from "./kokoro.js";
import { normalizar } from "./normalizar.js";
import { importar } from "./importar.js";
import { sincronizar } from "./nuvem.js";

const agora = () => Date.now() / 1000;
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...extra } });
const erro = (status, detail) => json({ detail }, status);
const LIMITE_TEXTO = 20_000_000;

// ---------- vozes do sistema (iPhone) ----------
function vozesDoSistema() {
  const todas = (window.speechSynthesis?.getVoices() || []).filter(v => /^pt([-_]|$)/i.test(v.lang));
  // pt-BR primeiro; "premium/aprimorada" na frente
  const peso = v => (/pt[-_]BR/i.test(v.lang) ? 0 : 10) + (/premium|aprimorad|enhanced/i.test(v.name) ? -2 : 0);
  return todas.sort((a, b) => peso(a) - peso(b) || a.name.localeCompare(b.name)).map(v => ({
    id: "sistema:" + v.voiceURI, nome: v.name.replace(/\s*\((aprimorada|premium|enhanced)[^)]*\)/i, "").trim() || v.name, motor: "sistema", tipo: "pronta",
    genero: /luciana|fernanda|joana|catarina|francisca|maria|raquel|vit[oó]ria|camila/i.test(v.name) ? "f" : "m",
    desc: (/pt[-_]PT/i.test(v.lang) ? "Português de Portugal · " : "") + (/premium|aprimorad|enhanced/i.test(v.name) ? "Voz aprimorada do iPhone · instantânea" : "Voz do iPhone · instantânea, funciona sem internet"),
  }));
}
function aguardarVozes() {
  const ss = window.speechSynthesis;
  if (!ss) return Promise.resolve();
  if (ss.getVoices().length) return Promise.resolve();
  return new Promise(ok => { const t = setTimeout(ok, 1500); ss.addEventListener("voiceschanged", () => { clearTimeout(t); ok(); }, { once: true }); });
}

// ---------- rotas ----------
async function lerCorpo(opt) {
  if (!opt?.body) return {};
  if (typeof opt.body === "string") return JSON.parse(opt.body || "{}");
  return opt.body;   // FormData
}

async function criarTexto({ titulo = "", texto, vazio_ok = false }) {
  if (!texto.trim() && !vazio_ok) return erro(400, "O texto está vazio.");
  texto = texto.replace(/\r\n?/g, "\n");
  const id = banco.novoId();
  const est = montarEstrutura(texto, 1);
  const info = {
    id, titulo: (titulo || "").trim() || (texto.trim().split("\n")[0].slice(0, 60) || "Texto"), tipo: "texto",
    paginas: est.paginas.length, rev: 1, frases: est.paginas.reduce((s, p) => s + p.frases.length, 0),
    criado: agora(), pos: { pagina: 0, frase: 0, o: 0 }, aberto: agora(),
  };
  await banco.gravarDoc(id, { info, estrutura: est, texto });
  return json(info);
}

async function criarPdf(corpo) {
  const arq = corpo.get("arquivo");
  if (!arq) return erro(400, "Nenhum arquivo recebido.");
  const cabeca = new TextDecoder("latin1").decode(await arq.slice(0, 1024).arrayBuffer());
  if (!cabeca.includes("%PDF")) return erro(400, "Esse arquivo não é um PDF.");
  let r;
  try {
    r = await extrairPdf(arq, (n, t) => { const el = document.querySelector("#toast"); if (el && !el.hidden) el.textContent = `Lendo “${arq.name}”… página ${n} de ${t}`; });
  } catch (e) { return erro(400, e.message); }
  const id = banco.novoId();
  const frases = r.paginas.reduce((s, p) => s + p.frases.length, 0);
  const info = {
    id, titulo: (arq.name || "").replace(/\.pdf$/i, "") || r.titulo || "Documento", tipo: "pdf", paginas: r.paginas.length, frases,
    criado: agora(), pos: { pagina: 0, frase: 0 }, aberto: agora(),
  };
  await banco.gravarPdf(id, arq);
  await banco.gravarDoc(id, { info, estrutura: { tipo: "pdf", paginas: r.paginas } });
  if (!frases) info.aviso = "Esse PDF não tem texto selecionável (parece escaneado/foto). Dá pra ver as páginas, mas não tem o que ler em voz alta.";
  return json(info);
}

async function abrirDoc(id) {
  const d = await banco.lerDoc(id);
  if (!d) return erro(404, "Documento não encontrado (talvez tenha sido apagado).");
  const est = d.estrutura;
  await banco.alterarInfo(id, i => { i.aberto = agora(); });
  return json(est.tipo === "texto" ? { info: d.info, texto: d.texto, ...est } : { info: d.info, ...est });
}

async function salvarTexto(id, t) {
  const d = await banco.lerDoc(id);
  if (!d) return erro(404, "Documento não encontrado (talvez tenha sido apagado).");
  if (d.info.tipo !== "texto") return erro(400, "Só dá para editar um texto colado, não um PDF.");
  let rev = d.info.rev || 1;
  if (t.rev != null && t.rev !== rev) return erro(409, "Este texto foi alterado em outra janela. Feche e abra de novo para ver a versão mais nova.");
  const texto = (t.texto || "").replace(/\r\n?/g, "\n");
  if (texto.length > LIMITE_TEXTO) return erro(400, "Texto grande demais.");
  const mudou = texto !== d.texto;
  if (mudou) { d.texto = texto; rev++; }
  d.info.rev = rev; d.info.aberto = agora();
  if (t.pos_o != null) d.info.pos = { ...d.info.pos, o: Math.max(0, +t.pos_o | 0) };
  const res = { rev, mudou };
  if (mudou || t.segmentar) {
    d.estrutura = montarEstrutura(texto, rev);
    d.info.paginas = d.estrutura.paginas.length;
    d.info.frases = d.estrutura.paginas.reduce((s, p) => s + p.frases.length, 0);
    const o = d.info.pos?.o;
    if (o != null) { const [pagina, frase] = posPorOffset(d.estrutura.paginas, o); d.info.pos = { pagina, frase, o }; }
  }
  await banco.gravarDoc(id, d);
  if (t.segmentar) { res.paginas = d.estrutura.paginas; res.info = d.info; }
  return json(res);
}

async function falar(corpo, sinal) {
  const { texto, voz } = corpo;
  if (!voz?.startsWith("kokoro:")) return json({ erro: "Essa voz toca direto no iPhone.", estado: "erro" }, 400);
  if (kokoro.estado === "erro") return json({ erro: kokoro.msg, estado: "erro" }, 503);
  if (kokoro.estado !== "pronto") { kokoro.iniciar(); return json({ erro: kokoro.msg || "Carregando a voz natural…", estado: "carregando" }, 503); }
  try {
    const r = await kokoro.falar(String(texto).slice(0, 2000), voz, sinal);
    return new Response(r.blob, { headers: { "content-type": "audio/wav", "X-Pesos": r.pesos.join(",") } });
  } catch (e) {
    if (e.name === "AbortError") return new Response(null, { status: 499 });
    return json({ erro: e.message, estado: "falha" }, 500);
  }
}

async function preparar(corpo) {
  if (!corpo.voz?.startsWith("kokoro:")) return json({ prontas: 0, segundos: 0, gerando: false, velocidade: null });
  if (kokoro.estado === "erro") return json({ erro: kokoro.msg, estado: "erro" }, 503);
  if (kokoro.estado !== "pronto") { kokoro.iniciar(); return json({ erro: kokoro.msg || "Carregando a voz natural…", estado: "carregando" }, 503); }
  return json(kokoro.preparar(corpo.textos.slice(0, 14).map(t => String(t).slice(0, 2000)), corpo.voz));
}

async function rotear(metodo, caminho, opt) {
  let m;
  if (caminho === "/status") {
    const est = { desligado: "sob demanda", carregando: "carregando", pronto: "pronto", erro: "erro" }[kokoro.estado];
    return json({ motores: { sistema: "pronto", kokoro: est }, erros: { kokoro: kokoro.estado === "erro" ? kokoro.msg : "" },
      fila: { velocidade: { kokoro: kokoro.rtf() } }, msg: kokoro.estado === "carregando" ? kokoro.msg : "" });
  }
  if (caminho === "/vozes" && metodo === "GET") {
    await aguardarVozes();
    const naturais = VOZES_NATURAIS.map(v => ({ ...v, motor: "kokoro", tipo: "pronta", desc: "Natural (experimental) · baixa ~92 MB; no iPhone pode gerar mais devagar que a fala" }));
    return json([...vozesDoSistema(), ...naturais]);
  }
  if (caminho.startsWith("/vozes")) return erro(400, "Clonar voz só existe na versão do computador.");
  if (caminho === "/falar") return falar(await lerCorpo(opt), opt.signal);
  if (caminho === "/preparar") return preparar(await lerCorpo(opt));
  if (caminho === "/biblioteca") return json(await banco.listar());
  if (caminho === "/documentos/pdf") return criarPdf(await lerCorpo(opt));
  if (caminho === "/documentos/texto") return criarTexto(await lerCorpo(opt));
  if ((m = /^\/documentos\/([0-9a-f]+)(\/(texto|posicao|titulo))?$/.exec(caminho))) {
    const [, id, , sub] = m;
    if (!sub && metodo === "GET") return abrirDoc(id);
    if (!sub && metodo === "DELETE") { esquecerPdf(id); await banco.remover(id); return json({ ok: true }); }
    if (sub === "texto" && metodo === "PUT") return salvarTexto(id, await lerCorpo(opt));
    if (sub === "posicao") {
      const p = await lerCorpo(opt);
      await banco.alterarInfo(id, i => { i.pos = { pagina: p.pagina, frase: p.frase, ...(p.o != null ? { o: p.o } : {}) }; i.aberto = agora(); });
      return json({ ok: true });
    }
    if (sub === "titulo") {
      const p = await lerCorpo(opt);
      if ((p.titulo || "").trim()) await banco.alterarInfo(id, i => { i.titulo = p.titulo.trim().slice(0, 200); });
      return json({ ok: true });
    }
  }
  if (caminho.startsWith("/exportar")) return erro(400, "Baixar MP3 só existe na versão do computador.");
  if (caminho === "/rede") return json({ ativo: false });
  if (caminho === "/ping") return json({ ok: true });
  return erro(404, "Não encontrado.");
}

// ---------- ligação com o app.js ----------
const fetchReal = window.fetch.bind(window);
window.fetch = (url, opt = {}) => {
  const u = typeof url === "string" ? url : url?.url || String(url);
  const i = u.indexOf("/api/");
  if (i < 0 || (/^https?:/.test(u) && new URL(u).origin !== location.origin)) return fetchReal(url, opt);
  const caminho = u.slice(i + 4).split("?")[0];
  return rotear((opt.method || "GET").toUpperCase(), caminho, opt)
    .catch(e => json({ detail: String(e?.message || e) }, 500));
};

window.Local = {
  kokoro,
  importar,
  sincronizar,
  textoFalavel: normalizar,
  imagemPagina: (id, n) => imagemPagina(id, n, banco.lerPdf.bind(banco)),
  vozSistema(id) {
    const uri = id.replace(/^sistema:/, "");
    return window.speechSynthesis?.getVoices().find(v => v.voiceURI === uri) || null;
  },
};

// pede ao navegador para não apagar a biblioteca do aparelho
navigator.storage?.persist?.().catch(() => {});

// registra o app para uso offline (PWA)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
