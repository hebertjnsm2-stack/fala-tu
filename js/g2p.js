// G2P português do Brasil do Fala tu.: texto já normalizado (números por extenso) -> fonemas do Kokoro.
// Porte exato de fala-tu/g2p/g2p_ptbr.py, só regras (sem dicionário grande).
//
// Atenção: `x in "abc"` do Python vira `"abc".includes(x)`, que também aceita x vazio (true) como lá.
// Tabelas usam Map para que palavras como "constructor" não colidam com o protótipo do Object.

const VOGAIS = "aeiouáéíóúâêôãõàü";
let pAtual = ""; // palavra em processamento (o Python usa a lista global p_atual)
const ACENTO_AGUDO = new Map(Object.entries({ "á": "a", "é": "ɛ", "í": "i", "ó": "ɔ", "ú": "u" }));
const ACENTO_CIRC = new Map(Object.entries({ "â": "ɐ", "ê": "e", "ô": "o" }));

// palavras gramaticais: pronúncia átona fixa (sem marca de tonicidade)
const ATONAS = new Map(Object.entries({
  "a": "a", "o": "ʊ", "as": "as", "os": "ʊs", "e": "i", "é": "ɛ", "de": "ʤy", "do": "dʊ", "da": "da",
  "dos": "dʊs", "das": "das", "em": "ˈAŋ", "no": "nʊ", "na": "na", "nos": "nʊs", "nas": "nas",
  "que": "ky", "se": "sy", "por": "por", "pelo": "pˈelʊ", "pela": "pˈelæ", "pelos": "pˈelʊs", "pelas": "pˈelæs",
  "com": "koŋ", "ao": "W", "aos": "Ws", "à": "ˌaː", "às": "aːs", "ou": "ow", "mas": "mas", "nem": "nAŋ",
  "me": "mi", "te": "ʧi", "lhe": "lji", "lhes": "ljis", "um": "ũŋ", "uns": "ũŋs", "sem": "sˈAŋ",
  "num": "nũŋ", "numa": "numæ", "uma": "ˌumæ", "umas": "ˌumæs", "para": "pˌaɾæ", "não": "nˌɐ̃ʊ̃",
  "seu": "seʊ", "sua": "sˌuæ", "seus": "seʊs", "suas": "sˌuæs", "ser": "ser", "são": "sɐ̃ʊ̃",
  "já": "ʒˈa", "entre": "ˈAŋtri", "foi": "foɪ", "qualquer": "kwWkˌɛɾ", "até": "atˌɛ", "sobre": "sˈobri", "quando": "kwˈɐ̃ŋdʊ",
  "como": "kˌomʊ", "mais": "mˈIs", "também": "tɐ̃mbˈAŋ", "está": "estˌa", "será": "seɾˌa",
  "isso": "ˈisʊ", "este": "ˈesʧy", "esta": "ˈɛstæ", "esse": "ˌesi", "essa": "ˈɛsæ", "ele": "ˌely",
  "ela": "ˈɛlæ", "eles": "ˈelis", "elas": "ˈɛlæs", "muito": "mˈũɪtʊ", "porque": "pˌoɾəkˈe",
}));
const ABERTAS = new Map(Object.entries({
  "zero": "zˈɛɾʊ", "sete": "sˈɛʧy", "nove": "nˈɔvy", "deve": "dˈɛvy", "devem": "dˈɛvAŋ", "pode": "pˈɔʤy",
  "podem": "pˈɔdAŋ", "forma": "fˈɔɾəmæ", "formas": "fˈɔɾəmæs", "regra": "xˈɛɡræ", "regras": "xˈɛɡræs",
  "época": "ˈɛpokæ", "era": "ˈɛɾæ", "meta": "mˈɛtæ", "metas": "mˈɛtæs", "obra": "ˈɔbræ", "nota": "nˈɔtæ",
  "notas": "nˈɔtæs", "norma": "nˈɔɾəmæ", "normas": "nˈɔɾəmæs", "próprio": "pɾˈɔpɾjʊ", "maior": "mIˈɔr",
  "menor": "menˈɔr", "melhor": "meljˈɔr", "pior": "piˈɔr", "certo": "sˈɛɾətʊ", "certa": "sˈɛɾətæ",
  "certos": "sˈɛɾətʊs", "fora": "fˈɔɾæ", "hora": "ˈɔɾæ", "agora": "aɡˈɔɾæ", "todos": "tˈodʊs", "novo": "nˈovʊ", "dez": "dˈɛs",
}));
const LETRAS = new Map(Object.entries({
  "a": "ˈa", "b": "bˈe", "c": "sˈe", "d": "dˈe", "e": "ˈɛ", "f": "ˈɛfy", "g": "ʒˈe", "h": "aɡˈa",
  "i": "ˈi", "j": "ʒˈɔtæ", "k": "kˈa", "l": "ˈɛli", "m": "ˈemi", "n": "ˈeni", "o": "ˈɔ", "p": "pˈe",
  "q": "kˈe", "r": "ˈɛxi", "s": "ˈɛsy", "t": "tˈe", "u": "ˈu", "v": "vˈe", "w": "dˈabliʊ",
  "x": "ʃˈis", "y": "ˈipsilõŋ", "z": "zˈe",
}));

