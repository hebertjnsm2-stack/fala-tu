// Vozes da Microsoft no iPhone. O Safari não consegue falar direto com o serviço de voz do Edge (ele exige quem se
// apresente como Edge), então o app pede à "ponte" (um Cloudflare Worker grátis do próprio usuário), que devolve
// o MP3 e o tempo de cada palavra. Endereço e chave da ponte chegam junto com a biblioteca da nuvem (repositório
// privado) e ficam só neste aparelho. Sem internet, o app lê com a voz do iPhone (ver app.js).
import { normalizar, pesosPalavras } from "./normalizar.js";

export const VOZES_MICROSOFT = [
  { id: "nuvem:pt-BR-FranciscaNeural", nome: "Francisca", genero: "f", desc: "Brasileira" },
  { id: "nuvem:pt-BR-AntonioNeural", nome: "Antônio", genero: "m", desc: "Brasileiro" },
  { id: "nuvem:en-US-AvaMultilingualNeural", nome: "Ava", genero: "f", desc: "Multilíngue, expressiva" },
  { id: "nuvem:en-US-EmmaMultilingualNeural", nome: "Emma", genero: "f", desc: "Multilíngue, clara" },
  { id: "nuvem:en-US-AndrewMultilingualNeural", nome: "Andrew", genero: "m", desc: "Multilíngue, calorosa" },
  { id: "nuvem:en-US-BrianMultilingualNeural", nome: "Brian", genero: "m", desc: "Multilíngue, descontraída" },
];
const SIMULTANEAS = 3;      // pedidos à ponte ao mesmo tempo
const A_FRENTE = 50;        // frases pedidas antes da hora (~8 min de fala): com a tela bloqueada o iPhone pode parar de buscar
const MAX_CACHE = 160;

// Registro do que acontece na leitura (principalmente com a tela bloqueada), para entender quando e por que parou.
const DIAG = "falatuDiag";
export function registrar(msg) {
  try {
    const l = JSON.parse(localStorage.getItem(DIAG) || "[]");
    const h = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const linha = `${document.hidden ? "[bloq] " : ""}${msg}`;
    const m = /^(\S+) (.*?)(?: \(x(\d+)\))?$/.exec(l[l.length - 1] || "");
    if (m && m[2] === linha) l[l.length - 1] = `${h} ${linha} (x${(+m[3] || 1) + 1})`;   // repetida: conta em vez de repetir
    else l.push(`${h} ${linha}`);
    localStorage.setItem(DIAG, JSON.stringify(l.slice(-200)));
  } catch {}
}
export function lerRegistro() { try { return JSON.parse(localStorage.getItem(DIAG) || "[]"); } catch { return []; } }
export function limparRegistro() { localStorage.removeItem(DIAG); }
const PAUSA_SEM_REDE = 45_000;

/** Instante (s) em que cada palavra do texto ORIGINAL começa, a partir das palavras FALADAS que a Microsoft marcou.
 *  As duas listas não batem 1 a 1 ("1988" vira "mil novecentos e oitenta e oito"): cada palavra original ocupa
 *  uma fração do texto falado (pelo tamanho normalizado) e o tempo sai por interpolação nas marcas da Microsoft. */
export function temposPalavras(texto, marcas) {
  if (!marcas?.length) return null;
  const pesos = pesosPalavras(texto);
  const total = pesos.reduce((a, b) => a + b, 0);
  const tam = marcas.map(m => m[2].length + 1);
  const totalFalado = tam.reduce((a, b) => a + b, 0);
  const inicio = []; let s = 0;
  for (const t of tam) { inicio.push(s); s += t; }
  const out = []; let acum = 0, k = 0;
  for (const p of pesos) {
    const x = acum / total * totalFalado;
    while (k < marcas.length - 1 && inicio[k + 1] <= x) k++;
    const fim = k < marcas.length - 1 ? marcas[k + 1][0] : marcas[k][1];
    out.push(Math.round((marcas[k][0] + (x - inicio[k]) / tam[k] * (fim - marcas[k][0])) * 100) / 100);
    acum += p;
  }
  return out;
}

// frase só de emoji ou ícone: nada a falar, dois décimos de segundo de silêncio e a leitura segue
function silencio() {
  const n = 4800, b = new ArrayBuffer(44 + n * 2), d = new DataView(b);   // WAV de 24 kHz, 16 bits, mono
  [..."RIFF    WAVEfmt "].forEach((c, i) => d.setUint8(i, c.charCodeAt(0))); [..."data"].forEach((c, i) => d.setUint8(36 + i, c.charCodeAt(0)));
  d.setUint32(4, 36 + n * 2, true); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, 24000, true); d.setUint32(28, 48000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); d.setUint32(40, n * 2, true);
  return { blob: new Blob([b], { type: "audio/wav" }), tempos: null, seg: n / 24000, fim: null };
}

