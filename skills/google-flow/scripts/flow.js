#!/usr/bin/env node
/**
 * flow.js — Gera vídeos e imagens no Google Flow via Microsoft Edge + CDP (Playwright).
 *
 * Uso:
 *   node flow.js "seu prompt"
 *   node flow.js "seu prompt" --imagem inicio.jpg            (frames to video)
 *   node flow.js "seu prompt" --imagem a.jpg --imagem b.jpg  (ingredients to video)
 *   node flow.js "seu prompt" --modelo "Veo 3.1 - Fast" --quantidade x1 --proporcao 16:9
 *   node flow.js "seu prompt" --tipo imagem                  (imagem, 0 créditos)
 *   node flow.js "seu prompt" --visivel                      (abre a janela; padrão é oculto)
 *   node flow.js --check                                     valida Edge/login/interface (não gera)
 *   node flow.js --inspecionar                               grava flow-dom.txt com a interface real
 *   node flow.js --login                                     abre visível e espera o login Google
 *
 * Requisitos: Node 18+, playwright instalado (sem baixar navegadores), Microsoft Edge,
 * login Google feito uma vez no perfil dedicado.
 *
 * Variáveis de ambiente opcionais:
 *   FLOW_EDGE     caminho do msedge.exe
 *   FLOW_PROFILE  pasta do perfil dedicado
 *   FLOW_PORT     porta de depuração (padrão 9223)
 *   FLOW_OUT      pasta de saída (padrão: diretório atual)
 *   FLOW_TIMEOUT  segundos máximos de espera (padrão 600 vídeo / 180 imagem)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const PORT = Number(process.env.FLOW_PORT || 9223);
const APP_URL = 'https://labs.google/fx/tools/flow';
const PROFILE = process.env.FLOW_PROFILE ||
    path.join(os.tmpdir(), 'opencode', 'edge-flow-profile');
const OUT_DIR = process.env.FLOW_OUT || process.cwd();

const EDGE_CANDIDATOS = [
    process.env.FLOW_EDGE,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].filter(Boolean);

/* ------------------------------- argumentos ------------------------------- */

const args = process.argv.slice(2);
const temFlag = (...nomes) => nomes.some(n => args.includes(n));
const MANTER = temFlag('--manter');
const CHECK = temFlag('--check');
const INSPECIONAR = temFlag('--inspecionar');
const LOGIN = temFlag('--login');
const VISIVEL = temFlag('--visivel', '--mostrar') || LOGIN;
const OCULTO = !VISIVEL;

const IMAGENS = [];
const semFlags = [];
let PROJETO = null;
let MODELO = null;
let PROPORCAO = '16:9';
let QUANTIDADE = 'x1';
let MODO = null; // 'Frames' | 'Elementos'
let TIPO = 'video'; // 'video' | 'imagem'
let BAIXAR = null; // URL do editor para baixar sem gerar

const valorDe = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = args[i + 1];
    if (!v || v.startsWith('--')) throw new Error('Informe um valor depois de ' + flag);
    return v;
};

for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--imagem' || a === '--ref' || a === '-i') {
        const p = args[i + 1];
        if (!p || p.startsWith('--')) throw new Error('Informe o caminho depois de ' + a);
        IMAGENS.push(p);
        i++;
        continue;
    }
    if (a === '--projeto') { PROJETO = valorDe(a); i++; continue; }
    if (a === '--modelo') { MODELO = valorDe(a); i++; continue; }
    if (a === '--proporcao') { PROPORCAO = valorDe(a); i++; continue; }
    if (a === '--quantidade') { QUANTIDADE = valorDe(a); i++; continue; }
    if (a === '--modo') { MODO = valorDe(a); i++; continue; }
    if (a === '--tipo') { TIPO = valorDe(a).toLowerCase(); i++; continue; }
    if (a === '--baixar') { BAIXAR = valorDe(a); i++; continue; }
    if (a.startsWith('--')) continue;
    semFlags.push(a);
}

if (!['video', 'imagem'].includes(TIPO)) throw new Error('--tipo aceita "video" ou "imagem".');
if (!MODELO) MODELO = TIPO === 'video' ? 'Veo 3.1 - Lite' : 'Nano Banana 2.1';
if (!MODO) MODO = IMAGENS.length ? 'Frames' : 'Elementos';