const em = (c, conjunto) => !!c && conjunto.includes(c);

// tira os acentos (NFD sem marcas Mn)
const semAcento = s => s.normalize("NFD").replace(/\p{Mn}/gu, "");

const GRUPOS_OK = new Set(["bl", "br", "cl", "cr", "dr", "fl", "fr", "gl", "gr", "pl", "pr", "tl", "tr", "vr", "ch", "lh", "nh", "gu", "qu"]);

// Divide a palavra em sílabas (regras ortográficas simplificadas).
function silabas(p) {
  const n = p.length;
  const ehv = [...p].map(c => VOGAIS.includes(c));
  // "gu"/"qu" + vogal: o u não é núcleo
  for (let i = 0; i < n - 2; i++) {
    if ("gq".includes(p[i]) && "uü".includes(p[i + 1]) && ehv[i + 2]) ehv[i + 1] = false;
  }
  const cortes = [];
  let i = 0;
  while (i < n) {
    if (ehv[i]) {
      let j = i + 1; // procura próxima vogal
      while (j < n && ehv[j]) {
        if (hiato(p[j - 1], p[j], p, j)) cortes.push(j); // hiato
        j++;
      }
      let k = j;
      while (k < n && !ehv[k]) k++;
      if (k >= n) break;
      const cons = p.slice(j, k);
      if (cons.length === 1) cortes.push(j);
      else if (cons.length >= 2) {
        const fim = cons.slice(-2);
        cortes.push(GRUPOS_OK.has(fim) ? k - 2 : k - 1);
      }
      i = k;
    } else i++;
  }
  const res = [];
  let ini = 0;
  for (const c of [...new Set(cortes)].sort((a, b) => a - b)) {
    if (c > ini) { res.push(p.slice(ini, c)); ini = c; }
  }
  res.push(p.slice(ini));
  return res.filter(Boolean);
}

function hiato(a, b, p, j) {
  const fortes = "aeoáéóâêôã";
  if ("ãõ".includes(a) && "eoe".includes(b)) return false; // ão, õe, ãe: ditongo nasal
  if ("íú".includes(b) || "íú".includes(a)) return true;
  if ("iu".includes(b) && j + 2 < p.length && "mn".includes(p[j + 1]) && !VOGAIS.includes(p[j + 2])) return true;
  if ("iu".includes(b) && j + 1 === p.length - 1 && "mn".includes(p[j + 1])) return true;
  if (fortes.includes(a) && fortes.includes(b)) return true;
  if ("iu".includes(a) && fortes.includes(b) && j === p.length - 1) return true; // "-ia", "-io" no fim
  if ("iu".includes(a) && fortes.includes(b)) return true;
  return false;
}

