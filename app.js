"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const PAUSA_FINAL = 0.18;           // silêncio que o servidor põe no fim de cada frase
const CHARS_POR_SEG = 14.5;         // ritmo médio da fala a 1x (estimativa de tempo)
const JANELA_FRASES = 80;           // frases que o servidor gera à frente (a atual primeiro)...
const JANELA_CHARS = 9000;          // ...ou até este tanto de texto, o que vier primeiro
const BLOBS_A_FRENTE = 8;           // frases já baixadas do servidor, prontas para tocar sem intervalo
const ALMOFADA_S = 3.5;             // segundos de escuta a juntar à frente (velocidade alta) antes de tocar, se o motor não anda folgado
const VELOCIDADES = [0.5, 0.6, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];
const VEL_MIN = 0.5, VEL_MAX = 4, VEL_PASSO = 0.05;   // a velocidade livre vai de 0,5x a 4x

const PC = !!window.FALATU_PC;      // aberto num computador (lateral.js): mudam os textos, o clique e o que aparece no menu

const pref = carregarPref();
function carregarPref() {
  try { return Object.assign({ voz: "", vel: 1, cc: false, zoom: 1, lateralRecolhida: false }, JSON.parse(localStorage.getItem("falatu") || "{}")); }
  catch { return { voz: "", vel: 1, cc: false, zoom: 1, lateralRecolhida: false }; }
}
function salvarPref() { try { localStorage.setItem("falatu", JSON.stringify(pref)); } catch {} }

let vozes = [];
let statusMotores = {};

// ---------------- utilidades ----------------
function toast(msg, erro = false, ms = 4000) {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast" + (erro ? " erro" : ""); t.hidden = false;
  clearTimeout(t._t); t._t = setTimeout(() => (t.hidden = true), ms);
}
async function api(url, opt = {}) {
  const r = await fetch(url, opt);
  if (!r.ok) {
    let msg = `Erro ${r.status}`;
    try { const j = await r.json(); msg = j.detail || j.erro || msg; } catch {}
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return r.headers.get("content-type")?.includes("json") ? r.json() : r;
}
const jsonPost = (url, corpo, metodo = "POST", extra = {}) =>
  api(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), ...extra });