const LIMITE_SEG = Number(process.env.FLOW_TIMEOUT || (TIPO === 'video' ? 600 : 180));

const PROMPT_PADRAO = 'Um gato preto atravessando um telhado molhado ao anoitecer, luz de postes, cinematográfico, câmera lenta';
const PROMPT = semFlags.join(' ').trim() || PROMPT_PADRAO;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* ------------------------------- infraestrutura --------------------------- */

function acharEdge() {
    for (const p of EDGE_CANDIDATOS) if (p && fs.existsSync(p)) return p;
    throw new Error('Microsoft Edge não encontrado. Defina FLOW_EDGE com o caminho do msedge.exe.');
}

function carregarPlaywright() {
    const tentativas = [];
    const tentar = (fn, rotulo) => {
        try { return fn(); } catch (e) { tentativas.push(rotulo + ': ' + (e.code || e.message)); }
    };

    const direto = tentar(() => require('playwright'), 'require');
    if (direto) return direto;

    const doCwd = tentar(() => require(path.join(process.cwd(), 'node_modules', 'playwright')), 'cwd');
    if (doCwd) return doCwd;

    const candidatosGlobais = [
        path.join(path.dirname(process.execPath), 'node_modules', 'playwright'),
        path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'playwright'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node_modules', 'playwright'),
    ];
    for (const p of candidatosGlobais) {
        if (!p || !fs.existsSync(p)) continue;
        const mod = tentar(() => require(p), p);
        if (mod) return mod;
    }

    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const r = spawnSync(npmBin, ['root', '-g'], { encoding: 'utf8', timeout: 15000 });
    if (r.status === 0 && r.stdout && r.stdout.trim()) {
        const p = path.join(r.stdout.trim(), 'playwright');
        if (fs.existsSync(p)) {
            const mod = tentar(() => require(p), p);
            if (mod) return mod;
        }
    }

    if (process.env.FLOW_NODE_MODULES) {
        const env = tentar(() => require(path.join(process.env.FLOW_NODE_MODULES, 'playwright')), 'env');
        if (env) return env;
    }

    throw new Error(
        'Playwright não encontrado. Instale com "npm i -g playwright" (global) ou "npm install playwright" (no projeto). ' +
        'Tentativas: ' + tentativas.join(' | ')
    );
}

const { chromium } = carregarPlaywright();

function slugify(s) {
    return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').substring(0, 55) ||
        (TIPO === 'video' ? 'video' : 'imagem');
}

async function debugAtivo() {
    try {
        const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
        return r.ok;
    } catch { return false; }
}

async function abrirEdge() {
    if (await debugAtivo()) return console.log('Edge de depuração já está aberto.');
    const edge = acharEdge();
    console.log(OCULTO ? 'Abrindo Edge em modo oculto (headless)...' : 'Abrindo Edge...');
    fs.mkdirSync(PROFILE, { recursive: true });

    const flags = [
        `--remote-debugging-port=${PORT}`,
        `--user-data-dir=${PROFILE}`,
        '--no-first-run',
        '--no-default-browser-check',
    ];
    if (OCULTO) flags.push('--headless=new', '--disable-gpu', '--mute-audio', '--window-size=1600,1000');
    flags.push(APP_URL);

    const child = spawn(edge, flags, { detached: true, stdio: 'ignore' });
    child.unref();

    for (let i = 0; i < 30; i++) {
        await sleep(1000);
        if (await debugAtivo()) { console.log('Edge pronto.'); return; }
    }
    throw new Error('Edge não abriu a porta de depuração.');
}

async function fecharEdge(browser) {
    if (MANTER || LOGIN) { console.log('Navegador mantido aberto.'); return; }
    console.log('Fechando navegador...');
    try { await browser?.close(); } catch { }

    for (let i = 0; i < 12; i++) {
        await sleep(500);
        if (!(await debugAtivo())) { console.log('Navegador fechado.'); return; }
    }

    try {
        const marcador = path.basename(PROFILE);
        const ps = "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | " +
            "Where-Object { $_.CommandLine -like '*" + marcador + "*' } | " +
            "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
        spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
        await sleep(1500);
        console.log(await debugAtivo() ? 'Aviso: navegador ainda responde na porta.' : 'Navegador fechado (fallback).');
    } catch {
        console.log('Aviso: não foi possível encerrar o navegador.');
    }
}

