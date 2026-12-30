# Fala tu. (versão web: iPhone e qualquer computador)

Leitor de PDF/texto com voz que roda **inteiro no navegador**, do iPhone ou de qualquer computador. Hospedado de graça
no GitHub Pages; a biblioteca e os PDFs ficam **só no aparelho** (IndexedDB). O ponto onde você parou também vai para a
ponte da Cloudflare do próprio usuário, para ser o mesmo nos outros aparelhos (ver "Progresso de leitura").

## Instalar no iPhone
1. Abra o endereço do site no **Safari**.
2. Botão Compartilhar → **Adicionar à Tela de Início**. Abra sempre por esse ícone.
3. Envie um PDF (ou cole um texto) e toque em play.

## Usar em outro computador (ex.: trabalho)
1. Abra o mesmo endereço no Edge ou no Chrome e adicione aos favoritos.
2. **Puxar da nuvem**, com o token de leitura do GitHub: vêm os documentos e as vozes da Microsoft.
3. Computador compartilhado: ao terminar, **Apagar tudo deste computador** (menu). O que foi criado ou editado só ali se perde.

A página percebe sozinha que está num computador (`window.FALATU_PC` e a classe `pc`, em `lateral.js`). Muda: um clique
numa palavra lê dali (no iPhone é toque duplo), tecla F para o modo foco, **Baixar MP3** no menu e textos sem "iPhone".
Só no Fala tu. do Windows: clonar voz e as vozes expressivas (XTTS), que dependem da placa de vídeo.

## Progresso de leitura

A página em que você parou é a mesma no Fala tu. do Windows e aqui, nos dois sentidos e sozinha (`js/progresso.js`, par do
`progresso.py` do computador; a tela é o `sincronia.js`, igual nos dois). O registro único fica na ponte da Cloudflare
(`fala-tu-voz`, `POST /progresso`), que decide os conflitos: vale a leitura mais recente, e quem não conhecia a versão atual
não passa por cima dela. Vai só o código do documento e a posição, nunca o nome nem o texto. Sem internet, a posição fica
guardada e vai na volta. O botão "Sincronizar progresso de leitura agora" faz a mesma conversa na hora.

O tempo de leitura em voz alta de cada PDF (relógio embaixo do título; toque nele para o histórico) é medido pelo áudio que
tocou de verdade (`relogio.js`, igual ao do Windows), fica num banco próprio do aparelho (`js/tempo.js`, `js/tempo-regras.js`)
e vai na mesma conversa da página. É ligado ao conteúdo do PDF, não ao nome nem ao aparelho.

## Puxar da nuvem
O computador espelha a biblioteca num repositório privado; o app compara com a do aparelho e **pergunta** antes de
ficar igual (`js/plano.js`): o que sai, o que entra, nomes, textos e a página em que você parou (vale a leitura mais
recente). O que foi criado só no aparelho fica, e o que foi apagado nele não volta sozinho.

## Vozes
- **Vozes da Microsoft** (Francisca, Antônio, Ava, Emma, Andrew, Brian): as mais naturais, com o destaque
  acompanhando o tempo real de cada palavra. Precisam de internet. O Safari não consegue falar direto com o serviço
  de voz da Microsoft, então o app passa por uma "ponte" (Cloudflare Worker grátis do próprio usuário, código em
  `fala-tu-voz`). Endereço e chave da ponte chegam junto com a biblioteca no "Puxar da nuvem" (repositório
  privado) e ficam só no aparelho. Sem internet, o app lê com a voz do iPhone até a conexão voltar.
- **Vozes do iPhone**: instantâneas, funcionam sem internet. O Safari só entrega aos sites as vozes que já
  vêm instaladas no iOS; as vozes *Aprimoradas/Premium/Siri* baixadas em Ajustes **não aparecem** no app (limite do iOS).
  O painel de vozes mostra exatamente o que o aparelho liberou. O app mantém a tela acesa enquanto lê (o iOS
  interrompe a voz do sistema com a tela bloqueada).
- **Voz natural (Kokoro, experimental)**: baixa ~92 MB uma vez e depois funciona offline. Em aparelhos lentos pode
  gerar mais devagar do que a fala. No computador usa vários núcleos a partir da segunda abertura (cabeçalhos COOP/COEP
  postos pelo `sw.js`, porque o GitHub Pages não deixa configurar).
- **Vozes do computador**: no Edge aparecem também as naturais da Microsoft, sem ponte; no Chrome, as instaladas no Windows.

Emojis e ícones **não são lidos** por nenhuma voz: a regra está em `js/normalizar.js` e é a mesma do `normalizar.py` do Windows.

## Estrutura
- `js/local.js` — o "servidor" dentro do navegador (mesmas rotas `/api/...` do Fala tu. do Windows)
- `js/pdf.js` — leitura do PDF (pdf.js 6.5.438; o worker leva um remendo que dá a posição exata de cada palavra: ao atualizar o pdf.js, rode `node vendor/pdfjs/remendar.mjs <pdf.worker.min.mjs original>`); `js/segmentar.js` — frases; `js/normalizar.js`, `js/extenso.js`, `js/g2p.js` — texto falável e fonemas (portados do Python, paridade 100%)
- `js/kokoro*.js` — voz natural (ONNX Runtime Web em worker); `js/microsoft.js` — vozes da Microsoft pela ponte; `sw.js` — uso offline
- `js/exportar.js` — Baixar MP3 no navegador: emenda os MP3 da Microsoft sem recomprimir; a voz natural passa pelo LAME (`vendor/lame`)
- `teste/paridade.mjs` — compara o JS com o Python do Fala tu. (precisa da pasta do projeto original)

## Licenças
Kokoro-82M (Apache-2.0), pdf.js (Apache-2.0), ONNX Runtime Web (MIT), wasm-media-encoders (MIT) com o LAME (LGPL).
