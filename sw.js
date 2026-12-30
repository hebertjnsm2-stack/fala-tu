// Service worker do Fala tu.: deixa o app abrir sem internet depois da primeira visita.
//  - arquivos pesados e que nÃ£o mudam (vendor/, modelos/): cache primeiro
//  - o resto (pÃ¡ginas, scripts): rede primeiro, cache se estiver sem internet (assim as atualizaÃ§Ãµes chegam sozinhas)
const VERSAO = "falatu-app-v23";
const PESADOS = /\/(vendor|modelos)\//;
const BASICO = ["./", "index.html", "app.css", "acompanhar.js", "app.js", "sincronia.js", "sincronia.css", "relogio.js", "relogio.css", "editor.js", "lateral.js", "manifest.webmanifest", "icone.png", "icone-180.png", "icone-512.png", "favicon.png",
  "js/boot.js", "js/local.js", "js/banco.js", "js/pdf.js", "js/segmentar.js", "js/kokoro.js", "js/kokoro-worker.js", "js/normalizar.js", "js/extenso.js", "js/g2p.js", "js/importar.js", "js/plano.js", "js/nuvem.js", "js/progresso.js", "js/tempo.js", "js/tempo-regras.js", "js/microsoft.js", "js/exportar.js",
  "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.letras.min.mjs"];

// No computador as páginas saem "isoladas" (COOP/COEP): é o que libera ao navegador usar vários núcleos na voz natural
// (Kokoro). O GitHub Pages não deixa configurar esses cabeçalhos; aqui dá. Vale da segunda abertura em diante. iPhone: igual a antes.
const PC = /Windows NT|X11|CrOS/.test(self.navigator.userAgent);
function isolada(resp) {
  if (!PC || !resp.status) return resp;
  const h = new Headers(resp.headers);
  h.set("Cross-Origin-Opener-Policy", "same-origin"); h.set("Cross-Origin-Embedder-Policy", "require-corp");
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSAO).then(c => Promise.allSettled(BASICO.map(u => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSAO && k !== "falatu-modelos") await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin || r.headers.has("range")) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSAO);
    if (PESADOS.test(r.url)) {
      const guardado = await caches.match(r);
      if (guardado) return guardado;
      const resp = await fetch(r);
      if (resp.ok && !r.url.includes("/modelos/modelo.")) cache.put(r, resp.clone());   // o modelo Ã© guardado pelo worker (falatu-modelos)
      return resp;
    }
    try {
      // sem o cache de 10 min do GitHub Pages: confere com o servidor (resposta 304 é barata) e a atualização chega na hora
      const resp = await fetch(r.mode === "navigate" ? new Request(r.url, { cache: "no-cache", credentials: "same-origin" }) : new Request(r, { cache: "no-cache" }));
      if (resp.ok) cache.put(r, resp.clone());
      return resp;
    } catch {
      const guardado = await cache.match(r, { ignoreSearch: true }) || (r.mode === "navigate" ? await cache.match("index.html") : null);
      if (guardado) return guardado;
      throw new Error("sem internet e sem cÃ³pia");
    }
  })().then(isolada));
});