// Índice da sílaba tônica.
function tonica(sil, palavra) {
  for (let i = 0; i < sil.length; i++) if ([...sil[i]].some(c => "áéíóúâêô".includes(c))) return i;
  for (let i = 0; i < sil.length; i++) if ([...sil[i]].some(c => "ãõ".includes(c))) return i; // til marca tônica
  if (sil.length === 1) return 0;
  const fim = palavra;
  const oxitona = /(r|l|z|x|i|is|u|us|im|ins|um|uns|om|ons|n|ps)$/, quis = /(qui|gui)s?$/;
  if ((oxitona.test(fim) && !quis.test(fim)) || quis.test(fim)) {
    // oxítona natural (termina em r, l, z, x, i, u, im, um...)
    if (!/[aeo]s?$/.test(fim) || /(i|u)s?$/.test(fim)) return sil.length - 1;
  }
  return sil.length - 2;
}

const ABERTA_FIM = /(?:e(?:ss[ao]|t[aoe]|ve|ce|r[oe])|o(?:v[ae]|ra))s?$|os(?:as?|os)$/;

function vogal(c, tonica_, final, proxNasal) {
  const base = semAcento(c);
  if (proxNasal && "áú".includes(c)) return { "á": "ɐ̃", "ú": "ũ" }[c];
  if (ACENTO_AGUDO.has(c)) return ACENTO_AGUDO.get(c);
  if (ACENTO_CIRC.has(c)) return ACENTO_CIRC.get(c);
  if (tonica_) {
    if (proxNasal) return { "a": "ɐ̃", "e": "e", "o": "o", "i": "i", "u": "ũ" }[base] ?? base;
    if ("eo".includes(base) && c === base && ABERTA_FIM.test(pAtual)) return { "e": "ɛ", "o": "ɔ" }[base];
    return { "a": "a", "e": "e", "o": "o", "i": "i", "u": "u" }[base] ?? base;
  }
  if (final) return { "a": "æ", "e": "y", "o": "ʊ", "i": "i", "u": "u" }[base] ?? base;
  return { "a": "a", "e": "e", "o": "o", "i": "i", "u": "u" }[base] ?? base;
}

const QU_COM_U = ["cinquent", "frequen", "consequen", "sequen", "tranquil", "linguiç", "aguent", "equestre",
  "delinquen", "eloquen", "quinquen", "arguir", "bilíngue", "pinguim", "sagui", "unguent", "quinquag"];
const comTrema = p => QU_COM_U.some(x => p.includes(x));

// t/d seguidos de som de 'i' viram ʧ/ʤ (inclui 'e' átono final).
function viraI(s, i, sil, si, ehTonica) {
  const prox = i + 1 < s.length ? s[i + 1] : "";
  if ("ií".includes(prox)) return true; // (prox vazio também dá true, como no Python)
  if (prox === "e" && si === sil.length - 1 && !ehTonica && (s.endsWith("e") || s.endsWith("es"))) return true;
  return false;
}

