// Biblioteca no próprio aparelho (IndexedDB): nada sai do iPhone.
//   docs  : id -> { info, estrutura, texto? }      (info = o que a Biblioteca mostra)
//   pdfs  : id -> Blob do PDF original
const NOME = "falatu", VERSAO = 1;
let _db;

function abrir() {
  if (_db) return _db;
  _db = new Promise((ok, erro) => {
    const r = indexedDB.open(NOME, VERSAO);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("docs"); d.createObjectStore("pdfs"); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
  return _db;
}
async function tx(loja, modo, fn) {
  const db = await abrir();
  return new Promise((ok, erro) => {
    const t = db.transaction(loja, modo);
    let res;
    Promise.resolve(fn(t.objectStore(loja))).then(v => { res = v; });
    t.oncomplete = () => ok(res);
    t.onerror = t.onabort = () => erro(t.error);
  });
}
// As informações de cada documento (nome, página…) ficam também na memória: no banco elas moram junto com o texto e a
// posição de cada palavra, e reler tudo a cada consulta pesaria no iPhone. Outra aba que gravar avisa por este canal.
let _infos = null;
const canal = "BroadcastChannel" in window ? new BroadcastChannel("falatu") : null;
if (canal) canal.onmessage = () => { _infos = null; };
function carregarInfos() {
  return _infos ||= tx("docs", "readonly", l => new Promise((ok, erro) => {
    const m = new Map(), r = l.openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return ok(m); m.set(c.key, c.value.info); c.continue(); };
    r.onerror = () => erro(r.error);
  })).catch(e => { _infos = null; throw e; });
}
function anotarInfo(id, info) {
  const copia = info && structuredClone(info);
  _infos?.then(m => { if (copia) m.set(id, copia); else m.delete(id); }, () => {});
  canal?.postMessage(id);
}
const req = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });

export const banco = {
  novoId: () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, "0")).join(""),
  async lerDoc(id) { return tx("docs", "readonly", l => req(l.get(id))); },
  async gravarDoc(id, doc) { await tx("docs", "readwrite", l => { l.put(doc, id); }); anotarInfo(id, doc.info); },
  async listar() {
    return structuredClone([...(await carregarInfos()).values()]).sort((a, b) => (b.aberto || 0) - (a.aberto || 0));
  },
  async lerInfo(id) { return structuredClone((await carregarInfos()).get(id) || null); },
  /** Lê, altera e grava numa transação só: a leitura e a sincronização gravam ao mesmo tempo, e uma apagaria a outra. */
  async alterarDoc(id, fn) {
    const db = await abrir();
    return new Promise((ok, erro) => {
      const t = db.transaction("docs", "readwrite"), l = t.objectStore("docs"), r = l.get(id);
      let d = null;
      r.onsuccess = () => { d = r.result || null; if (d) { fn(d); l.put(d, id); } };
      t.oncomplete = () => { if (d) anotarInfo(id, d.info); ok(d); };
      t.onerror = t.onabort = () => erro(t.error || new Error("não consegui gravar"));
    });
  },
  async alterarInfo(id, fn) { return (await this.alterarDoc(id, d => fn(d.info)))?.info || null; },
  async gravarPdf(id, blob) { return tx("pdfs", "readwrite", l => { l.put(blob, id); }); },
  async lerPdf(id) { return tx("pdfs", "readonly", l => req(l.get(id))); },
  async limpar() {
    const db = await abrir();
    return new Promise((ok, erro) => {
      const t = db.transaction(["docs", "pdfs"], "readwrite");
      t.objectStore("docs").clear(); t.objectStore("pdfs").clear();
      t.oncomplete = () => { _infos = null; canal?.postMessage(""); ok(); }; t.onerror = () => erro(t.error);
    });
  },
  async remover(id) {
    const db = await abrir();
    return new Promise((ok, erro) => {
      const t = db.transaction(["docs", "pdfs"], "readwrite");
      t.objectStore("docs").delete(id); t.objectStore("pdfs").delete(id);
      t.oncomplete = () => { anotarInfo(id, null); ok(); }; t.onerror = () => erro(t.error);
    });
  },
};