class Microsoft {
  constructor() {
    this.cache = new Map();         // chave -> {blob, tempos, seg}
    this.andamento = new Map();     // chave -> Promise
    this.plano = []; this.ativos = 0;
    this.recentes = [];             // [s de áudio, s gastos / pedidos simultâneos]
    this.falhouEm = 0; this.erro = "";
  }
  get config() { try { return JSON.parse(localStorage.getItem("falatuPonteVoz") || "null"); } catch { return null; } }
  set config(c) { if (c?.url && c?.chave) localStorage.setItem("falatuPonteVoz", JSON.stringify({ url: c.url, chave: c.chave })); }
  get configurada() { return !!(this.config?.url && this.config?.chave); }
  /** sem internet agora (ou há pouco): o app lê com a voz do iPhone em vez de esperar */
  semRede() { return !this.configurada || navigator.onLine === false || Date.now() - this.falhouEm < PAUSA_SEM_REDE; }
  chave(texto, voz) { return voz + "\n" + texto; }

  async gerar(texto, voz, sinal) {
    const c = this.config;
    if (!c) throw new Error("As vozes da Microsoft ainda não foram ligadas neste aparelho: use “Puxar da nuvem”.");
    const falado = normalizar(texto);
    if (!falado) return silencio();
    const t0 = performance.now(), juntos = Math.max(this.ativos, 1);
    let r;
    const pedir = () => fetch(c.url.replace(/\/+$/, "") + "/falar", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Chave": c.chave },
      body: JSON.stringify({ texto: falado, voz: voz.split(":")[1] }), signal: sinal,
    });
    try {
      try { r = await pedir(); }
      catch (e) { if (e.name === "AbortError") throw e; registrar(`busca falhou (${e.message}); tentando de novo`); r = await pedir(); }   // falha passageira: mais uma vez já
    } catch (e) {
      if (e.name === "AbortError") throw e;
      registrar(`busca falhou de novo: ${e.message}`);
      this.falhouEm = Date.now(); this.erro = "sem internet";
      const err = new Error("Sem internet para as vozes da Microsoft."); err.semRede = true; throw err;
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status >= 500) { this.falhouEm = Date.now(); this.erro = j.erro || `erro ${r.status}`; }
      const err = new Error(r.status === 401 ? "A chave da ponte de voz não confere. Puxe a biblioteca da nuvem de novo."
        : "A voz da Microsoft falhou: " + (j.erro || `erro ${r.status}`));
      err.semRede = r.status >= 500; throw err;
    }
    this.falhouEm = 0; this.erro = "";
    if (document.hidden) registrar(`busca ok em ${((performance.now() - t0) / 1000).toFixed(1)} s (${this.cache.size + 1} frases guardadas)`);
    const bin = atob(j.audio), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const seg = bytes.length / 6000;   // MP3 de 48 kbps
    this.recentes.push([seg, (performance.now() - t0) / 1000 / juntos]); if (this.recentes.length > 8) this.recentes.shift();
    const fim = j.palavras?.length ? j.palavras[j.palavras.length - 1][1] : null;   // fim da fala (o MP3 traz ~1 s de silêncio depois)
    return { blob: new Blob([bytes], { type: "audio/mpeg" }), tempos: temposPalavras(texto, j.palavras), seg, fim };
  }

  pedir(texto, voz, sinal) {
    const chave = this.chave(texto, voz);
    if (this.cache.has(chave)) { const c = this.cache.get(chave); this.cache.delete(chave); this.cache.set(chave, c); return Promise.resolve(c); }
    if (this.andamento.has(chave)) return this.andamento.get(chave);
    this.ativos++;
    const p = this.gerar(texto, voz, sinal).then(r => {
      this.cache.set(chave, r);
      while (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value);
      return r;
    }).finally(() => { this.ativos--; this.andamento.delete(chave); this.avancar(); });
    this.andamento.set(chave, p);
    return p;
  }

  // o player quer ESTA frase agora (passa à frente do plano: tem vaga extra)
  falar(texto, voz, sinal) { return this.pedir(texto, voz, sinal); }

  avancar() {
    if (Date.now() - this.falhouEm < 5000) return;      // acabou de falhar: não fica tentando sem parar (bateria)
    if (this.semRede() && !document.hidden) return;   // tela bloqueada: continua tentando (não há voz do iPhone para cair)
    for (const f of this.plano) {
      if (this.ativos >= SIMULTANEAS) break;
      const chave = this.chave(f.texto, f.voz);
      if (!this.cache.has(chave) && !this.andamento.has(chave)) this.pedir(f.texto, f.voz).catch(() => {});
    }
  }

  preparar(textos, voz) {
    this.plano = textos.slice(0, A_FRENTE).map(texto => ({ texto, voz }));
    this.avancar();
    let prontas = 0, seg = 0;
    for (const f of this.plano) { const c = this.cache.get(this.chave(f.texto, voz)); if (!c) break; prontas++; seg += c.seg; }
    return { prontas, segundos: Math.round(seg * 10) / 10, gerando: prontas < this.plano.length && !this.semRede(), velocidade: this.rtf() };
  }

  rtf() {
    if (this.recentes.length < 2) return null;
    const a = this.recentes.reduce((s, r) => s + r[0], 0), t = this.recentes.reduce((s, r) => s + r[1], 0);
    return t > 0 ? Math.round(a / t * 10) / 10 : null;
  }
}

export const microsoft = new Microsoft();