// Palavra minúscula (só letras) -> [lista de sílabas em fonemas, índice tônico].
function palavraParaFonemas(p) {
  pAtual = p;
  p = p.replaceAll("ss", "ß").replaceAll("rr", "ɍ"); // dígrafos contam como uma consoante na divisão silábica
  const sil = silabas(p);
  const t = tonica(sil, p);
  const out = [];
  for (let si = 0; si < sil.length; si++) {
    const s = sil[si];
    const ult = si === sil.length - 1;
    const ehTonica = si === t;
    const f = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      const resto = s.slice(i + 1);
      const prox = i + 1 < s.length ? s[i + 1] : (!ult ? sil[si + 1][0] : "");
      const antes = i > 0 ? s[i - 1] : (si > 0 ? sil[si - 1].slice(-1) : "");
      const iniPalavra = si === 0 && i === 0;
      if (VOGAIS.includes(c)) {
        // ditongos nasais e orais especiais
        const duas = s.slice(i, i + 2);
        if (duas === "ão") { f.push("ɐ̃ʊ̃"); i += 2; continue; }
        if (duas === "õe") { f.push("õj"); i += 2; continue; }
        if (duas === "ãe") { f.push("ɐ̃ɪ̃"); i += 2; continue; }
        if (duas === "ei" || duas === "éi" || duas === "êi") { f.push(duas === "éi" ? "ɛɪ" : "A"); i += 2; continue; }
        if (duas === "ai" || duas === "ái") { f.push("I"); i += 2; continue; }
        if (duas === "au" || duas === "áu") { f.push("W"); i += 2; continue; }
        if (duas === "ou" || duas === "ôu") { f.push("ow"); i += 2; continue; }
        if (duas === "oi" || duas === "ói") { f.push(duas === "oi" ? "oɪ" : "Y"); i += 2; continue; }
        if (duas === "eu" || duas === "éu" || duas === "êu") { f.push((duas === "éu" ? "ɛ" : "e") + "ʊ"); i += 2; continue; }
        if (duas === "ui") { f.push("uɪ"); i += 2; continue; }
        if (c === "ü") { f.push("w"); i += 1; continue; }
        // vogal + m/n em coda: nasal
        const codaNasal = resto.length >= 1 && "mn".includes(resto[0]) && (resto.length === 1 || !VOGAIS.includes(resto[1]));
        if (codaNasal) {
          const base = semAcento(c);
          if (ult && resto === "m" && base === "a") { f.push("ɐ̃ʊ̃"); i += 2; continue; }
          if (ult && (resto === "m" || resto === "ns") && base === "e") {
            f.push((ehTonica ? "ˈ" : "") + "Aŋ" + (resto === "ns" ? "s" : ""));
            i += 1 + resto.length; continue;
          }
          if (ult && (resto === "m" || resto === "n") && "iu".includes(base)) {
            f.push({ "i": "iŋ", "u": "ũŋ" }[base]); i += 2; continue;
          }
          const v = { "a": "ɐ̃", "e": "A", "o": "o", "i": "i", "u": "ũ" }[base];
          const seguinte = !ult ? sil[si + 1][0] : "";
          f.push((ehTonica ? "ˈ" : "") + v + (seguinte === "p" || seguinte === "b" ? "m" : "ŋ"));
          i += 2;
          continue;
        }
        const nasalSeg = !ult && "mn".includes(sil[si + 1][0]) && i === s.length - 1;
        let v = vogal(c, ehTonica, (ult && i === s.length - 1) || (ult && resto === "s"), nasalSeg && ehTonica);
        if (!ehTonica && nasalSeg && v === "a") v = "æ"; // "pagamento", "orçamento"
        if (si > t && v === "o") v = "ʊ"; // "período"
        f.push(ehTonica ? "ˈ" + v : v);
        i += 1;
        continue;
      }
      // consoantes
      const duas = s.slice(i, i + 2);
      if (duas === "ch") { f.push("ʃ"); i += 2; continue; }
      if (duas === "lh") { f.push("lj"); i += 2; continue; }
      if (duas === "nh") { f.push("ɲ"); i += 2; continue; }
      if ((duas === "qu" || duas === "gu") && comTrema(pAtual) && em(s.slice(i + 2, i + 3), "eiéíê")) {
        f.push(c === "q" ? "kw" : "ɡw"); i += 2; continue;
      }
      if ((duas === "qu" || duas === "gu") && em(s.slice(i + 2, i + 3), "eiéíê")) {
        f.push(c === "q" ? "k" : "ɡ"); i += 2; continue;
      }
      if ((duas === "qu" || duas === "gu") && em(s.slice(i + 2, i + 3), VOGAIS)) {
        f.push(c === "q" ? "kw" : "ɡw"); i += 2; continue;
      }
      if (c === "ß") { f.push("s"); i += 1; continue; }
      if (c === "ɍ") { f.push("x"); i += 1; continue; }
      if (duas === "rr") { f.push("x"); i += 2; continue; }
      if (duas === "ss") { f.push("s"); i += 2; continue; }
      if (duas === "sc" && s.length > i + 2 && "ei".includes(s[i + 2])) { f.push("s"); i += 2; continue; }
      const proxV = prox;
      if (c === "c") f.push(em(proxV, "eiéíê") ? "s" : "k");
      else if (c === "ç") f.push("s");
      else if (c === "g") f.push(em(proxV, "eiéíê") ? "ʒ" : "ɡ");
      else if (c === "j") f.push("ʒ");
      else if (c === "h") { /* mudo */ }
      else if (c === "r") {
        if (iniPalavra || em(antes, "nls")) f.push("x");
        else if (i > 0 && em(antes, "bcdfgkptv")) f.push("r"); // grupo consonantal: tr, pr, br...
        else if (i === s.length - 1 && ult) f.push("r");
        else if (i === s.length - 1) f.push("ɾə"); // r em coda antes de consoante: o espeak insere um schwa
        else f.push("ɾ");
      } else if (c === "s") {
        const entreVogais = em(antes, VOGAIS) && i === 0 && em(s.slice(i + 1, i + 2), VOGAIS);
        const sonora = i === s.length - 1 && !ult && em(sil[si + 1].slice(0, 1), "bdgjlmnrvz");
        f.push(entreVogais || sonora ? "z" : "s");
      } else if (c === "x") {
        const a = semAcento(antes);
        if (iniPalavra) f.push("ʃ");
        else if (a === "e" && si === 1 && em(s.slice(i + 1, i + 2), VOGAIS)) f.push("z");
        else if (a === "e" && i === s.length - 1) f.push("s");
        else if (em(a, "aeiou") && em(proxV, "iíe") && ult) f.push("ks");
        else f.push("ʃ");
      } else if (c === "t") f.push(viraI(s, i, sil, si, ehTonica) ? "ʧ" : "t");
      else if (c === "d") f.push(viraI(s, i, sil, si, ehTonica) ? "ʤ" : "d");
      else if (c === "l") f.push(i === s.length - 1 ? (antes === "u" ? "w" : "ʊ") : "l");
      else if (c === "z") f.push(ult && i === s.length - 1 ? "s" : "z");
      else if (c === "q") f.push("k");
      else if (c === "w") f.push("w");
      else if (c === "y") f.push("i");
      else f.push(c); // k, m, n, b, f, p, v e o resto
      i += 1;
    }
    out.push(f.join(""));
  }
  return [out, t];
}