function fmtTempo(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
function esc(s) { return s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
// Toque duplo (dedo) ou clique duplo (mouse) num ponto de `el`: chama fn(x, y); se fn devolver true, o gesto é
// consumido (sem zoom/seleção do Safari). Um toque só e arrastar para rolar não disparam nada.
function duploToque(el, fn) {
  let ultimo = null, ini = null, mexeu = false, porToque = 0;
  el.addEventListener("touchstart", e => {
    if (e.touches.length !== 1) { ini = null; return; }
    const t = e.touches[0]; ini = { x: t.clientX, y: t.clientY }; mexeu = false;
  }, { passive: true });
  el.addEventListener("touchmove", e => {
    const t = e.touches[0]; if (ini && t && Math.hypot(t.clientX - ini.x, t.clientY - ini.y) > 10) mexeu = true;
  }, { passive: true });
  el.addEventListener("touchend", e => {
    if (!ini || mexeu || e.touches.length) { ultimo = null; return; }
    const t = e.changedTouches[0], agora = Date.now();
    if (ultimo && agora - ultimo.t < 380 && Math.hypot(t.clientX - ultimo.x, t.clientY - ultimo.y) < 40) {
      ultimo = null;
      if (fn(t.clientX, t.clientY)) { e.preventDefault(); porToque = agora; getSelection()?.removeAllRanges(); }
    } else ultimo = { t: agora, x: t.clientX, y: t.clientY };
  }, { passive: false });
  el.addEventListener("dblclick", e => {
    if (Date.now() - porToque < 800) return;   // o mesmo toque duplo já foi tratado
    if (fn(e.clientX, e.clientY)) { e.preventDefault(); getSelection()?.removeAllRanges(); }
  });
}
// "Ler daqui": no iPhone é o toque duplo (um toque só rola a página); no computador, um clique (arrastar para selecionar não conta)
function lerDaqui(el, fn) {
  if (PC) el.addEventListener("click", e => { const s = getSelection(); if (!s || s.isCollapsed) fn(e.clientX, e.clientY); });
  else duploToque(el, fn);
}
function vozAtual() { return vozes.find(v => v.id === pref.voz) || vozes[0]; }
function motorDaVoz(id) { return id.startsWith("kokoro:") ? "kokoro" : id.startsWith("nuvem:") ? "nuvem" : "xtts"; }

// ---------------- motores (status) ----------------
async function atualizarMotores() {
  try {
    const s = await api("/api/status");
    statusMotores = s.motores;
    const nomes = { nuvem: "Vozes da Microsoft", sistema: PC ? "Vozes do computador" : "Vozes do iPhone", kokoro: "Voz natural" };
    const txt = { pronto: "pronto", carregando: "carregando…", desligado: "aguardando", "sob demanda": "só quando usada", erro: "falhou", "sem internet": PC ? "sem conexão (lendo com a voz do computador)" : "sem internet (lendo com a voz do iPhone)" };
    const rapidez = k => (v => v === "pronto" && s.fila?.velocidade?.[k] ? ` · gera ${String(s.fila.velocidade[k]).replace(".", ",")}x` : "");
    $("#motores").innerHTML = Object.entries(s.motores).map(([k, v]) =>
      `<div class="m ${v}" title="${esc(s.erros[k] || "")}"><span class="ponto"></span>${nomes[k]}: ${txt[v]}${rapidez(k)(v)}</div>`).join("");
    if (Object.values(s.motores).some(v => v === "carregando" || v === "desligado")) setTimeout(atualizarMotores, 2000);
    else setTimeout(atualizarMotores, 30000);
  } catch { setTimeout(atualizarMotores, 3000); }
}

// ---------------- biblioteca ----------------
async function mostrarBiblioteca() {
  if (leitor.ehTexto && !(await leitor.txt.fecharComSeguranca())) return;   // texto editado: só sai depois de salvo
  leitor.parar();
  await leitor.gravarPosicaoJa(); await window.Sinc?.aoSair();   // o que ainda esperava para ser gravado, antes de sair do documento
  $("#telaLeitor").hidden = true; $("#telaBiblioteca").hidden = false; modoFoco(false);
  const docs = await api("/api/biblioteca");
  const filtro = $("#buscaBiblioteca").value.trim().toLowerCase();
  const lista = docs.filter(d => !filtro || d.titulo.toLowerCase().includes(filtro));
  const el = $("#listaDocs");
  if (!lista.length) {
    el.innerHTML = `<div class="vazio">${docs.length ? "Nenhum documento com esse nome." : PC ? "Sua biblioteca está vazia neste computador. Use “Puxar da nuvem” para trazer a sua, envie um PDF ou cole um texto."
      : "Sua biblioteca está vazia. Envie um PDF, cole um texto ou use “Importar do computador”."}</div>`;
    return;
  }
  el.innerHTML = lista.map(d => {
    const feitas = d._feitas ?? 0;
    return `<div class="doc" data-id="${d.id}">
      <button class="mais-doc" data-op="menu" aria-label="Opções do documento">•••</button>
      <div class="tipo">${d.tipo === "pdf" ? "PDF" : "TEXTO"}</div>
      <div class="nome">${esc(d.titulo)}</div>
      <div class="meta">${d.tipo === "pdf" ? d.paginas + " pág. · " : ""}</div>
      <div class="opcoes"><button data-op="ren">Renomear</button><button data-op="del">Apagar</button></div>
    </div>`;
  }).join("");
  // tempo estimado por documento (usa contagem de frases como aproximação)
  $$(".doc", el).forEach((card, i) => {
    const d = lista[i];
    const pagina = d.vista?.pagina ?? d.pos.pagina;   // a última página na tela, se a pessoa rolou para longe da frase lida
    const prog = d.paginas > 1 ? pagina / (d.paginas - 1) : (d.pos.frase ? 0.5 : 0);
    card.querySelector(".meta").textContent =
      `${d.tipo === "pdf" ? d.paginas + " pág. · " : ""}${pagina || d.pos.pagina || d.pos.frase ? "parou na pág. " + (pagina + 1) + (d.paginas > 1 && prog >= 0.01 ? " · " + Math.round(prog * 100) + "%" : "") : "não iniciado"}`;
    card.insertAdjacentHTML("beforeend", `<div class="barrinha"><div style="width:${Math.round(prog * 100)}%"></div></div>`);
  });
}
$("#listaDocs").addEventListener("click", async e => {
  const card = e.target.closest(".doc"); if (!card) return;
  const id = card.dataset.id, op = e.target.closest("[data-op]")?.dataset.op;
  if (op === "menu") {   // toque: as opções não dependem de passar o mouse por cima
    const abrir = !card.classList.contains("opcoes-abertas");
    $$(".doc.opcoes-abertas").forEach(c => c.classList.remove("opcoes-abertas"));
    card.classList.toggle("opcoes-abertas", abrir); return;
  }
  if (op === "del") {
    if (!confirm(`Apagar este documento deste ${AQUI}?\n\nSe ele veio da nuvem, continua nela. Para sair de todos, apague ${CASA}.`)) return;
    await api(`/api/documentos/${id}`, { method: "DELETE" }); mostrarBiblioteca(); return;
  }
  if (op === "ren") {
    const atual = card.querySelector(".nome").textContent;
    const novo = prompt("Novo nome:", atual);
    if (novo && novo.trim()) { await jsonPost(`/api/documentos/${id}/titulo`, { titulo: novo.trim() }, "PUT"); mostrarBiblioteca(); }
    return;
  }
  abrirDocumento(id);
});
$("#buscaBiblioteca").addEventListener("input", mostrarBiblioteca);

async function enviarPdf(arquivo) {
  toast(`Lendo “${arquivo.name}”…`, false, 60000);
  const fd = new FormData(); fd.append("arquivo", arquivo);
  try {
    const info = await api("/api/documentos/pdf", { method: "POST", body: fd });
    $("#toast").hidden = true;
    abrirDocumento(info.id, info.aviso);
  } catch (e) { toast(e.message, true); }
}
$("#arquivoImport").addEventListener("change", async e => {
  const arq = e.target.files[0]; e.target.value = ""; if (!arq) return;
  toast("Lendo a biblioteca do computador…", false, 600000);
  try {
    const r = await Local.importar(arq, m => toast(m, false, 600000));
    toast(resumoImport(r), r.falhas.length > 0, 12000);
    mostrarBiblioteca();
  } catch (err) { toast(err.message, true, 10000); }
});
function resumoImport(r) {
  const partes = [];
  if (r.sairam) partes.push(r.sairam === 1 ? "1 documento saiu" : `${r.sairam} documentos saíram`);
  if (r.novos) partes.push(r.novos === 1 ? "1 documento novo" : `${r.novos} documentos novos`);
  if (r.atualizados) partes.push(r.atualizados === 1 ? "1 atualizado" : `${r.atualizados} atualizados`);
  if (r.paginas) partes.push(r.paginas === 1 ? "1 página de leitura atualizada" : `${r.paginas} páginas de leitura atualizadas`);
  if (!partes.length && !r.falhas.length) partes.push("Nada mudou");
  if (r.jaExistiam) partes.push(`${r.jaExistiam} já estavam aqui`);
  if (r.falhas.length) partes.push(`${r.falhas.length} com problema: ${r.falhas.join("; ")}`);
  return partes.join(" · ").replace(/\.$/, "") + ".";
}
function abrirNuvem() {
  let c = {}; try { c = JSON.parse(localStorage.getItem("falatu_nuvem") || "{}"); } catch {}
  $("#nuvemRepo").value = c.repo || "hebertjnsm2-stack/fala-tu-biblioteca"; $("#nuvemToken").value = c.token || "";
  $("#dlgNuvem").showModal();
}
const dataHora = d => d && !isNaN(d) ? d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
const AQUI = PC ? "computador" : "iPhone", CASA = PC ? "no computador de casa" : "no computador";   // "computador de casa" = o do Fala tu. do Windows, que envia
let conferencia = null;   // o que a nuvem tem de diferente, esperando a resposta do usuário
$("#btNuvem").addEventListener("click", async () => {
  const repo = $("#nuvemRepo").value, token = $("#nuvemToken").value;
  $("#dlgNuvem").close();
  toast("Falando com o GitHub…", false, 600000);
  try {
    if (!$("#telaLeitor").hidden) await mostrarBiblioteca();   // sai da leitura: o documento aberto pode mudar ou sair
    if (!$("#telaLeitor").hidden) { $("#toast").hidden = true; return; }   // texto editado que não deu para salvar: fica nele
    await leitor.gravarPosicaoJa();
    const c = await Local.conferirNuvem({ repo, token }, m => toast(m, false, 600000));
    try { localStorage.setItem("falatu_nuvem", JSON.stringify({ repo, token })); } catch {}
    if (c.vozMicrosoft) { await carregarVozes(); atualizarMotores(); }
    if (c.muda) { $("#toast").hidden = true; perguntarIgualar(c); return; }
    const so = c.plano.soAqui.length, quando = dataHora(new Date(c.gerado));
    toast(`Este ${AQUI} já está igual à nuvem${quando ? ` (enviada em ${quando})` : ""}.`
      + (so ? ` Além dela, ${so === 1 ? "1 documento existe" : `${so} documentos existem`} só neste ${AQUI}.` : ""), false, 9000);
  } catch (err) { toast(err.message, true, 12000); }
});
// mostra o que mudaria e espera a resposta: nada é apagado nem trocado antes do "Atualizar como a nuvem"
function perguntarIgualar(c) {
  conferencia = c;
  const p = c.plano, pag = i => (i.pos?.pagina || i.pos?.frase) ? `pág. ${i.pos.pagina + 1}` : "não iniciado";
  const grupos = [
    ["saem", `Sai deste ${AQUI}`, `Não está mais na nuvem: foi apagado ${CASA}.`, x => [x.atual.titulo, x.atual.tipo === "texto" && x.atual.rev > 1 ? "Você editou este texto aqui." : pag(x.atual), true]],
    ["novos", `Entra neste ${AQUI}`, "", x => [x.d.info.titulo, pag(x.d.info), true]],
    ["mudaram", `Texto alterado ${CASA}`, "", x => [x.d.info.titulo, x.editadoAqui ? "Você também editou aqui. Marque para trocar pelo texto da nuvem e perder a sua edição." : "", !x.editadoAqui]],
    ["nomes", `Nome alterado ${CASA}`, "", x => [x.d.info.titulo, `Aqui: ${x.atual.titulo}`, true]],
    ["paginas", "Página em que você parou", "Marcado: passa a valer a página da nuvem.", x => {
      const a = pag(x.atual), n = pag(x.d.info);
      return [x.d.info.titulo, a === n ? `${n}, em outra frase` + (x.vale === "aqui" ? " · a daqui é mais recente" : "")
        : `Aqui: ${a} · Nuvem: ${n}` + (x.vale === "aqui" ? " · a daqui é mais recente" : ""), x.vale === "nuvem"];
    }],
    ["apagadosAqui", "Você apagou aqui, mas ainda está na nuvem", `Marque para trazer de volta. Para sair também da nuvem, apague ${CASA}.`, x => [x.d.info.titulo, "", false]],
    ["soAqui", `Só existe neste ${AQUI}`, "Não veio da nuvem, então fica. Marque para apagar.", x => [x.atual.titulo, pag(x.atual), false]],
  ];
  $("#igualarQuando").textContent = `A nuvem está como a biblioteca ${PC ? "do computador de casa" : "do computador"} em ${dataHora(new Date(c.gerado)) || "data desconhecida"}. Desmarque o que não quiser mudar.`;
  $("#igualarLista").innerHTML = grupos.filter(([g]) => p[g].length).map(([g, titulo, nota, linha]) =>
    `<section class="igualar-grupo"><h3>${titulo} (${p[g].length})</h3>${nota ? `<p class="ajuda">${nota}</p>` : ""}${p[g].map((x, i) => {
      const [nome, detalhe, marcado] = linha(x);
      return `<label><input type="checkbox" data-grupo="${g}" data-i="${i}"${marcado ? " checked" : ""}><span>${esc(nome)}${detalhe ? `<small>${esc(detalhe)}</small>` : ""}</span></label>`;
    }).join("")}</section>`).join("");
  $("#dlgIgualar").showModal(); $("#igualarLista").scrollTop = 0;
}
$("#btIgualar").addEventListener("click", async () => {
  const c = conferencia; if (!c) return;
  conferencia = null;
  const escolhido = {};
  $$("#igualarLista input:checked").forEach(x => { (escolhido[x.dataset.grupo] ||= []).push(c.plano[x.dataset.grupo][+x.dataset.i]); });
  $("#dlgIgualar").close();
  toast("Atualizando como a nuvem…", false, 600000);
  try {
    const r = await Local.aplicarNuvem(c, escolhido, m => toast(m, false, 600000));
    toast("Pronto: " + resumoImport(r), r.falhas.length > 0, 12000);
  } catch (err) { toast(err.message, true, 12000); }
  mostrarBiblioteca();
});
$("#arquivoPdf").addEventListener("change", e => { if (e.target.files[0]) enviarPdf(e.target.files[0]); e.target.value = ""; });
const zona = $("#telaBiblioteca");
zona.addEventListener("dragover", e => { e.preventDefault(); $("#soltar").classList.add("ativo"); });
zona.addEventListener("dragleave", () => $("#soltar").classList.remove("ativo"));
zona.addEventListener("drop", e => {
  e.preventDefault(); $("#soltar").classList.remove("ativo");
  const f = [...e.dataTransfer.files].find(f => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
  if (f) enviarPdf(f); else toast("Solte um arquivo PDF.", true);
});

// ---------------- menu lateral ----------------
document.addEventListener("click", e => {
  const b = e.target.closest("[data-acao]"); if (!b) return;
  const acao = b.dataset.acao;
  if (b.closest("#lateral")) menuCel(false);   // iPhone: a gaveta sai da frente do que a opção abre
  if (acao === "texto") { $("#tituloTexto").value = ""; $("#corpoTexto").value = ""; $("#dlgTexto").showModal(); $("#corpoTexto").focus(); }
  if (acao === "pdf") $("#arquivoPdf").click();
  if (acao === "importar") $("#arquivoImport").click();
  if (acao === "nuvem") abrirNuvem();
  if (acao === "biblioteca") mostrarBiblioteca();
  if (acao === "clonar") { $("#painelVozes").hidden = true; abrirClonagem(); }
  if (acao === "mp3") abrirMp3();
  if (acao === "iphone") abrirIphone();
  if (acao === "apagar-tudo") apagarTudo();
});
document.addEventListener("click", e => {
  if (e.target.closest("[data-fechar]")) {
    const d = e.target.closest("dialog"); if (d) d.close();
    const p = e.target.closest(".painel"); if (p) p.hidden = true;
  }
});
async function criarTexto(editar) {
  const texto = $("#corpoTexto").value;
  if (!editar && !texto.trim()) { toast("Cole algum texto primeiro.", true); return; }
  try {
    const info = await jsonPost("/api/documentos/texto", { titulo: $("#tituloTexto").value || (editar && !texto.trim() ? "Novo documento" : ""), texto, vazio_ok: editar });
    $("#dlgTexto").close();
    abrirDocumento(info.id, null, !editar, editar);
  } catch (e) { toast(e.message, true); }
}
$("#btSalvarTexto").addEventListener("click", () => criarTexto(false));
$("#btCriarEditar").addEventListener("click", () => criarTexto(true));

// ---------------- leitor ----------------
const telaBloqueada = () => document.hidden && !PC;   // no computador é só outra janela na frente: a leitura segue igual
const SEM_PLANO = { ini: -1, ate: 0, seg: 0, gerando: false, rtf: null };
const leitor = {
  doc: null, frases: [], idx: 0, tocando: false, esperando: false,
  audios: [new Audio(), new Audio()], ativo: 0, buffers: new Map(), geracao: 0,
  plano: SEM_PLANO, precisaAlmofada: false, abortos: new Map(),
  elFrases: [], zoom: pref.zoom, zoomTexto: pref.zoomTexto || 1,
  pal: -1, _palDe: -1,   // a palavra marcada (-1: só a frase) e de qual frase ela é
  get rolagemManual() { return Acompanhar.manual; }, set rolagemManual(v) { Acompanhar.manual = v; },
  get audio() { return this.audios[this.ativo]; },

  get ehTexto() { return this.doc?.tipo === "texto"; },

  async abrir(id, aviso, tocarJa, editar = false) {
    if (this.ehTexto && !(await this.txt.fecharComSeguranca())) return;   // trocar de documento com texto editado: salva antes
    this.parar(); menuCel(false);
    await this.gravarPosicaoJa(); await window.Sinc?.aoSair();   // a posição do documento que estava aberto, antes de trocar
    if (!tocarJa) await window.Sinc?.antesDeAbrir();   // a página pode ter andado em outro aparelho agora há pouco
    const d = await api(`/api/documentos/${id}`);
    this.doc = d; this.buffers.clear(); this.geracao++; this._acum = null;
    this.achatar();
    $("#tituloDoc").textContent = d.info.titulo;
    $("#telaBiblioteca").hidden = true; $("#telaLeitor").hidden = false;
    $("#aviso").hidden = !aviso; $("#aviso").textContent = aviso || "";
    this.renderizar();
    const pos = d.info.pos;
    const ini = this.frases.findIndex(f => f.p === pos.pagina && f.i === pos.frase);
    this.idx = ini >= 0 ? ini : 0;
    this._sessao = null; this.atualizarSessao();
    this._palDe = -1; this.destacar(true);
    this.atualizarTempo();
    window.Sinc?.aoAbrir(d.info); window.Relogio?.aoAbrir();
    if (this.ehTexto && editar) this.txt.entrarNaEdicao();
    else if (tocarJa && this.frases.length) this.tocar();
    if (!pref.dicaDuplo && this.frases.length && !editar) {   // novidade: avisa uma vez
      pref.dicaDuplo = 1; salvarPref();
      setTimeout(() => toast(PC ? "Dica: clique numa palavra para ler a partir dela." : "Dica: toque duas vezes numa palavra para ler a partir dela.", false, 6000), 1200);
    }
  },

  achatar() {  // páginas -> lista única de frases (g = posição na leitura inteira)
    this.frases = [];
    this.doc.paginas.forEach((p, pi) => p.frases.forEach((f, fi) => this.frases.push({ ...f, p: pi, i: fi, g: this.frases.length })));
  },

  renderizar() {
    const el = $("#leitura"); el.innerHTML = ""; this.elFrases = []; this._marcF = this._marcP = null; Acompanhar.novo();
    const texto = this.ehTexto;
    el.hidden = texto; $("#editorTexto").hidden = !texto; $("#barraTexto").hidden = !texto;
    $("#telaLeitor").classList.toggle("texto", texto);
    $("#contaPagina").hidden = this.doc.tipo !== "pdf";
    $("#segLayout").hidden = this.doc.tipo !== "pdf";
    $$("#segLayout button").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.l === "texto") === this.layoutTexto)));
    el.classList.toggle("layout-texto", this.layoutTexto);
    if (this.obs) { this.obs.disconnect(); this.obs = null; }
    if (texto) { this.txt.abrirDocumento(this.doc); return; }
    if (this.layoutTexto) { this.renderizarComoTexto(el); return; }
    {
      // Cada palavra vira uma caixa clicável: num PDF grande são centenas de milhares.
      // Por isso a página só é montada (imagem + caixas) quando chega perto da tela.
      const largura = Math.min(el.clientWidth - 48, 900) * this.zoom;
      this.paginasEl = this.doc.paginas.map((p, pi) => {
        const pag = document.createElement("div");
        pag.className = "pag"; pag.dataset.p = pi;
        pag.style.width = largura + "px"; pag.style.aspectRatio = `${p.w} / ${p.h}`;
        pag.innerHTML = `<span class="num">${pi + 1}</span>`;
        p.frases.forEach(() => this.elFrases.push({ caixas: null, pag }));
        el.appendChild(pag);
        return pag;
      });
      this.primeiraDaPagina = [];
      let g = 0;
      this.doc.paginas.forEach((p, pi) => { this.primeiraDaPagina[pi] = g; g += p.frases.length; });
      this.obs = new IntersectionObserver(ents => ents.forEach(en => {
        if (en.isIntersecting) this.montarPagina(+en.target.dataset.p);
      }), { root: el, rootMargin: "1200px" });
      this.paginasEl.forEach(p => this.obs.observe(p));
    }
  },

  // PDF só com o texto (sem o layout da página): letra grande, frases corridas, cada palavra num <span> (mesma
  // "caixa" do layout do PDF: destaque, toque duplo e busca funcionam igual)
  get layoutTexto() { return this.doc?.tipo === "pdf" && !!pref.layoutTexto; },
  renderizarComoTexto(el) {
    el.style.setProperty("--zoomTexto", this.zoomTexto);
    const NOVO = /^(Art\.|§|Par[áa]grafo|[IVXLC]+\s*[-–—.]|[a-zA-Z]\)|\d+[.)-]\s|[•●▪◦■\-–]\s|CAP[IÍ]TULO|Cap[ií]tulo|SE[ÇC][ÃA]O|Se[çc][ãa]o|T[IÍ]TULO|LIVRO)/;
    let html = "";
    this.doc.paginas.forEach((p, pi) => {
      let corpo = "", aberto = false;
      p.frases.forEach((f, fi) => {
        if (!aberto || NOVO.test(f.t)) { corpo += (aberto ? "</p>" : "") + "<p>"; aberto = true; }
        corpo += f.t.split(" ").map(w => `<span class="caixa" data-p="${pi}" data-f="${fi}">${esc(w)}</span>`).join(" ") + " ";
      });
      html += `<div class="pag" data-p="${pi}"><span class="num">Página ${pi + 1}</span>${corpo}${aberto ? "</p>" : ""}</div>`;
    });
    el.innerHTML = html;
    this.paginasEl = [...el.querySelectorAll(".pag")];
    this.primeiraDaPagina = [];
    let g = 0;
    this.doc.paginas.forEach((p, pi) => {
      this.primeiraDaPagina[pi] = g; g += p.frases.length;
      p.frases.forEach(() => this.elFrases.push({ caixas: null, pag: this.paginasEl[pi] }));
    });
  },

  montarPagina(pi) {
    const pag = this.paginasEl?.[pi]; if (!pag || pag._montada) return;
    pag._montada = true;
    if (this.layoutTexto) {   // as palavras já estão na página: só guarda quem é de qual frase
      const porFrase = [];
      for (const s of pag.querySelectorAll(".caixa")) (porFrase[+s.dataset.f] ||= []).push(s);
      this.doc.paginas[pi].frases.forEach((f, fi) => { this.elFrases[this.primeiraDaPagina[pi] + fi].caixas = porFrase[fi] || []; });
      return;
    }
    const p = this.doc.paginas[pi];
    const img = new Image(); img.decoding = "async"; img.alt = "";
    Local.imagemPagina(this.doc.info.id, pi).then(u => { img.src = u; }, () => pag.classList.add("sem-imagem"));
    img.onerror = () => pag.classList.add("sem-imagem");
    pag.prepend(img);
    const frag = document.createDocumentFragment();
    const por = (c, [x0, y0, x1, y1]) => { c.style.cssText = `left:${x0 / p.w * 100}%;top:${y0 / p.h * 100}%;width:${(x1 - x0) / p.w * 100}%;height:${(y1 - y0) / p.h * 100}%`; };
    p.frases.forEach((f, fi) => {
      const caixas = f.c.map(r => {
        const c = document.createElement("div");
        c.className = "caixa"; por(c, r);
        c.dataset.p = pi; c.dataset.f = fi;
        frag.appendChild(c); return c;
      });
      this.elFrases[this.primeiraDaPagina[pi] + fi].caixas = caixas;
    });
    pag.appendChild(frag);
    if (this.doc.caixas !== 2) {   // PDF importado antes de 24/12/2026: o destaque estava torto; acerta ao mostrar a página
      const els = p.frases.map((f, fi) => this.elFrases[this.primeiraDaPagina[pi] + fi].caixas);
      Local.caixasDaPagina(this.doc.info.id, pi, p.frases).then(certas => certas.forEach((cs, fi) => cs?.forEach((r, k) => por(els[fi][k], r)))).then(() => Acompanhar.mudou(), () => {});
    }
    if (this.frases[this.idx]?.p === pi) { this.marcar(); Acompanhar.mudou(); }   // a página chegou depois do destaque: põe as marcas nela
  },

  elDe(g) {  // elementos da frase g, montando a página se preciso
    const ef = this.elFrases[g]; if (!ef) return null;
    if (ef.pag && !ef.caixas) this.montarPagina(this.frases[g].p);
    return ef;
  },

  frasePorEl(t) {
    const p = +t.dataset.p, f = +t.dataset.f;
    return this.frases.findIndex(x => x.p === p && x.i === f);
  },

  // Quem está marcado é estado (frase `idx`, palavra `pal`); aqui ele vai para a tela, mexendo só no que mudou. Assim o destaque nunca
  // some: nem entre uma frase e outra, nem quando a página é montada depois.
  marcar() {
    const cs = this.elDe(this.idx)?.caixas || null, p = this.pal >= 0 && cs ? cs[Math.min(this.pal, cs.length - 1)] || null : null;
    if (this._marcF !== cs) { cs?.forEach(c => c.classList.add("frase")); this._marcF?.forEach(c => c.classList.remove("frase")); this._marcF = cs; }
    if (this._marcP !== p) { p?.classList.add("palavra"); this._marcP?.classList.remove("palavra"); this._marcP = p; }
  },

  destacar(rolar) {
    if (this._palDe !== this.idx) {   // frase nova. Lendo, já marca a palavra por onde a voz vai começar
      this.pal = this.tocando ? (this.inicio?.i === this.idx ? this.inicio.w : 0) : -1; this._palDe = this.idx;
    }
    if (this.ehTexto) { this.txt.destacar(); if (this.pal >= 0) this.txt.palavra(this.pal); }
    else {
      const f = this.frases[this.idx]; this.marcar(); if (!f) return;
      if (rolar || !this.rolagemManual) $("#contaPagina").textContent = `${f.p + 1} / ${this.doc.paginas.length}`;
    }
    this.legenda(this.pal);
    rolar ? Acompanhar.ir() : Acompanhar.mudou();
  },

  palavra(w) {
    if (w === this.pal && this._palDe === this.idx) return;   // chamada a cada quadro: só trabalha quando a palavra muda
    this.pal = w; this._palDe = this.idx;
    if (this.ehTexto) this.txt.palavra(w); else this.marcar();
    this.legenda(w);
    Acompanhar.mudou();
  },

  legenda(w) {
    const lg = $("#legenda"), some = !pref.cc || !this.frases.length;
    if (lg.hidden !== some) lg.hidden = some;
    if (some) return;
    const f = this.frases[this.idx];
    if (lg._f !== f) {
      lg.innerHTML = f.t.split(" ").map(x => `<span class="w">${esc(x)}</span>`).join(" ");
      lg._f = f; lg._ws = $$(".w", lg); lg._w = -1;
    }
    if (lg._w === w) return;
    lg._ws[w]?.classList.add("atual"); lg._ws[lg._w]?.classList.remove("atual"); lg._w = w;
  },

  // ---- o que o acompanhamento (acompanhar.js) precisa saber ----
  get rolagem() { return this.ehTexto ? this.txt.ed?.scroller : $("#leitura"); },
  ondeLe() { return { g: this.idx, w: this._palDe === this.idx && this.pal >= 0 ? this.pal : this.inicio?.i === this.idx ? this.inicio.w : 0 }; },
  elementoDe(g, w = 0) {
    if (this.ehTexto) return null;
    const ef = this.elDe(g), cs = ef?.caixas; return cs?.[Math.min(w, cs.length - 1)] || ef?.pag || null;
  },
  // onde está (na janela) a palavra w da frase g; null se não dá para saber ainda
  retanguloDe(g, w = 0) { return this.ehTexto ? this.txt.retanguloDe(g, w) : this.elementoDe(g, w)?.getBoundingClientRect() || null; },
  retanguloFrase(g) {
    if (this.ehTexto) return this.txt.retanguloFrase(g);
    const cs = this.elDe(g)?.caixas; if (!cs?.length) return null;
    const a = cs[0].getBoundingClientRect(), b = cs[cs.length - 1].getBoundingClientRect();
    return { top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
  },
  faixaDe(g) {   // da borda esquerda à direita da frase
    const rs = (!this.ehTexto && this.elDe(g)?.caixas || []).map(c => c.getBoundingClientRect());
    return rs.length ? { left: Math.min(...rs.map(r => r.left)), right: Math.max(...rs.map(r => r.right)) } : null;
  },
  retanguloAtual() { return this.retanguloDe(this.idx, 0); },   // o começo da frase lida
  rolarAteAtual() { Acompanhar.ir(); },

  // que palavra a voz vai dizer daqui a `ms`: diz até onde o acompanhamento olha à frente
  aFrente(ms) {
    const f = this.frases[this.idx]; if (!f || !this.tocando) return null;
    const a = this.audio, n = f.t.split(" ").length, m = this._audioDe === this.idx && !a.paused ? this.marcas() : null;
    let w = Math.max(this.pal, 0), passou = false;
    if (m) {
      const t = a.currentTime + ms / 1000 * a.playbackRate;
      while (w < n - 1 && m[w + 1] <= t) w++;
      passou = w === n - 1 && t >= (this.fimAtual || a.duration - PAUSA_FINAL);
    } else {   // voz do aparelho, ou o áudio ainda vai começar: pelo ritmo médio da fala
      const ps = f.t.split(" "); let c = ms / 1000 * CHARS_POR_SEG * pref.vel - ps[w].length - 1;
      while (c > 0 && w < n - 1) c -= ps[++w].length + 1;
      passou = c > 0;
    }
    return passou && this.idx + 1 < this.frases.length ? { g: this.idx + 1, w: 0 } : { g: this.idx, w };
  },

  // em que instante do áudio começa cada palavra da frase (tempo real nas vozes da Microsoft; nas outras, proporção do tamanho FALADO:
  // "1.250" dura como "mil duzentos e cinquenta")
  marcas() {
    const a = this.audio, f = this.frases[this.idx], k = this._marcas;
    if (k && k.f === f && k.a === a && k.dur === a.duration) return k.m;
    const ps = f.t.split(" "); let m;
    if (this.temposAtuais?.length === ps.length) m = this.temposAtuais.map(t => t - 0.04);
    else {
      const pesos = this.pesosAtuais?.length === ps.length ? this.pesosAtuais : ps.map(p => p.length + 1), total = pesos.reduce((x, y) => x + y, 0), fala = Math.max(a.duration - PAUSA_FINAL, 0.1);
      let acum = 0; m = pesos.map(p => { const t = acum / total * fala; acum += p; return t; });
    }
    this._marcas = { f, a, dur: a.duration, m };
    return m;
  },

  // a página rolou. Se foi a pessoa, o contador mostra a página que ela está vendo
  aoRolar() {
    window.Sinc?.aoRolar();
    if (!Acompanhar.rolou() || this.doc?.tipo !== "pdf" || this._contando) return;
    this._contando = requestAnimationFrame(() => {
      this._contando = 0; if (this.doc?.tipo !== "pdf" || !this.paginasEl?.length) return;
      const rc = $("#leitura").getBoundingClientRect(), meio = rc.top + rc.height / 2;
      let lo = 0, hi = this.paginasEl.length - 1;   // busca binária: um PDF tem centenas de páginas e isto roda durante a rolagem
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.paginasEl[m].getBoundingClientRect().bottom < meio) lo = m + 1; else hi = m; }
      $("#contaPagina").textContent = `${lo + 1} / ${this.doc.paginas.length}`;
    });
  },

  // ---- áudio ----
  // O servidor gera as frases num operário só, na ordem, ANTES de precisarem (plano). Aqui o navegador só:
  // 1) manda o plano (a frase atual + as seguintes) e sabe quanto já está pronto no disco;
  // 2) baixa as próximas frases já prontas (instantâneo) e deixa a seguinte carregada num 2º elemento de áudio,
  //    para a troca de frase não ter intervalo;
  // 3) se o motor não anda folgado, junta uns segundos de áudio à frente antes de tocar (e diz isso na tela).
  async buscarAudio(i) {
    if (this.buffers.has(i)) return this.buffers.get(i);
    const ger = this.geracao, voz = pref.voz, ctl = new AbortController();
    this.abortos.set(i, ctl);  // se o pedido deixar de valer (pulou de frase, trocou de voz), o servidor larga o trabalho
    const p = (async () => {
      for (;;) {
        try {
          const r = await fetch("/api/falar", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ texto: this.frases[i].t, voz }), signal: ctl.signal });
          if (r.status === 503) {                 // motor carregando: espera e tenta de novo
            const j = await r.json();
            this.mensagemEspera = j.erro;
            if (j.estado === "erro") throw new Error(j.erro);
            await new Promise(ok => setTimeout(ok, 2000));
            if (ger !== this.geracao || ctl.signal.aborted) throw new Error("cancelado");
            continue;
          }
          if (!r.ok) {
            let msg = "Falha ao gerar a voz desta frase.";
            try { msg = (await r.json()).erro || msg; } catch {}
            throw new Error(msg);
          }
          this.mensagemEspera = null;
          const pesos = (r.headers.get("X-Pesos") || "").split(",").map(Number).filter(n => n > 0);
          const tempos = (r.headers.get("X-Tempos") || "").split(",").filter(x => x !== "").map(Number);
          const fim = +r.headers.get("X-Fim") || null;   // vozes da Microsoft: fim da fala (o MP3 traz silêncio depois)
          return { url: URL.createObjectURL(await r.blob()), pesos, tempos, fim };
        } catch (e) {
          this.buffers.delete(i);
          throw e.name === "AbortError" ? new Error("cancelado") : e;
        } finally { if (this.abortos.get(i) === ctl) this.abortos.delete(i); }
      }
    })();
    this.buffers.set(i, p);
    return p;
  },

  // manda ao servidor o que gerar à frente (a frase atual primeiro) e guarda o quanto já está pronto
  planejar() {
    if (!this.frases.length || !this.doc) return Promise.resolve(null);
    if (this.ehTexto && this.txt.frasesVelhas()) return Promise.resolve(null);   // texto editado: as frases à frente podem ter mudado
    if (this._planejando)  // já tem um pedido no ar: se ele foi feito para outra frase, faz outro logo depois
      return this._planejandoIni === this.idx ? this._planejando : this._planejando.then(() => this.planejar());
    const ger = this.geracao, voz = pref.voz, ini = this.idx;
    this._planejandoIni = ini;
    const textos = []; let chars = 0;
    for (let k = ini; k < this.frases.length && textos.length < JANELA_FRASES && chars < JANELA_CHARS; k++) {
      textos.push(this.frases[k].t); chars += this.frases[k].t.length;
    }
    this._planejando = (async () => {
      try {
        const r = await fetch("/api/preparar", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ voz, textos }) });
        if (r.status === 503) { try { this.mensagemEspera = (await r.json()).erro; } catch {} return null; }
        if (!r.ok) return null;
        const j = await r.json();
        if (ger !== this.geracao) return null;
        this.mensagemEspera = null;
        this.plano = { ini, ate: ini + j.prontas, seg: j.segundos, gerando: j.gerando, rtf: j.velocidade };
        this.antecipar();
        return this.plano;
      } catch { return null; }
      finally { this._planejando = null; }
    })();
    return this._planejando;
  },

  // baixa as próximas frases que o servidor já deixou prontas e carrega a seguinte no 2º elemento de áudio
  antecipar() {
    if (this.ehTexto && this.txt.frasesVelhas()) return;
    for (let k = 1; k <= BLOBS_A_FRENTE; k++) {
      const i = this.idx + k;
      if (i >= this.frases.length) break;
      if (i < this.plano.ate && !this.buffers.has(i)) this.buscarAudio(i).then(() => this.prepararProximo(), () => {});
    }
    this.prepararProximo();
  },

  prepararProximo() {
    const i = this.idx + 1, p = this.buffers.get(i), b = this.audios[1 - this.ativo], ger = this.geracao;
    if (!p || b._i === i) return;
    p.then(a => {
      if (ger !== this.geracao || this.idx + 1 !== i || b._i === i || b === this.audio) return;
      b._i = i; b.src = a.url; b.load();
    }).catch(() => {});
  },

  soltar(i) {  // esquece o áudio baixado da frase i (e o que estiver carregado nos elementos de áudio)
    this.abortos.get(i)?.abort(); this.abortos.delete(i);
    const p = this.buffers.get(i); this.buffers.delete(i);
    this.audios.forEach(a => { if (a._i === i) a._i = null; });
    if (p) p.then(a => URL.revokeObjectURL(a.url)).catch(() => {});
  },

  limparAntigos() {
    for (const i of [...this.buffers.keys()])
      if (i < this.idx - 2 || i > this.idx + BLOBS_A_FRENTE + 2) this.soltar(i);
  },

  // Motor sem folga: espera juntar alguns segundos de áudio à frente, em vez de travar a cada frase.
  async acumular(i, ger) {
    const alvo = pref.vel > 1.25 ? ALMOFADA_S : 1.2;   // segundos de escuta
    const t0 = Date.now();
    for (;;) {
      await this.planejar();                           // situação atual do servidor (também completa o plano)
      if (ger !== this.geracao || i !== this.idx || !this.tocando) return false;
      const p = this.plano;
      const rapido = !p.rtf || p.rtf >= pref.vel * 1.3;  // se o motor nem acompanha a velocidade, esperar não adianta
      if (p.ini !== i || p.seg / pref.vel >= alvo || !p.gerando || !rapido || Date.now() - t0 > 8000) return true;
      this.esperando = true; this.ui();
      await new Promise(ok => setTimeout(ok, 300));
    }
  },

  async tocar(seguindo = false) {   // seguindo: só passou para a próxima frase
    if (this.ehTexto) {
      // editando: se o usuário mexeu no cursor/texto desde a última leitura, começa DO CURSOR (leitura que já está tocando segue em frente)
      const doCursor = this.txt.editando && this.txt.caretMudou && !this.tocando;
      if (doCursor || this.txt.frasesVelhas()) {         // texto editado: salva e refaz as frases antes de ler
        this.tocando = true; this.esperando = true; this.ui();
        const ok = await this.txt.prepararLeitura(doCursor);
        if (!this.tocando) return;                       // pausou enquanto salvava
        if (!ok) { this.pausar(); return; }
        this.esperando = false;
      }
    }
    if (!this.frases.length) { if (this.ehTexto) toast("Ainda não há texto para ler. Clique em “Editar texto” e digite ou cole algo."); this.pausar(); return; }
    this.tocando = true; this.ui();
    window.Sinc?.aoTocar(seguindo);
    const i = this.idx, ger = this.geracao;
    this.atualizarSessao();
    const w0 = this.inicio?.i === i ? this.inicio.w : 0;   // toque duplo numa palavra: a frase começa dela
    this.palavra(w0);   // retomou, ou a voz ainda vai ser gerada: a marca já está onde ela vai começar
    this.inicio = null;
    if (pref.voz.startsWith("sistema:")) { this.esperando = false; this.ui(); this.falarSistema(i, ger, w0); return; }
    if (pref.voz.startsWith("nuvem:") && Local.microsoft.semRede() && !this.buffers.has(i) && !telaBloqueada()) { this.lerSemRede(i, ger, w0); return; }
    if (document.hidden) Local.registrar(`frase ${i + 1}: ${this.buffers.has(i) ? "já baixada" : "buscando"}`);
    const faltava = !this.buffers.has(i);
    this.esperando = faltava; this.ui();
    this.planejar();                                   // manda a janela ao servidor já, sem esperar
    this.fase = "frase";
    let aud, aviso = setInterval(() => { if (this.esperando) this.mostrarEspera(); }, 1500);
    try {
      aud = await this.buscarAudio(i);
      if ((faltava || this.precisaAlmofada) && !document.hidden) {   // tela bloqueada: sem esperar "almofada" (o relógio do app quase para)           // começando ou a fila secou: junta áudio à frente
        this.precisaAlmofada = false; this.fase = "almofada";
        this.esperando = true; this.ui();
        if (!(await this.acumular(i, ger))) return;
      }
    } catch (e) {
      if (e.message === "cancelado") return;
      if (pref.voz.startsWith("nuvem:") && Local.microsoft.semRede()) {
        if (ger !== this.geracao || i !== this.idx || !this.tocando) return;
        if (telaBloqueada()) {   // a voz do iPhone não funciona assim; continua quando a tela voltar
          Local.registrar(`frase ${i + 1}: sem áudio (${e.message}); parou e retoma ao desbloquear`);
          this.pausar(); this._retomar = true; return;
        }
        this.lerSemRede(i, ger, w0); return;
      }
      if (document.hidden) Local.registrar(`frase ${i + 1}: erro ${e.message}`);
      toast(e.message, true, 8000); this.pausar();
      return;
    } finally { clearInterval(aviso); }
    if (ger !== this.geracao || i !== this.idx || !this.tocando) return;
    this.esperando = false; this.ui();
    const outro = this.audios[1 - this.ativo];
    if (outro._i === i && outro.readyState >= 2) this.ativo = 1 - this.ativo;  // já carregada: sem intervalo
    else { const a0 = this.audio; a0._i = i; a0.src = aud.url; }
    const a = this.audio;
    this.audios.forEach(x => { if (x !== a) x.pause(); });
    a.defaultPlaybackRate = a.playbackRate = pref.vel; a.preservesPitch = true;
    this.pesosAtuais = aud.pesos; this.temposAtuais = aud.tempos; this._marcas = null; this._audioDe = i; this.fimAtual = aud.fim; this._encerrou = false;
    if (w0 > 0) {   // pula para a palavra tocada: tempo real (Microsoft) ou proporção do tamanho falado
      const ir = () => {
        const n = this.frases[i].t.split(" ").length;
        let t = 0;
        if (aud.tempos?.length === n) t = Math.max(aud.tempos[w0] - 0.02, 0.01);
        else if (a.duration) {
          const pesos = aud.pesos?.length === n ? aud.pesos : this.frases[i].t.split(" ").map(p => p.length + 1);
          t = pesos.slice(0, w0).reduce((s, x) => s + x, 0) / pesos.reduce((s, x) => s + x, 0) * Math.max(a.duration - PAUSA_FINAL, 0.1);
        }
        if (t > 0) { try { a.currentTime = t; } catch {} this.palavra(w0); }
      };
      a.readyState >= 1 ? ir() : a.addEventListener("loadedmetadata", ir, { once: true });
    }
    try { await a.play(); } catch { if (ger === this.geracao && i === this.idx) this.pausar(); return; }   // pulou de frase no meio: quem manda é a tentativa nova
    this.limparAntigos(); this.antecipar();
    this.salvarPosicao();
  },

  // vozes da Microsoft sem internet: lê esta frase com a voz do iPhone (a próxima tenta a Microsoft de novo depois de ~45 s)
  lerSemRede(i, ger, w0 = 0) {
    if (!this._avisouSemRede || Date.now() - this._avisouSemRede > 120000) {
      toast(PC ? "Sem conexão com as vozes da Microsoft: lendo com a voz do computador até ela voltar." : "Sem internet: lendo com a voz do iPhone até a conexão voltar.", false, 5000); this._avisouSemRede = Date.now();
    }
    this.esperando = false; this.ui(); this.falarSistema(i, ger, w0);
  },

  // ---- voz do próprio aparelho (Web Speech): sem download, destaque palavra a palavra ----
  falarSistema(i, ger, w0 = 0) {
    const f = this.frases[i]; if (!f) return;
    const todas = f.t.split(" ");
    w0 = Math.min(Math.max(w0, 0), todas.length - 1);   // toque duplo numa palavra: fala dela em diante
    const resto = todas.slice(w0).join(" ");
    const falado = Local.textoFalavel(resto);
    const palavras = todas.slice(w0), pesos = Local.pesosPalavras(resto).map(p => p < 1 ? 0 : p);   // emoji: peso 0, o destaque passa direto
    const total = pesos.reduce((a, b) => a + b, 0);
    const meu = this._falaId = (this._falaId || 0) + 1;
    const vale = () => meu === this._falaId && ger === this.geracao && this.tocando;
    if (!falado) { setTimeout(() => { if (vale()) this.aoTerminar(); }, 0); return; }   // frase só de emoji ou ícone: segue para a próxima
    const u = this._fala = new SpeechSynthesisUtterance(falado);   // guardada: o Chrome às vezes perde o "onend" de uma fala que ninguém segura
    const v = Local.vozSistema(pref.voz.startsWith("sistema:") ? pref.voz : (vozes.find(x => x.motor === "sistema")?.id || ""));
    u.lang = v?.lang || "pt-BR"; if (v) u.voice = v;
    u.rate = Math.min(Math.max(pref.vel, 0.5), 3);
    u.onboundary = e => {
      if (!vale() || e.name === "sentence") return;
      const frac = Math.min(e.charIndex / Math.max(falado.length, 1), 0.999);
      let acum = 0, w = 0;
      for (; w < palavras.length; w++) { acum += pesos[w]; if (acum / total > frac) break; }
      this.palavra(w0 + Math.min(w, palavras.length - 1));
      this.atualizarTempo(frac * resto.length / CHARS_POR_SEG / pref.vel);
    };
    u.onstart = () => { if (vale()) window.Relogio?.falou(resto.length); };
    u.onend = () => { if (vale()) this.aoTerminar(); };
    u.onerror = e => {
      if (meu !== this._falaId || e.error === "canceled" || e.error === "interrupted") return;
      toast((PC ? "O navegador" : "O iPhone") + " não conseguiu falar esta frase" + (e.error ? ` (${e.error})` : "") + ".", true); this.pausar();
    };
    this.travarTela();
    this.palavra(w0 + Math.max(pesos.findIndex(p => p), 0));
    speechSynthesis.cancel();
    setTimeout(() => { if (vale()) speechSynthesis.speak(u); }, 60);   // o iOS às vezes engole um speak() logo após cancel()
    this.salvarPosicao();
  },
  pararFalaSistema() { this._falaId = (this._falaId || 0) + 1; try { window.speechSynthesis?.cancel(); } catch {} },
  // a fala do sistema para quando a tela apaga: mantém a tela acesa enquanto lê
  async travarTela() { try { if (!this._trava && navigator.wakeLock) { this._trava = await navigator.wakeLock.request("screen"); this._trava.addEventListener("release", () => { this._trava = null; }); } } catch {} },
  soltarTela() { try { this._trava?.release(); } catch {} this._trava = null; },

  mostrarEspera() {
    const m = this.mensagemEspera;
    if (m) toast(m, false, 2500);
    else if (this.fase === "almofada")
      toast(`Juntando áudio à frente para não travar… ${Math.round(this.plano.seg || 0)} s prontos.`, false, 1800);
    else if (motorDaVoz(pref.voz) === "xtts")
      toast("Gerando a voz natural desta frase… as vozes naturais geram na velocidade da fala (frase longa ou tabela demora). As vozes principais são bem mais rápidas.", false, 2500);
    else toast("Gerando a voz desta frase…", false, 1800);
  },

  pausar() {
    const lia = this.tocando;
    this.tocando = false; this.esperando = false; this.audio.pause(); this.pararFalaSistema(); this.soltarTela(); this.ui();
    window.Relogio?.aoPausar();
    if (lia) window.Sinc?.aoPausar();   // parou: a página vai para os outros aparelhos já
  },
  parar() {
    this.pausar(); this.geracao++; this.plano = SEM_PLANO;
    for (const i of [...this.buffers.keys()]) this.soltar(i);
    this.audios.forEach(a => { a._i = null; });
  },
  alternar() { this.tocando ? this.pausar() : this.tocar(); },

  // frase anterior / próxima (com texto editado, primeiro refaz as frases e só então anda)
  passo(d) {
    if (this.ehTexto && this.txt.frasesVelhas()) { this.txt.sincronizar().then(ok => { if (ok) this.irPara(this.idx + d); }); return; }
    this.irPara(this.idx + d);
  },

  // palavra > 0: começa a frase a partir dessa palavra (toque duplo no texto)
  irPara(i, tocar = this.tocando, palavra = 0) {
    if (this.ehTexto && this.txt.frasesVelhas()) {
      this.txt.sincronizar().then(ok => { if (ok) this.irPara(i, tocar, palavra); });
      return;
    }
    if (!this.frases.length) return;
    this.idx = Math.max(0, Math.min(i, this.frases.length - 1));
    this.inicio = palavra > 0 ? { i: this.idx, w: palavra } : null;
    if (this.ehTexto) this.txt.caretMudou = false;
    this._palDe = this._audioDe = -1;   // o áudio que estava tocando não marca mais nada
    this.audio.pause(); this.pararFalaSistema(); window.Relogio?.parou(); this.geracao++; this.precisaAlmofada = true;
    for (const k of [...this.abortos.keys()]) if (k !== this.idx) this.soltar(k);  // pedidos da posição antiga não valem mais
    this.destacar(true); this.atualizarTempo(); this.salvarPosicao();
    if (tocar) this.tocar();
  },

  aoTerminar() {
    window.Relogio?.parou();            // a frase acabou: conta até o último instante dela
    if (this.ehTexto && this.txt.frasesVelhas()) { this.txt.continuarAposEdicao(); return; }   // não lê frase desatualizada
    if (this.idx >= this.frases.length - 1) { this.pausar(); toast("Fim do documento."); return; }
    this.idx++; this.destacar(); this.atualizarTempo();
    this.tocar(true);
  },

  aoTempo() {
    const a = this.audio; if (!a.duration || this._encerrou) return;   // já passou para a frase seguinte (corte do silêncio final)
    window.Relogio?.medir(a);
    if (this._audioDe !== this.idx || !this.frases[this.idx]) return;   // sobra do áudio da frase anterior: não marca palavra na frase nova
    const m = this.marcas(), t = a.currentTime;
    let w = this._palDe === this.idx && this.pal > 0 && m[this.pal] <= t ? this.pal : 0;   // parte da palavra atual em vez de recontar do começo
    while (w < m.length - 1 && m[w + 1] <= t) w++;
    this.palavra(w);
    this.atualizarTempo(a.currentTime / a.playbackRate);
    // o MP3 da Microsoft termina com ~1 s de silêncio: passa para a próxima frase logo depois da última palavra
    if (this.fimAtual && !this._encerrou && a.currentTime >= this.fimAtual + 0.15 && this.tocando) { this._encerrou = true; a.pause(); this.aoTerminar(); }
  },

  atualizarTempo(extra = 0) {
    if (!this.frases.length) { $("#tempoFeito").textContent = $("#tempoTotal").textContent = "0:00"; return; }
    const poe = (el, t) => { if (el.textContent !== t) el.textContent = t; };   // roda a cada quadro: só mexe na tela quando muda
    if (!this._acum) {
      this._acum = []; let s = 0;
      for (const f of this.frases) { this._acum.push(s); s += f.t.length; }
      this._totalChars = s;
    }
    if (this._acumDoc !== this.doc) { this._acum = null; this._acumDoc = this.doc; return this.atualizarTempo(extra); }
    const seg = c => c / CHARS_POR_SEG / pref.vel;
    poe($("#tempoFeito"), fmtTempo(seg(this._acum[this.idx]) + extra));
    poe($("#tempoTotal"), fmtTempo(seg(this._totalChars)));
    const b = $("#barraProg"), max = String(this.frases.length - 1); if (b.max !== max) b.max = max; if (!b._arrastando && +b.value !== this.idx) b.value = this.idx;
  },

  salvarPosicao() {
    clearTimeout(this._salvar);
    this._salvar = setTimeout(() => this.gravarPosicaoJa(), 800);
    const f = this.frases[this.idx];
    if (f && this.doc && !this.ehTexto) Local.lembrarPosicao(this.doc.info.id, { pagina: f.p, frase: f.i });   // na hora: se o app for morto antes dos 800 ms, ela volta na próxima abertura
  },
  // grava a posição que ainda estava esperando (se houver)
  async gravarPosicaoJa() {
    if (!this._salvar) return;
    clearTimeout(this._salvar); this._salvar = null;
    const f = this.frases[this.idx]; if (!f || !this.doc) return;
    if (this.ehTexto && this.txt.frasesVelhas()) return;   // texto editado: quem grava a posição é o salvamento do texto (posição no texto, não número de frase)
    this._gravando = (this._gravando || 0) + 1;
    await jsonPost(`/api/documentos/${this.doc.info.id}/posicao`, { pagina: f.p, frase: f.i, o: f.o }, "PUT", { keepalive: true }).catch(() => {});
    this._gravando--;
  },

  trocarVoz() {
    const eraTocando = this.tocando;
    this.audio.pause(); this.pararFalaSistema(); window.Relogio?.parou(); this.geracao++; this.plano = SEM_PLANO; this.precisaAlmofada = true;
    for (const i of [...this.buffers.keys()]) this.soltar(i);
    this.audios.forEach(x => { x._i = null; });
    if (eraTocando) this.tocar();
  },

  // tela bloqueada / Central de Controle: nome do documento, página, voz e o ícone do Fala tu. (como um podcast)
  atualizarSessao() {
    if (!("mediaSession" in navigator) || !this.doc || typeof MediaMetadata === "undefined") return;
    const f = this.frases[this.idx], n = this.doc.paginas?.length || 0;
    const onde = this.doc.tipo === "pdf" && f ? `Pág. ${f.p + 1} de ${n}` : `Frase ${this.idx + 1} de ${this.frases.length}`;
    const voz = (vozAtual()?.nome || "").replace(/^Microsoft\s+/, "").replace(/\s+-\s+.*$/, "");
    const chave = [this.doc.info.titulo, onde, voz].join("|");
    if (chave === this._sessao) return;   // só troca quando muda (não pisca a cada frase)
    this._sessao = chave;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: this.doc.info.titulo, artist: voz ? `${onde} · ${voz}` : onde, album: "Fala tu.",
        artwork: [{ src: "icone-512.png", sizes: "512x512", type: "image/png" }, { src: "icone-180.png", sizes: "180x180", type: "image/png" }],
      });
    } catch {}
  },

  ui() {
    const b = $("#btPlay");
    b.classList.toggle("tocando", this.tocando);
    b.classList.toggle("esperando", this.esperando);
    b.title = this.esperando ? "Gerando a voz…" : this.tocando ? "Pausar (espaço)" : "Ler (espaço)";
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = this.tocando ? "playing" : "paused";
    window.Relogio?.pintar();
  },
};

