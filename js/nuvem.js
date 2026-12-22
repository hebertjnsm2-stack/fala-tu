// Puxa a biblioteca de um repositório do GitHub (pode ser PRIVADO, com um token só de leitura) direto no Safari.
// O token fica só neste aparelho (localStorage) e só é enviado ao api.github.com.
import { trazerDocs } from "./importar.js";
import { microsoft } from "./microsoft.js";

const API = () => window.__NUVEM_API__ || "https://api.github.com/repos/";

export function limparRepo(repo) {
  return (repo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");
}

export async function sincronizar({ repo, token }, aviso = () => {}) {
  repo = limparRepo(repo);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Escreva o repositório assim: usuario/nome");
  const h = { Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (token?.trim()) h.Authorization = "Bearer " + token.trim();
  const buscar = async (caminho) => {
    // sem cache: senão o Safari pode mostrar a lista antiga por um minuto depois que o PC enviou
    const r = await fetch(`${API()}${repo}/contents/${caminho.split("/").map(encodeURIComponent).join("/")}`, { headers: h, cache: "no-store" });
    if (r.status === 401) throw new Error("O GitHub não aceitou o token. Confira se copiou inteiro e se não expirou.");
    if (r.status === 404) throw new Error(caminho === "biblioteca.json"
      ? "Não achei a biblioteca nesse repositório. Confira o nome e se o token tem acesso a ele."
      : `O GitHub não tem o arquivo ${caminho}.`);
    if (r.status === 403) throw new Error("O GitHub recusou o pedido (limite de acessos ou permissão do token). Tente de novo daqui a pouco.");
    if (!r.ok) throw new Error(`Erro ${r.status} ao falar com o GitHub.`);
    return r;
  };
  aviso("Conferindo a biblioteca na nuvem…");
  const cab = await (await buscar("biblioteca.json")).json();
  if (cab.voz?.url && cab.voz?.chave) microsoft.config = cab.voz;   // ponte das vozes da Microsoft (vem do PC, repositório privado)
  const obterPdfDe = (d, prefixo) => async () => {
    const arquivos = d.partes || [d.pdf], blocos = [];
    for (const [k, caminho] of arquivos.entries()) {
      aviso(`${prefixo} (baixando o PDF${arquivos.length > 1 ? `, parte ${k + 1} de ${arquivos.length}` : ""}…)`);
      blocos.push(await (await buscar(caminho)).arrayBuffer());
    }
    return new Blob(blocos, { type: "application/pdf" });
  };
  const res = await trazerDocs(cab.docs, obterPdfDe, aviso);
  return { ...res, total: cab.docs.length, gerado: cab.gerado, vozMicrosoft: !!cab.voz?.url };
}
