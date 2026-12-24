// Prepara o texto para ser falado: abreviações jurídicas, ordinais, números e símbolos.
// Porte exato de fala-tu/normalizar.py (mesma ordem de regras).
import { extenso as _extenso, ordinal as _ordinal } from "./extenso.js";

// --- Regex no estilo do Python (Unicode) -------------------------------------------------------
// No JS, \w \d \s \b só conhecem ASCII; aqui eles viram as classes Unicode que o `re` do Python usa.
const W = "\\p{L}\\p{N}_";
const WS = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const FRONTEIRA = `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;

// Traduz o padrão (escrito como no Python, via String.raw) para RegExp com flag `u`.
function rx(padrao, flags = "") {
  let saida = "", emClasse = false;
  for (let i = 0; i < padrao.length; i++) {
    const c = padrao[i];
    if (c === "\\") {
      const n = padrao[++i];
      if (n === "d") saida += "\\p{Nd}";
      else if (n === "w") saida += emClasse ? W : `[${W}]`;
      else if (n === "s") saida += emClasse ? WS : `[${WS}]`;
      else if (n === "S") saida += `[^${WS}]`;
      else if (n === "b") saida += FRONTEIRA;
      else saida += c + n;
      continue;
    }
    if (c === "[" && !emClasse) emClasse = true;
    else if (c === "]" && emClasse) emClasse = false;
    saida += c;
  }
  return new RegExp(saida.replace(/\(\?P</g, "(?<"), flags + "u");
}

// re.sub com função: fn recebe [trecho, grupo1, grupo2, ...] (grupo ausente = undefined).
function sub(re, texto, fn) {
  return texto.replace(re, (...a) => fn(a.slice(0, a.findIndex((x, k) => k > 0 && typeof x === "number"))));
}

// str.strip() do Python (espaço Unicode do Python, não o do JS).
const RX_STRIP = new RegExp(`^[${WS}]+|[${WS}]+$`, "gu");
const strip = s => s.replace(RX_STRIP, "");

// --- Inteiros como o int() do Python (dígitos Unicode, sem limite de tamanho) -------------------
const ZEROS = "30,660,6f0,7c0,966,9e6,a66,ae6,b66,be6,c66,ce6,d66,de6,e50,ed0,f20,1040,1090,17e0,1810,1946,19d0,1a80,1a90,1b50,1bb0,1c40,1c50,a620,a8d0,a900,a9d0,a9f0,aa50,abf0,ff10,104a0,10d30,10d40,11066,110f0,11136,111d0,112f0,11450,114d0,11650,116c0,116d0,116da,11730,118e0,11950,11bf0,11c50,11d50,11da0,11f50,16130,16a60,16ac0,16b50,16d70,1ccf0,1d7ce,1d7d8,1d7e2,1d7ec,1d7f6,1e140,1e2f0,1e4f0,1e5f1,1e950,1fbf0"
  .split(",").map(h => parseInt(h, 16));

function valorDigito(ch) {
  const cp = ch.codePointAt(0);
  let zero = 0x30;
  for (const z of ZEROS) if (z <= cp) zero = z; else break;
  return cp - zero;
}

function inteiro(s) {
  let ds = "";
  for (const ch of s) ds += valorDigito(ch);
  if (ds.length > 4300) throw new RangeError("inteiro grande demais"); // limite do int() do Python
  return BigInt(ds);
}

const tamanho = s => [...s].length; // len() do Python (pontos de código)

// --- Tabelas ------------------------------------------------------------------------------------
const MATEMATICOS = rx(String.raw`[\u{1D400}-\u{1D7FF}]`, "g");
const MARCA_DAGUA = rx(String.raw`==\w{4,}==`, "g");
const URL = rx(String.raw`(?:https?://|www\.)\S+`, "gi");
const EMAIL = rx(String.raw`\b[\w.+-]+@[\w-]+\.[\w.]+\b`, "g");
const BOLINHAS = "•●▪■□◆◇➢➤➔►▶✓✔✗❖◦‣∙";
const MARCADORES = rx(`[${BOLINHAS}]`, "g");
// Emojis e ícones não são lidos: saem do texto falado como se não estivessem ali (nem o nome, nem uma pausa).
// Mesma lista de fala-tu/normalizar.py. Ficam de fora os que são texto ou têm leitura própria: → ⇒ ↔ ⇔, ① ❶, © ® ™, ♯ ♭.
const TECLAS = rx(String.raw`[0-9#*]\uFE0F?\u20E3`, "g");         // 1️⃣ #️⃣
const COM_COR = rx(String.raw`[^\s\w#*]\uFE0F`, "g");              // símbolo comum em versão emoji: ©️ ↔️ ✔️
const ICONES = rx(String.raw`(?:(?![${BOLINHAS}])[` +
  String.raw`\u203B\u203C\u2049\u20DD-\u20E0\u20E2-\u20E4\u2139` +                              // ※ ‼ ⁉ ℹ
  String.raw`\u2190\u2191\u2193\u2195-\u21D1\u21D3\u21D5-\u21FF\u2934\u2935` +                  // setas
  String.raw`\u231A\u231B\u2328\u2388\u23CE\u23CF\u23E9-\u23FA\u24C2\u24D8` +                    // relógio, teclado, play...
  String.raw`\u2500-\u266C\u2670-\u2775\u2794-\u27BF\u2B00-\u2BFF\u3030\u303D\u3297\u3299` +  // formas, símbolos, estrelas
  String.raw`\uE000-\uF8FF\uFFFC\uFFFD\u{F0000}-\u{10FFFD}` +                                     // fontes de ícones (sem letra definida)
  String.raw`\u{1F000}-\u{1FAFF}\u{E0020}-\u{E007F}` +                                           // emojis e bandeiras
  String.raw`](?:\u200D[^\s\w]|[\u200D\uFE0E\uFE0F])*)+`, "g");                                    // e o que vem grudado neles
const INVISIVEIS = rx(String.raw`[\u200D\uFE0E\uFE0F]`, "g");
const semIcones = t => t.replace(TECLAS, " ").replace(COM_COR, " ").replace(ICONES, " ").replace(INVISIVEIS, "");
const OPERADORES = [["=", " igual a "], ["+", " mais "], ["−", " menos "], ["×", " vezes "], ["÷", " dividido por "],
  ["≠", " diferente de "], ["≤", " menor ou igual a "], ["≥", " maior ou igual a "], ["≈", " aproximadamente "],
  ["→", ", "], ["⇒", ", então "], ["↔", " equivale a "]];
// "não- intencional" é hífen de verdade; "ocorrên- cia" é quebra de linha
const PREFIXOS_COM_HIFEN = new Set(["não", "pré", "pós", "pró", "ex", "vice", "auto", "anti", "semi", "sub", "super", "co",
  "contra", "extra", "inter", "intra", "micro", "macro", "mini", "multi", "neo", "recém",
  "sem", "além", "aquém", "bem", "mal", "infra", "ultra", "sócio", "médico"]);

const ROMANOS = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const SIGLAS = {
  LC: "Lei Complementar", CF: "Constituição Federal", CTN: "Código Tributário Nacional",
  STF: "S T F", STJ: "S T J", ICMS: "I C M S", ISS: "I S S", IPI: "I P I", IBS: "I B S", CBS: "C B S",
  IPVA: "I P V A", ITCMD: "I T C M D", DF: "Distrito Federal",
};
const PALAVRAS_NUMERO = new Set(`e um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quatorze quinze
dezesseis dezessete dezoito dezenove vinte trinta quarenta cinquenta sessenta setenta oitenta noventa cem cento
duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos mil primeiro segundo terceiro
quarto quinto sexto sétimo oitavo nono único`.split(/\s+/));
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
  "agosto", "setembro", "outubro", "novembro", "dezembro"];

