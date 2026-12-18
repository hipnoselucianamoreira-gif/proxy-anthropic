// Lista de códigos: lida de um arquivo de texto (CODIGOS_URL) que a Lu edita, mais os códigos
// opcionais da variável CODIGOS. Cada linha: CODIGO | nome (o nome é só para lembrar quem é).
let cache = { t: 0, lista: null };
const CACHE_MS = 30 * 1000;

// Teste gratis: limite leve de 1 por IP a cada 24h (vale por instancia do servidor; o limite firme
// de gasto e o limite mensal configurado no Console da Anthropic).
const testesUsados = new Map();
const DIA_MS = 24 * 60 * 60 * 1000;
const AVISO_TESTE = '\n\nMODO TESTE (instrucao obrigatoria, acima de qualquer outra): entregue SOMENTE as secoes 1 (Titulo do Campo), 2 (Eixo Estrutural) e 3 (Tensao Principal) do relatorio, de forma compacta, com a mesma densidade e cuidado. Nao escreva as demais secoes. Termine com uma unica frase dizendo que a leitura completa segue com a abertura do ciclo, o fechamento, a leitura casa a casa, a sintese, os pontos de atencao e as hipoteses de acao.';

function normaliza(c) {
  return String(c || '').trim().toUpperCase().replace(/\s+/g, '');
}

function lerLista(texto, mapa) {
  for (const linha of String(texto || '').split(/\r?\n/)) {
    const l = linha.trim();
    if (!l || l.startsWith('#')) continue;
    const [cod, ...resto] = l.split('|');
    const codigo = normaliza(cod);
    if (codigo) mapa.set(codigo, resto.join('|').trim());
  }
}

async function carregarCodigos() {
  if (cache.lista && Date.now() - cache.t < CACHE_MS) return cache.lista;
  const mapa = new Map();
  let falhou = false;
  if (process.env.CODIGOS) lerLista(process.env.CODIGOS.split(',').join('\n'), mapa);
  if (process.env.CODIGOS_URL) {
    try {
      const sep = process.env.CODIGOS_URL.includes('?') ? '&' : '?';
      const r = await fetch(process.env.CODIGOS_URL + sep + 't=' + Math.floor(Date.now() / 60000));
      if (!r.ok) throw new Error('status ' + r.status);
      lerLista(await r.text(), mapa);
    } catch (e) {
      falhou = true;
    }
  }
  if (falhou && cache.lista) return cache.lista;
  if (falhou && mapa.size === 0) return null;
  cache = { t: Date.now(), lista: mapa };
  return mapa;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();
  try {
    const { system, prompt, codigo, verificar, modo } = req.body || {};
    const teste = modo === 'teste' && !verificar;
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'sem-ip';

    if (teste) {
      const ultimo = testesUsados.get(ip);
      if (ultimo && Date.now() - ultimo < DIA_MS) {
        return res.status(429).json({ text: '', erro: 'teste_ja_usado', detalhe: 'O teste gratis ja foi usado por aqui. Para a leitura completa, use um codigo de acesso.' });
      }
      if (!system || !prompt) return res.status(400).json({ text: '', erro: 'pedido_incompleto', detalhe: 'Faltou conteudo para a leitura.' });
      console.log('[uso] teste gratis');
      const rt = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 2500, system: system + AVISO_TESTE, messages: [{ role: 'user', content: prompt }] })
      });
      const dt = await rt.json();
      const tt = (dt.content || []).filter(b => b.type === 'text').map(b => b.text).join('') || '';
      if (!tt) return res.status(200).json({ text: '', erro: dt.error?.type || 'sem_texto', detalhe: dt.error?.message || '', status: rt.status, parada: dt.stop_reason || '', tipos: (dt.content || []).map(b => b.type) });
      testesUsados.set(ip, Date.now());
      return res.status(200).json({ text: tt, teste: true });
    }

    const lista = await carregarCodigos();
    if (!lista) return res.status(503).json({ text: '', erro: 'lista_indisponivel', detalhe: 'Nao foi possivel conferir os codigos agora. Tente de novo em instantes.' });
    const chave = normaliza(codigo);
    if (!chave || !lista.has(chave)) {
      return res.status(401).json({ text: '', erro: 'codigo_invalido', detalhe: 'Codigo de acesso invalido.' });
    }
    if (verificar) return res.status(200).json({ ok: true });

    console.log('[uso] ' + (lista.get(chave) || chave.slice(0, 4) + '…'));

    if (!system || !prompt) return res.status(400).json({ text: '', erro: 'pedido_incompleto', detalhe: 'Faltou conteudo para a leitura.' });

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5-5',
        max_tokens: 8000,
        system: system,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await response.json();
    // Sem texto: devolve o motivo que a Anthropic informou (tipo e mensagem), para o erro nao ficar escondido.
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('') || '';
    if (!text) return res.status(200).json({ text: '', erro: data.error?.type || 'sem_texto', detalhe: data.error?.message || '', status: response.status, parada: data.stop_reason || '', tipos: (data.content || []).map(b => b.type) });
    res.status(200).json({ text, uso: data.usage || null });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
}
