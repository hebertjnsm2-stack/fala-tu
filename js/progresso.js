// Progresso de leitura compartilhado com o computador, automático e nos dois sentidos. É o par do progresso.py do
// Fala tu. do Windows: as mesmas regras, sobre o IndexedDB.
//
// O registro único fica na ponte da Cloudflare (a mesma das vozes; endereço e chave já vieram no "Puxar da nuvem"), que
// decide os conflitos. Vai só o código do documento e a página: nem nome, nem conteúdo.
//
// De cada documento fica guardado { id, v, k, envio }: a versão e a posição (k) em que os aparelhos combinaram pela última
// vez. Posição diferente de k = falta enviar. Não há fila para se perder: fechar o app ou ficar sem internet não apaga nada.
//
// O tempo de leitura (tempo.js) vai de carona no mesmo pedido. Uma falha dele não atrapalha a página, que é resolvida antes.
import { banco } from "./banco.js";
import { microsoft } from "./microsoft.js";
import { posPorOffset } from "./segmentar.js";
import { digital, tempo } from "./tempo.js";

const RITMO = 5000, RITMO_OCULTA = 30000;   // ms entre as conversas, com o app na tela e fora dela
const CHAVE = "falatu_progresso";
const APARELHO = window.FALATU_PC ? "outro computador" : /iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "iPad"
  : /Android/i.test(navigator.userAgent) ? "celular" : "iPhone";
const novoAparelho = () => ({ disp: (window.FALATU_PC ? "web-" : "ip-") + banco.novoId(), n: 0, seq: 0, desvio: null, ok_em: null, hs: {}, docs: {} });

class Erro extends Error { constructor(tipo, msg) { super(msg); this.tipo = tipo; } }   // "sem-conexao", "falha" ou "desligado"

// ---------- a frase: o PC e o iPhone cortam as frases (e às vezes as palavras) um pouco diferente ----------
// A contagem de palavras diz mais ou menos onde é; a impressão digital das 24 primeiras letras da frase crava. O par disto
// está no progresso.py: a conta tem de ser a mesma.
const soma = l => l.reduce((a, b) => a + b, 0);
export const paraPalavra = (tamanhos, frase) => [soma(tamanhos.slice(0, frase)), soma(tamanhos)];
export function paraFrase(tamanhos, pal, npal) {
  const total = soma(tamanhos), alvo = pal && npal && npal !== total ? Math.round(pal * total / npal) : pal;
  let frase = 0, inicio = 0;
  for (const [i, t] of tamanhos.entries()) {
    if (inicio > alvo + 2) break;      // 2 palavras de folga: um corte ligeiramente diferente não volta uma frase inteira
    frase = i; inicio += t;
  }
  return frase;
}

const TAM = 24;
export const letras = t => t.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
function numero(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16); }
export function impressao(pagina, frase) { const s = pagina.slice(frase).join("").slice(0, TAM); return s ? `${s.length}-${numero(s)}` : ""; }
/** A frase da página com essa impressão, a mais próxima de `perto` (o palpite pela contagem de palavras, que vale se não achar). */
export function porImpressao(pagina, imp, perto) {
  const [n, h] = (imp || "").split("-"), tam = +n, tudo = pagina.join(""); if (!tam) return perto;
  let melhor = null, f = 0, fim = pagina[0]?.length || 0;
  for (let o = 0; o + tam <= tudo.length; o++) {
    while (o >= fim && f < pagina.length - 1) fim += pagina[++f].length;
    if ((melhor === null || Math.abs(f - perto) < Math.abs(melhor - perto)) && numero(tudo.slice(o, o + tam)) === h) melhor = f;
  }
  return melhor ?? perto;
}

/** A posição, para comparar. Num texto colado só conta o lugar no texto: o número da frase muda sozinho ao editar. */
export const chave = i => i.tipo === "texto" ? `o${i.pos?.o ?? 0}`
  : `${i.pos?.pagina || 0}:${i.pos?.frase || 0}${i.vista ? `:${i.vista.pagina}:${i.vista.desl}` : ""}`;
const paginaVista = reg => (reg.vista || reg).pag;

class Progresso {
  constructor() {
    this.erro = null; this.falhas = 0; this.emCurso = 0; this.pendenteDesde = 0; this.parado = false;
    this.marca = 0; this.novidades = {}; this.tamanhos = new Map(); this.primeira = true; this.fila = Promise.resolve();
  }
  lerEstado() { try { return { ...novoAparelho(), ...JSON.parse(localStorage.getItem(CHAVE) || "{}") }; } catch { return novoAparelho(); } }
  gravarEstado(e) { if (!this.parado) try { localStorage.setItem(CHAVE, JSON.stringify(e)); } catch {} }