// ---------------- texto colado = documento editável ----------------
// O texto vive num editor (CodeMirror) e é a ÚNICA cópia: a voz lê as frases que o servidor tira dele (cada frase
// sabe onde começa e termina NO TEXTO), e o salvamento automático grava o texto inteiro no disco.
//   versao         conta cada alteração feita no editor
//   versaoSalva    última versão que o servidor confirmou ter gravado
//   versaoFrases   versão para a qual `leitor.frases` (posições no texto) vale; se for menor que `versao`, as
//                  frases estão "velhas": o realce segue a faixa viva do editor e a voz só avança depois de sincronizar
function criarControleDeTexto(L) {
  const t = {
    ed: null, rev: 0, versao: 0, versaoSalva: 0, versaoFrases: 0,
    emVoo: null, timer: null, retentar: null, falhas: 0, conflito: false,
    editando: false, caretMudou: false, colarNoFim: false, ignorandoCaret: false, abrindo: false,
    _palKey: null, _palIdx: -1, _palavras: [], _futuroDescartado: false,

    frasesVelhas() { return this.versao !== this.versaoFrases; },
    sujo() { return this.versao !== this.versaoSalva; },

    // ---- abrir / modos ----
    abrirDocumento(d) {
      if (!this.ed) {
        this.ed = FalaTuEditor.criarEditor($("#editorTexto"), ev => this.aoEvento(ev));
        this.montarEventos();
      }
      clearTimeout(this.timer); clearTimeout(this.retentar);
      this.abrindo = true;
      this.rev = d.info.rev ?? 1;
      this.versao = this.versaoSalva = this.versaoFrases = 0;
      this.emVoo = null; this.falhas = 0; this.conflito = false;
      this.caretMudou = false; this.colarNoFim = false; this._palKey = null; this._palIdx = -1; this._futuroDescartado = false;
      this.ed.definirTexto(d.texto);
      this.abrindo = false;
      this.definirModo(false);
      this.estado(null);
      $("#editorTexto").style.setProperty("--zoom", L.zoom);
    },

    definirModo(editando) {
      this.editando = editando; this.ed.editavel(editando);
      $("#editorTexto").classList.toggle("editando", editando);
      const b = $("#btEditar"); b.setAttribute("aria-pressed", String(editando));
      b.querySelector("span").textContent = editando ? "Concluir edição" : "Editar texto";
      $("#dicaEditor").textContent = editando ? "Ctrl+Enter lê a partir do cursor · Esc volta à leitura" : "";
    },

    entrarNaEdicao() {
      if (this.editando) { this.ed.focar(); return; }
      this.definirModo(true);
      const f = L.frases[L.idx];
      if (f && !this.frasesVelhas()) this.ed.selecionar(f.o);    // o cursor começa onde a leitura está
      this.caretMudou = false;
      this.ed.focar();
    },

    async sairDaEdicao() {
      if (!this.editando) return;
      if (this.frasesVelhas() && !(await this.sincronizar())) { toast("Não consegui salvar agora: continue editando.", true); return; }
      this.definirModo(false);
    },

    // ---- eventos do editor ----
    aoEvento(ev) {
      if (this.abrindo) return;
      if (ev.alterou) {
        this.versao++;
        if (!this.ignorandoCaret && this.editando) this.caretMudou = true;
        if (L.tocando) this.descartarFuturo();
        this.estado("pendente");
        this.agendarSalvar();
      }
      if (ev.selecionou && ev.porUsuario && this.editando) {
        this.caretMudou = true; this.colarNoFim = false;
        if (ev.ponteiro && L.tocando) this.pularParaCursor();     // clicou noutro ponto com a leitura tocando: lê dali
      }
    },

    montarEventos() {
      const el = $("#editorTexto");
      // modo leitura: toque duplo (computador: clique) numa palavra lê a partir dela
      lerDaqui(el, (x, y) => {
        if (this.editando || !L.ehTexto) return false;
        const pos = this.ed.posDe(x, y); if (pos == null || !L.frases.length) return false;
        const i = this.fraseEm(pos), f = L.frases[i]; if (!f) return false;
        let w = 0;
        for (const m of this.ed.view.state.doc.sliceString(f.o, f.e).matchAll(/\S+/g)) { if (f.o + m.index > pos) break; w++; }
        L.irPara(i, true, Math.max(w - 1, 0));
        return true;
      });
      this.ed.scroller.addEventListener("scroll", () => L.aoRolar(), { passive: true });
      document.addEventListener("visibilitychange", () => { if (document.hidden && L.ehTexto && this.sujo() && !this.conflito) this.salvarAgora(L.tocando).catch(() => {}); });
      window.addEventListener("pagehide", () => {
        if (!L.ehTexto || !this.sujo() || this.conflito) return;
        const texto = this.ed.texto(); if (texto.length > 40000) return;   // keepalive só aceita corpo pequeno; o salvamento automático já cobriu o resto
        try { fetch(`/api/documentos/${L.doc.info.id}/texto`, { method: "PUT", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto, rev: this.rev }) }); } catch {}
      });
      window.addEventListener("beforeunload", e => { if (L.ehTexto && this.sujo() && (this.falhas || this.conflito)) { e.preventDefault(); e.returnValue = ""; } });
    },

    // ---- posições ----
    fraseEm(pos) {   // índice da frase que contém a posição `pos` do texto (no espaço entre frases: a próxima)
      const f = L.frases; if (!f.length) return 0;
      let lo = 0, hi = f.length - 1, r = 0;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (f[m].o <= pos) { r = m; lo = m + 1; } else hi = m - 1; }
      if (pos > f[r].e && r + 1 < f.length) r++;
      return r;
    },
    posicaoNoTexto() { const v = this.ed.faixaFrase(); return v ? v.de : null; },

    // ---- realce da frase/palavra lidas ----
    destacar() {
      this._palKey = null; this._palIdx = -1;
      this.ed.realcarPalavra(null);
      if (this.frasesVelhas()) return;     // a faixa viva do editor já marca a frase; as posições das frases ainda não valem
      const f = L.frases[L.idx];
      this.ed.realcarFrase(f && f.e <= this.ed.tamanho() ? { de: f.o, ate: f.e } : null);
    },
    palavra(w) {
      if (this.frasesVelhas()) return;
      const key = L.idx + ":" + w; if (this._palKey === key) return;
      this._palKey = key;
      const f = L.frases[L.idx]; if (!f) return;
      if (this._palIdx !== L.idx) { this._palavras = this.palavrasDe(f); this._palIdx = L.idx; }
      const p = this._palavras[Math.min(w, this._palavras.length - 1)];
      this.ed.realcarPalavra(p ? { de: p[0], ate: p[1] } : null);
    },
    palavrasDe(f) { return [...this.ed.view.state.doc.sliceString(f.o, f.e).matchAll(/\S+/g)].map(m => [f.o + m.index, f.o + m.index + m[0].length]); },
    // onde está na janela; null = fora da parte que o editor desenhou
    retanguloEm(pos) { const a = this.ed.coords(pos); return a && { top: a.top, bottom: a.bottom, left: a.left, right: a.left + 1 }; },
    retanguloDe(g, w) {
      if (this.frasesVelhas()) { const v = g === L.idx && this.ed.faixaFrase(); return v ? this.retanguloEm(v.de) : null; }   // texto editado: vale a faixa viva da frase
      const f = L.frases[g]; if (!f || f.e > this.ed.tamanho()) return null;
      const ps = w > 0 ? (g === this._palIdx ? this._palavras : this.palavrasDe(f)) : null;
      return this.retanguloEm(ps?.length ? ps[Math.min(w, ps.length - 1)][0] : f.o);
    },
    retanguloFrase(g) {
      const f = L.frases[g]; if (!f || this.frasesVelhas() || f.e > this.ed.tamanho()) return null;
      const a = this.ed.coords(f.o), b = this.ed.coords(Math.max(f.o, f.e - 1)); return a && b && { top: a.top, bottom: b.bottom };
    },
    topoDaFrase() { const v = this.ed.faixaFrase(), f = L.frases[L.idx]; return this.ed.topoDoBloco(v ? v.de : Math.min(f?.o || 0, this.ed.tamanho())); },

    // ---- leitura em voz alta ----
    // salva, refaz as frases e (a pedido do usuário) posiciona a leitura no cursor
    async prepararLeitura(doCursor) {
      if (!(await this.sincronizar())) return false;
      if (doCursor) {
        L.idx = this.fraseEm(this.ed.selecao().cabeca); this.caretMudou = false;
        L.destacar(true); L.atualizarTempo();
      }
      return true;
    },
    async pularParaCursor() {
      if (this.frasesVelhas() && !(await this.sincronizar())) return;
      if (!L.frases.length) return;
      L.irPara(this.fraseEm(this.ed.selecao().cabeca), true);
    },
    // editou durante a leitura: o que estava preparado para as frases à frente pode ser de outro texto
    descartarFuturo() {
      if (this._futuroDescartado) return;
      this._futuroDescartado = true;
      L.plano = SEM_PLANO;
      for (const k of [...L.buffers.keys()]) if (k !== L.idx) L.soltar(k);
      L.audios.forEach(a => { if (a !== L.audio) a._i = null; });
    },
    // a frase que estava sendo lida terminou e o texto mudou: sincroniza e continua do texto ATUAL
    async continuarAposEdicao() {
      L.esperando = true; L.ui();
      const ok = await this.sincronizar();
      L.esperando = false; L.ui();
      if (!ok) { L.pausar(); toast("Leitura pausada: não consegui salvar a edição agora.", true); return; }
      if (!L.tocando) return;
      if (L.idx >= L.frases.length - 1) { L.pausar(); toast("Fim do documento."); return; }
      L.idx++; L.destacar(); L.atualizarTempo();
      L.tocar();
    },

    // ---- salvamento automático ----
    agendarSalvar() {
      clearTimeout(this.timer);
      if (this.conflito) return;
      this.timer = setTimeout(() => this.salvarAgora(L.tocando).catch(() => {}), 700);
    },
    // grava o texto inteiro (e, se `segmentar`, recebe de volta as frases). Devolve "ok", "mudou" (digitou durante o envio) ou "erro"
    async salvarAgora(segmentar) {
      if (this.conflito) return "erro";
      while (this.emVoo) { try { await this.emVoo; } catch {} }
      if (!(this.versao !== this.versaoSalva || (segmentar && this.versao !== this.versaoFrases))) return "ok";
      const snap = this.versao, doc = L.doc, id = doc.info.id;
      const texto = this.ed.texto(), pos_o = this.posicaoNoTexto();
      this.estado("salvando", segmentar ? "Salvando e preparando a leitura do texto editado…" : null);
      const envio = jsonPost(`/api/documentos/${id}/texto`, { texto, rev: this.rev, pos_o, segmentar: !!segmentar }, "PUT");
      this.emVoo = envio;
      let r;
      try { r = await envio; } catch (e) { this.emVoo = null; return this.aoFalhar(e); }
      this.emVoo = null;
      if (L.doc !== doc) return "erro";            // trocou de documento no meio do envio
      this.rev = r.rev; this.falhas = 0; clearTimeout(this.retentar);
      this.versaoSalva = Math.max(this.versaoSalva, snap);
      if (segmentar && r.paginas && snap === this.versao) this.aplicarEstrutura(r, snap);
      if (this.versao === snap) this.estado("salvo");
      else { this.estado("pendente"); this.agendarSalvar(); }
      return (segmentar ? this.versao === this.versaoFrases : this.versao === this.versaoSalva) ? "ok" : "mudou";
    },
    async sincronizar() {
      for (let n = 0; n < 6; n++) {
        clearTimeout(this.timer);
        const r = await this.salvarAgora(true);
        if (r === "ok") return true;
        if (r === "erro") return false;
      }
      return false;
    },
    aoFalhar(e) {
      if (e.status === 409) {
        this.conflito = true;
        this.estado("erro", "Outra janela alterou este texto: suas edições NÃO foram salvas. Copie o que escreveu e reabra o documento.");
        toast("Este texto foi alterado em outra janela. Suas últimas edições não foram salvas: copie-as antes de sair.", true, 12000);
        return "erro";
      }
      if (e.status === 404) { this.conflito = true; this.estado("erro", "Este documento foi apagado."); return "erro"; }
      this.falhas++;
      this.estado("erro", "Erro ao salvar — tentando de novo…");
      clearTimeout(this.retentar);
      this.retentar = setTimeout(() => this.salvarAgora(L.tocando).catch(() => {}), Math.min(15000, 1500 * 2 ** Math.min(this.falhas, 4)));
      return "erro";
    },
    // frases novas do servidor: a leitura continua na MESMA frase (acha-se pela faixa viva do editor, que acompanhou as edições)
    aplicarEstrutura(r, snap) {
      const viva = this.ed.faixaFrase();
      L.doc.paginas = r.paginas; L.doc.info = r.info; L.achatar(); L._acum = null;
      this.versaoFrases = snap; this._futuroDescartado = false;
      for (const k of [...L.buffers.keys()]) if (k !== L.idx) L.soltar(k);   // números de frase podem ter mudado: nada de áudio "à frente" antigo
      L.buffers.delete(L.idx); L.audios.forEach(a => { a._i = null; }); L.plano = SEM_PLANO;
      if (L.frases.length) L.idx = viva ? this.fraseEm(viva.de) : Math.min(L.idx, L.frases.length - 1);
      else L.idx = 0;
      if (L._audioDe >= 0) L._audioDe = L._palDe = L.idx;   // o áudio que toca é o desta frase, com o número novo
      this.destacar(); if (L.tocando && L.pal >= 0) this.palavra(L.pal);
      L.atualizarTempo();
    },
    async fecharComSeguranca() {
      clearTimeout(this.timer);
      for (let n = 0; n < 4 && this.sujo() && !this.conflito; n++) if ((await this.salvarAgora(false)) === "erro") break;
      if (!this.sujo()) return true;
      return confirm("Não consegui salvar as últimas alterações deste texto. Sair mesmo assim e perdê-las?");
    },
    estado(tipo, msg) {
      const el = $("#estadoSalvo");
      el.className = "estado-salvo" + (tipo ? " " + tipo : "");
      el.textContent = tipo === "salvo" ? "Salvo às " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
        : tipo === "salvando" ? (msg || "Salvando…") : tipo === "pendente" ? "Alterações ainda não salvas…" : tipo === "erro" ? msg : "";
    },
  };
  return t;
}
leitor.txt = criarControleDeTexto(leitor);

