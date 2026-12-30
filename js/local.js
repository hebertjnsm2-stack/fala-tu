// O "servidor" do Fala tu dentro do navegador: o app.js continua chamando /api/..., mas aqui quem responde é o
// próprio aparelho (biblioteca em IndexedDB, PDF via pdf.js, voz do sistema ou Kokoro em WASM). Nenhum dado sai dele.
import { banco } from "./banco.js";
import { agrupar, montarEstrutura, posPorOffset } from "./segmentar.js";
import { extrairPdf, imagemPagina, caixasDaPagina, esquecerPdf } from "./pdf.js";
import { kokoro, VOZES_NATURAIS } from "./kokoro.js";
import { microsoft, VOZES_MICROSOFT, registrar, lerRegistro, limparRegistro } from "./microsoft.js";
import { normalizar, pesosPalavras } from "./normalizar.js";
import { importar } from "./importar.js";
import { conferirNuvem, aplicarNuvem, apagados } from "./nuvem.js";
import { chaveAqui } from "./plano.js";
import { exportacoes } from "./exportar.js";
import { progresso } from "./progresso.js";
import { tempo } from "./tempo.js";

const PC = !!window.FALATU_PC;   // aberto num computador (lateral.js)

const agora = () => Date.now() / 1000;
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...extra } });
const erro = (status, detail) => json({ detail }, status);
const LIMITE_TEXTO = 20_000_000;

// ---------- vozes do sistema (iPhone ou computador) ----------
// O Safari do iPhone só entrega aos sites as vozes que já vêm instaladas: as "Aprimoradas/Premium/Siri" baixadas em
// Ajustes NÃO aparecem aqui (limite do iOS). Por isso o app mostra o que o iOS liberou e oferece a Voz natural.
// No computador: o Edge entrega também as vozes "Online (Natural)" da Microsoft; o Chrome, só as instaladas no Windows.
const ehPt = v => /^pt([-_]|$)/i.test(v.lang);
const ROBOTICAS = /\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;   // vozes "Eloquence" do iOS
function qualidade(v) {
  const t = (v.voiceURI + " " + v.name).toLowerCase();
  if (/online \(natural\)/.test(t)) return "natural";
  if (/premium/.test(t)) return "premium";
  if (/enhanced|aprimorad/.test(t)) return "aprimorada";
  if (/eloquence/.test(t) || ROBOTICAS.test(v.name)) return "robotica";
  return "padrao";
}
const DESC_QUALIDADE = PC ? {
  natural: "Voz natural do Edge · precisa de internet",
  padrao: "Voz do computador · instantânea, funciona sem internet",
} : {
  premium: "Voz do iPhone · alta qualidade · instantânea",
  aprimorada: "Voz do iPhone · alta qualidade · instantânea",
  padrao: "Voz do iPhone · instantânea, funciona sem internet",
  robotica: "Voz do iPhone · robótica (estilo Eloquence)",
};
function vozesDoSistema() {
  const ordem = { natural: 0, premium: 0, aprimorada: 1, padrao: 2, robotica: 3 };
  const desc = v => DESC_QUALIDADE[qualidade(v)] || DESC_QUALIDADE.padrao;
  // pt-BR antes de pt-PT; dentro de cada um, a melhor qualidade primeiro
  const peso = v => (/pt[-_]BR/i.test(v.lang) ? 0 : 10) + ordem[qualidade(v)] - (PC && /francisca|maria/i.test(v.name) ? 0.5 : 0);
  const todas = (window.speechSynthesis?.getVoices() || []).filter(ehPt);
  const semGoogle = todas.filter(v => !/^google /i.test(v.name));   // a voz do Google (Chrome) emudece em frases de mais de ~14 s: só se não houver outra
  return (semGoogle.length ? semGoogle : todas)
    .sort((a, b) => peso(a) - peso(b) || a.name.localeCompare(b.name)).map(v => ({
      id: "sistema:" + v.voiceURI, nome: v.name.replace(/\s*\((aprimorada|premium|enhanced)[^)]*\)/i, "").replace(/\s*\(Portugu[êe]s[^)]*\)\)?/i, "")
        .replace(/^Microsoft\s+/i, "").replace(/\s+Online \(Natural\)/i, "").replace(/\s+-\s+Portugu.*$/i, "").trim() || v.name,
      motor: "sistema", tipo: "pronta", qualidade: qualidade(v),
      genero: /luciana|fernanda|joana|catarina|francisca|thalita|maria|helo[ií]sa|helia|raquel|vit[oó]ria|camila|google|flo|sandy|shelley|grandma/i.test(v.name) ? "f" : "m",
      desc: (/pt[-_]PT/i.test(v.lang) ? "Português de Portugal · " : "") + desc(v),
    }));
}
// No iOS a lista pode chegar atrasada (e nem sempre com o evento voiceschanged): confere de tempos em tempos.
function aguardarVozes(ms = 3000) {
  const ss = window.speechSynthesis;
  if (!ss) return Promise.resolve();
  return new Promise(ok => {
    const ini = Date.now();
    const t = setInterval(() => { if (ss.getVoices().length || Date.now() - ini > ms) { clearInterval(t); ok(); } }, 150);
    if (ss.getVoices().length) { clearInterval(t); ok(); }
  });
}
function diagnosticoVozes() {
  const todas = window.speechSynthesis?.getVoices() || [];
  return {
    suportado: !!window.speechSynthesis, total: todas.length,
    appInstalado: !!(navigator.standalone || matchMedia("(display-mode: standalone)").matches),
    pt: todas.filter(ehPt).map(v => ({ nome: v.name, idioma: v.lang, uri: v.voiceURI, local: v.localService, qualidade: qualidade(v) })),
  };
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
  await banco.gravarDoc(id, { info, estrutura: { tipo: "pdf", paginas: r.paginas, caixas: 2 } });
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
  if (t.pos_o != null) {
    const o = Math.max(0, +t.pos_o | 0);
    if (d.info.pos?.o !== o) { d.info.pos_em = agora(); delete d.info.copiada; }
    d.info.pos = { ...d.info.pos, o };
  }
  const res = { rev, mudou };
  if (mudou || t.segmentar) {
    d.estrutura = montarEstrutura(texto, rev);
    d.info.paginas = d.estrutura.paginas.length;
    d.info.frases = d.estrutura.paginas.reduce((s, p) => s + p.frases.length, 0);
    const o = d.info.pos?.o;
    if (o != null) { const [pagina, frase] = posPorOffset(d.estrutura.paginas, o); d.info.pos = { pagina, frase, o }; }
  }
  await banco.alterarDoc(id, x => {
    if (t.pos_o == null) {   // só o texto mudou: a página é a que estiver guardada agora (a sincronização pode ter trazido outra)
      const o = x.info.pos?.o;
      d.info.pos_em = x.info.pos_em; d.info.copiada = x.info.copiada;
      if (o != null) { const [pagina, frase] = posPorOffset(d.estrutura.paginas, o); d.info.pos = { pagina, frase, o }; }
    }
    Object.assign(x, d);
  });
  if (t.segmentar) { res.paginas = d.estrutura.paginas; res.info = d.info; }
  return json(res);
}

