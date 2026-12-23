// menu lateral recolhido na última vez: aplica antes da primeira pintura (sem piscar o menu aberto)
try { if (JSON.parse(localStorage.getItem("falatu") || "{}").lateralRecolhida) document.documentElement.classList.add("lateral-recolhida");
  // iPhone em pé: o menu (gaveta) já começa aberto, sem piscar
  else if (matchMedia("(max-width: 760px)").matches) document.documentElement.classList.add("menu-cel"); } catch (e) {}