// Acrescenta no FIM (botão "Adicionar texto ao final" ou Ctrl+V fora do editor). Não mexe no que já existe;
// se a voz está lendo, o texto entra e a leitura continua sem o usuário perder o lugar.
function acrescentarAoFim(colado) {
  const t = leitor.txt;
  if (!colado || !colado.trim()) { toast("Nada para acrescentar: copie um texto e tente de novo.", true); return false; }
  const lendo = leitor.tocando;
  if (!lendo) t.entrarNaEdicao();
  t.ignorandoCaret = true;
  const faixa = t.ed.anexarAoFim(colado, { rolar: !lendo });
  t.ignorandoCaret = false;
  if (!faixa) return false;
  if (!lendo) t.ed.focar();
  toast(lendo ? "Texto acrescentado ao final — a leitura continua." : "Texto acrescentado ao final.", false, 2500);
  return true;
}
$("#btEditar").addEventListener("click", () => { if (leitor.ehTexto) (leitor.txt.editando ? leitor.txt.sairDaEdicao() : leitor.txt.entrarNaEdicao()); });
$("#btAoFim").addEventListener("click", async () => {
  if (!leitor.ehTexto) return;
  const t = leitor.txt;
  let colado = null;
  try { colado = await Promise.race([navigator.clipboard.readText(), new Promise((_, no) => setTimeout(() => no(new Error("tempo")), 4000))]); } catch {}
  if (colado == null) {    // o sistema não deixou ler a área de transferência: o próximo Ctrl+V vai para o fim do documento
    if (!leitor.tocando) { t.entrarNaEdicao(); t.ed.irParaFim(); }
    t.colarNoFim = true;
    toast("Agora pressione Ctrl+V: o texto será colado no final do documento.", false, 7000);
    return;
  }
  acrescentarAoFim(colado);
});
// Ctrl+V: dentro do editor cola na posição do cursor; fora dele (modo leitura) acrescenta no fim
document.addEventListener("paste", e => {
  if ($("#telaLeitor").hidden || !leitor.ehTexto || document.querySelector("dialog[open]")) return;
  if (e.target.matches?.("input, textarea")) return;
  if (leitor.txt.editando && e.target.closest?.("#editorTexto") && !leitor.txt.colarNoFim) return;
  e.preventDefault(); e.stopPropagation();
  leitor.txt.colarNoFim = false;
  acrescentarAoFim(e.clipboardData?.getData("text/plain") || "");
}, true);

