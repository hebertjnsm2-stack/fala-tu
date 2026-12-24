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
const req = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });

export const banco = {
  novoId: () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, "0")).join(""),
  async lerDoc(id) { return tx("docs", "readonly", l => req(l.get(id))); },
  async gravarDoc(id, doc) { return tx("docs", "readwrite", l => { l.put(doc, id); }); },
  async listar() {
    const todos = await tx("docs", "readonly", l => req(l.getAll()));
    return todos.map(d => d.info).sort((a, b) => (b.aberto || 0) - (a.aberto || 0));
  },
  async alterarInfo(id, fn) {
    const d = await this.lerDoc(id);
    if (!d) return null;
    fn(d.info); await this.gravarDoc(id, d); return d.info;
  },
  async gravarPdf(id, blob) { return tx("pdfs", "readwrite", l => { l.put(blob, id); }); },
  async lerPdf(id) { return tx("pdfs", "readonly", l => req(l.get(id))); },
  async limpar() {
    const db = await abrir();
    return new Promise((ok, erro) => {
      const t = db.transaction(["docs", "pdfs"], "readwrite");
      t.objectStore("docs").clear(); t.objectStore("pdfs").clear();
      t.oncomplete = () => ok(); t.onerror = () => erro(t.error);
    });
  },
  async remover(id) {
    const db = await abrir();
    return new Promise((ok, erro) => {
      const t = db.transaction(["docs", "pdfs"], "readwrite");
      t.objectStore("docs").delete(id); t.objectStore("pdfs").delete(id);
      t.oncomplete = () => ok(); t.onerror = () => erro(t.error);
    });
  },
};
