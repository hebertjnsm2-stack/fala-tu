# Fala tu. (versão iPhone, sem computador)

Leitor de PDF/texto com voz que roda **inteiro no navegador do iPhone**. Hospedado de graça no GitHub Pages;
a biblioteca, os PDFs e o ponto onde você parou ficam **só no aparelho** (IndexedDB). Não tem servidor.

## Instalar no iPhone
1. Abra o endereço do site no **Safari**.
2. Botão Compartilhar → **Adicionar à Tela de Início**. Abra sempre por esse ícone.
3. Envie um PDF (ou cole um texto) e toque em play.

## Vozes
- **Vozes do iPhone** (padrão): instantâneas, funcionam sem internet. O Safari só entrega aos sites as vozes que já
  vêm instaladas no iOS; as vozes *Aprimoradas/Premium/Siri* baixadas em Ajustes **não aparecem** no app (limite do iOS).
  O painel de vozes mostra exatamente o que o aparelho liberou. O app mantém a tela acesa enquanto lê (o iOS
  interrompe a voz do sistema com a tela bloqueada).
- **Voz natural (Kokoro, experimental)**: baixa ~92 MB uma vez e depois funciona offline. Em aparelhos lentos pode
  gerar mais devagar do que a fala.

## Estrutura
- `js/local.js` — o "servidor" dentro do navegador (mesmas rotas `/api/...` do Fala tu. do Windows)
- `js/pdf.js` — leitura do PDF (pdf.js); `js/segmentar.js` — frases; `js/normalizar.js`, `js/extenso.js`, `js/g2p.js` — texto falável e fonemas (portados do Python, paridade 100%)
- `js/kokoro*.js` — voz natural (ONNX Runtime Web em worker); `sw.js` — uso offline
- `teste/paridade.mjs` — compara o JS com o Python do Fala tu. (precisa da pasta do projeto original)

## Licenças
Kokoro-82M (Apache-2.0), pdf.js (Apache-2.0), ONNX Runtime Web (MIT).
