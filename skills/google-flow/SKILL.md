---
name: google-flow
description: Gera vídeos (e imagens) no Google Flow (flow.google.com, modelos Veo/Omni/Nano Banana) automatizando o Microsoft Edge via Playwright/CDP — text-to-video, image-to-video com imagens de referência e text-to-image. Use quando o usuário pedir para criar, gerar ou testar vídeo ou imagem no Google Flow.
license: MIT
compatibility: Requer Node.js 18+, o pacote npm `playwright` e Microsoft Edge. Gera mídia em site externo; precisa de login Google em perfil local.
---

# Google Flow

**Regra padrão:** gerar sempre no **modo oculto** (headless, sem janela). Só use
`--visivel` para depurar. Ao terminar, mostre o vídeo ao usuário (veja "Mostrar o resultado ao usuário").

Automatiza a geração de vídeos no **Google Flow** usando o Edge real do usuário
(perfil dedicado com login Google salvo) conectado por CDP. O script abre o
navegador, escolhe o modelo/proporção, digita o prompt, envia, acompanha a
geração, baixa o MP4 e fecha o navegador.

## Pré-requisitos (verificar antes de usar)

1. **Node.js 18+** e **Playwright** — basta o pacote, sem baixar navegadores:
   ```sh
   npm i -g playwright          # global (funciona em qualquer projeto)
   # ou, no projeto:
   npm install playwright
   ```
2. **Microsoft Edge** instalado.
3. **Conta Google com acesso ao Flow** (assinatura Google AI ou créditos).
4. **Login feito uma vez** no perfil dedicado:
   ```sh
   node scripts/flow.js --login
   ```
   A janela do Edge abre; faça login com Google. O script detecta o login e
   encerra sozinho. Depois disso o modo oculto reutiliza a sessão.
   O perfil fica em `%TEMP%\opencode\edge-flow-profile` (ou `FLOW_PROFILE`).

## Como usar

```sh
# validar ambiente sem gastar crédito
node scripts/flow.js --check

# gerar vídeo (padrão: oculto, 16:9, 1 vídeo, Veo 3.1 - Lite, fecha o navegador)
node scripts/flow.js "um gato preto no telhado numa noite de chuva, cinematográfico, câmera lenta"

# escolher modelo / proporção / quantidade
node scripts/flow.js "prompt" --modelo "Veo 3.1 - Quality" --proporcao 9:16 --quantidade x1

# gerar IMAGEM (Nano Banana, 0 créditos) — ótimo para testar sem gastar
node scripts/flow.js "uma raposa laranja dormindo na neve, foto realista" --tipo imagem

# image-to-video: usar imagem como primeiro quadro (modo Frames)
node scripts/flow.js "a cena ganha vida, movimento suave de câmera" --imagem gato.jpg

# várias referências (mode Elementos, ingredientes da cena)
node scripts/flow.js "combine os personagens nesta cena" --imagem a.jpg --imagem b.jpg --modo Elementos

# continuar um projeto existente
node scripts/flow.js "outra cena" --projeto https://flow.google.com/project/<id>

# baixar uma mídia que já existe (url do editor /edit/<id>) — não gasta créditos
node scripts/flow.js --baixar https://flow.google.com/project/<id>/edit/<mediaId>

# abrir visível (depurar) mantendo o navegador no final
node scripts/flow.js "prompt" --visivel --manter

# gravar a interface real em flow-dom.txt (calibrar seletores)
node scripts/flow.js --inspecionar
```

Saída: arquivo `<slug-do-prompt>-<AAAA-MM-DD-HH-MM>.mp4` gravado em `FLOW_OUT`
ou no diretório atual. O script imprime o caminho e o tamanho.

### Modos

O padrão é **oculto** (headless): nada aparece na tela.

