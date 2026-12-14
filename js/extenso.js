// Números por extenso em português do Brasil. Porte exato de fala-tu/extenso.py.
// Usa BigInt: o Python tem inteiros sem limite e os números de PDF (protocolos) passam de 2^53.

const UNIDADES = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze",
  "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos",
  "oitocentos", "novecentos"];
const ESCALAS = [["", ""], ["mil", "mil"], ["milhão", "milhões"], ["bilhão", "bilhões"], ["trilhão", "trilhões"],
  ["quatrilhão", "quatrilhões"]];

// 1..999 (n é Number)
function ateMil(n) {
  if (n === 100) return "cem";
  const c = Math.floor(n / 100), r = n % 100;
  const partes = [];
  if (c) partes.push(CENTENAS[c]);
  if (r) {
    if (r < 20) partes.push(UNIDADES[r]);
    else {
      const d = Math.floor(r / 10), u = r % 10;
      partes.push(DEZENAS[d] + (u ? " e " + UNIDADES[u] : ""));
    }
  }
  return partes.join(" e ");
}

// Cardinal por extenso. Aceita Number inteiro, BigInt ou string de dígitos ASCII.
export function extenso(n) {
  n = BigInt(n);
  if (n < 0n) return "menos " + extenso(-n);
  if (n === 0n) return "zero";
  const grupos = [];
  while (n) {
    grupos.push(Number(n % 1000n));
    n /= 1000n;
  }
  if (grupos.length > ESCALAS.length) { // número gigante: dígito a dígito
    const digitos = grupos.slice().reverse().map(g => String(g).padStart(3, "0")).join("").replace(/^0+/, "");
    return [...digitos].map(c => UNIDADES[Number(c)]).join(" ");
  }
  const palavras = [];
  for (let i = grupos.length - 1; i >= 0; i--) {
    const g = grupos[i];
    if (!g) continue;
    let txt;
    if (i === 0) txt = ateMil(g);
    else if (i === 1) txt = g === 1 ? "mil" : ateMil(g) + " mil";
    else txt = ateMil(g) + " " + (g === 1 ? ESCALAS[i][0] : ESCALAS[i][1]);
    palavras.push([i, g, txt]);
  }
  // "e" antes de grupo <= 100 (milhões e setenta mil); no último grupo, também antes de centena redonda (mil e cem)
  const saida = [];
  palavras.forEach(([, g, txt], k) => {
    const ultimo = k === palavras.length - 1;
    if (k > 0 && (g <= 100 || (ultimo && g % 100 === 0))) saida.push("e " + txt);
    else saida.push(txt);
  });
  return saida.join(" ");
}

const ORD_UNI = ["", "primeiro", "segundo", "terceiro", "quarto", "quinto", "sexto", "sétimo", "oitavo", "nono"];
const ORD_DEZ = ["", "décimo", "vigésimo", "trigésimo", "quadragésimo", "quinquagésimo", "sexagésimo", "septuagésimo",
  "octogésimo", "nonagésimo"];
const ORD_CEN = ["", "centésimo", "ducentésimo", "tricentésimo", "quadrigentésimo", "quingentésimo", "seiscentésimo",
  "septigentésimo", "octigentésimo", "nongentésimo"];

// Ordinal masculino por extenso (n <= 0 cai no cardinal, como no Python).
export function ordinal(n, dentro = false) {
  n = BigInt(n);
  if (n <= 0n) return extenso(n);
  for (const [escala, nome] of [[1000000n, "milionésimo"], [1000n, "milésimo"]]) {
    if (n >= escala) {
      const m = n / escala, r = n % escala;
      const base = (m === 1n ? (dentro ? "primeiro " : "") : ordinal(m) + " ") + nome;
      return base + (r ? " " + ordinal(r, true) : "");
    }
  }
  const v = Number(n);
  const c = Math.floor(v / 100), r = v % 100;
  const d = Math.floor(r / 10), u = r % 10;
  return [ORD_CEN[c], ORD_DEZ[d], ORD_UNI[u]].filter(Boolean).join(" ");
}