  // Com que código este documento existe nos outros aparelhos. Veio da nuvem: o próprio. Enviado direto aqui: se o mesmo
  // arquivo também está no computador (mesma impressão digital, e um só), é o de lá. Senão só existe aqui: nada a sincronizar.
  codigo(i, e, locais) {
    if (i.h || i.tituloOrigem) return i.id;
    if (!i.hash) return null;
    const iguais = Object.keys(e.hs).filter(d => e.hs[d] === i.hash && !locais.has(d));
    return iguais.length === 1 ? iguais[0] : null;
  }
  pendente(i, id, e) { const m = e.docs[i.id]; return !!id && (m?.id !== id || m.k !== chave(i)); }
  async pendentes() {
    const infos = await banco.listar(), e = this.lerEstado(), locais = new Set(infos.map(i => i.id));
    return infos.filter(i => this.pendente(i, this.codigo(i, e, locais), e));
  }

  async status(doc) {
    const pend = microsoft.configurada ? (await this.pendentes()).length : 0, ok_em = this.lerEstado().ok_em;
    this.pendenteDesde = pend ? this.pendenteDesde || Date.now() : 0;
    const estado = !microsoft.configurada || this.erro?.tipo === "desligado" ? "desligado"
      : this.emCurso && Date.now() - this.emCurso > 700 ? "sincronizando"
      : navigator.onLine === false ? "sem-conexao" : this.erro ? this.erro.tipo
      : pend && Date.now() - this.pendenteDesde > 12000 ? "pendente" : ok_em ? "sincronizado" : "sincronizando";
    const r = { estado, erro: this.erro?.message || "", pendentes: pend, ok_em, marca: this.marca, tempo: tempo.marca };
    const d = doc && await banco.lerInfo(doc);
    if (d) r.doc = { pos: d.pos, vista: d.vista, novidade: this.novidades[doc] };
    return r;
  }

  // ---------- a conversa ----------
  /** Manda o que andou aqui, recebe o que andou fora e aplica. `tudo` = confere todos os documentos, não só os que mudaram. */
  sincronizar({ tudo = false } = {}) {
    const vez = this.fila.then(() => navigator.locks ? navigator.locks.request(CHAVE, () => this.rodar(tudo)) : this.rodar(tudo));   // uma de cada vez, mesmo com duas abas
    this.fila = vez.catch(() => {});
    return vez;
  }
  /** Segura as conversas enquanto `fn` mexe na biblioteca (Puxar da nuvem). */
  comTrava(fn) { const vez = this.fila.then(fn); this.fila = vez.catch(() => {}); return vez; }

  async rodar(tudo) {
    this.emCurso = Date.now();
    try {
      const r = await this.conversar(tudo);
      this.erro = null; this.falhas = 0;
      return r;
    } catch (e) {
      this.erro = e instanceof Erro ? e : new Erro("falha", "aconteceu um erro inesperado."); this.falhas++;
      if (this.erro !== e) console.error("progresso:", e);
      throw this.erro;
    } finally { this.emCurso = 0; }
  }

  async pedir(corpo) {
    const c = microsoft.config;
    if (!c?.url || !c?.chave) throw new Erro("desligado", `Toque em “Puxar da nuvem” uma vez para ligar a sincronização da leitura neste aparelho.`);
    const corta = new AbortController(), relogio = setTimeout(() => corta.abort(), 10000), body = JSON.stringify(corpo);
    try {
      const r = await fetch(c.url.replace(/\/+$/, "") + "/progresso", { method: "POST", signal: corta.signal, keepalive: body.length < 60000,   // keepalive: termina mesmo se o app for fechado agora
        headers: { "Content-Type": "application/json", "X-Chave": c.chave }, body });
      if (r.status === 404) throw new Erro("desligado", "A sincronização da leitura ainda não foi publicada na nuvem.");
      if (!r.ok) throw new Erro("falha", { 401: "a nuvem não aceitou a chave deste aparelho. Toque em “Puxar da nuvem” para renovar.", 429: "a nuvem pediu para esperar um pouco." }[r.status] || "a nuvem está com um problema no momento. Vou tentar de novo sozinho em instantes.");
      return await r.json();
    } catch (e) { throw e instanceof Erro ? e : new Erro("sem-conexao", "Sem conexão com a nuvem."); }
    finally { clearTimeout(relogio); }
  }