async function gravarPosicao(id, p, em = agora()) {
  const vista = p.vista ? { pagina: p.vista.pagina, desl: Math.round(p.vista.desl * 1000) / 1000 } : null;   // rolou para outra página sem mudar a leitura
  await banco.alterarInfo(id, i => {
    const mesma = JSON.stringify(i.vista || null) === JSON.stringify(vista);
    if (chaveAqui(i.pos) !== chaveAqui(p) || !mesma) { i.pos_em = em; delete i.copiada; }   // quando a leitura andou (abrir o documento não conta)
    i.pos = { pagina: p.pagina, frase: p.frase, ...(p.o != null ? { o: p.o } : {}) }; i.aberto = em;
    if (vista) i.vista = vista; else delete i.vista;
  });
  progresso.andou();
}
// A última posição também vai na hora para o localStorage, que grava sem esperar. Se o app for morto antes de ela chegar
// ao banco, entra na próxima abertura.
const ULTIMA = "falatu_ultima";
function lembrarPosicao(id, p) { try { localStorage.setItem(ULTIMA, JSON.stringify({ id, ...p, em: agora() })); } catch {} }
function esquecerPosicao(id, p) {
  try { const u = JSON.parse(localStorage.getItem(ULTIMA) || "null"); if (u?.id === id && chaveAqui(u) === chaveAqui(p)) localStorage.removeItem(ULTIMA); } catch {}
}
async function recuperarPosicao() {
  try {
    const u = JSON.parse(localStorage.getItem(ULTIMA) || "null"); if (!u) return;
    if (((await banco.lerInfo(u.id))?.pos_em || 0) < u.em) await gravarPosicao(u.id, { pagina: u.pagina, frase: u.frase }, u.em);
    localStorage.removeItem(ULTIMA);
  } catch {}
}

