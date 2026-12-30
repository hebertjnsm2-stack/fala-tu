// Tempo de leitura em voz alta de cada documento: guarda, zera e troca com os outros aparelhos. É o par do tempo.py do
// Fala tu. do Windows. Quem mede é a tela (relogio.js); as regras são as mesmas da ponte (tempo-regras.js, com a explicação
// de cada campo). Fica num banco próprio, separado da biblioteca, e vai na mesma conversa da página de leitura (progresso.js).
import { banco } from "./banco.js";
import { cortar, juntar, limparBloco } from "./tempo-regras.js";

const POR_ENVIO = 100;
let _db;
function abrir() {
  return _db ||= new Promise((ok, erro) => {
    const r = indexedDB.open("falatu-tempo", 1);
    r.onupgradeneeded = () => {
      const b = r.result.createObjectStore("blocos", { keyPath: "id" });   // o registro e mais `enviado`: até que v a nuvem já tem
      b.createIndex("doc", "doc"); b.createIndex("falta", "falta");        // falta = 1 enquanto a nuvem não tem tudo
      const m = r.result.createObjectStore("marcas", { keyPath: ["doc", "dia"] });
      m.createIndex("doc", "doc"); m.createIndex("falta", "falta");
      r.result.createObjectStore("estado");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { _db = null; erro(r.error); };
  });
}
const req = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
/** Uma alteração por vez, inteira ou nenhuma (vale também entre duas abas). */
async function tx(modo, fn) {
  const t = (await abrir()).transaction(["blocos", "marcas", "estado"], modo), fim = new Promise((ok, erro) => { t.oncomplete = ok; t.onerror = t.onabort = () => erro(t.error || new Error("não consegui gravar")); });
  const l = { blocos: t.objectStore("blocos"), marcas: t.objectStore("marcas"), estado: t.objectStore("estado") };
  let r; try { r = await fn(l); } catch (e) { try { t.abort(); } catch {} fim.catch(() => {}); throw e; }
  await fim; return r;
}
const doDoc = (loja, doc) => req(loja.index("doc").getAll(doc)), faltam = (loja, max) => req(loja.index("falta").getAll(1, max));
// grava sem esperar: a transação só termina com tudo gravado, e um erro em qualquer parte desfaz todas
const por = (loja, r, falta) => { if (falta) r.falta = 1; else delete r.falta; loja.put(r); };
const limpo = ({ enviado, falta, ...r }) => r;

/** Junta marcas e blocos já conferidos ao que há aqui e devolve quantos mudaram. Lê cada documento uma vez só e grava tudo
 *  de uma vez: esperar registro por registro levava dezenas de segundos ao receber o histórico de meses. */
async function porTudo(l, { marcas = [], blocos = [] }, daNuvem) {
  const docs = new Map([...marcas, ...blocos].map(x => [x.doc, null])); let n = 0;
  await Promise.all([...docs.keys()].map(async doc => {
    const [bs, zs] = await Promise.all([doDoc(l.blocos, doc), doDoc(l.marcas, doc)]);
    docs.set(doc, { blocos: new Map(bs.map(b => [b.id, b])), marcas: new Map(zs.map(z => [z.dia, z])) });
  }));
  for (const { doc, dia, ate } of marcas) {      // antes dos blocos: o que já foi zerado nem entra
    const d = docs.get(doc), z = { doc, dia, ate }; if (d.marcas.get(dia)?.ate >= ate) continue;
    d.marcas.set(dia, z); por(l.marcas, z, !daNuvem); n++;
    for (const b of [...d.blocos.values()]) {
      const fica = cortar(b, [z]); if (fica === b) continue;
      if (fica) { d.blocos.set(b.id, fica); l.blocos.put(fica); } else { d.blocos.delete(b.id); l.blocos.delete(b.id); }
    }
  }
  for (const b of blocos) {                      // só entra se for mais completo que o daqui
    const d = docs.get(b.doc), atual = d.blocos.get(b.id), fica = juntar(atual, b, [...d.marcas.values()]); if (!fica || fica === atual) continue;
    const enviado = daNuvem ? b.v : atual?.enviado || 0, novo = { ...fica, enviado };
    d.blocos.set(b.id, novo); por(l.blocos, novo, enviado < b.v); n++;
  }
  return n;
}

export const tempo = {
  marca: Date.now(),                  // sobe quando algum registro muda: a tela sabe que precisa reler
  mais: false,                        // ficou histórico para o próximo lote: a conversa seguinte pode vir logo

  /** O tempo fica ligado ao conteúdo do PDF, o mesmo código no computador e aqui: apagar e enviar de novo não perde o histórico. */
  async codigo(id) {
    const i = await banco.lerInfo(id); if (!i) return null;
    if (i.tipo !== "pdf" || i.h || i.hash) return i.tipo === "pdf" ? i.h || i.hash : id;
    const pdf = crypto.subtle && await banco.lerPdf(id); if (!pdf) return id;
    const hash = await digital(pdf);
    await banco.alterarInfo(id, x => { x.hash = hash; });
    return hash;
  },

  // ---------- a tela ----------
  async guardar(doc, blocos) {
    if (await tx("readwrite", l => porTudo(l, { blocos: blocos.map(x => limparBloco({ ...x, doc })).filter(Boolean) }, false))) this.marca++;
  },
  async listar(doc) {
    return tx("readonly", async l => ({ blocos: (await doDoc(l.blocos, doc)).map(limpo), marcas: (await doDoc(l.marcas, doc)).map(limpo), marca: this.marca }));
  },
  /** dia = "AAAA-MM-DD", ou "" para o histórico inteiro. Vale para o que foi lido até `ate`, em qualquer aparelho. */
  async zerar(doc, dia, ate) { await tx("readwrite", l => porTudo(l, { marcas: [{ doc, dia, ate }] }, false)); this.marca++; },

  // ---------- a nuvem ----------
  async paraEnviar() {
    return tx("readonly", async l => ({ desde: await req(l.estado.get("seq")) || 0, blocos: (await faltam(l.blocos, POR_ENVIO)).map(limpo), marcas: (await faltam(l.marcas, POR_ENVIO)).map(limpo) }));
  },
  /** Resposta da nuvem a um paraEnviar(). Sem resposta: a ponte ainda é a antiga. */
  async receber(r, enviado) {
    this.mais = false; if (!r) return;
    const mudou = await tx("readwrite", async l => {
      if (r.seq < enviado.desde) {     // o registro da nuvem recomeçou: tudo daqui vai de novo
        for (const loja of [l.blocos, l.marcas]) for (const x of await req(loja.getAll())) por(loja, { ...x, enviado: 0 }, true);
      } else {
        await Promise.all([...enviado.blocos.map(async ({ id, v }) => { const b = await req(l.blocos.get(id)); if (b) { b.enviado = Math.max(b.enviado || 0, v); por(l.blocos, b, b.enviado < b.v); } }),
          ...enviado.marcas.map(async z => { const m = await req(l.marcas.get([z.doc, z.dia])); if (m?.ate === z.ate) por(l.marcas, m, false); })]);
      }
      l.estado.put(r.seq, "seq");
      return porTudo(l, { marcas: r.marcas, blocos: r.blocos.map(limparBloco).filter(Boolean) }, true);
    });
    this.mais = !!r.mais || enviado.blocos.length === POR_ENVIO;
    if (mudou) this.marca++;
  },
  async limpar() { await tx("readwrite", l => { l.blocos.clear(); l.marcas.clear(); l.estado.clear(); }); },
};

/** Impressão digital de um PDF: a mesma conta do computador (nuvem.py). */
export async function digital(pdf) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", await pdf.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
