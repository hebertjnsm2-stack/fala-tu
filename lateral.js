// menu lateral recolhido na última vez: aplica antes da primeira pintura (sem piscar o menu aberto)
try { if (JSON.parse(localStorage.getItem("falatu") || "{}").lateralRecolhida) document.documentElement.classList.add("lateral-recolhida"); } catch (e) {}