| Flag | Efeito |
| ---- | ------ |
| (nenhuma) | Edge em `--headless=new`, sem janela; fecha ao terminar |
| `--tipo imagem` | gera imagem (Nano Banana, 0 créditos) em vez de vídeo |
| `--imagem <caminho>` / `--ref` / `-i` | anexa imagem(ns) de referência; pode repetir |
| `--modo Frames\|Elementos` | Frames = primeiro quadro; Elementos = ingredientes (padrão: Frames com imagem, Elementos sem) |
| `--modelo "<nome>"` | modelo do Flow (padrão `Veo 3.1 - Lite`; imagem: `Nano Banana 2.1`) |
| `--proporcao 16:9\|9:16` | proporção do vídeo (padrão `16:9`) |
| `--quantidade x1..x4` | quantos vídeos gerar (padrão `x1`) |
| `--projeto <url\|id>` | abre um projeto específico em vez da home |
| `--baixar <url do editor>` | baixa uma mídia já gerada, sem gerar nada |
| `--visivel` / `--mostrar` | abre a janela do Edge (útil para depurar) |
| `--manter` | não fecha o navegador no final |
| `--login` | abre visível e espera o login Google (até 10 min) |
| `--check` | valida Edge, login e interface, sem gerar |
| `--inspecionar` | como `--check`, mas grava `flow-dom.txt` com campos/botões/mídias |

**Créditos:** vídeo no Flow consome créditos e, sem saldo, a interface **não mostra
o botão "Iniciar geração"** (aparece só um alerta de créditos insuficientes). O
script detecta isso e aborta com mensagem clara. Imagem custa 0 créditos e serve
para validar o fluxo inteiro.

Modelos vistos no Flow (variam com o tempo):
`Veo 3.1 - Lite`, `Veo 3.1 - Fast`, `Veo 3.1 - Quality`, `Omni 1.2 Flash`,
`Omni 1.1 Flash`.

### Mostrar o resultado ao usuário

Depois de gerar, informe o caminho absoluto do arquivo salvo. Se o agente tiver
uma ferramenta capaz de exibir arquivos do workspace, use-a para mostrar a mídia
em vez de apenas descrever o caminho:

- **OpenCode** (Code Mode): `await tools.browser.preview({ path: "<caminho>" })`
- **Claude Code, Codex, Cursor, Copilot e outros**: apenas cite o caminho absoluto; o usuário
  abre o arquivo no player padrão do sistema.

## Fluxo que o script executa

1. Abre o Edge com `--remote-debugging-port=9223` e `--user-data-dir=<perfil>`
   (reutiliza o navegador se já estiver aberto).
2. Conecta com `chromium.connectOverCDP`.
3. Abre `https://labs.google/fx/tools/flow` (redireciona para o app ou para a
   landing page, se não houver login).
4. Confere o login (avatar "Conta do Google" e ausência de redirecionamento para
   `accounts.google.com`).
5. Na home (lista de projetos) clica em **"Novo projeto"** e espera o compositor.
6. Trata o primeiro acesso: fecha o **modal de novidades** (Escape), fecha o
   **painel do Agente** (`right_panel_close`) e **desliga o modo Agente**
   (`Agente do Flow`, `aria-pressed=true`), que esconde o seletor de modelo.
7. Abre o painel **"Gatilho de configurações"** e ajusta:
   tipo **Vídeo**, modo de imagem (**Frames**/**Elementos**), família de modelos
   (**Veo**/**Omni**), proporção e quantidade.
8. Anexa imagens de referência, quando `--imagem` é usado.
9. Digita o prompt no campo `O que você quer criar?` e clica em **Iniciar geração**
   (espera o botão sair de `disabled`). Aborta na hora se o botão não existir
   (conta sem créditos).