/* --------------------------- seletores do Google Flow --------------------- */

const SEL = {
    prompt: [
        '[aria-label="O que você quer criar?"][contenteditable="true"]',
        '[role="textbox"][contenteditable="true"]',
        '[contenteditable="true"][aria-label*="criar" i]',
        '[contenteditable="true"][role="textbox"]',
    ],
    criar: [
        'button[type="submit"][aria-label*="geração" i]',
        'button[type="submit"][aria-label*="generate" i]',
        'button[type="submit"]',
    ],
    novoProjeto: [
        'button:has-text("Novo projeto")',
        'button:has-text("New project")',
        'button[aria-label*="Novo projeto" i]',
        'button[aria-label*="New project" i]',
    ],
    config: [
        'button[aria-label="Gatilho de configurações"]',
        'button[aria-label*="configura" i]',
        'button[aria-label*="settings" i]',
    ],
    familia: [
        'button[aria-label*="família de modelos" i]',
        'button[aria-label*="model family" i]',
    ],
    baixar: [
        'button[aria-label*="Baixar mídia" i]',
        'button[aria-label*="Fazer o download" i]',
        'button[aria-label*="Download media" i]',
        'button[aria-label*="Baixar" i]',
        'button[aria-label*="Download" i]',
        '[role="menuitem"]:has-text("Baixar")',
        '[role="menuitem"]:has-text("Download")',
    ],
    maisOpcoesMidia: [
        'button[aria-label="Mais opções"]',
        'button[aria-label="More options"]',
    ],
};

async function primeiroVisivel(page, seletores, timeout = 0) {
    const limite = Date.now() + timeout;
    do {
        for (const s of seletores) {
            const loc = page.locator(s).first();
            if (await loc.count().catch(() => 0) && await loc.isVisible().catch(() => false)) return loc;
        }
        if (!timeout) break;
        await sleep(500);
    } while (Date.now() < limite);
    return null;
}

async function clicarRadio(page, texto) {
    const candidatos = [
        page.getByRole('radio', { name: new RegExp(texto, 'i') }),
        page.locator(`button[role="radio"]:has-text("${texto}")`),
    ];
    for (const loc of candidatos) {
        const n = await loc.count().catch(() => 0);
        for (let i = 0; i < n; i++) {
            const el = loc.nth(i);
            if (!(await el.isVisible().catch(() => false))) continue;
            if ((await el.getAttribute('aria-checked')) === 'true') return true;
            await el.click();
            await sleep(900);
            return true;
        }
    }
    return false;
}

async function estaLogado(page) {
    const url = page.url();
    if (/accounts\.google\.com/.test(url)) return false;
    try { if (/\/about\/?$/.test(new URL(url).pathname)) return false; } catch { return false; }
    if (await page.locator('a[href*="ServiceLogin"]').count().catch(() => 0)) return false;
    if (await page.locator('[aria-label*="Conta do Google"], a[aria-label*="Google Account"]').count().catch(() => 0)) return true;
    if (await page.locator('button[aria-label*="Fazer login" i]').count().catch(() => 0)) return false;
    return !!(await primeiroVisivel(page, SEL.prompt, 6000));
}

async function dumpDom(page, destino) {
    const dados = await page.evaluate(() => {
        const el = (e) => {
            const attrs = {};
            for (const a of e.attributes || []) attrs[a.name] = String(a.value).slice(0, 120);
            return { tag: e.tagName.toLowerCase(), attrs, texto: (e.innerText || e.value || '').trim().slice(0, 100) };
        };
        return {
            url: location.href,
            titulo: document.title,
            interativos: [...document.querySelectorAll(
                'button, a, input, textarea, [role=button], [role=textbox], [contenteditable=true], [role=menuitem], [role=radio]'
            )].slice(0, 400).map(el),
            midias: [...document.querySelectorAll('video, img')].filter(e => {
                const r = e.getBoundingClientRect();
                return r.width > 80 && r.height > 80;
            }).map(e => ({ tag: e.tagName.toLowerCase(), src: (e.currentSrc || e.src || '').slice(0, 200) })),
            texto: document.body.innerText.slice(0, 3000),
        };
    });
    fs.writeFileSync(destino, JSON.stringify(dados, null, 2), 'utf8');
    return dados;
}

