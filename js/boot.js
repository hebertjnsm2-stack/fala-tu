// O app.js é um script comum e já faz chamadas /api/... ao abrir: antes de carregá-lo, o "servidor local" precisa existir.
await import("./local.js");
for (const arq of ["acompanhar.js", "app.js", "relogio.js", "sincronia.js"]) await new Promise((ok, erro) => {
  const s = document.createElement("script");
  s.src = arq; s.onload = ok; s.onerror = () => erro(new Error(arq + " não carregou"));
  document.body.append(s);
});