  async paginas(id, i) {
    const marca = [i.h, i.hash, i.rev, i.frases].join("|");
    if (this.tamanhos.get(id)?.marca !== marca) {
      const d = await banco.lerDoc(id);
      this.tamanhos.set(id, { marca, lista: d.estrutura.paginas.map(p => p.frases.map(f => f.t.split(" ").length)), frases: d.estrutura.paginas.map(p => p.frases.map(f => f.t)), texto: d.info.tipo === "texto" ? d.estrutura.paginas : null });
    }
    return this.tamanhos.get(id);
  }

  async envio(i, id, e) {
    const k = chave(i);
    // o número do envio só muda quando a posição muda: repetir (a resposta se perdeu) não conta duas vezes
    const m = e.docs[i.id] = e.docs[i.id]?.id === id ? e.docs[i.id] : { id, v: 0, k: null };
    if (m.envio?.k !== k || m.envio.disp !== e.disp) m.envio = { k, n: ++e.n, disp: e.disp };
    const pdf = i.tipo === "pdf", pag = pdf ? i.pos?.pagina || 0 : 0, frase = i.pos?.frase || 0;
    const pgs = pdf && await this.paginas(i.id, i), [pal, npal] = pdf ? paraPalavra(pgs.lista[pag] || [], frase) : [0, 0];
    const imp = pdf ? impressao((pgs.frases[pag] || []).map(letras), frase) : "";
    // nunca lido aqui (ou a página só foi copiada da nuvem): não disputa. Lido antes de o app anotar a hora: em algum momento desde que o documento existe
    const em = i.copiada ? null : i.pos_em ?? (pag || frase || i.pos?.o ? i.criado : null);
    return { local: i.id, k, corpo: { doc: id, h: pdf ? i.h || i.hash || "" : "", n: m.envio.n, base: i.copiada ? 0 : m.v, em: em && Math.round(em * 1000), pag, pal, npal, imp,
      o: pdf ? null : i.pos?.o ?? 0, vista: i.vista ? { pag: i.vista.pagina, desl: i.vista.desl } : null } };
  }

  async conversar(tudo) {
    if (!microsoft.configurada) await this.pedir({});
    // a página não espera o tempo de leitura: enquanto ele grava o que chegou, as conversas seguem sem ele
    const falha = x => { console.warn("tempo de leitura:", x); }, prazo = new Promise(ok => setTimeout(ok, 3000));
    const lendoTempo = this.gravandoTempo ? null : Promise.race([tempo.paraEnviar().catch(falha), prazo]);   // junto com o resto: saindo do app, cada instante conta
    await this.digitais();
    const e = this.lerEstado(), res = { enviados: 0, recebidos: 0 };
    const infos = await banco.listar(), locais = new Set(infos.map(i => i.id)), porCodigo = new Map(), envios = new Map();
    for (const i of infos) {
      const id = this.codigo(i, e, locais); if (!id) continue;
      porCodigo.set(id, i.id);
      if (this.pendente(i, id, e)) envios.set(id, await this.envio(i, id, e));
    }
    for (const id of Object.keys(e.docs)) if (!locais.has(id)) delete e.docs[id];
    this.gravarEstado(e);                    // o número do envio fica guardado antes de sair
    const doTempo = await lendoTempo, antes = Date.now();
    const r = await this.pedir({ disp: e.disp, nome: APARELHO, desde: tudo || this.primeira ? 0 : e.seq,
      relogio: { agora: antes, desvio: e.desvio }, envios: [...envios.values()].map(x => x.corpo), tempo: doTempo });
    const desvio = r.agora - (antes + Date.now()) / 2;
    for (const reg of [...r.mudancas, ...r.resultados.map(x => x.reg)]) if (reg?.h) e.hs[reg.doc] = reg.h;
    if (r.seq < e.seq) for (const m of Object.values(e.docs)) { m.v = 0; m.k = null; }   // o registro da nuvem recomeçou: tudo daqui volta a ser candidato
    for (const x of r.resultados) {
      const m = envios.get(x.doc); if (!m || !x.reg) continue;
      if (x.aceito) {
        e.docs[m.local] = { id: x.doc, v: x.reg.v, k: m.k };
        if (!["igual", "repetido", "primeiro"].includes(x.motivo)) res.enviados++;
        if (x.outra && paginaVista(x.outra) !== paginaVista(m.corpo)) await this.anotar(m.local, x.outra, desvio, false);   // o outro aparelho tinha parado em outra página
      } else if (x.motivo === "repetido") {   // contagem atrasada (cópia antiga restaurada): vira outro aparelho e manda de novo
        const novo = novoAparelho(); e.disp = novo.disp; e.n = 0;
      } else res.recebidos += await this.receber(m.local, x.reg, m.k, desvio, e);
    }
    for (const reg of r.mudancas) {
      const local = porCodigo.get(reg.doc), m = e.docs[local];
      if (m?.id === reg.doc && reg.v > m.v) res.recebidos += await this.receber(local, reg, m.k, desvio, e);
    }
    this.primeira = false;
    this.gravarEstado({ ...e, seq: r.seq, desvio: Math.round(desvio), ok_em: Date.now() / 1000 });
    if (res.recebidos) this.marca++;
    if (doTempo && !this.parado) {
      this.gravandoTempo = true;
      tempo.receber(r.tempo, doTempo).catch(falha).then(() => { this.gravandoTempo = false; if (tempo.mais && !document.hidden) this.ja(); });   // veio um lote: busca o próximo
    }
    return res;
  }

