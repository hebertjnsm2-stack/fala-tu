"use strict";
// Tempo líquido de leitura em voz alta de cada documento: mede, mostra na barra e abre o histórico.
// ESTE ARQUIVO É O MESMO no Fala tu. do Windows (static/) e no app do iPhone: mudou num, copie para o outro.
// Mede pelo áudio que andou de verdade (não por um contador): pausado, carregando ou com o PDF só aberto, nada soma.
// Quem guarda e sincroniza é o tempo.py (Windows) ou o js/tempo.js (iPhone); os campos de um bloco estão explicados no
// fala-tu-voz/src/tempo.mjs.
window.Relogio = (() => {
  const EMENDA = 2000;                // ms: silêncio menor que isto (a passagem entre as frases) não abre outro trecho
  const NOTA = 5000, ENVIO = 15000;   // ms entre as cópias de segurança: neste aparelho na hora / no banco, que sincroniza
  const BLOCO_PARADO = 600000, BLOCO_TRECHOS = 120;
  const SESSAO = 300000;              // na tela, uma pausa de até 5 min continua a mesma sessão (o tempo parado não conta)
  const CHAVE = "falatu_relogio";     // o que foi lido e o banco ainda não confirmou
  const UA = navigator.userAgent, APARELHO = /iPad/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "iPad"
    : /iPhone/.test(UA) ? "iPhone" : /Android/i.test(UA) ? "celular" : window.Local ? "outro PC" : "PC";
  const ICONE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M9.5 3h5M12 3v3"/><path class="rel-ponteiro" d="M12 13.5V9.5"/></svg>`;

  // ---------- contas (só com os dados que recebem) ----------
  const dois = n => String(n).padStart(2, "0");
  const diaDe = t => { const d = new Date(t); return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`; };
  const soma = l => l.reduce((s, x) => s + x, 0);
  /** 02h15min; menos de um minuto, em segundos. */
  const texto = ms => { const s = Math.floor(ms / 1000); return s > 0 && s < 60 ? `${s}s` : `${dois(Math.floor(s / 3600))}h${dois(Math.floor(s % 3600 / 60))}min`; };
  const data = dia => dia.split("-").reverse().join("/");
  /** Os trechos lidos, em ordem e sem contar duas vezes o que dois aparelhos leram ao mesmo tempo: [{ de, ate, aps }]. */
  function trechos(blocos) {
    const todos = blocos.flatMap(b => b.t.map(([o, d]) => ({ de: b.ini + o, ate: b.ini + o + d, aps: [b.ap] }))).sort((x, y) => x.de - y.de), r = [];
    for (const t of todos) {
      const u = r.at(-1);
      if (!u || t.de >= u.ate) { r.push(t); continue; }
      u.ate = Math.max(u.ate, t.ate); if (!u.aps.includes(t.aps[0])) u.aps.push(t.aps[0]);
    }
    return r;
  }
  function sessoes(blocos) {
    const r = [];
    for (const t of trechos(blocos)) {
      const u = r.at(-1);
      if (u && t.de - u.ate <= SESSAO) { u.ate = t.ate; u.ms += t.ate - t.de; for (const a of t.aps) if (!u.aps.includes(a)) u.aps.push(a); }
      else r.push({ de: t.de, ate: t.ate, ms: t.ate - t.de, aps: [...t.aps] });
    }
    return r;
  }
  /** Tudo do painel: { total, hoje, semana, mes, media, dias: [{ dia, ms, blocos }] do mais novo para o mais antigo }. */
  function resumo(blocos, agora) {
    const porDia = new Map(); for (const b of blocos) porDia.set(b.dia, [...porDia.get(b.dia) || [], b]);
    const dias = [...porDia].map(([dia, bs]) => ({ dia, blocos: bs, ms: soma(trechos(bs).map(t => t.ate - t.de)) })).filter(d => d.ms > 0).sort((a, b) => a.dia < b.dia ? 1 : -1);
    const h = new Date(agora), hoje = diaDe(agora), segunda = diaDe(new Date(h.getFullYear(), h.getMonth(), h.getDate() - (h.getDay() + 6) % 7, 12));
    const de = f => soma(dias.filter(f).map(d => d.ms)), total = de(() => true);
    return { dias, total, hoje: de(d => d.dia === hoje), semana: de(d => d.dia >= segunda && d.dia <= hoje), mes: de(d => d.dia.slice(0, 7) === hoje.slice(0, 7)), media: dias.length ? total / dias.length : 0 };
  }

  // ---------- medir ----------
  let corrida = null;                 // o áudio que está tocando: { a, src, vel, pos e em (começo), ult (até onde andou), contado }
  let somei = 0;                      // quando somou pela última vez
  let falando = null;                 // voz do próprio aparelho (sem áudio para medir): { em (até quando já contou), resta }
  let bloco = null;                   // o que está sendo escrito agora
  let desvio = 0;                     // relógio da nuvem menos o daqui (ms): os aparelhos falam a mesma hora
  let ligado = false;                 // o banco daqui já conhece o tempo de leitura?
  // Nada daqui pode atrapalhar a voz: um erro nesta parte só aparece no registro do navegador.
  const seguro = fn => (...v) => { try { const r = fn(...v); r?.catch?.(e => console.warn("relógio:", e)); return r; } catch (e) { console.warn("relógio:", e); } };

  function somar(ms, letras = 0, fala = 0) {
    const agora = Date.now(), meiaNoite = new Date(agora).setHours(0, 0, 0, 0), antes = meiaNoite - (agora - ms);
    if (antes > 0 && antes < ms) { anotar(meiaNoite, antes, 0, 0); anotar(agora, ms - antes, letras, fala); }   // a frase atravessou a meia-noite
    else anotar(agora, ms, letras, fala);
  }
  function anotar(ate, ms, letras, fala) {
    const doc = leitor.doc.info.id, dia = diaDe(ate - 1), u = bloco?.b.t.at(-1), parado = u && ate - ms + bloco.desvio - (bloco.b.ini + u[0] + u[1]);
    if (!bloco || bloco.doc !== doc || bloco.b.dia !== dia || bloco.b.t.length >= BLOCO_TRECHOS || parado > BLOCO_PARADO) {
      if (bloco) guardar();
      const id = [...crypto.getRandomValues(new Uint8Array(10))].map(x => x.toString(16).padStart(2, "0")).join("");
      bloco = { doc, desvio, notado: performance.now(), enviado: performance.now(), v: 0, b: { id, dia, ini: ate - ms + desvio, t: [[0, ms]], v: ms, c: letras, m: fala, ap: APARELHO } };
    } else {
      if (parado > EMENDA) bloco.b.t.push([ate - ms + bloco.desvio - bloco.b.ini, ms]); else u[1] += ms;
      bloco.b.v += ms; bloco.b.c += letras; bloco.b.m += fala;
    }
    const agora = somei = performance.now();
    if (agora - bloco.enviado > ENVIO) guardar(); else if (agora - bloco.notado > NOTA) notar();
  }

  /** O áudio andou: conta o que tocou desde a última medida, nunca mais que o tempo que passou no relógio. Soma de
   *  quarto em quarto de segundo; `ja` = parou ou vai parar, então conta até o último instante. */
  function medir(a = leitor.audio, ja = false) {
    if (a !== leitor.audio || !leitor.doc || !a.src) return;   // só um áudio por vez: dois tocando juntos não somam em dobro
    const agora = performance.now(), pos = a.currentTime, vel = a.playbackRate, c = corrida;
    const mesma = c?.a === a && c.src === a.src && pos > c.ult - 0.3;   // no Safari a posição às vezes volta alguns centésimos
    if (!mesma) {                     // outra frase, ou a mesma de novo
      if (a.paused) { corrida = null; return; }
      const de = pos < 0.3 ? 0 : pos;
      corrida = { a, src: a.src, vel, pos: de, em: agora - (pos - de) / vel * 1000, contado: 0 };
    }
    const k = corrida, ms = Math.min((pos - k.pos) / k.vel * 1000, agora - k.em) - k.contado; k.ult = pos;
    if (k.vel !== vel) { corrida = { a, src: a.src, vel, pos, em: agora, contado: 0, ult: pos }; ja = true; }   // mudou a velocidade no meio da frase
    if (ms < (ja ? 0.01 : 250)) return;
    k.contado += ms;
    const fala = ms * k.vel, dura = (leitor.fimAtual ? leitor.fimAtual + 0.15 : a.duration) * 1000, n = leitor.frases[leitor.idx]?.t.length || 0;
    dura > 0 && isFinite(dura) ? somar(ms, n * Math.min(fala / dura, 1), fala) : somar(ms);
  }
  function medirFala() {
    if (!falando) return;
    const agora = performance.now(), ms = Math.min(agora - falando.em, falando.resta);
    falando.em = agora; falando.resta -= ms; if (ms > 0) somar(ms);
  }
  function parou() { medir(leitor.audio, true); medirFala(); corrida = falando = null; }

  // ---------- guardar ----------
  const pronto = b => ({ ...b, ini: Math.round(b.ini), t: b.t.map(([o, d]) => [Math.round(o), Math.round(d)]), v: Math.floor(b.v), c: Math.round(b.c), m: Math.round(b.m) });
  const notas = mudar => { try { const n = JSON.parse(localStorage.getItem(CHAVE) || "{}"); mudar?.(n); if (mudar) Object.keys(n).length ? localStorage.setItem(CHAVE, JSON.stringify(n)) : localStorage.removeItem(CHAVE); return n; } catch { return {}; } };
  /** Cópia na hora, sem esperar nada: se o app for morto agora, ela volta na próxima abertura (repetir não soma de novo). */
  function notar() {
    if (!bloco || bloco.b.v < 1) return;
    const { doc, b } = bloco; bloco.notado = performance.now();
    notas(n => { n[b.id] = { doc, b: pronto(b) }; });
  }
  async function enviar(doc, b, fim) {
    const r = await jsonPost("/api/tempo", { doc, blocos: [b], fim }, "POST", { keepalive: true });
    notas(n => { if (n[b.id]?.b.v <= b.v) delete n[b.id]; });
    return r;
  }
  /** Manda para o banco daqui. fim: parou de ler, e os outros aparelhos já podem saber. */
  async function guardar(fim = false) {
    const x = bloco, b = x && pronto(x.b); if (!b?.v || (b.v === x.v && (x.fim || !fim))) return;
    notar(); if (!ligado) return;
    x.v = b.v; x.fim = fim; x.enviado = performance.now();
    if (regs?.doc === x.doc) regs.blocos.set(b.id, b);
    try { await enviar(x.doc, b, fim); } catch (e) { x.v = 0; throw e; }   // fica na cópia e vai na próxima
  }
  async function recuperar() {        // o que sobrou de uma vez em que o app fechou sem conseguir guardar
    for (const { doc, b } of Object.values(notas())) await enviar(doc, b, true).catch(() => {});
  }

  // ---------- o que já foi lido deste documento ----------
  let regs = null, marca = null, marcaVista = null, pedindo = 0;   // regs = { doc, blocos: Map }
  async function reler() {
    const doc = leitor.doc?.info.id; if (!ligado || !doc) return;
    const meu = ++pedindo, pedida = marca, r = await api(`/api/tempo?doc=${doc}`);
    if (meu !== pedindo || doc !== leitor.doc?.info.id) return;
    if (bloco?.doc === doc && r.marcas.some(z => (!z.dia || z.dia === bloco.b.dia) && z.ate > bloco.b.ini)) {   // zerado, aqui ou em outro aparelho
      medir(leitor.audio, true); medirFala();
      const g = guardar(); bloco = null;       // o que foi lido depois do zerar fica guardado, e a voz segue num bloco novo
      await g.catch(() => {}); return reler();
    }
    desvio = r.desvio; marcaVista = pedida;
    regs = { doc, blocos: new Map(r.blocos.map(b => [b.id, b])) };
    pintar();
  }
  /** Todos os blocos do documento aberto, com o que está sendo lido agora, na hora deste aparelho. */
  function blocos() {
    const m = new Map(regs?.doc === leitor.doc?.info.id ? regs.blocos : []);
    if (bloco && bloco.doc === leitor.doc?.info.id && !(m.get(bloco.b.id)?.v > bloco.b.v)) m.set(bloco.b.id, bloco.b);
    return [...m.values()].map(b => ({ ...b, ini: b.ini - desvio }));
  }

  // ---------- montagem ----------
  const botao = `<button class="rel-bt" data-rel hidden>${ICONE}<span><i>Hoje: </i><b></b></span></button>`, titulo = $("#tituloDoc"), caixa = document.createElement("div");
  caixa.className = "rel-titulo"; titulo.replaceWith(caixa); caixa.append(titulo); caixa.insertAdjacentHTML("beforeend", botao);   // celular: embaixo do título
  $(".barra .progresso").insertAdjacentHTML("afterbegin", botao);   // computador: no começo da linha do progresso (o fim dela sai da tela numa janela estreita)
  document.body.insertAdjacentHTML("beforeend", `<dialog id="dlgTempo" aria-labelledby="relNome">
    <div class="rel-topo"><h2 id="relNome">Tempo de leitura</h2><button class="icone" data-fechar aria-label="Fechar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <p class="ajuda rel-doc"></p>
    <dl class="rel-resumo" tabindex="-1" autofocus></dl>
    <h3>Histórico</h3>
    <div class="rel-dias"></div>
    <button class="rel-zerar" data-rel-zerar>Zerar tempo…</button>
  </dialog>
  <dialog id="dlgZerar" aria-labelledby="relZerar">
    <h2 id="relZerar">Zerar o tempo de leitura</h2>
    <p class="ajuda">Vale para este documento em todos os seus aparelhos. A página em que você parou não muda.</p>
    <div class="rel-opcoes"><button class="bt-sec" data-rel-apagar="dia">Zerar somente o tempo de hoje<small></small></button>
      <button class="bt-sec" data-rel-apagar="tudo">Zerar todo o histórico deste documento<small></small></button></div>
    <div class="acoes"><button class="bt" data-fechar autofocus>Cancelar</button></div>
  </dialog>`);

  // ---------- mostrar ----------
  const abertos = new Set();          // dias abertos no histórico
  const trocar = (el, html) => { if (el._html === html) return false; el._html = html; el.innerHTML = html; return true; };
  const hora = t => new Date(Math.round(t / 1000) * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const horaNoDia = (t, dia) => { const zero = new Date(`${dia}T00:00:00`).getTime(); return hora(t < zero && zero - t < 5000 ? zero : t); };   // o acerto entre os relógios não joga o começo para o dia anterior
  const contando = () => leitor.tocando && !leitor.esperando && (!!falando || !leitor.audio.paused || performance.now() - somei < 1500);   // entre duas frases o áudio para por um instante

  function pintar() {
    if (!ligado || !leitor.doc || $("#telaLeitor").hidden) return;
    const hoje = diaDe(Date.now()), ms = soma(trechos(blocos().filter(b => b.dia === hoje)).map(t => t.ate - t.de)), on = contando(), espera = regs?.doc !== leitor.doc.info.id;
    $$("[data-rel]").forEach(b => {
      b.hidden = false; b.classList.toggle("contando", on);
      const n = $("b", b), t = espera ? "" : texto(ms); if (n.textContent !== t) n.textContent = t;
      const dica = `Tempo de leitura em voz alta deste documento hoje: ${t}. Cronômetro ${on ? "contando" : "parado"}.`; if (b.title !== dica) { b.title = dica; b.setAttribute("aria-label", dica + " Abrir o histórico."); }
    });
    if ($("#dlgTempo").open) pintarPainel();
  }

  /** Quanto falta, pela velocidade escolhida e pelo ritmo medido da voz neste documento (ou o ritmo médio, se ainda leu pouco). */
  function falta(bs) {
    const letras = leitor._totalChars - (leitor._acum?.[leitor.idx] ?? 0), c = soma(bs.map(b => b.c || 0)), m = soma(bs.map(b => b.m || 0));
    return letras > 0 ? letras * (c > 3000 ? m / c : 1000 / CHARS_POR_SEG) / pref.vel : 0;
  }
  function pintarPainel() {
    const bs = blocos(), r = resumo(bs, Date.now()), resta = falta(bs), dias = r.media && Math.ceil(resta / r.media);
    $(".rel-doc").textContent = leitor.doc.info.titulo;
    const vel = `na velocidade ${String(pref.vel).replace(".", ",")}x`, linha = (nome, valor, nota = "") => `<div><dt>${nome}${nota && `<small>${nota}</small>`}</dt><dd>${valor}</dd></div>`;
    trocar($(".rel-resumo"), linha("Hoje", texto(r.hoje)) + linha("Esta semana", texto(r.semana), "desde segunda-feira") + linha("Este mês", texto(r.mes))
      + linha("Total", texto(r.total), r.dias.length ? `desde ${data(r.dias.at(-1).dia)}` : "") + linha("Média por dia de leitura", texto(r.media)) + linha("Dias com leitura", r.dias.length)
      + linha("Tempo provável para terminar", texto(resta), vel + (dias > 1 && r.total > 600000 ? ` · cerca de ${dias} dias na sua média` : "")));
    const foco = document.activeElement?.closest?.("details")?.dataset.dia;
    if (trocar($(".rel-dias"), r.dias.map(d => `<details data-dia="${d.dia}"><summary><span>${data(d.dia)}</span><b>${texto(d.ms)}</b></summary>${
      sessoes(d.blocos).map(s => `<p><span>${horaNoDia(s.de, d.dia)} – ${hora(s.ate)}</span><i>${esc(s.aps.join(" e "))}</i><b>${texto(s.ms)}</b></p>`).join("")}</details>`).join("")
      || `<p class="ajuda">Aperte o play: o tempo começa a contar sozinho.</p>`)) {
      $$(".rel-dias details").forEach(d => { d.open = abertos.has(d.dataset.dia); });
      if (foco) $(`.rel-dias [data-dia="${foco}"] summary`)?.focus();
    }
    $("[data-rel-zerar]").hidden = !r.total;
    $(`[data-rel-apagar="dia"] small`).textContent = texto(r.hoje); $(`[data-rel-apagar="dia"]`).disabled = !r.hoje;
    $(`[data-rel-apagar="tudo"] small`).textContent = `${texto(r.total)} em ${r.dias.length} dia${r.dias.length === 1 ? "" : "s"}`;
    return r;
  }
  $(".rel-dias").addEventListener("toggle", e => { const d = e.target.dataset.dia; e.target.open ? abertos.add(d) : abertos.delete(d); }, true);

  async function zerar(tudo) {
    const r = pintarPainel(), doc = leitor.doc.info.id, hoje = diaDe(Date.now());
    if (!confirm(tudo ? `Zerar todo o histórico deste documento (${texto(r.total)})? Não dá para desfazer.` : `Zerar o tempo de hoje deste documento (${texto(r.hoje)})? Não dá para desfazer.`)) return;
    medir(leitor.audio, true); medirFala(); await guardar().catch(() => {});
    const ate = Math.round(Date.now() + desvio);
    try { await jsonPost("/api/tempo/zerar", { doc, dia: tudo ? "" : hoje, ate }); } catch (e) { toast(`Não consegui zerar: ${e.message}`, true); return; }
    await reler(); $("#dlgZerar").close();
    toast(tudo ? "Histórico zerado." : "Tempo de hoje zerado.");
  }
  document.addEventListener("click", seguro(e => {
    if (e.target.closest("[data-rel]")) { $$(".rel-dias details").forEach(d => { d.open = false; }); abertos.clear(); pintarPainel(); $("#dlgTempo").showModal(); $("#dlgTempo").scrollTop = 0; return reler(); }
    if (e.target.closest("[data-rel-zerar]")) { pintarPainel(); $("#dlgZerar").showModal(); }
    const op = e.target.closest("[data-rel-apagar]")?.dataset.relApagar; if (op) return zerar(op === "tudo");
  }));
  $("#dlgTempo").addEventListener("click", e => {   // tocar fora fecha
    const d = e.currentTarget, r = d.getBoundingClientRect(); if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });

  // ---------- sozinho ----------
  leitor.audios.forEach(a => {
    a.addEventListener("seeking", seguro(() => { if (corrida?.a === a) corrida = null; }));
    for (const ev of ["playing", "pause", "waiting"]) a.addEventListener(ev, seguro(() => { medir(a, true); pintar(); }));
  });
  setInterval(seguro(() => { medirFala(); pintar(); }), 1000);
  const saindo = seguro(() => { medir(leitor.audio, true); medirFala(); return guardar(true); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) saindo(); });
  addEventListener("pagehide", saindo);

  // ---------- o que o app.js e o sincronia.js chamam ----------
  return {
    medir: seguro(medir), pintar: seguro(pintar),
    /** A voz parou aqui (pausa, outra frase, outra voz, outro documento). */
    parou: seguro(parou),
    aoPausar: seguro(() => { parou(); return guardar(true); }),
    /** A voz do próprio aparelho começou a falar uma frase. Se ele dormir no meio dela, conta no máximo o dobro do que ela duraria. */
    falou: seguro(letras => { medirFala(); falando = { em: performance.now(), resta: 2000 + letras / CHARS_POR_SEG / pref.vel * 2000 }; pintar(); }),
    aoAbrir: seguro(() => { regs = null; pintar(); return reler(); }),
    /** De tempos em tempos, com a situação da sincronização: chegou tempo de outro aparelho? */
    aoSaber: seguro(st => {
      if (st.tempo === undefined) return;    // o programa aberto ainda é o de antes da atualização
      const primeira = !ligado; ligado = true; marca = st.tempo;
      if (primeira) return recuperar().then(reler);
      if (marca !== marcaVista && !$("#telaLeitor").hidden) return reler();
    }),
    contas: { resumo, sessoes, trechos, texto, diaDe },
  };
})();
