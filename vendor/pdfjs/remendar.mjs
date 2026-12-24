// Gera o pdf.worker.letras.min.mjs a partir do pdf.worker.min.mjs original do pdf.js (testado no 6.5.438):
//   node remendar.mjs caminho/do/pdf.worker.min.mjs
// Por quê: o getTextContent() devolve o texto de cada trecho e a largura TOTAL dele, mas não onde cada palavra começa e
// termina. Dividir a largura pelo número de letras erra (um "m" é bem mais largo que um "i") e o destaque da leitura
// ficava torto. O pdf.js sabe a posição de cada letra; o remendo só guarda isso e devolve em `palavras`, uma entrada por
// palavra do trecho: [x inicial, y inicial, x final, y final], nas coordenadas da página do PDF (linha de base).
import { readFileSync, writeFileSync } from "node:fs";

let s = readFileSync(process.argv[2], "utf8");
const trocar = (velho, novo) => {
  if (s.split(velho).length !== 2) throw new Error("O pdf.js mudou: não achei (ou achei mais de uma vez) o trecho\n" + velho);
  s = s.replace(velho, () => novo);
};
// ao guardar cada letra: a posição antes e depois de avançar a largura dela
trocar("const m=ensureTextContentItem();l.isZeroWidthDiacritic&&(h=0);",
  "const m=ensureTextContentItem(),ftA=getCurrentTextTransform();l.isZeroWidthDiacritic&&(h=0);");
trocar("u||m.str.push(d);",
  "if(!u){m.str.push(d);const ftB=getCurrentTextTransform();(m.ftLetras||=[]).push([ftA[4],ftA[5],ftB[4],ftB[5]])}");
// ao fechar o trecho: junta as letras em palavras (os espaços entram em `str` como \" \" e não têm posição)
trocar("function runBidiTransform(e){",
  "function ftPalavras(e){const p=[];let a=null,k=0;for(const t of e.str){if(\" \"===t){a=null;continue}const l=e.ftLetras[k++];if(!t.trim())continue;a?(a[2]=l[2],a[3]=l[3]):p.push(a=l)}return p}function runBidiTransform(e){");
trocar("transform:e.transform,fontName:e.fontName,hasEOL:e.hasEOL}}async function handleSetFont",
  "transform:e.transform,fontName:e.fontName,hasEOL:e.hasEOL,palavras:u?void 0:ftPalavras(e)}}async function handleSetFont");
trocar("w.items.push(runBidiTransform(j));j.initialized=!1;j.str.length=0",
  "w.items.push(runBidiTransform(j));j.initialized=!1;j.str.length=0;j.ftLetras=[]");
s = "/* Modificado para o Fala tu. por remendar.mjs: getTextContent() devolve também a posição de cada palavra. */\n" + s;
writeFileSync(new URL("pdf.worker.letras.min.mjs", import.meta.url), s);
console.log("ok: pdf.worker.letras.min.mjs");