  /** Aplica a página de outro aparelho, se a leitura daqui não andou enquanto isso (`esperada` = como estava). */
  async receber(id, reg, esperada, desvio, e) {
    const i = await banco.lerInfo(id); if (!i) return 0;
    const { pos, vista } = await this.daqui(id, i, reg);
    let k = null;
    await banco.alterarInfo(id, x => {
      if (chave(x) !== esperada) return;     // andou aqui: vai como leitura nova na próxima conversa
      x.pos = pos; if (vista) x.vista = vista; else delete x.vista;
      delete x.copiada;
      if (reg.lido) { x.pos_em = (reg.lido - desvio) / 1000; x.aberto = Math.max(x.aberto || 0, x.pos_em); }
      k = chave(x);
    });
    if (k === null) return 0;
    e.docs[id] = { id: reg.doc, v: reg.v, k };
    const mudou = k !== esperada;
    if (mudou && reg.disp !== e.disp) await this.anotar(id, reg, desvio, true);
    return +mudou;
  }

  /** A posição de outro aparelho nas frases deste. */
  async daqui(id, i, reg) {
    const { lista, frases, texto } = await this.paginas(id, i);
    if (texto) { const o = reg.o || 0, [pagina, frase] = posPorOffset(texto, o); return { pos: { pagina, frase, o } }; }
    const ultima = Math.max(lista.length - 1, 0), pagina = Math.min(reg.pag, ultima);
    return { pos: { pagina, frase: lista.length ? porImpressao(frases[pagina].map(letras), reg.imp, paraFrase(lista[pagina], reg.pal, reg.npal)) : 0 },
      vista: reg.vista ? { pagina: Math.min(reg.vista.pag, ultima), desl: reg.vista.desl } : undefined };
  }

  /** Para a tela: "você parou na pág. X no PC". aplicada=false: a leitura daqui era mais recente e valeu. */
  async anotar(id, reg, desvio, aplicada) {
    const i = await banco.lerInfo(id); if (!i) return;
    this.novidades[id] = { id: `${reg.disp}:${reg.v}`, nome: reg.nome, aplicada, ...await this.daqui(id, i, reg), lido: reg.lido ? (reg.lido - desvio) / 1000 : null };
  }

  // impressão digital dos PDFs enviados direto neste aparelho (a mesma conta do PC); um por conversa, para não pesar
  async digitais() {
    const i = (await banco.listar()).find(i => i.tipo === "pdf" && !i.h && !i.tituloOrigem && !i.hash); if (!i || !crypto.subtle) return;
    const pdf = await banco.lerPdf(i.id); if (!pdf) return;
    const hash = await digital(pdf);
    await banco.alterarInfo(i.id, x => { x.hash = hash; });
  }

  // ---------- sozinho ----------
  ja() { clearTimeout(this.relogio); return this.ciclo(); }
  /** A leitura andou: vai logo que ela sossegar por um instante (e, andando sem parar, a cada RITMO). */
  andou() { clearTimeout(this.pausa); this.pausa = setTimeout(() => this.ja(), 1500); }
  async ciclo() {
    if (this.parado) return;
    if (microsoft.configurada && navigator.onLine !== false) try { await this.sincronizar(); } catch {}
    clearTimeout(this.relogio);
    const base = document.hidden ? RITMO_OCULTA : RITMO;
    this.relogio = setTimeout(() => this.ciclo(), Math.max(base, this.falhas ? Math.min(15000, RITMO * this.falhas) : 0));
  }
  ligar() {
    this.ciclo();
    addEventListener("online", () => this.ja());
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.ja(); });
  }
  parar() { this.parado = true; clearTimeout(this.relogio); }
}
export const progresso = new Progresso();