function romanoParaInt(s) {
  let total = 0, anterior = 0;
  for (const c of [...s].reverse()) {
    const v = ROMANOS[c];
    total += v < anterior ? -v : v;
    anterior = Math.max(anterior, v);
  }
  return total;
}

const extenso = n => _extenso(n);

function ordinal(n, feminino = false) {
  const txt = _ordinal(n);
  if (!feminino) return txt;
  return txt.split(" ").filter(Boolean).map(p => p.endsWith("o") ? p.slice(0, -1) + "a" : p).join(" ");
}

// Artigos e parágrafos: ordinal até 9, cardinal a partir de 10 (praxe de leitura jurídica).
function numeroLei(s) {
  const n = inteiro(s.replaceAll(".", ""));
  return n <= 9n ? ordinal(n) : extenso(n);
}

// --- Regras (compiladas uma vez) ----------------------------------------------------------------
const R_ESPACOS = rx(String.raw`\s+`, "g");
const R_QUEBRA = rx(String.raw`\b([A-Za-zÀ-ÿ]{2,})- ([a-zà-ÿ]+)`, "g");
const R_NUM_LETRA = rx(String.raw`(\d)-([A-Z])\b`, "g");
const R_DINHEIRO = rx(String.raw`R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2}))?`, "g");
const R_CNPJ = rx(String.raw`\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}`, "g");
const R_MILHAR = rx(String.raw`\b(\d{1,3}(?:\.\d{3})+)\b`, "g");
const R_ART = rx(String.raw`\bArts?\.\s*(?P<n>\d+(?:\.\d{3})*)(?:\s*[º°]|o\b)?`, "gi");
const R_PAR = rx(String.raw`§\s*(?P<n>\d+)(?:\s*[º°])?`, "g");
const R_INCISO = rx(String.raw`^(?P<r>[IVXLCDM]+)\s*-\s*`, "g");
const R_ROMANO = rx(String.raw`(?<![\w-])(X{0,3}(?:IX|IV|V?I{0,3}))(?![\w-])`, "g");
const R_ALINEA = rx(String.raw`^([a-z])\)\s*`, "g");
const R_NUMERO = rx(String.raw`\bn\.?\s*[º°]\s*`, "gi");
const R_ORD_M = rx(String.raw`\b(\d+)\s*º`, "g");
const R_ORD_F = rx(String.raw`\b(\d+)\s*ª`, "g");
const R_PCT = rx(String.raw`(\d+(?:,\d+)?)\s*%`, "g");
const R_SIGLAS = rx(String.raw`\b(` + Object.keys(SIGLAS).join("|") + String.raw`)\b`, "g");
const R_DATA = rx(String.raw`\b(\d{1,2})/(\d{1,2})/(\d{4})\b`, "g");
const R_LEI_ANO = rx(String.raw`\b(\d+)/(\d{4}|\d{2})\b`, "g");
const R_DECIMAL = rx(String.raw`\b(\d+),(\d+)\b`, "g");
const R_PAUSA = rx(String.raw`^((?:Artigo|Parágrafo) ((?:[a-zà-ú]+ )*?[a-zà-ú]+))\s+(?=[A-ZÀ-Ú](?:[a-zà-ú]|\s))`);
const R_DIG_LETRA = rx(String.raw`(\d)([A-Za-z])`, "g");
const R_LETRA_DIG = rx(String.raw`([A-Za-z])(\d)`, "g");
const R_DIGITOS = rx(String.raw`\d+`, "g");
const R_ESP_PONT = rx(String.raw`\s+([,.;:!?])`, "g");
const R_INICIO = rx(String.raw`^[,;:\s]+`, "g");