/* ------------------------------- operações ------------------------------- */

async function prepararCompositor(page) {
    // 1. Modal de novidades/onboarding do primeiro acesso (bloqueia a interface)
    await page.keyboard.press('Escape').catch(() => { });
    await sleep(1000);
    for (const nome of ['Começar', 'Entendi', 'Got it', 'OK']) {
        const b = page.locator(`button:has-text("${nome}")`).first();
        if (await b.count().catch(() => 0) && await b.isVisible().catch(() => false)) {
            console.log('Fechando aviso de novidades...');
            await b.click().catch(() => { });
            await sleep(1500);
            break;
        }
    }

    // 2. Painel do Agente aberto esconde o seletor de modelo/proporção
    for (let i = 0; i < 3; i++) {
        const fechar = page.locator('button:has-text("right_panel_close")').first();
        if (!(await fechar.count().catch(() => 0)) || !(await fechar.isVisible().catch(() => false))) break;
        console.log('Fechando painel do Agente...');
        await fechar.click().catch(() => { });
        await sleep(1500);
    }

    // 3. Modo Agente ligado troca o compositor (sem modelo/proporção)
    const agente = page.locator('button[aria-label="Agente do Flow"][aria-pressed="true"]').first();
    if (await agente.count().catch(() => 0) && await agente.isVisible().catch(() => false)) {
        console.log('Desligando o modo Agente...');
        await agente.click().catch(() => { });
        await sleep(2500);
    }

    // 4. Garante que o compositor normal de mídia voltou
    for (let i = 0; i < 10; i++) {
        if (await primeiroVisivel(page, SEL.prompt, 500)) return;
        await sleep(700);
    }
}

async function abrirProjeto(page) {
    let prompt = await primeiroVisivel(page, SEL.prompt, 6000);
    if (prompt) {
        await prepararCompositor(page);
        console.log('Projeto:', page.url());
        return prompt;
    }

    const novo = await primeiroVisivel(page, SEL.novoProjeto, 10000);
    if (novo) {
        console.log('Abrindo novo projeto...');
        await novo.click().catch(() => { });
        for (let i = 0; i < 20 && !prompt; i++) {
            await sleep(1000);
            prompt = await primeiroVisivel(page, SEL.prompt, 1000);
        }
    }
    if (!prompt) throw new Error('Campo de prompt não encontrado. Rode "--inspecionar" e ajuste os seletores.');
    await prepararCompositor(page);
    console.log('Projeto:', page.url());
    return prompt;
}

async function configurar(page) {
    const cfg = await primeiroVisivel(page, SEL.config, 12000);
    if (!cfg) {
        console.log('Aviso: painel de configurações não encontrado; mantendo o padrão do Flow.');
        return;
    }
    await cfg.click();
    await sleep(1800);

    const alvo = TIPO === 'video' ? 'Vídeo' : 'Imagem';
    const okTipo = await clicarRadio(page, alvo);
    console.log(`Tipo ${alvo}: ${okTipo ? 'ok' : 'não encontrado'}`);
    await sleep(1200);

    // Sem créditos de vídeo o Flow remove o botão de gerar e deixa só o alerta.
    if (TIPO === 'video') {
        const semCreditos = await page.locator('button[aria-label*="créditos insuficientes" i]').count().catch(() => 0);
        const temGerar = await page.locator('button[type="submit"]').count().catch(() => 0);
        if (semCreditos && !temGerar) {
            throw new Error(
                'A conta do Google Flow está sem créditos de vídeo (o botão "Iniciar geração" não existe). ' +
                'Assine um plano com IA do Google (one.google.com/ai) ou compre créditos. ' +
                'Para testar sem gastar, use --tipo imagem (0 créditos).'
            );
        }
        const okModo = await clicarRadio(page, MODO);
        console.log(`Referência: ${MODO} (${okModo ? 'ok' : 'não encontrado'})`);
    }

    const fam = await primeiroVisivel(page, SEL.familia, 4000);
    if (fam) {
        await fam.click();
        await sleep(1400);
        const item = page.locator(`[role="menuitem"]:has-text("${MODELO}")`).first();
        if (await item.count().catch(() => 0)) {
            await item.click();
            await sleep(1200);
            console.log('Modelo:', MODELO);
        } else {
            console.log(`Aviso: modelo "${MODELO}" não encontrado; mantendo o padrão.`);
            await page.keyboard.press('Escape');
        }
    }

    const okProp = await clicarRadio(page, PROPORCAO);
    if (!okProp) console.log(`Aviso: proporção ${PROPORCAO} não encontrada.`);

    const okQtd = await clicarRadio(page, QUANTIDADE);
    if (!okQtd) console.log(`Aviso: quantidade ${QUANTIDADE} não encontrada.`);

    await page.keyboard.press('Escape');
    await sleep(900);
}

