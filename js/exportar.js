// "Baixar MP3" dentro do navegador (no computador): fala as frases do trecho pedido e emenda tudo num arquivo só.
//  - vozes da Microsoft: a ponte já devolve MP3; aqui só se juntam os quadros, sem recomprimir
//  - voz natural (Kokoro): o WAV de cada frase passa pelo codificador LAME (vendor/lame), aqui mesmo no navegador
// As vozes do próprio computador (Windows, Edge, Google) saem direto no alto-falante, sem entregar o áudio: não dá para gravar.
import { microsoft } from "./microsoft.js";
import { kokoro } from "./kokoro.js";

const SIMULTANEAS = 3;                                    // pedidos à ponte ao mesmo tempo (o Kokoro faz um por vez)
const ESPERAS = [1500, 4000, 10_000, 20_000, 30_000];     // internet falhou: quanto esperar antes de cada nova tentativa (ms)
const RESPIRO = 0.3;                                      // silêncio (s) mantido depois da última palavra de cada frase
const KBPS_NATURAL = 64;

// ---------- quadros de MP3 ----------
const KBPS = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const HZ = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };   // MPEG 1, 2 e 2.5

/** Só os quadros de áudio de um MP3 (sem etiquetas nem o quadro "Info"), até `ate` segundos. Devolve {bytes, seg}. */
export function quadrosDe(b, ate = Infinity) {
  let i = b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33 ? 10 + (b[6] << 21 | b[7] << 14 | b[8] << 7 | b[9]) : 0;   // pula a etiqueta ID3
  const partes = []; let seg = 0, total = 0, primeiro = true;
  while (i + 4 <= b.length && seg < ate) {
    const versao = (b[i + 1] >> 3) & 3, camada = (b[i + 1] >> 1) & 3, taxa = b[i + 2] >> 4, freq = (b[i + 2] >> 2) & 3;
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0 || versao === 1 || camada !== 1 || !taxa || taxa === 15 || freq === 3) { i++; continue; }
    const amostras = versao === 3 ? 1152 : 576, hz = HZ[versao][freq];
    const tam = Math.floor(amostras / 8 * KBPS[versao === 3 ? 1 : 2][taxa] * 1000 / hz) + ((b[i + 2] >> 1) & 1);
    if (i + tam > b.length) break;                        // último quadro incompleto
    // o 1º quadro pode ser só um índice ("Xing"/"Info"), que valeria para esta frase e confundiria o tocador no arquivo emendado
    const indice = primeiro && /Xing|Info|VBRI/.test(String.fromCharCode(...b.subarray(i + 4, i + 44)));
    if (!indice) { partes.push(b.subarray(i, i + tam)); total += tam; seg += amostras / hz; }
    primeiro = false; i += tam;
  }
  const bytes = new Uint8Array(total); let o = 0;
  for (const p of partes) { bytes.set(p, o); o += p.length; }
  return { bytes, seg };
}

/** Etiqueta ID3v2.3 (nome que aparece no tocador). */
function etiqueta(campos) {
  const quadros = Object.entries(campos).map(([id, txt]) => {
    const q = new Uint8Array(13 + txt.length * 2), d = new DataView(q.buffer);
    [...id].forEach((c, k) => { q[k] = c.charCodeAt(0); });
    d.setUint32(4, 3 + txt.length * 2);
    q[10] = 1; q[11] = 0xff; q[12] = 0xfe;                // texto em UTF-16
    for (let k = 0; k < txt.length; k++) d.setUint16(13 + k * 2, txt.charCodeAt(k), true);
    return q;
  });
  const n = quadros.reduce((s, q) => s + q.length, 0);
  return [new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127]), ...quadros];
}

// ---------- uma frase ----------
let lame;
async function codificador() {
  lame ||= (async () => {
    const base = new URL("../vendor/lame/", import.meta.url).href;
    if (!window.WasmMediaEncoder) await new Promise((ok, erro) => {
      const s = document.createElement("script");
      s.src = base + "WasmMediaEncoder.min.js"; s.onload = ok; s.onerror = () => erro(new Error("Não consegui carregar o gerador de MP3."));
      document.head.append(s);
    });
    return window.WasmMediaEncoder.createEncoder("audio/mpeg", base + "mp3.wasm");
  })().catch(e => { lame = null; throw e; });
  return lame;
}
async function wavParaMp3(blob) {
  const enc = await codificador(), wav = await blob.arrayBuffer();
  const pcm = new Int16Array(wav, 44), som = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) som[i] = pcm[i] / 32768;
  enc.configure({ sampleRate: new DataView(wav).getUint32(24, true), channels: 1, bitrate: KBPS_NATURAL });
  const a = enc.encode([som]).slice(), b = enc.finalize().slice();   // o buffer é do codificador: copia antes da próxima chamada
  const mp3 = new Uint8Array(a.length + b.length); mp3.set(a); mp3.set(b, a.length);
  return mp3;
}