10. Aguarda o resultado na galeria: um card novo concluído (botão "Reutilizar
    comando" adicional) ou um `<video>` novo com duração carregada.
11. Abre o card no editor (`/edit/<id>`), clica em **Baixar mídia** e escolhe
    **"Tamanho original"** (720p no vídeo, 1K na imagem) — o download é capturado
    pelo evento do Playwright. Se falhar, baixa a URL `/asb/...` com os cookies.
12. Fecha o navegador (inclusive em caso de erro), salvo com `--manter`.

Em caso de erro, o script salva `flow-erro.png` e `flow-erro.txt` (DOM) no
diretório de saída para diagnóstico.

## Image-to-video (referência)

Quando `--imagem` é informado, o script:

1. valida o caminho do arquivo;
2. usa o botão **"Adicionar elementos à caixa de comando"** para chegar ao
   `input[type=file]` e envia a imagem;
3. aguarda o anexo processar e segue o fluxo normal.

No prompt, diga **o que acontece na cena** e **o que deve ser mantido**:

```sh
node scripts/flow.js "o gato vira a cabeça e a chuva cai, mantendo o enquadramento" --imagem gato.jpg
node scripts/flow.js "movimento de câmera para a direita, luz de neon pulsando" --imagem cidade.jpg
```

## Variáveis de ambiente

| Variável       | Padrão                                   | Função                          |
| -------------- | ---------------------------------------- | ------------------------------- |
| `FLOW_EDGE`    | autodetecta `msedge.exe`                 | caminho do Edge                 |
| `FLOW_PROFILE` | `%TEMP%\opencode\edge-flow-profile`      | perfil dedicado (mantém login)  |
| `FLOW_PORT`    | `9223`                                   | porta de depuração              |
| `FLOW_OUT`     | diretório atual                          | pasta de saída dos vídeos       |
| `FLOW_TIMEOUT` | `600`                                    | segundos máximos de espera      |

## Solução de problemas

- **"Edge não abriu a porta de depuração"**: outro Edge pode estar segurando a
  porta; feche-o ou use `FLOW_PORT=9224`.
- **Login ausente / redireciona para a landing page**: rode `--login` e faça
  login Google no perfil. O Google às vezes bloqueia login em headless — por
  isso o login é sempre com a janela visível.
- **"Campo de prompt não encontrado"**: a interface do Flow mudou. Rode
  `--inspecionar` e ajuste os seletores no objeto `SEL` do script.
- **"Nenhum resultado novo apareceu"**: o envio falhou (prompt vazio, sessão
  expirada, fila cheia) ou o modelo está lento. Rode `--check` e aumente
  `FLOW_TIMEOUT`.
- **"Botão Iniciar geração não encontrado" / créditos**: a conta está sem créditos
  de vídeo (o Flow esconde o botão). Assine um plano com IA do Google ou compre
  créditos. Não insista com novas tentativas; use `--tipo imagem` para testar.
- **"Nenhum resultado novo apareceu"**: fila cheia ou modelo lento. Rode `--check`
  e aumente `FLOW_TIMEOUT`. Se persistir, veja `flow-erro.png`.
- **Arquivo baixado é miniatura/errado**: o editor expõe `/asb/...`; o script
  valida o `content-type` (vídeo ≠ imagem). Se o Flow mudar, rode
  `--inspecionar` logo após gerar e ajuste `baixarNoEditor`.
- **Vídeo errado**: o script só aceita cards novos; use `--projeto` para isolar
  um projeto.
- **`playwright` não encontrado**: instale no projeto e rode o script de dentro
  do projeto, ou defina `NODE_PATH` para a pasta `node_modules`.

## Validação feita

- `--check` em headless com sessão salva: OK.
- **Vídeo** de ponta a ponta na conta 2 (`ulianpereira1978@gmail.com`): prompt →
  envio → card concluído em ~55 s → editor → download **720p MP4 (8 MB)**: OK.
- **Imagem** de ponta a ponta (0 créditos): download **1K JPG (750 KB)**: OK.
- Conta 1 (`ulianpereira2@gmail.com`): 0 créditos de vídeo; o script aborta com
  mensagem clara antes de tentar.
- `--baixar <url do editor>`: baixa mídia existente sem gastar créditos: OK.

### Perfis separados

Cada conta Google fica em um perfil próprio, sem misturar sessões:

```sh
# conta principal (padrão)
node scripts/flow.js "prompt"

# outra conta
set FLOW_PROFILE=%TEMP%\opencode\edge-flow-profile-2
set FLOW_PORT=9224
node scripts/flow.js --login          # uma vez, logando com a outra conta
node scripts/flow.js "prompt"
```

(PowerShell: `$env:FLOW_PROFILE="..."`; `$env:FLOW_PORT="9224"`.)

## Boas práticas

- Prompts em português funcionam; descreva cena, movimento de câmera, luz e ritmo.
- Não rode gerações em paralelo (mesmo navegador/perfil).
- Cada execução consome créditos: use `--check` para testar sem gastar.
- Vídeos do Veo são curtos (4–8 s); para cenas longas, encadeie com **Frames**
  usando o último quadro como referência do próximo trecho.
