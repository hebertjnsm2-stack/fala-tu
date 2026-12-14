// Gerenciador da voz natural no iPhone: fila de frases (a atual primeiro), cache e medida de velocidade.
export const VOZES_NATURAIS = [
  { id: "kokoro:pf_dora", nome: "Dora", genero: "f" },
  { id: "kokoro:pm_alex", nome: "Alex", genero: "m" },
  { id: "kokoro:pm_santa", nome: "Noel", genero: "m" },
];
const MAX_CACHE = 60;

class Kokoro {
  constructor() {
    this.estado = "desligado"; this.msg = ""; this.pct = 0; this.threads = 1;
    this.worker = null; this.ocupado = null;          // job em andamento
    this.pedidos = [];                                 // frases que o player está esperando agora
    this.plano = [];                                   // frases a gerar à frente, em ordem
    this.cache = new Map();                            // chave -> {blob, pesos, seg}
    this.recentes = [];                                // [seg de áudio, seg de cálculo]
    this.seq = 0;
  }
  chave(texto, voz) { return voz + "\n" + texto; }

  iniciar() {
    if (this.worker) return;
    this.estado = "carregando"; this.msg = "Iniciando a voz natural…";
    this.worker = new Worker(new URL("./kokoro-worker.js", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data: m }) => this.aoMensagem(m);
    this.worker.onerror = e => { this.estado = "erro"; this.msg = "A voz natural não carregou neste aparelho: " + (e.message || "erro no worker"); this.worker = null; };
    this.worker.postMessage({ tipo: "iniciar" });
  }

  aoMensagem(m) {
    if (m.tipo === "estado") {
      this.estado = m.estado; if (m.msg) this.msg = m.msg; if (m.pct != null) this.pct = m.pct; if (m.threads) this.threads = m.threads;
      if (m.estado === "pronto") this.avancar();
      if (m.estado === "erro") { this.worker?.terminate(); this.worker = null; this.pedidos.splice(0).forEach(p => p.erro(new Error(this.msg))); }
    } else if (m.tipo === "pronto" || m.tipo === "falha") {
      const j = this.ocupado; this.ocupado = null;
      if (j && j.id === m.id) {
        if (m.tipo === "pronto") {
          const r = { blob: new Blob([m.wav], { type: "audio/wav" }), pesos: m.pesos, seg: m.seg };
          this.recentes.push([m.seg, m.tempo]); if (this.recentes.length > 6) this.recentes.shift();
          this.guardar(j.chave, r);
          j.ok.forEach(f => f(r));
        } else j.erros.forEach(f => f(new Error("Não consegui gerar a voz desta frase.")));
      }
      this.avancar();
    }
  }

  guardar(chave, r) {
    this.cache.delete(chave); this.cache.set(chave, r);
    while (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value);
  }

  // próximo trabalho: o que o player está esperando; senão o plano
  avancar() {
    if (this.estado !== "pronto" || this.ocupado) return;
    let j = null;
    while (this.pedidos.length && !j) {
      const p = this.pedidos.shift();
      if (p.cancelado) continue;
      const c = p.semCache ? null : this.cache.get(p.chave);
      if (c) { p.ok(c); continue; }
      j = { id: ++this.seq, chave: p.chave, texto: p.texto, voz: p.voz, ok: [p.ok], erros: [p.erro] };
    }
    if (!j) {
      const alvo = this.plano.find(p => !this.cache.has(p.chave));
      if (alvo) j = { id: ++this.seq, chave: alvo.chave, texto: alvo.texto, voz: alvo.voz, ok: [], erros: [] };
    }
    if (!j) return;
    this.ocupado = j;
    this.worker.postMessage({ tipo: "falar", id: j.id, texto: j.texto, voz: j.voz.split(":")[1] });
  }

  // o player quer ESTA frase agora
  falar(texto, voz, sinal, semCache = false) {
    const chave = this.chave(texto, voz);
    const c = semCache ? null : this.cache.get(chave);
    if (c) { this.cache.delete(chave); this.cache.set(chave, c); return Promise.resolve(c); }
    return new Promise((ok, erro) => {
      if (sinal?.aborted) return erro(new DOMException("cancelado", "AbortError"));
      const emAndamento = !semCache && this.ocupado?.chave === chave ? this.ocupado : null;
      if (emAndamento) { emAndamento.ok.push(ok); emAndamento.erros.push(erro); }
      else {
        const p = { chave, texto, voz, ok, erro, cancelado: false, semCache };
        this.pedidos.push(p);
        sinal?.addEventListener("abort", () => { p.cancelado = true; erro(new DOMException("cancelado", "AbortError")); });
      }
      this.iniciar(); this.avancar();
    });
  }

  // o player manda o que vem à frente (a atual primeiro); devolve o quanto já está pronto em sequência
  preparar(textos, voz) {
    this.plano = textos.map(t => ({ chave: this.chave(t, voz), texto: t, voz }));
    this.iniciar(); this.avancar();
    let prontas = 0, seg = 0;
    for (const p of this.plano) { const c = this.cache.get(p.chave); if (!c) break; prontas++; seg += c.seg; }
    return { prontas, segundos: Math.round(seg * 10) / 10, gerando: prontas < this.plano.length, velocidade: this.rtf() };
  }

  rtf() {
    if (this.recentes.length < 2) return null;
    const a = this.recentes.reduce((s, r) => s + r[0], 0), t = this.recentes.reduce((s, r) => s + r[1], 0);
    return t > 0 ? Math.round(a / t * 10) / 10 : null;
  }
}

export const kokoro = new Kokoro();
