/* Acompanhamento da leitura (o mesmo arquivo no Fala tu. do Windows e no app do iPhone).
   É o ÚNICO lugar que rola a página atrás da voz: o app.js só avisa que o destaque mudou.
   - A área útil é o que sobra de verdade para ler: a tela visível menos o player, a legenda e o recorte do iPhone.
   - O trecho destacado mora no TERÇO CENTRAL dessa área. Ali dentro a página fica parada.
   - A posição real do destaque decide tudo. A voz só diz até onde olhar à frente: se a palavra que será dita daqui a
     instantes já passa do limite, a página começa a andar antes, e a linha lida vai para o começo do terço.
   - Pôs o dedo (ou a roda do mouse), a página é da pessoa. Volta a acompanhar sozinho quando ela para, se o trecho lido
     continua à vista ou volta a aparecer; se não, fica o botão "Voltar à leitura", com a direção. */
window.Acompanhar = (() => {
  const $ = s => document.querySelector(s);
  const ANTES = 850;     // ms: olha a palavra que a voz vai dizer daqui a esse tempo
  const LADO = 150;      // o mesmo, para voltar ao começo da linha com a página ampliada (mais larga que a tela)
  const CONFERE = 120;   // ms: lendo, confere a posição ao menos a cada tanto, mesmo no meio de uma palavra comprida
  const VOLTA = 1200;    // ms sem mexer na página para o automático voltar
  const FOLGA = 8;       // px entre o destaque e a borda da área útil
  const agora = () => performance.now();
  const entre = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b));

  let manual = false;    // a pessoa levou a página para longe do trecho lido
  let maos = false;      // está mexendo agora (ou a página ainda desliza do gesto dela)
  let dedo = false;      // dedo encostado na página
  let suave = false;     // retomou sozinho: não puxa a página para trás se o trecho está à vista, acima do terço
  let inteiro = false;   // documento ou layout novo: o próximo posicionamento é direto, sem deslizar
  let anim = null, mudou = false, quadroId = 0, tVolta = null, tConfere = null, tDedo = null, ajusteAte = 0, tentativas = 0, tPonto = 0, tGesto = -1e9;
  let ult = { x: 0, y: 0 };   // onde a página está por nossa conta (ou onde a pessoa a deixou)
  let ponto = null;           // o que estava à vista e em que altura: serve para girar a tela e mudar o tamanho da letra

  const rolador = () => $("#telaLeitor").hidden || !leitor.doc ? null : leitor.rolagem || null;

  // ---------- a área realmente disponível para ler ----------
  const sonda = document.createElement("div");   // mede o recorte de cima e a barrinha de baixo do iPhone
  sonda.setAttribute("aria-hidden", "true");
  sonda.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)";
  document.body.appendChild(sonda);
  function area(c = rolador()) {
    const r = c.getBoundingClientRect(), v = window.visualViewport, s = getComputedStyle(sonda);
    const vt = v?.offsetTop || 0, vl = v?.offsetLeft || 0, vh = v?.height || innerHeight, vw = v?.width || innerWidth;
    const a = { topo: Math.max(r.top, vt, parseFloat(s.paddingTop) || 0), base: Math.min(r.top + c.clientHeight, vt + vh, innerHeight - (parseFloat(s.paddingBottom) || 0)),
      esq: Math.max(r.left, vl), dir: Math.min(r.left + c.clientWidth, vl + vw) };
    const cheia = a.base - a.topo;
    for (const q of [".player", "#legenda"]) {   // ficam por cima do texto (no computador o player é da barra de cima: não tem caixa)
      const b = $(q)?.getBoundingClientRect(); if (!b || !b.height || b.top >= a.base || b.bottom <= a.topo) continue;
      a.base = Math.max(b.top, a.topo + Math.min(cheia, Math.max(cheia * .3, 90)));   // legenda enorme: não deixa a área sumir
    }
    a.alt = a.base - a.topo; a.larg = a.dir - a.esq;
    return a;
  }
  const aVista = (r, a) => !!r && r.top >= a.topo - 1 && r.bottom <= a.base + 1;

  // ---------- onde a página tem de estar ----------
  const lido = () => { const o = leitor.ondeLe(); return leitor.retanguloDe(o.g, o.w); };
  function avaliar(pedido = false, ja = false) {
    mudou = false;
    const c = rolador(); if (!c) return;
    clearTimeout(tConfere); if (leitor.tocando && !document.hidden) tConfere = setTimeout(() => { if (leitor.tocando) { mudou = true; agendar(); } }, CONFERE);
    if (dedo && !maos && !pedido) return;   // dedo parado na página: espera ele sair
    if (inteiro) { inteiro = false; ja = pedido = true; }
    const r = lido(), a = area(c);
    if (maos || manual) {
      const longe = !aVista(r, a);
      if (maos || longe) { if (manual !== longe) manual = longe; botao(longe, r, a); if (maos && agora() - tPonto > 150) { tPonto = agora(); lembrarTela(c, a); } return; }
      manual = false; suave = true; botao(false);   // a voz chegou ao que a pessoa está vendo: volta a acompanhar dali, sem puxar a página
    }
    if (!pedido && !leitor.tocando) return;   // parado, a página só anda a pedido
    if (!r) {   // texto comprido: o editor só desenha o pedaço perto da tela. Aproxima e mede de novo
      if (leitor.ehTexto && tentativas++ < 12) { ajusteAte = agora() + 400; parar(); escrever(c, c.scrollLeft, leitor.txt.topoDaFrase() - a.alt * .4); mudou = true; inteiro = true; agendar(); }
      return;
    }
    tentativas = 0;
    // as contas são feitas com a página já no fim do movimento que está em curso
    const max = { x: Math.max(c.scrollWidth - c.clientWidth, 0), y: Math.max(c.scrollHeight - c.clientHeight, 0) };
    const S = anim ? { x: anim.x1, y: anim.y1 } : { x: c.scrollLeft, y: c.scrollTop }, dx = c.scrollLeft - S.x, dy = c.scrollTop - S.y;
    const la = b => b && { top: b.top + dy, bottom: b.bottom + dy, left: b.left + dx, right: b.right + dx };
    const o = leitor.ondeLe(), f = la(r), prox = leitor.aFrente(ANTES), p = prox && (prox.g !== o.g || prox.w !== o.w) ? la(leitor.retanguloDe(prox.g, prox.w)) : null;
    const lado = max.x > 1 ? horizontal(a, o, f, prox, p, dx, la) : 0;
    const y1 = entre(S.y + vertical(a, o, f, prox, p, la), 0, max.y), x1 = max.x > 1 ? entre(S.x + lado, 0, max.x) : S.x;
    if (Math.abs(y1 - S.y) < 2 && Math.abs(x1 - S.x) < 2) { if (!anim) lembrar(r, a); return; }
    mover(c, x1, y1, ja, !aVista(r, a));
  }
  function vertical(a, o, f, prox, p, la) {
    const linha = f.bottom - f.top, meio = (f.top + f.bottom) / 2, livre = leitor.ehTexto && leitor.txt.editando;   // digitando: só rola se o trecho for sair da tela
    const z0 = livre ? a.topo + 40 : a.topo + a.alt / 3, z1 = livre ? a.base - 60 : a.base - a.alt / 3, alt = z1 - z0, pad = Math.min(6, alt * .06);
    if (alt < 2.6 * linha) {   // tela deitada ou letra enorme: o terço mal comporta uma linha. Centraliza a linha lida com a que vem
      if (p && p.top - f.top > 1.5 * linha && p.top - f.top < 6 * linha) {   // linhas curtas passando depressa: mira onde a voz vai estar quando a página chegar
        const q = leitor.aFrente(ANTES * .65), b = q && la(leitor.retanguloDe(q.g, q.w)); if (b) return Math.min((b.top + b.bottom - z0 - z1) / 2, f.top - a.topo - FOLGA);
      }
      const junto = p && Math.abs(p.top - f.top) < 1.6 * linha, d = ((junto ? Math.min(f.top, p.top) + Math.max(f.bottom, p.bottom) : f.top + f.bottom) - z0 - z1) / 2;
      return Math.abs(d) > linha * .3 ? d : 0;
    }
    if (p && p.top < f.top - 2 * linha) {   // a leitura vai subir (outra coluna): começa a ir, sem perder a linha de agora, e não volta atrás no meio do caminho
      const limite = Math.min(f.bottom - a.base + FOLGA, 0);
      return (p.top + p.bottom) / 2 < z0 || p.bottom > z1 ? Math.max(p.top - z0 - pad, limite) : Math.max(f.bottom - a.base + FOLGA, 0);
    }
    // até onde o trecho vai: a linha lida, a que vem e, se couber no terço, a frase inteira (melhor andar no começo dela do que no meio)
    const frase = (g, sobra) => { const q = la(leitor.retanguloFrase(g)); return q && q.bottom - q.top <= alt - 2 * pad - sobra ? q.bottom : -Infinity; };
    let fundo = f.bottom;
    if (o.w <= 0) fundo = Math.max(fundo, frase(o.g, 0));
    if (p) fundo = Math.max(fundo, p.bottom, prox.g !== o.g ? frase(prox.g, linha) : -Infinity);
    if (meio >= z0) suave = false;
    const noComeco = f.top - z0 - pad;   // quanto falta para a linha lida ficar no começo do terço
    if (p && p.bottom - noComeco > a.base - FOLGA) return Math.min(p.top - z0 - pad, f.top - a.topo - FOLGA);   // a próxima linha está longe (outra página): sobe até onde a de agora ainda se vê, para a outra já aparecer
    if (meio < z0) return suave && f.top >= a.topo + FOLGA && fundo <= a.base - FOLGA ? 0 : noComeco;
    return fundo > z1 ? Math.max(noComeco, 0) : 0;
  }
  // página mais larga que a tela (zoom): mostra a coluna inteira se couber; se não, segue a palavra ao longo da linha
  function horizontal(a, o, f, prox, p, dx, la) {
    const e = a.esq + FOLGA, d = a.dir - FOLGA, margem = a.esq + a.larg * .2, cabe = r => r.left >= e - 1 && r.right <= d + 1, mesma = r => Math.abs(f.top - r.top) < f.bottom - f.top;
    if (p && !mesma(p) && cabe(f)) {   // a linha vai virar: vai rápido e só no fim da última palavra, porque as duas pontas não cabem juntas na tela
      prox = leitor.aFrente(LADO); p = prox && la(leitor.retanguloDe(prox.g, prox.w)); if (!p || mesma(p)) { mudou = leitor.tocando; return 0; }   // ainda não: olha de novo no próximo quadro
    }
    const alvo = p || f; if (cabe(alvo)) return 0;
    const fx = [leitor.faixaDe(o.g), p && prox.g !== o.g ? leitor.faixaDe(prox.g) : null].filter(Boolean), esq = Math.min(...fx.map(x => x.left)) + dx, dir = Math.max(...fx.map(x => x.right)) + dx;
    if (dir - esq <= d - e) return esq < e ? esq - e : dir > d ? dir - d : 0;
    if (alvo.right <= d) return Math.max((mesma(alvo) ? Math.min(alvo.left, f.left) : alvo.left) - margem, esq - e);
    const v = Math.min(alvo.left - margem, dir - d);
    return alvo !== f && cabe(f) ? Math.min(v, f.left - e) : v;   // começa antes, sem tirar da tela a palavra de agora
  }

  // ---------- o movimento: curva suave (sem tranco no começo, no fim ou ao mudar de destino no meio) ----------
  function mover(c, x1, y1, ja, perdido) {
    const dist = Math.hypot(y1 - c.scrollTop, x1 - c.scrollLeft);
    if (ja || document.hidden || dist > c.clientHeight * 2.2) { anim = null; escrever(c, x1, y1); lembrar(); return; }
    const v = anim ? estado(anim) : { x: c.scrollLeft, vx: 0, ax: 0, y: c.scrollTop, vy: 0, ay: 0 };
    const Ty = Math.min(520 + Math.abs(y1 - c.scrollTop) * 1.1, perdido ? 600 : 950), Tx = x1 < c.scrollLeft ? 300 : 520;   // para trás na linha: rápido, como o olho faz
    anim = { c, x1, y1, Tx, Ty, T: Math.max(Ty, Tx), t: 0, dt: 0, ini: agora(), ant: agora(), y0: v.y, cx: curva(v.x, v.vx, v.ax, x1, Tx), cy: curva(v.y, v.vy, v.ay, y1, Ty) };
    agendar();
  }
  function curva(p, v, a, q, T) {   // polinômio de 5º grau: sai da posição, velocidade e aceleração de agora e chega parado em q
    const D = q - p;
    return [p, v, a / 2, (20 * D - 12 * v * T - 3 * a * T * T) / (2 * T ** 3), (-30 * D + 16 * v * T + 3 * a * T * T) / (2 * T ** 4), (12 * D - 6 * v * T - a * T * T) / (2 * T ** 5)];
  }
  function estado(n) {
    const em = (k, t) => k[0] + t * (k[1] + t * (k[2] + t * (k[3] + t * (k[4] + t * k[5])))), vel = (k, t) => k[1] + t * (2 * k[2] + t * (3 * k[3] + t * (4 * k[4] + t * 5 * k[5]))), ace = (k, t) => 2 * k[2] + t * (6 * k[3] + t * (12 * k[4] + t * 20 * k[5]));
    const x = Math.min(n.t, n.Tx), y = Math.min(n.t, n.Ty);
    return { x: em(n.cx, x), vx: vel(n.cx, x), ax: ace(n.cx, x), y: em(n.cy, y), vy: vel(n.cy, y), ay: ace(n.cy, y) };
  }
  function passo() {
    const n = anim, h = agora();
    if (n.c !== rolador()) { anim = null; return; }
    const dt = h - n.ant; n.t += dt > 64 && n.dt <= 64 ? 64 : dt; n.dt = dt; n.ant = h;   // um engasgo só: retoma de onde estava, sem salto. Aparelho lento de verdade: acompanha o relógio, para não atrasar
    if (leitor.ehTexto) {   // o editor remediu as linhas e deslocou a página: o destino anda junto
      const d = n.c.scrollTop - ult.y; if (Math.abs(d) > 2) { n.cy[0] += d; n.y1 += d; n.y0 += d; }
    }
    if (n.t >= n.T || h - n.ini > n.T + 1500) { anim = null; escrever(n.c, n.x1, n.y1); lembrar(); return; }
    const e = estado(n); escrever(n.c, e.x, e.y);
  }
  function escrever(c, x, y) {
    c.scrollTop = y; if (Math.abs(x - ult.x) > .1 || Math.abs(x - c.scrollLeft) > .5) c.scrollLeft = x;
    ult = { x: c.scrollLeft, y: c.scrollTop };
  }
  function agendar() { quadroId ||= requestAnimationFrame(quadro); }
  function quadro() {
    quadroId = 0;
    if (!rolador()) { anim = null; mudou = false; return; }
    if (mudou) avaliar();
    if (anim) passo();
    if (anim || mudou) agendar();
  }
  function parar() { anim = null; }

  // ---------- a pessoa mexe na página ----------
  function botao(mostrar, r, a) {
    const b = $("#voltarLeitura");
    if (b.hidden === mostrar) b.hidden = !mostrar;
    if (!mostrar) return;
    const para = r && a ? (r.top < a.topo ? "cima" : r.bottom > a.base ? "baixo" : "") : "";
    if (b.dataset.para !== para) b.dataset.para = para;
    const topo = leitor.ehTexto ? ($("#editorTexto").getBoundingClientRect().top - $("#telaLeitor").getBoundingClientRect().top + 10) + "px" : "";   // texto: logo abaixo da barra, em qualquer layout
    if (b.style.top !== topo) b.style.top = topo;
  }
  function dela() {   // a rolagem agora é da pessoa
    anim = null; maos = true; suave = false; tentativas = 0;
    clearTimeout(tVolta); tVolta = setTimeout(soltou, VOLTA);
    mudou = true; agendar();
  }
  function soltou() {
    if (dedo) { tVolta = setTimeout(soltou, 300); return; }   // só depois que ela solta
    const c = rolador(); maos = false; if (!c) return;
    const a = area(c), r = lido(); manual = !aVista(r, a); suave = true; botao(manual, r, a);
    if (manual) lembrarTela(c, a); else lembrar(r, a);
    if (!manual && leitor.tocando) { mudou = true; agendar(); }
  }
  /** A área de leitura rolou. Devolve true se foi a pessoa (e não o acompanhamento, nem um ajuste da tela). */
  function rolou() {
    const c = rolador(); if (!c) return false;
    const x = c.scrollLeft, y = c.scrollTop, perto = Math.abs(y - ult.y) <= 2 && Math.abs(x - ult.x) <= 2;
    const nosso = perto || (anim && y >= Math.min(anim.y0, ult.y) - 3 && y <= Math.max(anim.y0, ult.y) + 3);
    if (!dedo && nosso) return false;
    if (!dedo && agora() < ajusteAte) { if (!anim) ult = { x, y }; return false; }
    if (dedo && perto) return false;
    if (leitor.ehTexto && !dedo && agora() - tGesto > 1500) { if (!anim) ult = { x, y }; return false; }   // ninguém mexeu: foi o editor de texto, que desloca a página quando mede as linhas
    tGesto = agora(); ult = { x, y }; dela(); return true;
  }
  const naPagina = e => !!e.target.closest?.("#leitura, #editorTexto") && !!rolador();
  const ouvir = (ev, f) => document.addEventListener(ev, f, { capture: true, passive: true });
  for (const ev of ["touchmove", "wheel", "mousedown", "keydown"]) ouvir(ev, e => { if (naPagina(e)) tGesto = agora(); });
  function pegou() { dedo = true; anim = null; tGesto = agora(); clearTimeout(tDedo); tDedo = setTimeout(largou, 8000); }   // o aviso de que o dedo saiu às vezes se perde (o texto debaixo dele foi redesenhado)
  function largou() { if (!dedo) return; dedo = false; clearTimeout(tDedo); if (!maos && !manual && leitor.tocando) { mudou = true; agendar(); } }   // foi só um toque: segue de onde estava
  ouvir("touchstart", e => { if (naPagina(e)) pegou(); });
  ouvir("touchmove", e => { if (dedo) pegou(); });
  for (const ev of ["touchend", "touchcancel"]) ouvir(ev, e => { if (!e.touches.length) largou(); });
  ouvir("mousedown", e => { if (naPagina(e) && e.target === rolador() && e.offsetX >= e.target.clientWidth) pegou(); });   // arrastando a barra de rolagem
  for (const ev of ["mouseup", "mousemove"]) ouvir(ev, e => { if (dedo && !e.buttons && e.isTrusted) largou(); });
  ouvir("wheel", e => { if (!e.ctrlKey && naPagina(e)) dela(); });
  ouvir("keydown", e => { if (/^(Page|Home$|End$|ArrowUp|ArrowDown)/.test(e.key) && naPagina(e)) anim = null; });

  // ---------- a tela muda: girou, barras do navegador, letra maior, janela ----------
  function lembrar(r = lido(), a = null) {   // o trecho lido e a altura dele na tela
    const c = rolador(); if (!c || !r) return;
    a ||= area(c); const o = leitor.ondeLe();
    ponto = { el: leitor.elementoDe(o.g, o.w), fx: 0, fy: .5, x: entre((r.left - a.esq) / a.larg, 0, 1), y: ((r.top + r.bottom) / 2 - a.topo) / a.alt };
  }
  function lembrarTela(c, a) {   // o que está no meio da tela (a pessoa foi ver outro lugar)
    if (leitor.ehTexto) { ponto = null; return; }
    const x = (a.esq + a.dir) / 2, acha = y => document.elementFromPoint(x, y)?.closest("#leitura .caixa, #leitura .pag");
    let y = (a.topo + a.base) / 2, el = acha(y); if (!el) el = acha(y += 24); if (!el) { ponto = null; return; }   // caiu no vão entre duas páginas
    const r = el.getBoundingClientRect(); ponto = { el, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, x: .5, y: (y - a.topo) / a.alt };
  }
  function repor() {   // põe o ponto lembrado na mesma altura da tela
    const c = rolador(), el = ponto?.el; if (!c || !el?.isConnected || leitor.ehTexto) return false;
    const a = area(c), r = el.getBoundingClientRect(); anim = null; ajusteAte = agora() + 400;
    escrever(c, c.scrollLeft + r.left + r.width * ponto.fx - a.esq - a.larg * ponto.x, c.scrollTop + r.top + r.height * ponto.fy - a.topo - a.alt * ponto.y);
    return true;
  }
  /** A área de leitura mudou de tamanho. `largura`: as linhas mudaram de lugar, então o ponto que estava à vista volta à mesma altura. */
  function areaMudou(largura) {
    const c = rolador(); if (!c || !leitor.frases.length) return;
    ajusteAte = agora() + 400;
    if (largura) { const certo = repor(); if (maos) return; if (!certo && !manual) { if (leitor.tocando || !leitor.ehTexto) avaliar(true, true); return; } }
    if (manual || maos) { mudou = true; agendar(); return; }
    if (leitor.tocando) { if (largura) avaliar(true, true); else { mudou = true; agendar(); } }
    else if (!leitor.ehTexto && !aVista(lido(), area(c))) avaliar(true, true);
  }
  /** Muda o tamanho das páginas ou da letra sem perder o lugar. */
  function ancorar(mudar) {
    const c = rolador(); if (!c) { mudar(); return; }
    const a = area(c), r = lido(); anim = null;
    if (aVista(r, a)) lembrar(r, a); else lembrarTela(c, a);
    mudar(); ajusteAte = agora() + 400;
    if (!repor()) { if (!manual && (leitor.tocando || !leitor.txt.editando)) { inteiro = true; mudou = true; agendar(); } return; }
    if (leitor.tocando && !manual && !maos) { mudou = true; agendar(); }
  }

  let largAntes = 0, altAntes = 0;
  const vigia = new ResizeObserver(() => { const c = rolador(); if (!c) return; const w = c.clientWidth, h = c.clientHeight;
    requestAnimationFrame(() => { const l = Math.abs(w - largAntes) > 1; if (l || Math.abs(h - altAntes) > 1) { largAntes = w; altAntes = h; if (l) leitor.reajustarPaginas?.(); areaMudou(l); } else if (leitor.tocando) { mudou = true; agendar(); } }); });
  for (const q of ["#leitura", "#editorTexto", ".player", "#legenda"]) if ($(q)) vigia.observe($(q));
  for (const ev of ["resize", "scroll"]) window.visualViewport?.addEventListener(ev, () => { if (dedo) dela(); else if (rolador() && leitor.tocando) { mudou = true; agendar(); } });   // barras do Safari, zoom de pinça, teclado
  // a tela apagou ou o app foi para trás: a voz seguiu e a página não. Na volta, ela já aparece no lugar certo
  document.addEventListener("visibilitychange", () => { if (!document.hidden && rolador()) { dedo = maos = false; clearTimeout(tVolta); if (leitor.tocando && !manual) avaliar(true, true); } });

  return {
    /** O destaque mudou (nova palavra ou nova frase). */
    mudou() { mudou = true; tentativas = 0; if (!document.hidden) agendar(); },
    /** Pedido explícito (abrir, pular de frase, "Voltar à leitura"): volta a acompanhar e leva a página ao trecho lido. */
    ir(ja = false) { manual = maos = suave = false; tentativas = 0; clearTimeout(tVolta); botao(false); avaliar(true, ja); },
    /** Documento ou layout novo na tela: nada do que valia antes serve. */
    novo() { anim = null; mudou = manual = maos = suave = dedo = false; clearTimeout(tVolta); botao(false); inteiro = true; ponto = null; ult = { x: 0, y: 0 }; ajusteAte = agora() + 400; },
    /** Leva a página a um lugar que não é o trecho lido (página vista em outro aparelho): conta como rolagem da pessoa. */
    levar(topo) { const c = rolador(); if (!c) return; anim = null; inteiro = mudou = false; maos = false; clearTimeout(tVolta); escrever(c, c.scrollLeft, topo); manual = true; botao(true, lido(), area(c)); lembrarTela(c, area(c)); },
    rolou, parar, ancorar, areaMudou, area,
    get manual() { return manual; }, set manual(v) { manual = !!v; if (v) { anim = null; suave = false; } },
  };
})();