leitor.audios.forEach(a => {
  a.addEventListener("ended", () => { if (a === leitor.audio) leitor.aoTerminar(); });
  for (const ev of ["error", "stalled"]) a.addEventListener(ev, () => { if (document.hidden && a === leitor.audio) Local.registrar(`áudio: ${ev}${a.error ? " " + a.error.code : ""}`); });
  a.addEventListener("timeupdate", () => { if (a === leitor.audio) leitor.aoTempo(); });
});
// quadro a quadro, só enquanto a voz toca
let animando = false;
function animar() { animando = leitor.tocando && !leitor.audio.paused; if (!animando) return; leitor.aoTempo(); requestAnimationFrame(animar); }
leitor.audios.forEach(a => { for (const ev of ["play", "playing"]) a.addEventListener(ev, () => { if (!animando) animar(); }); });

async function abrirDocumento(id, aviso, tocarJa, editar = false) {
  try { await leitor.abrir(id, aviso, tocarJa, editar); } catch (e) { toast(e.message, true); }
}

$("#btPlay").addEventListener("click", () => leitor.alternar());
$("#btAnterior").addEventListener("click", () => leitor.passo(-1));
$("#btProxima").addEventListener("click", () => leitor.passo(1));
$("#btVoltarBib").addEventListener("click", mostrarBiblioteca);
// PDF: toque duplo (computador: clique) numa palavra lê a partir dela
lerDaqui($("#leitura"), (x, y) => {
  const t = PC ? document.elementFromPoint(x, y)?.closest(".caixa") : caixaPerto(x, y); if (!t) return false;
  const i = leitor.frasePorEl(t); if (i < 0) return false;
  const w = leitor.elDe(i)?.caixas?.indexOf(t) ?? 0;
  leitor.irPara(i, true, Math.max(w, 0));
  return true;
});
// a caixa da palavra no ponto (ou a mais próxima, se o dedo caiu no espaço entre palavras/linhas)
function caixaPerto(x, y) {
  const aqui = document.elementFromPoint(x, y)?.closest(".caixa"); if (aqui) return aqui;
  const pag = document.elementFromPoint(x, y)?.closest(".pag"); if (!pag) return null;
  let melhor = null, dist = 28;   // px
  for (const c of pag.querySelectorAll(".caixa")) {
    const r = c.getBoundingClientRect();
    const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    if (d < dist) { dist = d; melhor = c; }
  }
  return melhor;
}
$("#leitura").addEventListener("scroll", () => leitor.aoRolar(), { passive: true });
$("#voltarLeitura").addEventListener("click", () => leitor.rolarAteAtual());
const barra = $("#barraProg");
barra.addEventListener("input", () => { barra._arrastando = true; });
barra.addEventListener("change", () => { barra._arrastando = false; leitor.irPara(+barra.value); });