async function anexarImagens(page, caminhos) {
    // O Flow não mantém um input[type=file] fixo; o botão "+" cria um.
    let fileInput = page.locator('input[type=file]').first();
    if (!(await fileInput.count().catch(() => 0))) {
        const add = page.locator('button[aria-label*="Adicionar elementos" i], button[aria-label*="Add elements" i]').first();
        if (await add.count().catch(() => 0)) {
            await add.click();
            await sleep(1500);
            const upload = page.locator('[role="menuitem"]:has-text("Enviar"), [role="menuitem"]:has-text("Upload"), [role="menuitem"]:has-text("Carregar")').first();
            if (await upload.count().catch(() => 0)) {
                await upload.click();
                await sleep(1200);
            }
        }
        fileInput = page.locator('input[type=file]').first();
    }
    await fileInput.waitFor({ state: 'attached', timeout: 20000 });
    await fileInput.setInputFiles(caminhos);
    console.log('Referência(s) anexada(s): ' + caminhos.map(c => path.basename(c)).join(', '));

    const nomes = caminhos.map(c => path.basename(c).slice(0, 10).toLowerCase());
    for (let i = 0; i < 30; i++) {
        const t = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
        if (nomes.some(n => t.includes(n))) break;
        await sleep(1000);
    }
    await sleep(2500);
}

async function enviar(page, prompt) {
    await prompt.click();
    await sleep(600);
    await page.keyboard.type(PROMPT, { delay: 8 });
    await sleep(900);

    const lido = (await prompt.innerText().catch(() => '')).trim();
    if (!lido) throw new Error('O prompt não entrou no campo de texto.');
    console.log('Prompt confirmado no campo.');

    const btn = await primeiroVisivel(page, SEL.criar, 15000);
    if (!btn) {
        throw new Error('Botão "Iniciar geração" não encontrado. Normalmente significa conta sem créditos ou mudança na interface: rode "--inspecionar" e confira flow-dom.txt.');
    }
    for (let i = 0; i < 30; i++) {
        const desativado = await btn.getAttribute('aria-disabled').catch(() => null);
        const disabled = await btn.isDisabled().catch(() => false);
        if (desativado !== 'true' && !disabled) break;
        await sleep(500);
    }
    await btn.click();

    // O Flow limpa o compositor quando a geração realmente começa.
    let enviado = false;
    for (let i = 0; i < 25; i++) {
        await sleep(1000);
        const texto = (await prompt.innerText().catch(() => '')).trim();
        if (!texto.includes(PROMPT.slice(0, 12))) { enviado = true; break; }
    }
    if (!enviado) throw new Error('O Flow não aceitou o envio (o prompt continua no compositor). Confira créditos e a interface.');
    console.log('Enviado. Aguardando o resultado...');
}

const ERRO_RE = /falhou|failed|algo deu errado|something went wrong|não foi possível gerar|sem cr[ée]ditos|not enough credits|cr[é]ditos insuficientes|insufficient credits|excedeu|viola/i;

