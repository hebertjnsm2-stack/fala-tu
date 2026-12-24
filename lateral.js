// onde o app foi aberto: no computador mudam os textos e o clique do mouse, e aparecem Baixar MP3 e Apagar tudo (classe "pc")
window.FALATU_PC = !(/iP(hone|ad|od)|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
document.documentElement.classList.toggle("pc", window.FALATU_PC);
// menu lateral recolhido na última vez: aplica antes da primeira pintura (sem piscar o menu aberto)
try { if (JSON.parse(localStorage.getItem("falatu") || "{}").lateralRecolhida) document.documentElement.classList.add("lateral-recolhida");
  // iPhone em pé: o menu (gaveta) já começa aberto, sem piscar
  else if (matchMedia("(max-width: 760px)").matches) document.documentElement.classList.add("menu-cel"); } catch (e) {}
