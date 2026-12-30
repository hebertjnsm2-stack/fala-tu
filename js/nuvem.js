// Puxa a biblioteca de um repositório do GitHub (pode ser PRIVADO, com um token só de leitura) direto no Safari.
// O token fica só neste aparelho (localStorage) e só é enviado ao api.github.com.
import { aplicarPlano, marcarTudo } from "./importar.js";
import { comparar, temMudanca } from "./plano.js";
import { banco } from "./banco.js";
import { microsoft } from "./microsoft.js";
import { progresso } from "./progresso.js";

const API = () => window.__NUVEM_API__ || "https://api.github.com/repos/";

export function limparRepo(repo) {
  return (repo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");
}

// ids que o usuário apagou neste aparelho e que a nuvem ainda tem: sem isto voltariam a cada "Puxar da nuvem"
const CHAVE_APAGADOS = "falatu_apagados";
export const apagados = {
  ler() { try { return new Set(JSON.parse(localStorage.getItem(CHAVE_APAGADOS) || "[]")); } catch { return new Set(); } },
  gravar(ids) { try { localStorage.setItem(CHAVE_APAGADOS, JSON.stringify([...ids])); } catch {} },
  por(id) { this.gravar(this.ler().add(id)); },
};

// 1º passo: baixa só a lista da nuvem e compara. Não muda documento nenhum: devolve o plano para o usuário confirmar.
export async function conferirNuvem({ repo, token }, aviso = () => {}) {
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
  if (!Array.isArray(cab.docs)) throw new Error("A lista de documentos da nuvem veio com defeito. No computador, clique em “Enviar p/ iPhone (nuvem)” e tente de novo.");
  const naNuvem = new Set(cab.docs.map(d => d.info.id));
  apagados.gravar([...apagados.ler()].filter(id => naNuvem.has(id)));   // já saiu da nuvem: não precisa lembrar
  // a página de cada documento já vem pela sincronização da leitura, mais nova que a desta lista: aqui só se ela falhar
  const emDia = await progresso.sincronizar({ tudo: true }).then(() => !!cab.progresso, () => false);
  const plano = comparar(cab.docs, await banco.listar(), apagados.ler());
  if (emDia) plano.paginas = [];
  if (!temMudanca(plano)) await marcarTudo(cab.docs);
  return { plano, muda: temMudanca(plano), docs: cab.docs, obterPdfDe, gerado: cab.gerado, vozMicrosoft: !!cab.voz?.url };
}

// 2º passo: aplica só o que ficou marcado. `escolhido` tem o mesmo formato do plano.
export async function aplicarNuvem(conferencia, escolhido, aviso = () => {}) {
  const res = await progresso.comTrava(() => aplicar(conferencia, escolhido, aviso));
  await progresso.sincronizar({ tudo: true }).catch(() => {});   // os documentos novos já entram na página certa
  return res;
}
async function aplicar({ plano, docs, obterPdfDe }, escolhido, aviso) {
  const res = await aplicarPlano(escolhido, obterPdfDe, aviso);
  const agora = new Map((await banco.listar()).map(i => [i.id, i]));
  await marcarTudo(docs, new Set(plano.mudaram.filter(({ d }) => agora.get(d.info.id)?.h !== d.h).map(({ d }) => d.info.id)));
  const lembrar = apagados.ler(); for (const id of agora.keys()) lembrar.delete(id);
  apagados.gravar(lembrar);
  return res;
}