const digitoADigito = s => [...s].map(c => extenso(inteiro(c))).join(" ");

export function normalizar(texto) {
  let t = sub(MATEMATICOS, texto, g => g[0].normalize("NFKC"));
  t = t.replaceAll(" ", " ").replaceAll("–", "-").replaceAll("—", "-").replaceAll("­", "");
  t = t.replace(MARCA_DAGUA, " ");
  t = t.replace(URL, " link ");
  t = t.replace(EMAIL, " e-mail ");
  t = semIcones(t);
  t = t.replace(MARCADORES, ", ");
  t = strip(t.replace(R_ESPACOS, " "));
  // palavra quebrada no fim da linha do PDF: "ocorrên- cia" -> "ocorrência"
  t = sub(R_QUEBRA, t, g => PREFIXOS_COM_HIFEN.has(g[1].toLowerCase()) ? `${g[1]}-${g[2]}` : g[1] + g[2]);
  // 156-A -> 156 A (senão o hífen vira "menos")
  t = sub(R_NUM_LETRA, t, g => `${g[1]} ${g[2]}`);
  // R$ 1.234,56
  t = sub(R_DINHEIRO, t, g => {
    const inteiroR = inteiro(g[1].replaceAll(".", ""));
    const centavos = g[2] ? inteiro(g[2]) : 0n;
    let txt = extenso(inteiroR) + (inteiroR === 1n ? " real" : " reais");
    if (centavos) txt += " e " + extenso(centavos) + (centavos === 1n ? " centavo" : " centavos");
    return txt;
  });
  // CNPJ / CPF: dígito a dígito
  t = sub(R_CNPJ, t, g => [...g[0]].filter(c => /^\p{Nd}$/u.test(c)).map(c => extenso(inteiro(c))).join(" "));
  // milhares com ponto: 1.234 -> 1234
  t = sub(R_MILHAR, t, g => g[1].replaceAll(".", ""));
  // Art. 4º / art. 10 / Arts.
  t = sub(R_ART, t, g => (g[0].toLowerCase().startsWith("arts") ? "Artigos " : "Artigo ") + numeroLei(g[1]));
  // § 1º / §§
  t = t.replaceAll("§§", "Parágrafos ");
  t = sub(R_PAR, t, g => "Parágrafo " + numeroLei(g[1]));
  // inciso em romano no início: "III - fornecedor"
  t = sub(R_INCISO, t, g => "Inciso " + extenso(romanoParaInt(g[1])) + ", ");
  // romano solto em maiúsculas (II a XXXIX): "incisos II e III" -> "dois e três"
  t = sub(R_ROMANO, t, g => g[1].length >= 2 ? extenso(romanoParaInt(g[1])) : g[0]);
  // alínea no início: "a) entrega"
  t = sub(R_ALINEA, t, g => "Alínea " + g[1] + ", ");
  // nº / n.º
  t = t.replace(R_NUMERO, "número ");
  // ordinais soltos: 1º, 2ª
  t = sub(R_ORD_M, t, g => ordinal(inteiro(g[1])));
  t = sub(R_ORD_F, t, g => ordinal(inteiro(g[1]), true));
  // percentual
  t = sub(R_PCT, t, g => g[1] + " por cento");
  // siglas
  t = sub(R_SIGLAS, t, g => SIGLAS[g[1]]);
  // datas 13/1/2026
  t = sub(R_DATA, t, g => {
    const mes = Number(inteiro(g[2]));
    return mes >= 1 && mes <= 12 ? `${extenso(inteiro(g[1]))} de ${MESES[mes - 1]} de ${extenso(inteiro(g[3]))}` : g[0];
  });
  // número de lei com ano: "214/25", "214/2025"
  t = sub(R_LEI_ANO, t, g => {
    let ano = inteiro(g[2]);
    if (tamanho(g[2]) === 2) ano += ano <= 40n ? 2000n : 1900n;
    return `${extenso(inteiro(g[1]))}, de ${extenso(ano)}`;
  });
  // decimais: 17,5
  t = sub(R_DECIMAL, t, g => `${extenso(inteiro(g[1]))} vírgula ${extenso(inteiro(g[2]))}`);
  // pausa depois do rótulo no início ("Artigo quarto. O IBS...")
  const m = R_PAUSA.exec(t);
  if (m && m[2].split(" ").every(p => PALAVRAS_NUMERO.has(p))) t = m[1] + ". " + t.slice(m.index + m[0].length);
  // fórmulas e códigos: número colado em letra ("3x", "L1", "A01") -> separa
  t = sub(R_DIG_LETRA, t, g => `${g[1]} ${g[2]}`);
  t = sub(R_LETRA_DIG, t, g => `${g[1]} ${g[2]}`);
  for (const [simbolo, fala] of OPERADORES) t = t.replaceAll(simbolo, fala);
  // números restantes por extenso (mais de 12 dígitos: CNPJ, código de barras, protocolo -> dígito a dígito)
  t = sub(R_DIGITOS, t, g => tamanho(g[0]) > 12 ? digitoADigito(g[0]) : extenso(inteiro(g[0])));
  t = t.replace(R_ESPACOS, " ");
  t = t.replace(R_ESP_PONT, (_, p) => p);
  t = t.replace(R_INICIO, "");
  return strip(t);
}

// Quanto cada palavra (separada por espaço) dura falada, aproximado pelo tamanho normalizado. Emoji sozinho: quase nada.
export function pesosPalavras(texto) {
  return texto.split(" ").map(w => {
    let n;
    if (w && !semIcones(w).trim()) return 0.01;
    try { n = normalizar(w); } catch { n = w; }
    return Math.max(tamanho(n), 1) + 1;
  });
}