// Estado da galeria: mídias visíveis (ignora avatares) + nº de cards concluídos.
async function estadoGaleria(page) {
    return page.evaluate(() => {
        const visivel = (e) => {
            const r = e.getBoundingClientRect();
            return r.width > 150 && r.height > 150;
        };
        const midias = [...document.querySelectorAll('video, img')]
            .filter(visivel)
            .map(e => ({
                tag: e.tagName.toLowerCase(),
                src: e.currentSrc || e.src || '',
                dur: e.duration || 0,
            }))
            .filter(m => m.src && !/\/ogw\//.test(m.src));
        return {
            texto: document.body.innerText,
            midias,
            concluidos: document.querySelectorAll('button[aria-label="Reutilizar comando"]').length,
        };
    });
}

async function esperarResultado(page, antes, limiteSeg) {
    const fim = Date.now() + limiteSeg * 1000;
    let iter = 0;
    while (Date.now() < fim) {
        await sleep(5000);
        iter++;
        const estado = await estadoGaleria(page);

        if (ERRO_RE.test(estado.texto)) {
            throw new Error('Geração falhou: ' + estado.texto.match(ERRO_RE)[0]);
        }

        const novos = estado.midias.filter(m => !antes.srcs.includes(m.src));
        const pronto = estado.concluidos > antes.concluidos ||
            novos.some(m => m.tag === 'video' && m.dur > 0);

        if (novos.length && pronto) {
            const video = novos.find(m => m.tag === 'video' && m.dur > 0) || novos[0];
            console.log(`[${iter * 5}s] Resultado pronto (${estado.concluidos} card(s) concluído(s)).`);
            return video;
        }
        if (iter % 4 === 0) console.log(`[${iter * 5}s] gerando...`);
    }
    throw new Error(`Nenhum resultado novo apareceu em ${limiteSeg}s. Aumente FLOW_TIMEOUT se o modelo for lento.`);
}

async function salvarArquivo(buf, saida, ext) {
    if (!buf || buf.length < 5000) throw new Error('Arquivo baixado inválido.');
    const final = saida.replace(/\.[a-z0-9]+$/i, '.' + ext);
    fs.writeFileSync(final, buf);
    return { arquivo: final, kb: Math.round(buf.length / 1024) };
}

async function baixarUrl(page, src, saida, tipoEsperado) {
    if (src.startsWith('blob:')) {
        const b64 = await page.evaluate(async (s) => {
            const r = await fetch(s); const b = await r.blob();
            return await new Promise(res => {
                const fr = new FileReader();
                fr.onloadend = () => res(fr.result.split(',')[1]);
                fr.readAsDataURL(b);
            });
        }, src);
        return salvarArquivo(Buffer.from(b64, 'base64'), saida, TIPO === 'video' ? 'mp4' : 'png');
    }
    const abs = new URL(src, page.url()).toString();
    const resp = await page.context().request.get(abs, { timeout: 180000 });
    if (!resp.ok()) throw new Error(`Download HTTP ${resp.status()}`);
    const ct = resp.headers()['content-type'] || '';
    if (tipoEsperado === 'video' && !/video|octet-stream/i.test(ct)) {
        throw new Error('a URL devolveu ' + ct + ' (não é vídeo)');
    }
    if (tipoEsperado === 'imagem' && !/image|octet-stream/i.test(ct)) {
        throw new Error('a URL devolveu ' + ct + ' (não é imagem)');
    }
    const ext = ct.includes('video/mp4') ? 'mp4'
        : ct.includes('webm') ? 'webm'
            : ct.includes('quicktime') ? 'mov'
                : ct.includes('png') ? 'png'
                    : ct.includes('jpeg') ? 'jpg'
                        : ct.includes('webp') ? 'webp'
                            : (TIPO === 'video' ? 'mp4' : 'png');
    return salvarArquivo(await resp.body(), saida, ext);
}

async function clicarMidia(page, midia) {
    const src = midia.src;
    // localiza pelo src exato
    const alvo = page.locator(`${midia.tag}[src="${src.replace(/"/g, '\\"')}"]`).first();
    if (await alvo.count().catch(() => 0)) {
        await alvo.click({ timeout: 15000 });
        return true;
    }
    return false;
}

async function salvarDownload(download, saida) {
    const ext = path.extname(download.suggestedFilename()) || (TIPO === 'video' ? '.mp4' : '.png');
    const final = saida.replace(/\.[a-z0-9]+$/i, ext);
    await download.saveAs(final);
    return { arquivo: final, kb: Math.round(fs.statSync(final).size / 1024) };
}

async function baixarNoEditor(page, saida) {
    // 1. Botão "Baixar mídia" abre o menu de qualidade e o download real vem da opção
    const btn = await primeiroVisivel(page, SEL.baixar, 12000);
    if (btn) {
        await btn.click().catch(() => { });
        await sleep(2000);

        const opcoes = page.locator('.cdk-overlay-pane button, [role="menu"] button, [role="menuitem"]');
        const n = await opcoes.count().catch(() => 0);
        if (n) {
            // prefere "Tamanho original": 720p no vídeo, 1K na imagem
            let alvo = opcoes.filter({ hasText: /Tamanho original|original size/i }).first();
            if (!(await alvo.count().catch(() => 0))) alvo = opcoes.first();
            console.log('Baixando em: ' + ((await alvo.innerText().catch(() => '')).trim().replace(/\s+/g, ' ') || 'opção padrão'));
            try {
                const espera = page.waitForEvent('download', { timeout: 120000 });
                await alvo.click();
                return await salvarDownload(await espera, saida);
            } catch (e) {
                console.log('Menu de qualidade não gerou download: ' + e.message.split('\n')[0]);
            }
        }
        await page.keyboard.press('Escape').catch(() => { });
        await sleep(800);
    }

    // 2. Fallback: URL real da mídia exibida no editor (/asb/... com cookies da sessão)
    const candidatos = await page.evaluate(() => {
        const urls = [];
        for (const v of document.querySelectorAll('video')) {
            const s = v.currentSrc || v.src;
            if (s) urls.push(s);
        }
        for (const i of document.querySelectorAll('img')) {
            const s = i.currentSrc || i.src;
            if (s && /\/(asb|gg)\/|googleusercontent|storage\.googleapis/.test(s)) urls.push(s);
        }
        return [...new Set(urls)].sort((a, b) => b.length - a.length);
    });

    for (const src of candidatos) {
        try {
            return await baixarUrl(page, src, saida, TIPO);
        } catch (e) {
            console.log('Tentativa de download falhou: ' + e.message);
        }
    }

    throw new Error('Não encontrei o download no editor. Rode com --inspecionar logo após gerar.');
}

/* --------------------------------- fluxo --------------------------------- */

let browser = null;
let paginaAtual = null;

(async () => {
    if (!CHECK && !INSPECIONAR && !LOGIN) {
        if (BAIXAR) console.log('Modo: baixar mídia existente');
        else {
            console.log(`Prompt: ${PROMPT}`);
            console.log(`Tipo: ${TIPO} | Modelo: ${MODELO} | ${PROPORCAO} | ${QUANTIDADE}`);
        }
    }
    await abrirEdge();

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    const ctx = browser.contexts()[0];

    let page = ctx.pages().find(p => /flow\.google\.com|labs\.google/.test(p.url()));
    if (!page) page = await ctx.newPage();
    paginaAtual = page;
    await page.goto(PROJETO || APP_URL, { waitUntil: 'domcontentloaded' });
    await page.bringToFront();
    await page.waitForTimeout(4000);

    const logado = await estaLogado(page);

    if (LOGIN) {
        let ok = logado;
        console.log('Aguardando login no Google Flow (até 10 min)...');
        for (let i = 0; i < 120 && !ok; i++) {
            await sleep(5000);
            ok = await estaLogado(page);
            if ((i + 1) % 6 === 0) console.log(`[${(i + 1) * 5}s] aguardando login... url: ${page.url().slice(0, 70)}`);
        }
        if (!ok) throw new Error('Login não concluído em 10 min.');
        if (!(await primeiroVisivel(page, SEL.prompt, 5000))) {
            await page.goto(APP_URL, { waitUntil: 'domcontentloaded' }).catch(() => { });
            await page.waitForTimeout(6000);
        }
        await dumpDom(page, path.join(process.cwd(), 'flow-dom.txt'));
        console.log('Login OK. Interface salva em flow-dom.txt');
        console.log('URL atual: ' + page.url());
        return;
    }

    if (CHECK || INSPECIONAR) {
        const prompt = await primeiroVisivel(page, SEL.prompt, 8000);
        const dump = await dumpDom(page, path.join(process.cwd(), 'flow-dom.txt'));
        console.log(`CHECK → url: ${page.url()}`);
        console.log(`CHECK → login: ${logado ? 'OK' : 'AUSENTE (rode com --login)'}`);
        console.log(`CHECK → campo de prompt: ${prompt ? 'OK' : 'não encontrado (home = lista de projetos, normal)'}`);
        console.log(`CHECK → mídias na página: ${dump.midias.length}`);
        console.log(`CHECK → interface salva em: ${path.join(process.cwd(), 'flow-dom.txt')}`);
        if (!logado) throw new Error('Sessão do Google Flow não está logada. Rode "node scripts/flow.js --login", faça login Google e feche o navegador.');
        console.log('CHECK → OK');
        return;
    }

    if (!logado) {
        throw new Error('Sessão do Google Flow não está logada. Rode "node scripts/flow.js --login", faça login Google e feche o navegador.');
    }

    if (BAIXAR) {
        console.log('Baixando mídia existente:', BAIXAR);
        await page.goto(BAIXAR, { waitUntil: 'domcontentloaded' });
        await sleep(7000);
        const titulo = await page.locator('body').innerText().catch(() => '');
        const nome = slugify((titulo.split('\n').find(l => l.trim() && !/^(Skip|arrow_back|favorite|share|download|delete)/.test(l.trim())) || 'flow'));
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
        const saida = path.join(OUT_DIR, `${nome}-${stamp}.${TIPO === 'video' ? 'mp4' : 'png'}`);
        const arquivo = await baixarNoEditor(page, saida);
        console.log(`\n✅ Arquivo salvo: ${arquivo.arquivo} (${arquivo.kb} KB)`);
        return;
    }

    const prompt = await abrirProjeto(page);
    await configurar(page);

    if (IMAGENS.length) {
        const caminhos = IMAGENS.map(p => path.resolve(p));
        for (const c of caminhos) {
            if (!fs.existsSync(c)) throw new Error('Imagem de referência não encontrada: ' + c);
        }
        await anexarImagens(page, caminhos);
    }

    const antes = await estadoGaleria(page).then(e => ({
        srcs: e.midias.map(m => m.src),
        concluidos: e.concluidos,
    }));

    await enviar(page, prompt);

    const midia = await esperarResultado(page, antes, LIMITE_SEG);

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const saida = path.join(OUT_DIR, `${slugify(PROMPT)}-${stamp}.${TIPO === 'video' ? 'mp4' : 'png'}`);

    let arquivo;
    try {
        // Abre o resultado no editor, onde fica o botão "Baixar mídia".
        const abriu = await clicarMidia(page, midia);
        if (!abriu) throw new Error('não consegui abrir a mídia gerada');
        await page.waitForTimeout(5000);
        arquivo = await baixarNoEditor(page, saida);
    } catch (e) {
        if (midia.tag === 'video' && midia.src) {
            console.log('Interface de download falhou (' + e.message + '); baixando a URL direta do vídeo...');
            arquivo = await baixarUrl(page, midia.src, saida, TIPO);
        } else {
            throw e;
        }
    }

    console.log(`\n✅ Arquivo salvo: ${arquivo.arquivo} (${arquivo.kb} KB)`);
})().catch(async e => {
    console.error('\nERRO:', e.message);
    if (paginaAtual && !CHECK && !INSPECIONAR) {
        const base = path.join(OUT_DIR, 'flow-erro');
        try {
            await paginaAtual.screenshot({ path: base + '.png' });
            await dumpDom(paginaAtual, base + '.txt');
            console.error('Diagnóstico salvo em: ' + base + '.png e ' + base + '.txt');
        } catch { /* página pode ter fechado */ }
    }
}).finally(async () => {
    await fecharEdge(browser);
    process.exit(0);
});
