"use strict";
// Progresso de leitura compartilhado entre o computador e o iPhone: a parte que aparece na tela.
// ESTE ARQUIVO É O MESMO no Fala tu. do Windows (static/) e no app do iPhone: mudou num, copie para o outro.
// Quem conversa com a nuvem é o progresso.py (Windows) ou o js/progresso.js (iPhone); aqui só se pergunta a /api/progresso.
window.Sinc = (() => {
  const TEXTOS = {
    sincronizado: s => `Progresso sincronizado às ${hora(s.ok_em)}`,
    sincronizando: () => "Sincronizando o progresso…",
    pendente: () => "Alterações pendentes: vão em instantes",
    "sem-conexao": s => "Sem conexão." + (s.pendentes ? " O progresso está guardado aqui e vai sozinho quando a internet voltar." : ""),
    falha: s => `Não consegui sincronizar: ${s.erro}`,
    desligado: s => s.erro || "Toque em “Puxar da nuvem” uma vez para ligar a sincronização da leitura neste aparelho.",
  };
  const hora = t => new Date(t * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const ICONE = `<svg viewBox="0 0 24 24"><path d="M4.5 11a7.5 7.5 0 0 1 13-4.5L20 9M20 4v5h-5M19.5 13a7.5 7.5 0 0 1-13 4.5L4 15M4 20v-5h5"/></svg>`;
  let st = null, marca = null, forcando = false, timer = null, tVista = null, inicioLeitura = 0, abertoEm = 0;
  let gesto = false;                  // a pessoa mexeu na tela deste documento: só assim uma rolagem conta como página lida
  const seguindo = {};       // aparelho -> quando chegou a última página dele: vindo uma atrás da outra (está lendo em voz alta lá), avisa só na primeira
  const mostradas = {};      // doc -> última novidade que já apareceu na tela
  let vista = null, deixada = null;   // página rolada (sem mudar a leitura) / novidade que chegou enquanto a voz lia aqui
  let rolouSozinho = null;            // altura em que o irParaVista deixou a tela: parada ali, a pessoa não rolou

  // ---------- montagem ----------
  const botao = `<button class="icone sinc-bt" data-sinc aria-label="Sincronização do progresso de leitura" hidden>${ICONE}</button>`;
  $(".barra-esq").insertAdjacentHTML("beforeend", botao);
  $(".topo-biblioteca h1").insertAdjacentHTML("afterend", botao);
  $('#lateral [data-acao="biblioteca"]').insertAdjacentHTML("afterend", `<button data-sinc-agora hidden>${ICONE}Sincronizar progresso de leitura agora</button>`);
  $("#motores").insertAdjacentHTML("afterend", `<div id="sincTexto" class="sinc-texto" role="status" hidden></div>`);
  document.body.insertAdjacentHTML("beforeend", `<dialog id="dlgSinc">
    <h2>Progresso de leitura</h2>
    <p class="ajuda">A página em que você parou é a mesma no computador e no iPhone. Isso acontece sozinho, sem apertar nada.</p>
    <p id="sincSituacao" class="sinc-situacao" tabindex="-1" autofocus></p>
    <div class="acoes"><button class="bt-sec" data-fechar>Fechar</button><button class="bt" data-sinc-agora>Sincronizar progresso de leitura agora</button></div>
  </dialog>`);
  document.addEventListener("click", e => {
    if (e.target.closest("[data-sinc-agora]")) { if (e.target.closest("#lateral") && typeof menuCel === "function") menuCel(false); agora(); }
    else if (e.target.closest("[data-sinc]")) { mostrar(); $("#dlgSinc").showModal(); }
  });

  function mostrar() {
    const s = forcando ? { ...st, estado: "sincronizando" } : st;
    if (!s) return;
    // desligado no computador (sem a ponte): não há o que o usuário possa fazer ali, então nada aparece
    const some = s.estado === "desligado" && !window.Local, texto = TEXTOS[s.estado](s);
    $$("[data-sinc], [data-sinc-agora], #sincTexto").forEach(e => { if (!e.closest("dialog")) e.hidden = some; });
    $$("[data-sinc]").forEach(b => { b.dataset.estado = s.estado; b.title = texto; });
    for (const id of ["#sincTexto", "#sincSituacao"]) { const e = $(id); if (e.textContent !== texto) e.textContent = texto; e.dataset.estado = s.estado; }
    $$("[data-sinc-agora]").forEach(b => { b.disabled = forcando; });
  }

  // aviso com um botão ("Ir para lá")
  function oferecer(msg, rotulo, fn) {
    toast(msg, false, 12000);
    const b = document.createElement("button"); b.className = "toast-acao"; b.textContent = rotulo;
    b.addEventListener("click", () => { $("#toast").hidden = true; fn(); });
    $("#toast").append(b);
  }

  // ---------- acompanhar ----------
  async function verificar() {
    clearTimeout(timer);
    const id = $("#telaLeitor").hidden ? "" : leitor.doc?.info.id || "", idx = leitor.idx;
    // acabou de mudar de página aqui (talvez ainda sem gravar): isso vale mais que a novidade, que espera a próxima consulta
    const mexeu = () => leitor._salvar || leitor._gravando || tVista || leitor.idx !== idx;
    try {
      st = await api(`/api/progresso?doc=${id}&oculta=${document.hidden ? 1 : 0}`);
      mostrar(); window.Relogio?.aoSaber(st);
      const n = st.doc?.novidade;
      if (n && id === leitor.doc?.info.id && mostradas[id] !== n.id && (leitor.tocando || !mexeu())) {
        mostradas[id] = n.id;
        if (!n.aplicada || leitor.tocando || JSON.stringify([n.pos, n.vista || null]) === JSON.stringify([st.doc.pos, st.doc.vista || null])) novidade(n);   // senão: já se leu aqui depois dela
      }
      if (marca !== null && marca !== st.marca && !$("#telaBiblioteca").hidden && !$(".doc.opcoes-abertas")) await mostrarBiblioteca();
      marca = st.marca;
    } catch (e) { if (e.status === 404 || e.status === 405) return; }   // servidor antigo ainda aberto: sem sincronização até reabrir
    timer = setTimeout(verificar, document.hidden ? 15000 : 2000);
  }

  const indice = pos => leitor.frases.findIndex(f => f.p === pos.pagina && f.i === pos.frase);
  const naTela = () => vista ? vista.pagina : leitor.frases[leitor.idx]?.p ?? 0;
  // vai para uma posição sem contar como leitura feita aqui
  function levar(pos, v, tocar = false) {
    const i = indice(pos); if (i < 0) return;
    leitor.irPara(i, tocar);
    clearTimeout(leitor._salvar); leitor._salvar = null;
    window.Local?.esquecerPosicao(leitor.doc.info.id, pos);   // só no iPhone: não foi lida aqui, então não pode voltar na próxima abertura
    vista = null; gesto = false; if (v && !tocar) irParaVista(v);
  }
  // chegou a página de outro aparelho para o documento que está aberto
  function novidade(n) {
    const pagina = n.vista?.pagina ?? n.pos.pagina, texto = leitor.ehTexto, onde = texto ? "outro ponto" : `pág. ${pagina + 1}`;
    const no = n.nome === "PC" ? "no computador" : `no ${n.nome}`, i = indice(n.pos), mudaPagina = texto ? i !== leitor.idx : pagina !== naTela();
    const repetido = Date.now() - (seguindo[n.nome] || 0) < 60000; seguindo[n.nome] = Date.now();
    if (n.aplicada && !leitor.tocando && !(texto && leitor.txt.editando)) {
      const antes = leitor.idx, estava = naTela();
      levar(n.pos, n.vista);
      const msg = `Continuando ${texto ? "de onde" : `da pág. ${pagina + 1}, onde`} você parou ${no}.`;
      if (mudaPagina && !repetido) oferecer(msg, texto ? "Voltar" : `Voltar para a pág. ${estava + 1}`, () => { leitor.irPara(antes); if (!texto && estava !== leitor.frases[antes]?.p) irParaVista({ pagina: estava, desl: .5 }); });
      else if (Date.now() - abertoEm < 4000) toast(msg, false, 5000);
      return;
    }
    if (!mudaPagina) { if (n.aplicada) deixada = n; return; }
    // apertou play antes de a página nova chegar: segue de lá, com volta
    if (n.aplicada && leitor.tocando && Date.now() - inicioLeitura < 15000 && (n.lido || 0) * 1000 < inicioLeitura) {
      const antes = leitor.idx;
      levar(n.pos, null, true);
      oferecer(`Continuando ${texto ? "de onde" : `da pág. ${pagina + 1}, onde`} você parou ${no}.`, "Voltar", () => leitor.irPara(antes, true));
      return;
    }
    if (n.aplicada) deixada = n;             // a voz está lendo aqui: não tira a pessoa do lugar
    if (leitor.tocando && repetido) return;
    oferecer(`Você ${n.aplicada ? "está" : "tinha parado"} ${texto ? "em outro ponto" : `na pág. ${pagina + 1}`} ${no}.`, texto ? "Ir para lá" : `Ir para a ${onde}`, () => { deixada = null; leitor.irPara(i, leitor.tocando); });
  }

  async function agora() {
    if (forcando) return;
    forcando = true; mostrar();
    let r = null;
    const d = $("#dlgSinc");
    try { await descarregar(); r = st = await api("/api/progresso/sincronizar", { method: "POST" }); } catch {}
    forcando = false; mostrar();
    if (r?.enviados === undefined) { if (d.open && r) return; toast(r ? TEXTOS[r.estado](r) : "Não consegui sincronizar agora. Tente de novo.", true, 8000); return; }
    if (d.open) d.close();                 // o aviso apareceria atrás dela
    const q = (n, um, mais) => n ? [n === 1 ? um : `${n} ${mais}`] : [];
    const partes = [...q(r.enviados, "1 leitura enviada", "leituras enviadas"), ...q(r.recebidos, "1 recebida", "recebidas")];
    toast(`Progresso sincronizado${partes.length ? ": " + partes.join(" e ") : ". Já estava tudo em dia"}.`, false, 5000);
    await verificar();
  }

  // ---------- página rolada sem mudar a leitura ----------
  for (const ev of ["wheel", "touchmove", "mousedown", "keydown"]) document.addEventListener(ev, e => {
    if (ev === "keydown" ? !/^(Page|Arrow|Home$|End$| $)/.test(e.key) : !e.target.closest?.("#leitura")) return;
    gesto = true; clearTimeout(leitor._garantiaRolagem);   // quem manda na rolagem agora é a pessoa
  }, { capture: true, passive: true });
  function irParaVista(v) {
    const pag = leitor.paginasEl?.[v.pagina]; if (!pag || leitor.ehTexto) return;
    vista = v;
    const cont = $("#leitura"), rc = cont.getBoundingClientRect(), r = pag.getBoundingClientRect();
    clearTimeout(leitor._garantiaRolagem); leitor._rolandoSozinho = Date.now();
    cont.scrollTo({ top: cont.scrollTop + r.top - rc.top + r.height * v.desl - rc.height / 2, behavior: "instant" });
    rolouSozinho = cont.scrollTop;
    leitor.rolagemManual = true; $("#voltarLeitura").hidden = false;
    $("#contaPagina").textContent = `${v.pagina + 1} / ${leitor.doc.paginas.length}`;
  }
  async function guardarVista() {
    clearTimeout(tVista); tVista = null;
    const d = leitor.doc, f = leitor.frases[leitor.idx]; if (!d || d.tipo !== "pdf" || leitor.tocando || $("#telaLeitor").hidden) return;
    const cont = $("#leitura"), rc = cont.getBoundingClientRect(), meio = rc.top + rc.height / 2;
    if (vista && rolouSozinho !== null && Math.abs(cont.scrollTop - rolouSozinho) < 5) return;
    const pag = leitor.paginasEl?.find(p => { const b = p.getBoundingClientRect(); return b.top <= meio && b.bottom >= meio; }); if (!pag) return;
    const b = pag.getBoundingClientRect(), r = leitor.retanguloAtual();
    const nova = !r || r.bottom <= rc.top || r.top >= rc.bottom ? { pagina: +pag.dataset.p, desl: Math.round((meio - b.top) / b.height * 1000) / 1000 } : null;
    if (nova && !gesto) return;            // o app rolou sozinho (girou a tela, trocou de documento): não é leitura
    if (nova && vista ? nova.pagina === vista.pagina && Math.abs(nova.desl - vista.desl) < 0.02 : !nova && !vista) return;
    vista = nova; rolouSozinho = null;
    if (nova) { leitor.rolagemManual = true; $("#voltarLeitura").hidden = false; $("#contaPagina").textContent = `${nova.pagina + 1} / ${d.paginas.length}`; }
    await jsonPost(`/api/documentos/${d.info.id}/posicao`, { pagina: f?.p || 0, frase: f?.i || 0, o: f?.o, vista: nova }, "PUT", { keepalive: true }).catch(() => {});
  }

  // grava o que ainda esperava: primeiro a leitura, depois a página rolada (que fica junto dela)
  async function descarregar() { await leitor.gravarPosicaoJa(); if (tVista) await guardarVista(); }
  // saindo do app: grava e manda já
  async function sair() {
    await descarregar();
    api("/api/progresso/ja", { method: "POST", keepalive: true }).catch(() => {});
  }
  document.addEventListener("visibilitychange", () => document.hidden ? sair() : verificar());
  addEventListener("pagehide", sair);
  addEventListener("online", () => { api("/api/progresso/ja", { method: "POST" }).catch(() => {}); setTimeout(verificar, 500); });
  verificar();

  // ---------- o que o app.js chama ----------
  return {
    agora, verificar,
    /** Antes de abrir um documento: se a última conversa não é de agora há pouco, confere a página nova (sem travar a abertura). */
    async antesDeAbrir() {
      if (!st || ["desligado", "sem-conexao", "falha"].includes(st.estado) || Date.now() / 1000 - (st.ok_em || 0) < 6) return;
      await Promise.race([api("/api/progresso/sincronizar", { method: "POST" }).catch(() => {}), new Promise(ok => setTimeout(ok, 1500))]);
    },
    aoSair: descarregar,
    aoAbrir(info) { vista = deixada = null; gesto = false; abertoEm = Date.now(); if (info.vista) irParaVista(info.vista); verificar(); },
    aoRolar() { clearTimeout(tVista); if (!leitor.tocando) tVista = setTimeout(guardarVista, 1200); },
    aoTocar(continuando) {
      if (!continuando) inicioLeitura = Date.now();
      clearTimeout(tVista); tVista = null;
      const v = vista, f = leitor.frases[leitor.idx]; vista = null;
      if (!v || !f || v.pagina === f.p) return;
      const i = leitor.frases.findIndex(x => x.p >= v.pagina); if (i < 0) return;
      oferecer(`Lendo da pág. ${f.p + 1}, onde a voz parou.`, `Ler da pág. ${leitor.frases[i].p + 1}`, () => leitor.irPara(i, true));
    },
    async aoPausar() {
      if (deixada) { deixada = null; leitor.salvarPosicao(); }   // a leitura que continuou aqui é a mais recente
      await leitor.gravarPosicaoJa();
      api("/api/progresso/ja", { method: "POST" }).catch(() => {});
    },
  };
})();