async function falarFrase(texto, voz, sinal) {
  if (voz.startsWith("kokoro:")) return quadrosDe(await wavParaMp3((await kokoro.falar(texto, voz, sinal)).blob));
  const r = await microsoft.falar(texto, voz, sinal);
  return quadrosDe(new Uint8Array(await r.blob.arrayBuffer()), r.fim ? r.fim + RESPIRO : Infinity);
}

const esperar = (ms, sinal) => new Promise((ok, erro) => {
  const parar = () => { clearTimeout(t); erro(new DOMException("cancelado", "AbortError")); };
  const t = setTimeout(() => { sinal.removeEventListener("abort", parar); ok(); }, ms);
  sinal.addEventListener("abort", parar, { once: true });
});

// ---------- a exportação ----------
const jobs = new Map();
let guardadas = { de: "", frases: new Map() };   // frases já prontas do último documento + voz: se parar no meio, continua dali

async function gerar(job, frases, voz) {
  const sinal = job.ctl.signal, prontas = guardadas.frases;
  let proxima = 0;
  const trabalhar = async () => {
    while (proxima < frases.length) {
      const texto = frases[proxima++];
      for (let n = 0; !prontas.has(texto); n++) {
        try { prontas.set(texto, await falarFrase(texto, voz, sinal)); }
        catch (e) {
          if (sinal.aborted) throw e;
          if (e.name === "AbortError") continue;          // pedido repetido de uma exportação cancelada agora há pouco: pede de novo
          if (/não devolveu áudio/.test(e.message)) { prontas.set(texto, { bytes: new Uint8Array(0), seg: 0 }); job.semFala++; break; }   // só símbolos: não há o que falar
          if (!e.semRede || n >= ESPERAS.length) throw e; // só vale insistir quando a falha é da conexão
          job.msg = "A internet falhou. Tentando de novo…";
          await esperar(ESPERAS[n], sinal);
        }
      }
      sinal.throwIfAborted();
      job.msg = ""; job.feitas++;
    }
  };
  await Promise.all(Array.from({ length: voz.startsWith("kokoro:") ? 1 : SIMULTANEAS }, trabalhar));
}

export const exportacoes = {
  /** Por que esta voz não dá para exportar ("" se dá). */
  impedimento: voz => /^(nuvem|kokoro):/.test(voz || "") ? "" :
    "A voz deste computador não pode ser gravada. Escolha uma voz da Microsoft ou a Voz natural para baixar o MP3.",

  criar({ doc, titulo, nome, voz, frases }) {
    for (const j of jobs.values()) j.ctl.abort();         // uma exportação por vez
    const chave = `${doc}\n${voz}`;
    if (guardadas.de !== chave) guardadas = { de: chave, frases: new Map() };
    const id = crypto.randomUUID().slice(0, 8);
    const job = { feitas: 0, total: frases.length, pronto: false, erro: null, nome, msg: "", seg: 0, semFala: 0, arquivo: null, ctl: new AbortController() };
    jobs.clear(); jobs.set(id, job);
    gerar(job, frases, voz).then(() => {
      const partes = frases.map(t => guardadas.frases.get(t));
      job.seg = partes.reduce((s, p) => s + p.seg, 0);
      job.arquivo = new Blob([...etiqueta({ TIT2: titulo, TPE1: "Fala tu.", TALB: "Fala tu." }), ...partes.map(p => p.bytes)], { type: "audio/mpeg" });
      job.pronto = true; guardadas = { de: "", frases: new Map() };
    }).catch(e => {
      job.ctl.abort();
      job.erro = e.name === "AbortError" ? "Cancelado."
        : e.semRede ? "A internet caiu no meio. O que já foi gerado está guardado: clique em Gerar MP3 para continuar."
        : `A geração parou: ${e.message}`;
    });
    return id;
  },

  estado(id) {
    const j = jobs.get(id); if (!j) return null;
    const { feitas, total, pronto, erro, nome, seg, semFala } = j;
    return { feitas, total, pronto, erro, nome, seg, semFala, msg: j.msg || (kokoro.estado === "carregando" ? kokoro.msg : "") };
  },
  cancelar(id) { jobs.get(id)?.ctl.abort(); jobs.delete(id); },
  arquivo: id => jobs.get(id)?.arquivo || null,
};