// Coloca ˈ na tônica e ˌ na primeira sílaba quando a tônica vem depois (padrão observado).
function marcaTonicidade(sil, t) {
  return sil.map((s0, i) => {
    let s = s0.replaceAll("ˈ", "");
    if (i === t || (i % 2 === 0 && i < t - 1 && sil.length >= 3) || (i === 0 && t > 0 && sil.length >= 3)) {
      const marca = i === t ? "ˈ" : "ˌ";
      // a marca vai imediatamente antes do núcleo vocálico da sílaba
      const m = /[aeiouɐɛɔæʊAIOWYĩũõ]/.exec(s);
      s = m ? s.slice(0, m.index) + marca + s.slice(m.index) : marca + s;
    }
    return s;
  }).join("");
}

function ajustaFinal(fon) {
  fon = fon.replaceAll("aʊ", "W");
  // depois da tônica: "a" átono vira æ ("parágrafo" -> ...ɡræfʊ) e "-io/-ia" átono vira ditongo
  if (fon.includes("ˈ")) {
    const k = fon.lastIndexOf("ˈ");
    const cab = fon.slice(0, k);
    let cauda = fon.slice(k + 1);
    cauda = cauda.slice(0, 1) + cauda.slice(1).replace(/a(?![ʊɪ])/g, "æ");
    cauda = cauda.slice(0, 1) + cauda.slice(1).replace(/i(ʊs?|æs?)$/, (_, g) => "j" + g);
    fon = cab + "ˈ" + cauda;
  }
  // -e átono final depois de ʧ/ʤ/ʒ/ʃ vira "y" (como o espeak)
  return fon.replace(/(ʧ|ʤ|ʒ|ʃ|s)i$/, "$1y");
}