async function falarMicrosoft(texto, voz, sinal) {
  try {
    const r = await microsoft.falar(String(texto).slice(0, 2000), voz, sinal);
    return new Response(r.blob, { headers: { "content-type": "audio/mpeg", "X-Tempos": (r.tempos || []).join(","), "X-Fim": String(r.fim || "") } });
  } catch (e) {
    if (e.name === "AbortError") return new Response(null, { status: 499 });
    return json({ erro: e.message, estado: "erro", semRede: !!e.semRede }, 503);
  }
}

async function falar(corpo, sinal) {
  const { texto, voz } = corpo;
  if (voz?.startsWith("nuvem:")) return falarMicrosoft(texto, voz, sinal);
  if (!voz?.startsWith("kokoro:")) return json({ erro: "Essa voz toca direto no aparelho.", estado: "erro" }, 400);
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
  if (corpo.voz?.startsWith("nuvem:")) return json(microsoft.preparar(corpo.textos.map(t => String(t).slice(0, 2000)), corpo.voz));
  if (!corpo.voz?.startsWith("kokoro:")) return json({ prontas: 0, segundos: 0, gerando: false, velocidade: null });
  if (kokoro.estado === "erro") return json({ erro: kokoro.msg, estado: "erro" }, 503);
  if (kokoro.estado !== "pronto") { kokoro.iniciar(); return json({ erro: kokoro.msg || "Carregando a voz natural…", estado: "carregando" }, 503); }
  return json(kokoro.preparar(corpo.textos.slice(0, 14).map(t => String(t).slice(0, 2000)), corpo.voz));
}

// ---------- Baixar MP3 (computador) ----------
async function exportar({ doc, voz, de = 1, ate = 1 }) {
  const d = await banco.lerDoc(doc);
  if (!d) return erro(404, "Documento não encontrado (talvez tenha sido apagado).");
  if (exportacoes.impedimento(voz)) return erro(400, exportacoes.impedimento(voz));
  const pags = d.estrutura.paginas;
  de = Math.max(de, 1); ate = Math.min(Math.max(ate, de), pags.length);
  const frases = pags.slice(de - 1, ate).flatMap(p => p.frases.map(f => f.t.slice(0, 2000)));
  if (!frases.length) return erro(400, "Não há texto nessas páginas.");
  const titulo = d.info.titulo + (d.info.tipo === "pdf" ? ` (p${de}-${ate})` : "");
  const nome = (titulo.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim() || "Fala tu") + ".mp3";
  return json({ job: exportacoes.criar({ doc, titulo, nome, voz, frases }) });
}

