// Compara a biblioteca da nuvem (o espelho do computador) com a deste aparelho e diz o que mudaria para ficar igual.
// Só faz conta: não lê nem grava nada (quem aplica é o importar.js, depois que o usuário confirma).
//
// Marcas guardadas em cada documento que veio da nuvem:
//   h, tituloOrigem : conteúdo e nome que a nuvem tinha da última vez
//   posNuvem        : a página que a nuvem tinha da última vez
//   posBase         : a página que ESTE aparelho tinha da última vez (diferente dela = você leu aqui depois)
export const chaveNuvem = p => `${p?.pagina || 0}:${p?.frase || 0}:${p?.o ?? ""}`;
export const chaveAqui = p => `${p?.pagina || 0}:${p?.frase || 0}`;
export const quandoLeu = i => i.pos_em ?? i.aberto ?? 0;
const naoComecou = p => !(p?.pagina || p?.frase);

// de quem é a página que vale: "igual" (nada a fazer), "nuvem" ou "aqui"
export function decidirPagina(nuvem, aqui) {
  if (chaveNuvem(nuvem.pos) === chaveNuvem(aqui.pos)) return "igual";
  if (aqui.posNuvem !== undefined) {
    if (chaveNuvem(nuvem.pos) === aqui.posNuvem) return "igual";     // a leitura não andou no computador
    if (chaveAqui(aqui.pos) === aqui.posBase) return "nuvem";        // só andou no computador
  } else {   // documento puxado antes de existirem as marcas: só a página conta (a frase é aproximada)
    if ((nuvem.pos?.pagina || 0) === (aqui.pos?.pagina || 0) || naoComecou(nuvem.pos)) return "igual";
    if (naoComecou(aqui.pos)) return "nuvem";
  }
  return quandoLeu(nuvem) > quandoLeu(aqui) ? "nuvem" : "aqui";      // andou nos dois: vale a leitura mais recente
}

// docs = lista da nuvem; locais = infos deste aparelho; apagados = ids que o usuário apagou aqui
export function comparar(docs, locais, apagados = new Set()) {
  const aquiTem = new Map(locais.map(i => [i.id, i])), naNuvem = new Set(docs.map(d => d.info.id));
  const p = { novos: [], apagadosAqui: [], mudaram: [], nomes: [], paginas: [], saem: [], soAqui: [] };
  for (const d of docs) {
    const atual = aquiTem.get(d.info.id);
    if (!atual) { (apagados.has(d.info.id) ? p.apagadosAqui : p.novos).push({ d }); continue; }
    if (d.h && atual.h && atual.h !== d.h) p.mudaram.push({ d, atual, editadoAqui: atual.tipo === "texto" && (atual.rev || 1) > 1 });
    if (atual.tituloOrigem && atual.tituloOrigem !== d.info.titulo && atual.titulo !== d.info.titulo) p.nomes.push({ d, atual });
    const vale = decidirPagina(d.info, atual);
    if (vale !== "igual") p.paginas.push({ d, atual, vale });
  }
  // só sai o que veio da nuvem; o que foi criado neste aparelho não está nela e fica
  for (const i of locais) if (!naNuvem.has(i.id)) (i.h || i.tituloOrigem ? p.saem : p.soAqui).push({ atual: i });
  return p;
}

// soAqui não conta: é normal ter documentos só no aparelho, e perguntar sempre por eles seria chato
export const temMudanca = p => ["novos", "apagadosAqui", "mudaram", "nomes", "paginas", "saem"].some(g => p[g].length);
