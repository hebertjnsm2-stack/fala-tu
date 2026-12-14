// Voz natural (Kokoro-82M, ONNX) rodando DENTRO do navegador, num worker. Mesmo caminho do Windows/iOS:
// texto -> normalizar -> g2p próprio -> ids -> modelo (input_ids, style, speed) -> áudio 24 kHz.
import * as ort from "../vendor/ort/ort.wasm.min.mjs";
import { normalizar, pesosPalavras } from "./normalizar.js";
import { g2p } from "./g2p.js";

const SR = 24000, MAX_TOKENS = 510;
const PARTES = ["modelo.int8.parte00", "modelo.int8.parte01"];
const base = new URL("../modelos/", import.meta.url).href;

ort.env.wasm.wasmPaths = new URL("../vendor/ort/", import.meta.url).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;

let sessao = null, vocab = null, carregando = null;
const vozes = new Map();
const avisar = (m) => self.postMessage(m);

async function buscar(nome, aoProgresso) {
  const url = base + nome;
  const cache = "caches" in self ? await caches.open("falatu-modelos") : null;
  const guardado = cache && await cache.match(url);
  if (guardado) return new Uint8Array(await guardado.arrayBuffer());
  const r = await fetch(url);
  if (!r.ok) throw new Error("Não consegui baixar " + nome);
  const leitor = r.body.getReader(); const pedacos = []; let lido = 0;
  for (;;) { const { done, value } = await leitor.read(); if (done) break; pedacos.push(value); lido += value.length; aoProgresso?.(lido); }
  const buf = new Uint8Array(lido); let o = 0; for (const p of pedacos) { buf.set(p, o); o += p.length; }
  if (cache && nome.startsWith("modelo")) cache.put(url, new Response(buf.slice(), { headers: { "content-type": "application/octet-stream" } })).catch(() => {});  // uso sem internet
  return buf;
}

async function carregar() {
  if (carregando) return carregando;
  carregando = (async () => {
    avisar({ tipo: "estado", estado: "carregando", msg: "Baixando a voz natural (só na primeira vez, ~92 MB)…", pct: 0 });
    const tam = [48000000, 44361116];
    const modelo = new Uint8Array(tam[0] + tam[1]);
    let feito = 0;
    for (let i = 0; i < PARTES.length; i++) {
      const parte = await buscar(PARTES[i], (lido) => avisar({ tipo: "estado", estado: "carregando", pct: Math.round((feito + lido) / modelo.length * 90),
        msg: `Baixando a voz natural (só na primeira vez)… ${Math.round((feito + lido) / modelo.length * 100)}%` }));
      if (parte.length !== tam[i]) throw new Error("Arquivo do modelo incompleto: " + PARTES[i]);
      modelo.set(parte, i === 0 ? 0 : tam[0]);
      feito += parte.length;
    }
    avisar({ tipo: "estado", estado: "carregando", pct: 92, msg: "Preparando a voz natural…" });
    const tk = await (await fetch(base + "tokenizer.json")).json();
    vocab = tk.model.vocab;
    sessao = await ort.InferenceSession.create(modelo, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    avisar({ tipo: "estado", estado: "pronto", threads: ort.env.wasm.numThreads });
  })().catch(e => { carregando = null; avisar({ tipo: "estado", estado: "erro", msg: String(e?.message || e) }); throw e; });
  return carregando;
}

async function voz(nome) {
  if (!vozes.has(nome)) {
    const buf = await (await fetch(base + nome + ".bin")).arrayBuffer();
    vozes.set(nome, new Float32Array(buf));   // 510 estilos x 256
  }
  return vozes.get(nome);
}

function ids(fonemas) {
  const out = [];
  for (const c of fonemas.normalize("NFD")) if (c in vocab) out.push(vocab[c]);
  return out;
}

// divide em pedaços de até 510 fonemas, cortando no último espaço (igual ao motor_onnx.py / KokoroEngine.swift)
function pedacos(v) {
  const esp = vocab[" "], saida = [];
  let ini = 0;
  for (;;) {
    let fim = Math.min(ini + MAX_TOKENS, v.length);
    if (fim < v.length) {
      let corte = -1;
      for (let j = fim - ini - 1; j >= 0; j--) if (v[ini + j] === esp) { corte = j; break; }
      if (corte > MAX_TOKENS / 2) fim = ini + corte + 1;
    }
    saida.push(v.slice(ini, fim)); ini = fim;
    if (ini >= v.length) break;
  }
  return saida;
}

function wav(pcm) {
  const n = pcm.length, b = new ArrayBuffer(44 + n * 2), d = new DataView(b);
  const t = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  t(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); t(8, "WAVEfmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true);
  d.setUint16(22, 1, true); d.setUint32(24, SR, true); d.setUint32(28, SR * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  t(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return b;
}

async function falar(texto, nomeVoz) {
  await carregar();
  const t0 = performance.now();
  const falado = normalizar(texto);
  const v = ids(g2p(falado));
  const estilos = await voz(nomeVoz);
  const partes = [];
  let total = 0;
  const silencio = (s) => new Float32Array(Math.round(SR * s));
  for (const p of v.length ? pedacos(v) : []) {
    const estilo = estilos.subarray(Math.min(p.length, 509) * 256, Math.min(p.length, 509) * 256 + 256);
    const entrada = new BigInt64Array(p.length + 2);
    p.forEach((x, i) => { entrada[i + 1] = BigInt(x); });
    const r = await sessao.run({
      input_ids: new ort.Tensor("int64", entrada, [1, entrada.length]),
      style: new ort.Tensor("float32", Float32Array.from(estilo), [1, 256]),
      speed: new ort.Tensor("float32", new Float32Array([1]), [1]),
    });
    const a = r[sessao.outputNames[0]].data;
    partes.push(a, silencio(0.10)); total += a.length + SR * 0.10;
  }
  if (!partes.length) { partes.push(silencio(0.3)); total = SR * 0.3; }
  else { partes.pop(); total -= SR * 0.10; }
  partes.push(silencio(0.18)); total += SR * 0.18;         // PAUSA_FINAL do player
  const pcm = new Float32Array(total); let o = 0;
  for (const p of partes) { pcm.set(p, o); o += p.length; }
  return { wav: wav(pcm), pesos: pesosPalavras(texto), seg: total / SR, tempo: (performance.now() - t0) / 1000 };
}

self.onmessage = async ({ data: m }) => {
  try {
    if (m.tipo === "iniciar") { await carregar(); return; }
    if (m.tipo === "falar") {
      const r = await falar(m.texto, m.voz);
      self.postMessage({ tipo: "pronto", id: m.id, ...r }, [r.wav]);
    }
  } catch (e) {
    if (m.id != null) self.postMessage({ tipo: "falha", id: m.id, erro: String(e?.message || e) });
  }
};
