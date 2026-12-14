// O app.js é um script comum e já faz chamadas /api/... ao abrir: antes de carregá-lo, o "servidor local" precisa existir.
await import("./local.js");
await new Promise((ok, erro) => {
  const s = document.createElement("script");
  s.src = "app.js"; s.onload = ok; s.onerror = () => erro(new Error("app.js não carregou"));
  document.body.append(s);
});