function g2pSimples(w) {
  const [sil, t] = palavraParaFonemas(w);
  let fon = marcaTonicidade(sil, t);
  if (w.endsWith("mos") && sil.length >= 2) fon = fon.replaceAll("ˌ", "").replaceAll("ˈ", "ˌ");
  return ajustaFinal(fon);
}

function g2pPalavra(w) {
  w = w.toLowerCase();
  if (ATONAS.has(w)) return ATONAS.get(w);
  if (ABERTAS.has(w)) return ABERTAS.get(w);
  if (w.length === 1 && LETRAS.has(w)) return LETRAS.get(w);
  if (!/[a-zà-ÿ]/.test(w)) return w;
  const partes = w.split("-");
  if (partes.length > 1) return partes.filter(Boolean).map(g2pPalavra).join("");
  return g2pSimples(w);
}

// \S do Python: tudo que não é espaço Unicode (inclui \x1c-\x1f e \x85, exclui \ufeff)
const NAO_ESPACO = new RegExp("[^\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+", "g");

const VOZEADAS = new Set([..."bdɡvzʒmnlɾrʤ"]);

// Frase normalizada -> string de fonemas (palavras separadas por espaço, pontuação colada).
export function g2p(texto) {
  const tokens = texto.match(NAO_ESPACO) ?? [];
  const saida = [];
  for (const tok of tokens) {
    const [, pre, pal, pos] = /^([^A-Za-zÀ-ÿ]*)([A-Za-zÀ-ÿ\-]*)(.*)$/.exec(tok);
    saida.push([pre, pal ? g2pPalavra(pal) : "", pos, ATONAS.has(pal.toLowerCase())]);
  }
  // ligação entre palavras (sândi), só quando não há pontuação no meio
  for (let i = 0; i < saida.length - 1; i++) {
    const [, fon, pos, atona] = saida[i];
    const prox = saida[i + 1][1].replace(/^[ˈˌ]+/, "");
    if (pos || !fon || !prox) continue;
    const ini = prox[0];
    if (fon.endsWith("s") && ("aeiouɐɛɔæʊAIOWYĩũõɪ".includes(ini) || VOZEADAS.has(ini))) {
      saida[i][1] = fon.slice(0, -1) + "z";
    } else if ("aeiouɐɛɔAIOWY".includes(ini)) {
      const podeW = !atona || fon.includes("ˈ");
      if (podeW && fon.endsWith("ʊ") && !(fon.endsWith("iʊ") || fon.endsWith("ɛʊ") || fon.endsWith("eʊ"))) {
        saida[i][1] = fon.slice(0, -1) + "w";
      } else if (fon.endsWith("y") && fon !== "ky" && fon !== "sˈobry") {
        saida[i][1] = fon.slice(0, -1) + "j";
      }
    }
  }
  let res = saida.map(([pre, fon, pos]) => pre + fon + pos).filter(Boolean).join(" ");
  // formato exato do vocabulário do Kokoro: til como sinal separado (U+0303)
  for (const [pronta, sep] of [["ũ", "ũ"], ["õ", "õ"], ["ĩ", "ĩ"],
    ["ã", "ã"], ["ẽ", "ẽ"]]) res = res.replaceAll(pronta, sep);
  return res;
}