async function rotear(metodo, caminho, opt, consulta) {
  let m;
  if (caminho === "/status") {
    const est = { desligado: "sob demanda", carregando: "carregando", pronto: "pronto", erro: "erro" }[kokoro.estado];
    const motores = { sistema: "pronto", kokoro: est }, erros = { kokoro: kokoro.estado === "erro" ? kokoro.msg : "" };
    if (microsoft.configurada) { motores.nuvem = microsoft.semRede() ? "sem internet" : "pronto"; erros.nuvem = microsoft.erro; }
    return json({ motores, erros, fila: { velocidade: { kokoro: kokoro.rtf(), nuvem: microsoft.rtf() } }, msg: kokoro.estado === "carregando" ? kokoro.msg : "" });
  }
  if (caminho === "/vozes" && metodo === "GET") {
    await aguardarVozes();
    const naturais = VOZES_NATURAIS.map(v => ({ ...v, motor: "kokoro", tipo: "pronta", desc: PC ? "Natural · baixa ~92 MB uma vez e depois funciona sem internet"
      : "Natural (experimental) · baixa ~92 MB; no iPhone pode gerar mais devagar que a fala" }));
    const daMicrosoft = microsoft.configurada ? VOZES_MICROSOFT.map(v => ({ ...v, motor: "nuvem", tipo: "pronta" })) : [];
    return json([...daMicrosoft, ...vozesDoSistema(), ...naturais]);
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
    if (!sub && metodo === "DELETE") {
      if ((await banco.lerDoc(id))?.info.h) apagados.por(id);   // veio da nuvem: não volta sozinho no próximo "Puxar"
      esquecerPdf(id); await banco.remover(id); return json({ ok: true });
    }
    if (sub === "texto" && metodo === "PUT") return salvarTexto(id, await lerCorpo(opt));
    if (sub === "posicao") {
      const p = await lerCorpo(opt);
      await gravarPosicao(id, p); esquecerPosicao(id, p);
      return json({ ok: true });
    }
    if (sub === "titulo") {
      const p = await lerCorpo(opt);
      if ((p.titulo || "").trim()) await banco.alterarInfo(id, i => { i.titulo = p.titulo.trim().slice(0, 200); });
      return json({ ok: true });
    }
  }
  if (caminho === "/exportar" && metodo === "POST") return exportar(await lerCorpo(opt));
  if ((m = /^\/exportar\/([0-9a-f]+)$/.exec(caminho))) {
    if (metodo === "DELETE") { exportacoes.cancelar(m[1]); return json({ ok: true }); }
    const s = exportacoes.estado(m[1]);
    return s ? json(s) : erro(404, "Exportação não encontrada.");
  }
  if (caminho === "/progresso") return json(await progresso.status(new URLSearchParams(consulta).get("doc")));
  if (caminho === "/progresso/sincronizar") {   // conversa agora (botão, abrir um documento): compara os dois lados, não é só um envio
    const r = await progresso.sincronizar({ tudo: true }).catch(() => ({}));
    return json({ ...await progresso.status(), ...r });
  }
  if (caminho === "/progresso/ja") { progresso.ja(); return json({ ok: true }); }
  if (caminho.startsWith("/tempo")) {           // tempo de leitura em voz alta (as mesmas rotas do servidor.py)
    const p = metodo === "GET" ? { doc: new URLSearchParams(consulta).get("doc") } : await lerCorpo(opt), codigo = await tempo.codigo(p.doc);
    if (caminho === "/tempo" && metodo === "POST") {
      if (codigo) { await tempo.guardar(codigo, p.blocos); if (p.fim) progresso.andou(); }
      return json({ ok: !!codigo, marca: tempo.marca });
    }
    if (!codigo) return erro(404, "Documento não encontrado (talvez tenha sido apagado).");
    if (caminho === "/tempo") return json({ ...await tempo.listar(codigo), desvio: progresso.lerEstado().desvio || 0 });
    if (caminho === "/tempo/zerar") { await tempo.zerar(codigo, p.dia, p.ate); progresso.ja(); return json({ ok: true }); }
  }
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
  const [caminho, consulta] = u.slice(i + 4).split("?");
  return rotear((opt.method || "GET").toUpperCase(), caminho, opt, consulta)
    .catch(e => json({ detail: String(e?.message || e) }, 500));
};

window.Local = {
  kokoro,
  microsoft,
  registrar, lerRegistro, limparRegistro,
  diagnosticoVozes,
  importar, lembrarPosicao, esquecerPosicao,
  conferirNuvem, aplicarNuvem,
  exportacoes,
  /** quantas vezes mais rápido que a fala esta voz vem sendo gerada aqui (null se ainda não deu para medir) */
  velocidade: voz => voz?.startsWith("nuvem:") ? microsoft.rtf() : voz?.startsWith("kokoro:") ? kokoro.rtf() || +localStorage.getItem("falatu_bench") || null : null,
  /** computador compartilhado: tira daqui a biblioteca, o token, a chave da ponte, as preferências e os arquivos guardados.
   *  Só o que é do Fala tu.: outros sites do mesmo endereço (usuario.github.io) guardam as coisas deles no mesmo lugar. */
  async apagarTudo() {
    for (let k = 0; k < 20; k++) {                   // o que foi lido aqui e ainda não tinha ido
      if (!await progresso.sincronizar().then(() => true, () => false)) break;
      const falta = await tempo.paraEnviar().catch(() => null); if (!falta?.blocos.length && !falta?.marcas.length) break;
    }
    progresso.parar();
    await banco.limpar(); await tempo.limpar();
    for (const k of Object.keys(localStorage)) if (k.startsWith("falatu")) localStorage.removeItem(k);
    if (window.caches) for (const k of await caches.keys()) if (k.startsWith("falatu-")) await caches.delete(k);
  },
  textoFalavel: normalizar,
  pesosPalavras,
  imagemPagina: (id, n) => imagemPagina(id, n, banco.lerPdf.bind(banco)),
  caixasDaPagina: (id, n, frases) => caixasDaPagina(id, n, frases, banco.lerPdf.bind(banco)),
  vozSistema(id) {
    const uri = id.replace(/^sistema:/, "");
    return window.speechSynthesis?.getVoices().find(v => v.voiceURI === uri) || null;
  },
};

await recuperarPosicao();
progresso.ligar();

// pede ao navegador para não apagar a biblioteca do aparelho
navigator.storage?.persist?.().catch(() => {});

// registra o app para uso offline (PWA)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