// velocidade
// Além dos atalhos prontos, dá para escolher qualquer velocidade de 0,5x a 4x: − e + mudam de 0,05 em 0,05
// e o campo aceita o número digitado (1,35 ou 1.35).
const fmtVel = v => v.toFixed(Math.round(v * 100) % 10 ? 2 : 1);
const lerVel = t => parseFloat(String(t).replace(",", ".").replace(/x$/i, ""));
function montarVelocidades() {
  const pop = $("#popVel");
  if (!pop.querySelector(".vel-livre")) {
    pop.innerHTML = `<div class="vel-livre">
        <button data-d="-1" aria-label="Mais devagar" title="Mais devagar (−0,05)">−</button>
        <label><input id="velLivre" type="text" inputmode="decimal" autocomplete="off" aria-label="Velocidade (de 0,5 a 4)">x</label>
        <button data-d="1" aria-label="Mais rápido" title="Mais rápido (+0,05)">+</button>
      </div>
      <div class="vel-prontas">${VELOCIDADES.map(v => `<button data-v="${v}">${fmtVel(v)}x</button>`).join("")}</div>
      <div class="vel-dica">Qualquer valor de 0,5x a 4x</div>`;
    const ent = $("#velLivre");
    ent.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); ent.blur(); }   // ao sair do campo o "change" aplica o valor
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); passoVel(e.key === "ArrowUp" ? 1 : -1); }
      else if (e.key === "Escape") { ent.value = fmtVel(pref.vel); ent.blur(); pop.hidden = true; }
    });
    ent.addEventListener("change", () => definirVel(lerVel(ent.value)));
    ent.addEventListener("focus", () => ent.select());
  }
  $("#btVel").textContent = fmtVel(pref.vel) + "x";
  pop.querySelectorAll("[data-v]").forEach(b => b.classList.toggle("sel", Math.abs(+b.dataset.v - pref.vel) < 0.001));
  pop.querySelector('[data-d="-1"]').disabled = pref.vel <= VEL_MIN + 0.001;
  pop.querySelector('[data-d="1"]').disabled = pref.vel >= VEL_MAX - 0.001;
  const ent = $("#velLivre"); if (document.activeElement !== ent) ent.value = fmtVel(pref.vel);
}
function definirVel(v) {
  if (!isFinite(v) || v <= 0) { montarVelocidades(); $("#velLivre").value = fmtVel(pref.vel); toast("Digite uma velocidade de 0,5 a 4 (por exemplo 1,35).", true, 2500); return; }
  v = Math.round(Math.min(VEL_MAX, Math.max(VEL_MIN, v)) * 100) / 100;
  pref.vel = v; salvarPref(); leitor.audios.forEach(a => { a.playbackRate = a.defaultPlaybackRate = v; }); montarVelocidades(); leitor.atualizarTempo();
  $("#velLivre").value = fmtVel(v);   // mostra o valor como ficou (ex.: 9 vira 4.0)
}
function passoVel(d) { definirVel((Math.round(pref.vel / VEL_PASSO) + d) * VEL_PASSO); }
$("#btVel").addEventListener("click", e => { e.stopPropagation(); $("#popVel").hidden = !$("#popVel").hidden; if (!$("#popVel").hidden) montarVelocidades(); });
$("#popVel").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.d) { passoVel(+b.dataset.d); return; }   // − e + deixam a janelinha aberta para ir ajustando
  const v = +b.dataset.v; if (!v) return;
  definirVel(v); $("#popVel").hidden = true;
});
document.addEventListener("click", e => { if (!e.target.closest(".menu-vel")) $("#popVel").hidden = true; });

// legenda e zoom
$("#btCC").addEventListener("click", () => { pref.cc = !pref.cc; salvarPref(); $("#btCC").classList.toggle("ligado", pref.cc); leitor.legenda(-1); });
function zoom(d) {
  if (leitor.layoutTexto) {   // PDF em modo texto: muda só o tamanho da letra
    leitor.zoomTexto = pref.zoomTexto = Math.min(2.2, Math.max(0.6, +(leitor.zoomTexto + d).toFixed(2))); salvarPref();
    Acompanhar.ancorar(() => $("#leitura").style.setProperty("--zoomTexto", leitor.zoomTexto));
    return;
  }
  leitor.zoom = pref.zoom = Math.min(2.5, Math.max(0.5, +(leitor.zoom + d).toFixed(2))); salvarPref();
  if (!leitor.doc) return;
  Acompanhar.ancorar(() => {   // o trecho à vista fica à vista, na mesma altura
    if (leitor.doc.tipo === "pdf") { reajustarPaginasPdf(); return; }
    $("#editorTexto").style.setProperty("--zoom", leitor.zoom);
    leitor.txt.ed?.view.requestMeasure();   // a letra mudou de tamanho: o editor remede as linhas
  });
}
$("#btZoomMais").addEventListener("click", () => zoom(0.15));
$("#btZoomMenos").addEventListener("click", () => zoom(-0.15));

// PDF | Texto: troca o layout sem parar a leitura
$("#segLayout").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b || !leitor.doc || leitor.doc.tipo !== "pdf") return;
  const texto = b.dataset.l === "texto"; if (texto === !!pref.layoutTexto) return;
  pref.layoutTexto = texto; salvarPref();
  leitor.renderizar(); leitor.destacar(true);
});

// modo noite: só preto, cinza e texto branco. Automático = liga quando a inversão de cores do iPhone está ligada
// (aí o app usa cores "pré-invertidas", que a inversão transforma no mesmo preto/cinza/branco).
const INVERTIDO = matchMedia("(inverted-colors: inverted)");
function aplicarNoite() {
  const modo = pref.noite || "auto", inv = INVERTIDO.matches;
  const noite = modo === "sim" || (modo === "auto" && inv);
  document.documentElement.classList.toggle("noite", noite && !inv);
  document.documentElement.classList.toggle("noite-inv", noite && inv);
  $("meta[name=theme-color]")?.setAttribute("content", noite ? (inv ? "#ffffff" : "#000000") : "#16171b");
  const bt = $("#btNoite");
  bt.classList.toggle("ligado", noite);
  bt.title = PC ? (noite ? "Modo noite ligado (clique para desligar)" : "Modo noite: só preto, cinza e texto branco") : { auto: "Modo noite: automático (liga com a inversão de cores do iPhone)", sim: "Modo noite: ligado", nao: "Modo noite: desligado" }[modo];
  $("#rotNoite").innerHTML = `Modo noite <b>${{ auto: "Automático", sim: "Ligado", nao: "Desligado" }[modo]}</b>`;
}
INVERTIDO.addEventListener?.("change", aplicarNoite);
// modo foco: esconde as barras de cima (voz, velocidade, menu...) e deixa só o texto; um botãozinho no canto traz de volta
function modoFoco(ligar) {
  if (document.documentElement.classList.contains("foco") === ligar) return;
  document.documentElement.classList.toggle("foco", ligar);
  // a área de leitura mudou de tamanho: o acompanhar.js percebe e mantém o trecho lido no lugar
}
$("#btFoco").addEventListener("click", () => {
  modoFoco(true);
  if (!pref.dicaFoco) { pref.dicaFoco = 1; salvarPref(); toast(PC ? "Para mostrar os controles de novo: a setinha no canto de cima, Esc ou a tecla F." : "Para mostrar os controles de novo, toque na setinha do canto de cima.", false, 5000); }
});
$("#btMostrarBarra").addEventListener("click", () => modoFoco(false));
$("#btFocoTopo").addEventListener("click", () => $("#btFoco").click());

// celular: "Aa" abre os ajustes de leitura (PDF|Texto, letra, noite, legenda, busca) numa folha; "+" abre o menu de adicionar
function alternarFolha(bt, el, abrir = el.hidden ?? !el.classList.contains("aberta")) {
  if (el.classList.contains("ferramentas")) el.classList.toggle("aberta", abrir); else el.hidden = !abrir;
  bt.setAttribute("aria-expanded", String(abrir)); bt.classList.toggle("ligado", abrir);
}
$("#btAa").addEventListener("click", e => { e.stopPropagation(); const f = $(".ferramentas"); alternarFolha($("#btAa"), f, !f.classList.contains("aberta")); });
$("#btMais").addEventListener("click", e => { e.stopPropagation(); alternarFolha($("#btMais"), $("#menuMais"), $("#menuMais").hidden); });
document.addEventListener("click", e => {
  if (!e.target.closest(".ferramentas, #btAa") && $(".ferramentas").classList.contains("aberta")) alternarFolha($("#btAa"), $(".ferramentas"), false);
  if (!e.target.closest("#btMais") && !$("#menuMais").hidden) alternarFolha($("#btMais"), $("#menuMais"), false);
  if (!e.target.closest(".doc")) $$(".doc.opcoes-abertas").forEach(c => c.classList.remove("opcoes-abertas"));
});
document.addEventListener("keydown", e => { if (e.key === "Escape") { alternarFolha($("#btAa"), $(".ferramentas"), false); alternarFolha($("#btMais"), $("#menuMais"), false); } });
document.addEventListener("keydown", e => { if (e.key === "Escape" && document.documentElement.classList.contains("foco")) modoFoco(false); });

$("#btNoite").addEventListener("click", () => {
  if (PC) { pref.noite = $("#btNoite").classList.contains("ligado") ? "nao" : "sim"; salvarPref(); aplicarNoite(); return; }   // liga/desliga
  pref.noite = { auto: "sim", sim: "nao", nao: "auto" }[pref.noite || "auto"]; salvarPref(); aplicarNoite();
  toast({ auto: "Modo noite automático: liga sozinho quando a inversão de cores do iPhone estiver ligada.", sim: "Modo noite ligado: só preto, cinza e texto branco.", nao: "Modo noite desligado." }[pref.noite], false, 4000);
});
aplicarNoite();

// menu lateral: recolher / mostrar (botão, ou Ctrl+B). O PDF ganha a largura que o menu liberou.
function reajustarPaginasPdf() {   // quem mantém o lugar na tela é o acompanhar.js, que chama isto quando a área muda
  if (leitor.doc?.tipo !== "pdf" || leitor.layoutTexto || $("#telaLeitor").hidden) return;
  const pags = leitor.paginasEl; if (!pags?.length) return;
  const w = Math.min($("#leitura").clientWidth - 48, 900) * leitor.zoom;
  if (Math.abs(parseFloat(pags[0].style.width) - w) >= 0.5) pags.forEach(p => (p.style.width = w + "px"));
}
leitor.reajustarPaginas = reajustarPaginasPdf;

// No iPhone em pé o menu é uma gaveta por cima do conteúdo: abre ao iniciar (se não ficou recolhido), fecha sozinho
// ao escolher uma opção ou abrir um documento (sem mudar a preferência) e recolhe de vez pelo botão ou tocando fora.
const CEL = matchMedia("(max-width: 760px), (max-height: 500px) and (pointer: coarse)");   // o segundo caso é o iPhone deitado (igual no app.css)
function menuCel(abrir) { document.documentElement.classList.toggle("menu-cel", !!abrir && CEL.matches); }
function mostrarLateral(visivel) {
  pref.lateralRecolhida = !visivel; salvarPref();
  document.documentElement.classList.toggle("lateral-recolhida", !visivel);
  menuCel(visivel);
  $$("[data-lateral]").forEach(b => b.setAttribute("aria-expanded", String(visivel)));
}
function alternarLateral() {
  const aberto = CEL.matches ? document.documentElement.classList.contains("menu-cel") : !pref.lateralRecolhida;
  mostrarLateral(!aberto);
}
$$("[data-lateral]").forEach(b => b.addEventListener("click", alternarLateral));
$("#veuLateral").addEventListener("click", () => mostrarLateral(false));
mostrarLateral(!pref.lateralRecolhida);

// busca no documento
let achados = [], achadoAtual = -1;
function limparAchados() { achados = []; achadoAtual = -1; $("#buscaInfo").textContent = ""; $$(".achado").forEach(e => e.classList.remove("achado")); leitor.txt.ed?.realcarAchados([]); }
$("#buscaDoc").addEventListener("input", limparAchados);
$("#buscaDoc").addEventListener("keydown", async e => {
  if (e.key !== "Enter") return;
  const q = e.target.value.trim().toLowerCase(); if (!q) return;
  if (leitor.ehTexto && leitor.txt.frasesVelhas() && !(await leitor.txt.sincronizar())) return;   // busca no texto já editado
  if (!achados.length) achados = leitor.frases.filter(f => f.t.toLowerCase().includes(q)).map(f => f.g);
  if (!achados.length) { $("#buscaInfo").textContent = "0"; return; }
  achadoAtual = (achadoAtual + (e.shiftKey ? -1 : 1) + achados.length) % achados.length;
  $("#buscaInfo").textContent = `${achadoAtual + 1}/${achados.length}`;
  $$(".achado").forEach(x => x.classList.remove("achado"));
  leitor.rolagemManual = true;   // foi ver o achado: o acompanhamento espera
  if (leitor.ehTexto) {
    const f = leitor.frases[achados[achadoAtual]];
    leitor.txt.ed.realcarAchados([{ de: f.o, ate: f.e }]);
    leitor.txt.ed.rolarPara(f.o, "center");
  } else {
    const ef = leitor.elDe(achados[achadoAtual]);
    const alvo = ef.caixas?.[0] || ef.pag;
    (ef.caixas || []).forEach(x => x.classList.add("achado"));
    alvo.scrollIntoView({ block: "center" });
  }
  toast("Clique na frase para começar a ler dali. Enter: próxima · Shift+Enter: anterior", false, 3000);
});

// teclado
// Editando o texto: Ctrl+Enter lê a partir do cursor (ou pausa) e Esc volta à leitura. Captura antes do editor,
// que usa Ctrl+Enter para inserir linha em branco.
document.addEventListener("keydown", e => {
  if (!leitor.ehTexto || !leitor.txt.editando || $("#telaLeitor").hidden || document.querySelector("dialog[open]")) return;
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
    e.preventDefault(); e.stopPropagation();
    if (leitor.tocando) leitor.pausar(); else { leitor.txt.caretMudou = true; leitor.tocar(); }
  } else if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation(); leitor.txt.sairDaEdicao();
  }
}, true);
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b" && !document.querySelector("dialog[open]")) {
    e.preventDefault(); alternarLateral(); return;
  }
  if ($("#telaLeitor").hidden || e.target.matches("input, textarea") || e.target.isContentEditable || document.querySelector("dialog[open]")) return;
  if (e.code === "Space") { e.preventDefault(); leitor.alternar(); }
  if (e.key === "ArrowRight") leitor.passo(1);
  if (e.key === "ArrowLeft") leitor.passo(-1);
  if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) modoFoco(!document.documentElement.classList.contains("foco"));
});
document.addEventListener("keyup", e => {
  if (e.code === "Space" && e.target.matches("button") && !$("#telaLeitor").hidden && !document.querySelector("dialog[open]"))
    e.preventDefault();
});
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => leitor.tocar());
  navigator.mediaSession.setActionHandler("pause", () => leitor.pausar());
  navigator.mediaSession.setActionHandler("nexttrack", () => leitor.passo(1));
  navigator.mediaSession.setActionHandler("previoustrack", () => leitor.passo(-1));
}

// ---------------- vozes ----------------
const PREVIA = "Olá! Eu vou ler o seu material de estudo. Vamos começar?";
let previa = new Audio();
async function carregarVozes() {
  vozes = await api("/api/vozes");
  const melhor = vozes.find(v => v.id === "nuvem:pt-BR-FranciscaNeural") || vozes.find(v => v.motor === "sistema") || vozes.find(v => v.id === "kokoro:pf_dora") || vozes[0];   // Microsoft (se ligada); a lista do sistema já vem da melhor para a pior
  // versão anterior escolhia a 1ª voz em ordem alfabética (podia ser uma robótica): refaz a escolha uma vez
  if (!pref.vozMig) { pref.vozMig = 1; if (!pref.voz || pref.voz.startsWith("sistema:")) { pref.voz = ""; pref.vozAuto = true; } salvarPref(); }
  if (!vozes.find(v => v.id === pref.voz) || (pref.vozAuto && (melhor?.motor === "sistema" || melhor?.motor === "nuvem") && pref.voz !== melhor.id)) {
    pref.voz = melhor?.id; pref.vozAuto = true; salvarPref();
  }
  const v = vozAtual();
  $("#avatarVoz").textContent = v ? v.nome[0] : "?";
  $("#nomeVoz").textContent = v ? v.nome.replace(/^Microsoft\s+/, "").replace(/\s+-\s+.*$/, "") : "Voz";
  $("#btVoz").title = v ? `Voz: ${v.nome}` : "Voz";
  mostrarDiagVozes();
  const grupos = [["nuvem", "Vozes da Microsoft (mais naturais, precisam de internet)"], ["sistema", PC ? "Vozes deste computador (instantâneas)" : "Vozes do iPhone (instantâneas)"], ["kokoro", "Vozes naturais (mais bonitas, mais pesadas)"], ["clonada", "Suas vozes clonadas"], ["xtts", "Outras vozes"]];
  $("#listaVozes").innerHTML = grupos.map(([g, titulo]) => {
    const lista = vozes.filter(x => g === "clonada" ? x.tipo === "clonada" : x.tipo === "pronta" && x.motor === g);
    if (!lista.length) return "";
    return `<div class="grupo">${titulo}</div>` + lista.map(x => `
      <div class="voz ${x.id === pref.voz ? "sel" : ""}" data-id="${esc(x.id)}">
        <div class="av ${x.tipo === "clonada" ? "c" : x.genero}">${esc(x.nome[0])}</div>
        <div class="info"><div class="nome">${esc(x.nome)}</div><div class="desc">${esc(x.desc)}</div></div>
        <button class="ouvir" title="Ouvir prévia"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>
        ${x.tipo === "clonada" ? `<button class="apagar" title="Apagar voz">✕</button>` : ""}
      </div>`).join("");
  }).join("");
}
$("#btVoz").addEventListener("click", () => { $("#painelVozes").hidden = !$("#painelVozes").hidden; if (!$("#painelVozes").hidden) atualizarVozesSeMudou(); });

// ---- o que o iPhone liberou, e teste de velocidade da voz natural ----
function mostrarDiagVozes() {
  const d = Local.diagnosticoVozes();
  if (PC) {
    $("#diagVozes").innerHTML = d.pt.some(v => v.qualidade === "natural") ? ""
      : `<p>${d.pt.length ? "" : "Este navegador não tem voz em português. "}Abrindo o Fala tu. no <b>Microsoft Edge</b>, aparecem aqui também as vozes naturais da Microsoft, mesmo sem “Puxar da nuvem”.</p>`;
    return;
  }
  const linhas = d.pt.map(v => `<li><b>${esc(v.nome)}</b> · ${esc(v.idioma)} · ${{ premium: "alta qualidade", aprimorada: "alta qualidade", padrao: "padrão", robotica: "robótica" }[v.qualidade]}<br><span class="uri">${esc(v.uri)}</span></li>`).join("");
  const resumo = !d.suportado ? "Este navegador não tem voz do sistema. Use a Voz natural abaixo."
    : d.pt.length ? `O iPhone liberou <b>${d.pt.length}</b> voz(es) em português para o navegador (de ${d.total} no total).`
    : d.total ? `O iPhone liberou ${d.total} voz(es), <b>nenhuma em português</b>. Use a Voz natural abaixo.`
    : "O iPhone ainda não liberou nenhuma voz. Aguarde alguns segundos e reabra este painel.";
  $("#diagVozes").innerHTML = `<p>${resumo}</p>
    <p class="aviso-voz">As vozes <b>Aprimoradas/Premium/Siri</b> baixadas em Ajustes <b>não aparecem</b> aqui: o iOS só entrega ao Safari as vozes que já vêm instaladas. Se as vozes do iPhone soarem robóticas, use a <b>Voz natural</b> (Dora ou Alex).</p>
    <details><summary>Ver as vozes liberadas (${d.pt.length})</summary><ul>${linhas || "<li>Nenhuma.</li>"}</ul>
    <p class="uri">${d.appInstalado ? "Aberto pelo ícone da Tela de Início." : "Aberto no Safari (não pelo ícone)."}</p></details>
    <details id="regLeitura"><summary>Registro da leitura com a tela bloqueada</summary>
    <pre class="registro">${esc(Local.lerRegistro().slice(-80).reverse().join("\n") || "Nada registrado ainda.")}</pre>
    <button class="bt-sec" id="btLimparReg">Limpar registro</button></details>`;
  $("#btLimparReg").onclick = () => { Local.limparRegistro(); mostrarDiagVozes(); $("#regLeitura").open = true; };
}
async function atualizarVozesSeMudou() {
  try {
    const novas = await api("/api/vozes");
    if (novas.map(v => v.id).join("|") !== vozes.map(v => v.id).join("|")) await carregarVozes(); else mostrarDiagVozes();
  } catch {}
}
if (window.speechSynthesis) speechSynthesis.addEventListener("voiceschanged", () => atualizarVozesSeMudou());
document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizarVozesSeMudou(); });
// registro da leitura com a tela bloqueada, e retomada se parou por falta de áudio enquanto estava bloqueada
document.addEventListener("visibilitychange", () => {
  if (leitor.tocando || leitor._retomar) Local.registrar(document.hidden ? `tela bloqueada/app em segundo plano (lendo a frase ${leitor.idx + 1})` : "tela de volta");
  if (!document.hidden && leitor._retomar) { leitor._retomar = false; toast("Continuando a leitura.", false, 2500); leitor.tocar(); }
});

async function testarVozNatural() {
  const out = $("#resBench"), bt = $("#btBench");
  bt.disabled = true; out.textContent = "Preparando a voz natural…";
  const K = Local.kokoro;
  try {
    K.iniciar();
    while (K.estado !== "pronto") {
      if (K.estado === "erro") throw new Error(K.msg);
      out.textContent = K.msg || "Preparando a voz natural…";
      await new Promise(r => setTimeout(r, 400));
    }
    out.textContent = "Aquecendo…";
    await K.falar("Aquecendo o motor de voz.", "kokoro:pf_dora", null, true);
    const frases = ["Considera-se contribuinte o fornecedor que realizar operações no País, de forma habitual.",
      "As operações não onerosas serão tributadas nas hipóteses expressamente previstas nesta Lei Complementar.",
      "A alíquota de 17,5% incide sobre R$ 1.250,50, conforme o § 2º do art. 12 da LC 214/2025."];
    let seg = 0; const t0 = performance.now();
    for (const [i, f] of frases.entries()) { out.textContent = `Medindo… ${i + 1} de ${frases.length}`; seg += (await K.falar(f, "kokoro:pf_dora", null, true)).seg; }
    const rtf = seg / ((performance.now() - t0) / 1000);
    try { localStorage.setItem("falatu_bench", String(rtf)); } catch {}
    const x = rtf.toFixed(1).replace(".", ",");
    out.innerHTML = rtf >= 1.5 ? `✅ A voz natural gera <b>${x}×</b> mais rápido que a fala (${K.threads} thread${K.threads > 1 ? "s" : ""}). Pode usar sem travar.`
      : rtf >= 1 ? `🟡 Gera <b>${x}×</b> a fala. Funciona, mas pode haver pequenas pausas entre frases (melhor em velocidade 1x).`
      : `🔴 Gera só <b>${x}×</b> a fala: vai travar entre as frases neste aparelho. Prefira as vozes ${PC ? "da Microsoft" : "do iPhone"}.`;
  } catch (e) { out.textContent = "Não consegui testar: " + e.message; }
  bt.disabled = false;
}
$("#btBench").addEventListener("click", testarVozNatural);
$("#listaVozes").addEventListener("click", async e => {
  const el = e.target.closest(".voz"); if (!el) return;
  const id = el.dataset.id;
  if (e.target.closest(".apagar")) {
    if (!confirm("Apagar esta voz clonada?")) return;
    await api(`/api/vozes/${encodeURIComponent(id)}`, { method: "DELETE" });
    const eraAtual = id === pref.voz;
    await carregarVozes(); if (eraAtual) leitor.trocarVoz();
    return;
  }
  if (e.target.closest(".ouvir")) {
    const bt = e.target.closest(".ouvir"); bt.style.opacity = .5;
    const nome = vozes.find(v => v.id === id)?.nome || "";
    try {
      if (id.startsWith("sistema:")) {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(PREVIA.replace("Olá!", `Olá, eu sou ${nome}!`));
        const sv = Local.vozSistema(id); u.lang = sv?.lang || "pt-BR"; if (sv) u.voice = sv;
        setTimeout(() => speechSynthesis.speak(u), 60);
        bt.style.opacity = 1; return;
      }
      for (;;) {
        const r = await fetch("/api/falar", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texto: PREVIA.replace("Olá!", `Olá, eu sou ${nome}!`), voz: id }) });
        if (r.status === 503) { const j = await r.json(); if (j.estado === "erro") throw new Error(j.erro); toast(j.erro + " Aguarde…", false, 2000); await new Promise(ok => setTimeout(ok, 2000)); continue; }
        if (!r.ok) { let m = "Falha ao gerar a prévia."; try { m = (await r.json()).erro || m; } catch {} throw new Error(m); }
        previa.pause(); previa = new Audio(URL.createObjectURL(await r.blob())); previa.play(); break;
      }
    } catch (err) { toast(err.message, true); }
    bt.style.opacity = 1; return;
  }
  pref.voz = id; pref.vozAuto = false; salvarPref(); carregarVozes(); leitor.trocarVoz();
  const v = vozAtual();
  const bench = +localStorage.getItem("falatu_bench");
  if (v.motor === "kokoro" && bench && bench < 1) toast(`No teste, a voz natural gerou só ${bench.toFixed(1).replace(".", ",")}× a fala neste aparelho: pode travar entre as frases.`, false, 8000);
  if (v.motor === "kokoro" && Local.kokoro.estado === "desligado") { Local.kokoro.iniciar(); toast("Baixando a voz natural (só na primeira vez, ~92 MB). Pode continuar usando o app.", false, 6000); }
});

// ---------------- clonagem ----------------
const FRASES_GUIA = [
  "Como você sabe disso?", "É uma boa ideia.", "É verdade, planejamos assim.",
  "Hoje eu vou estudar direito tributário com calma.", "O imposto incide sobre a circulação de mercadorias.",
  "Nossa, que dia bonito lá fora!", "Você pode me explicar isso de novo, por favor?",
  "A prova está chegando, mas eu estou preparado.", "Primeiro a teoria, depois as questões.",
  "Eu gosto de café forte pela manhã.", "Espera aí, deixa eu pensar um pouco.", "Isso faz muito sentido para mim.",
  "O contribuinte tem o dever de pagar o tributo no prazo.", "Que notícia boa! Fiquei muito feliz.",
  "Vamos revisar o capítulo inteiro amanhã cedo.", "Não sei se entendi direito, pode repetir?",
];
let gravacao = null, audioVoz = null;
function trocarFrases() {
  const emb = [...FRASES_GUIA].sort(() => Math.random() - .5).slice(0, 4);
  $("#frasesGuia").innerHTML = emb.map(f => `<div>${esc(f)}</div>`).join("");
}
function abrirClonagem() {
  audioVoz = null; $("#nomeVoz").value = ""; $("#permVoz").checked = false; $("#arquivoVoz").value = "";
  $("#ouvirGrav").hidden = true; $("#tempoGrav").textContent = "0:00"; $("#statusGrav").textContent = "Toque para começar a gravar.";
  trocarFrases(); validarClone(); $("#dlgClonar").showModal();
}
$("#dlgClonar").addEventListener("close", () => { if (gravacao) { pararGravacao(); audioVoz = null; } });
function validarClone() { $("#btClonar").disabled = !(audioVoz && $("#permVoz").checked); }
$("#btTrocarFrases").addEventListener("click", trocarFrases);
$("#permVoz").addEventListener("change", validarClone);
$("#arquivoVoz").addEventListener("change", e => {
  const f = e.target.files[0]; if (!f) return;
  audioVoz = f; $("#ouvirGrav").src = URL.createObjectURL(f); $("#ouvirGrav").hidden = false;
  $("#statusGrav").textContent = `Arquivo: ${f.name}`; validarClone();
});
$("#btGravar").addEventListener("click", async () => {
  if (gravacao) { pararGravacao(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    const ctx = new AudioContext();
    const fonte = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const partes = [];
    const cv = $("#ondaGrav"), g = cv.getContext("2d");
    g.clearRect(0, 0, cv.width, cv.height);
    let x = 0;
    proc.onaudioprocess = ev => {
      const d = ev.inputBuffer.getChannelData(0); partes.push(new Float32Array(d));
      let pico = 0; for (const v of d) pico = Math.max(pico, Math.abs(v));
      g.fillStyle = "#ff8a3d"; const h = Math.max(2, pico * cv.height);
      g.fillRect(x, (cv.height - h) / 2, 2, h); x = (x + 3) % cv.width;
      if (x < 3) g.clearRect(0, 0, cv.width, cv.height);
    };
    fonte.connect(proc); proc.connect(ctx.destination);
    const inicio = Date.now();
    const timer = setInterval(() => {
      const s = (Date.now() - inicio) / 1000;
      $("#tempoGrav").textContent = fmtTempo(s);
      $("#statusGrav").textContent = s < 10 ? "Gravando… continue lendo (mínimo 10 s)." : s < 30 ? "Ótimo! Pode parar quando quiser (ideal: até 30 s)." : "Já está ótimo. Toque para parar.";
      if (s >= 60) pararGravacao();
    }, 250);
    gravacao = { stream, ctx, proc, partes, timer, inicio };
    $("#btGravar").classList.add("gravando");
  } catch (e) {
    toast("Não consegui acessar o microfone. Libere o acesso ao microfone para este site no navegador.", true, 7000);
  }
});
function pararGravacao() {
  const gr = gravacao; if (!gr) return; gravacao = null;
  clearInterval(gr.timer); gr.proc.disconnect(); gr.stream.getTracks().forEach(t => t.stop());
  const sr = gr.ctx.sampleRate; gr.ctx.close();
  $("#btGravar").classList.remove("gravando");
  const dur = (Date.now() - gr.inicio) / 1000;
  const total = gr.partes.reduce((a, p) => a + p.length, 0);
  const pcm = new Float32Array(total); let o = 0; for (const p of gr.partes) { pcm.set(p, o); o += p.length; }
  audioVoz = new File([wavDe(pcm, sr)], "gravacao.wav", { type: "audio/wav" });
  $("#ouvirGrav").src = URL.createObjectURL(audioVoz); $("#ouvirGrav").hidden = false;
  $("#statusGrav").textContent = dur < 10 ? "Ficou curto: grave de novo por pelo menos 10 segundos." : "Gravação pronta. Ouça abaixo e, se estiver boa, clique em Clonar.";
  if (dur < 10) audioVoz = null;
  validarClone();
}
function wavDe(pcm, sr) {
  const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return buf;
}
$("#btClonar").addEventListener("click", async () => {
  const bt = $("#btClonar"); bt.disabled = true; bt.textContent = "Clonando…";
  const fd = new FormData(); fd.append("nome", $("#nomeVoz").value.trim() || "Minha voz"); fd.append("audio", audioVoz);
  try {
    const r = await api("/api/vozes", { method: "POST", body: fd });
    pref.voz = r.id; salvarPref(); await carregarVozes(); leitor.trocarVoz();
    $("#dlgClonar").close(); toast("Voz clonada e selecionada! Abra a lista de vozes para ouvir a prévia.", false, 6000);
  } catch (e) { toast(e.message, true, 7000); }
  bt.textContent = "Clonar"; validarClone();
});

// ---------------- MP3 ----------------
let jobMp3 = null;
async function abrirMp3() {
  if (jobMp3) { $("#dlgMp3").showModal(); return; }   // ainda gerando: volta para o andamento
  if (!leitor.doc) { toast("Abra um documento primeiro (Biblioteca), depois clique em Baixar MP3.", true, 5000); return; }
  if (!vozes.length) await carregarVozes();   // clicou logo ao abrir: a lista de vozes ainda não chegou
  const gravaveis = vozes.filter(v => !Local.exportacoes.impedimento(v.id));
  $("#mp3Voz").innerHTML = gravaveis.map(v => `<option value="${esc(v.id)}">${esc(v.nome)} (${v.motor === "nuvem" ? "Microsoft" : "voz natural"})</option>`).join("");
  $("#mp3Voz").value = (gravaveis.find(v => v.id === pref.voz) || gravaveis[0]).id;
  $("#mp3Voz").disabled = false;
  const n = leitor.doc.paginas.length, pag = leitor.frases[leitor.idx]?.p ?? 0;
  $("#mp3Doc").textContent = leitor.doc.info.titulo;
  const pdf = leitor.doc.tipo === "pdf";
  $(".linha", $("#dlgMp3")).hidden = !pdf;  // texto colado: exporta tudo
  $("#mp3De").max = $("#mp3Ate").max = n;
  $("#mp3De").value = pdf ? pag + 1 : 1; $("#mp3Ate").value = pdf ? Math.min(n, pag + 1) : n;
  $("#mp3Prog").hidden = true; $("#mp3Status").textContent = ""; $("#btMp3").disabled = false; $("#btMp3").textContent = "Gerar MP3";
  estimarMp3(); $("#dlgMp3").showModal();
}
function estimarMp3() {
  const de = +$("#mp3De").value - 1, ate = +$("#mp3Ate").value - 1;
  const chars = leitor.frases.filter(f => f.p >= de && f.p <= ate).reduce((a, f) => a + f.t.length, 0);
  const dur = chars / CHARS_POR_SEG;
  const vezes = Local.velocidade($("#mp3Voz").value);   // medida neste computador; antes da 1ª leitura ainda não se sabe
  $("#mp3Estimativa").textContent = `Áudio de ~${fmtTempo(dur)}.` + (vezes ? ` Gerar leva ~${fmtTempo(dur / vezes)}.` : "");
}
for (const c of ["#mp3De", "#mp3Ate", "#mp3Voz"]) $(c).addEventListener("input", estimarMp3);
$("#btMp3").addEventListener("click", async () => {
  leitor.pausar();
  const de = +$("#mp3De").value, ate = +$("#mp3Ate").value;
  if (!de || !ate || ate < de) { toast("Confira as páginas: a final tem que ser igual ou depois da inicial.", true); return; }
  try {
    const r = await jsonPost("/api/exportar", { doc: leitor.doc.info.id, voz: $("#mp3Voz").value, de, ate });
    jobMp3 = r.job; $("#btMp3").disabled = $("#mp3Voz").disabled = true; $("#btMp3").textContent = "Gerando…"; $("#mp3Prog").hidden = false;
    acompanharMp3(r.job);
  } catch (e) { toast(e.message, true); }
});
async function acompanharMp3(job) {
  if (job !== jobMp3) return;
  let s;
  try { s = await api(`/api/exportar/${job}`); }
  catch (e) {
    $("#mp3Status").textContent = e.message;
    $("#btMp3").disabled = $("#mp3Voz").disabled = false; $("#btMp3").textContent = "Gerar MP3"; jobMp3 = null; return;
  }
  $("#mp3Prog div").style.width = (s.feitas / s.total * 100) + "%";
  $("#mp3Status").textContent = s.erro ? s.erro : s.pronto ? `Pronto! “${s.nome}” (${fmtTempo(s.seg)}) foi para a pasta Downloads.` + (s.semFala ? ` ${s.semFala} trecho(s) só com símbolos ficaram de fora.` : "")
    : s.msg || `Gerando: ${s.feitas} de ${s.total} frases… Pode usar outras janelas, mas deixe esta aba aberta.`;
  if (s.pronto) {
    const a = document.createElement("a"), url = URL.createObjectURL(Local.exportacoes.arquivo(job));
    a.href = url; a.download = s.nome; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    $("#btMp3").textContent = "Baixado"; jobMp3 = null; return;
  }
  if (s.erro) { $("#btMp3").disabled = $("#mp3Voz").disabled = false; $("#btMp3").textContent = "Gerar MP3"; jobMp3 = null; return; }
  setTimeout(() => acompanharMp3(job), 500);
}
window.addEventListener("beforeunload", e => { if (jobMp3) { e.preventDefault(); e.returnValue = ""; } });   // fechar a aba perderia o MP3
$("#btMp3Fechar").addEventListener("click", () => {
  if (jobMp3) { api(`/api/exportar/${jobMp3}`, { method: "DELETE" }); jobMp3 = null; toast("Geração do MP3 cancelada."); }
  $("#dlgMp3").close();
});

// ---------------- computador de uso compartilhado: não deixar nada para trás ----------------
async function apagarTudo() {
  const soAqui = (await api("/api/biblioteca")).filter(d => !d.h || (d.rev || 1) > 1).length;   // sem a marca de quem veio da nuvem, ou editado aqui
  if (!confirm("Apagar deste computador a biblioteca, o token do GitHub e as preferências do Fala tu.?"
    + (soAqui ? `\n\nATENÇÃO: ${soAqui} documento(s) criado(s) ou editado(s) aqui não estão na nuvem e serão perdidos.` : "")
    + "\n\nNada muda no iPhone, no computador de casa nem na nuvem.")) return;
  leitor.parar();
  if (jobMp3) { Local.exportacoes.cancelar(jobMp3); jobMp3 = null; }
  try { await Local.apagarTudo(); } catch (e) { toast("Não consegui apagar: " + e.message, true, 8000); return; }
  location.reload();
}

// ---------------- acesso pelo iPhone ----------------
const NO_COMPUTADOR = ["127.0.0.1", "localhost"].includes(location.hostname);
async function abrirIphone() {
  const s = await api("/api/rede");
  $("#redeAtiva").checked = s.ativo; mostrarRede(s); $("#dlgIphone").showModal();
}
function mostrarRede(s) {
  $("#redeInfo").hidden = !s.ativo;
  const semWifi = s.ativo ? "Não achei a Wi-Fi deste computador. Ele está conectado?" : "";
  $("#redeLink").textContent = s.link || semWifi;
  $("#redeInstalar").textContent = s.instalar || semWifi;
}
$("#redeAtiva").addEventListener("change", async e => {
  try { mostrarRede(await jsonPost("/api/rede", { ativo: e.target.checked })); }
  catch (err) { toast(err.message, true); e.target.checked = !e.target.checked; }
});
$("#dlgIphone").addEventListener("click", e => {
  const alvo = e.target.dataset?.copiar; if (!alvo) return;
  navigator.clipboard.writeText($("#" + alvo).textContent).then(() => toast("Link copiado."), () => toast("Selecione e copie o link.", true));
});
if (!NO_COMPUTADOR) $("#btIphone").hidden = true;  // aberto no iPhone: ligar/desligar o acesso só pelo computador

// ---------------- início ----------------
// avisa o servidor que a janela está aberta (ele desliga sozinho quando todas fecham)
let falhasSinal = 0;
const sinal = () => fetch("/api/ping", { method: "POST" })
  .then(r => { if (r.ok) { falhasSinal = 0; $("#desligado").hidden = true; } })
  .catch(() => { if (++falhasSinal >= 2) { $("#desligado").hidden = false; leitor.pausar(); } });
sinal(); setInterval(sinal, 15000);
montarVelocidades();
$("#btCC").classList.toggle("ligado", pref.cc);
atualizarMotores();
carregarVozes().catch(() => toast("Não consegui falar com o servidor do Fala tu.", true));
mostrarBiblioteca().catch(() => {});
