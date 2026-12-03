'use strict';
/* =====================================================================
   Acompanhamento Clínico — PWA
   Sem dependências. Fala com o Supabase por fetch (Auth + PostgREST).
   Escritas passam por uma fila local: funcionam sem rede e são enviadas
   quando a ligação voltar. Os dados ficam em cache para leitura offline.
   ===================================================================== */

const C = window.CONFIG || {};
const $main = document.getElementById('main');

// ---------- utilitários ------------------------------------------------
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const pad = n => String(n).padStart(2, '0');
const diaKey = d => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const horaTxt = d => { d = new Date(d); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const dataTxt = d => { d = new Date(d); return `${DIAS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]}`; };
const dataCurta = s => { if (!s) return ''; const [y, m, d] = s.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const toLocalInput = d => { d = new Date(d); return `${diaKey(d)}T${horaTxt(d)}`; };
const hoje = () => diaKey(new Date());
const idade = nasc => { if (!nasc) return ''; const n = new Date(nasc), t = new Date(); let a = t.getFullYear() - n.getFullYear(); if (t < new Date(t.getFullYear(), n.getMonth(), n.getDate())) a--; return `${a} anos`; };
const relTempo = d => {
  const min = Math.round((Date.now() - new Date(d)) / 60000);
  if (min < 1) return 'agora'; if (min < 60) return `há ${min} min`;
  const hh = Math.round(min / 60); if (hh < 24) return `há ${hh} h`;
  const dd = Math.round(hh / 24); return `há ${dd} dia${dd > 1 ? 's' : ''}`;
};

const INTENSIDADES = ['Ligeira', 'Média', 'Grave'];
const DURACOES = ['<1 min', '1–3 min', '3–5 min', '>5 min'];
const CONTEXTOS = ['Ao acordar', 'Durante o sono', 'Febre', 'Cansaço', 'Luz', 'Stress', 'Falha de medicação'];
const RECUPERACOES = ['Rápida', '15–30 min', '>1 h', 'Adormeceu'];
const MOMENTOS = ['Manhã', 'Meio-dia', 'Noite'];

// ---------- cliente Supabase mínimo ------------------------------------
class AuthError extends Error {}
const api = {
  session: LS.get('sessao', null),
  url: p => `${String(C.SUPABASE_URL || '').replace(/\/$/, '')}${p}`,
  async auth(grant, body) {
    const r = await fetch(api.url(`/auth/v1/token?grant_type=${grant}`), {
      method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new (r.status < 500 ? AuthError : Error)(j.error_description || j.msg || j.message || `Erro ${r.status}`); throw e; }
    api.session = { access_token: j.access_token, refresh_token: j.refresh_token,
      expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600), email: (j.user && j.user.email) || (api.session && api.session.email) };
    LS.set('sessao', api.session);
  },
  login: (email, password) => api.auth('password', { email, password }),
  async token() {
    if (!api.session) throw new AuthError('Sem sessão');
    if (api.session.expires_at - 60 > Date.now() / 1000) return api.session.access_token;
    await api.auth('refresh_token', { refresh_token: api.session.refresh_token });
    return api.session.access_token;
  },
  logout() {
    const t = api.session && api.session.access_token;
    if (t) fetch(api.url('/auth/v1/logout'), { method: 'POST', headers: { apikey: C.SUPABASE_KEY, Authorization: `Bearer ${t}` } }).catch(() => {});
    api.session = null; LS.del('sessao');
  },
  async req(method, path, body, prefer) {
    const t = await api.token();
    const headers = { apikey: C.SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    const r = await fetch(api.url(`/rest/v1/${path}`), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const e = new (r.status === 401 ? AuthError : Error)(j.message || `Erro ${r.status}`); e.status = r.status; throw e;
    }
    const txt = await r.text(); return txt ? JSON.parse(txt) : null;
  },
  select: (t, q) => api.req('GET', `${t}?${q}`),
  upsert: (t, row) => api.req('POST', t, row, 'resolution=merge-duplicates,return=minimal'),
  update: (t, id, patch) => api.req('PATCH', `${t}?id=eq.${id}`, patch, 'return=minimal'),
  remove: (t, id) => api.req('DELETE', `${t}?id=eq.${id}`, undefined, 'return=minimal'),
  rpc: (fn, args) => api.req('POST', `rpc/${fn}`, args),
};

// ---------- dados em cache + fila de escrita ---------------------------
const VAZIO = { membro: null, perfil: {}, tipos: [], estados: [], crises: [], medicacao: [], contactos: [] };
let D = Object.assign({}, VAZIO, LS.get('dados', {}));
const CHAVE = { crises: 'crises', medicacao: 'medicacao', contactos: 'contactos', tipos_crise: 'tipos' };
const estado = { ultimaSync: LS.get('ultimaSync', null), aSincronizar: false, erro: null };

function aplicarLocal(op) {
  if (op.table === 'perfil') { D.perfil = Object.assign({}, D.perfil, op.row || op.patch); return; }
  const k = CHAVE[op.table]; if (!k) return;
  const lista = D[k]; const i = lista.findIndex(x => x.id === (op.id || (op.row && op.row.id)));
  if (op.t === 'delete') { if (i >= 0) lista.splice(i, 1); }
  else if (op.t === 'upsert') { if (i >= 0) lista[i] = Object.assign({}, lista[i], op.row); else lista.push(Object.assign({}, op.row)); }
  else if (op.t === 'update' && i >= 0) lista[i] = Object.assign({}, lista[i], op.patch);
  if (k === 'crises') lista.sort((a, b) => new Date(b.data_hora) - new Date(a.data_hora));
  if (k === 'tipos') lista.sort((a, b) => (a.ordem ?? 99) - (b.ordem ?? 99));
  if (k === 'contactos') lista.sort((a, b) => (a.prioridade ?? 9) - (b.prioridade ?? 9) || String(a.nome).localeCompare(b.nome));
}

const fila = {
  items: LS.get('fila', []),
  guardar() { LS.set('fila', fila.items); },
  async enviar() {
    while (fila.items.length) {
      const op = fila.items[0];
      try {
        if (op.t === 'upsert') await api.upsert(op.table, op.row);
        else if (op.t === 'update') await api.update(op.table, op.id, op.patch);
        else if (op.t === 'delete') await api.remove(op.table, op.id);
      } catch (e) {
        if (e instanceof AuthError) throw e;
        if (e.status && e.status >= 400 && e.status < 500) {   // erro definitivo: não bloquear a fila
          fila.items.shift(); fila.guardar();
          toast(`Não foi possível gravar: ${e.message}`, null, 8000); continue;
        }
        return false;                                          // sem rede / servidor: tentar mais tarde
      }
      fila.items.shift(); fila.guardar();
    }
    return true;
  },
};

function gravar(op) {
  aplicarLocal(op); LS.set('dados', D);
  fila.items.push(op); fila.guardar();
  barra(); sincronizar();
}

async function carregar() {
  const email = api.session.email || '';
  const desde = new Date(Date.now() - 400 * 864e5).toISOString();
  const [membro, perfil, tipos, estados, crises, medicacao, contactos] = await Promise.all([
    api.select('membros', `select=papel,nome&email=ilike.${encodeURIComponent(email)}`),
    api.select('perfil', 'select=*&id=eq.1'),
    api.select('tipos_crise', 'select=*&order=ordem,nome_curto'),
    api.select('estados', 'select=*&order=ordem'),
    api.select('crises', `select=*&data_hora=gte.${encodeURIComponent(desde)}&order=data_hora.desc`),
    api.select('medicacao', 'select=*&order=data_inicio.desc'),
    api.select('contactos', 'select=*&order=prioridade,nome'),
  ]);
  D = { membro: membro[0] || null, perfil: perfil[0] || {}, tipos, estados, crises, medicacao, contactos };
  fila.items.forEach(aplicarLocal);           // o que ainda não chegou ao servidor continua visível
  LS.set('dados', D);
}

async function sincronizar() {
  if (estado.aSincronizar) return;
  if (!navigator.onLine) { barra(); return; }
  estado.aSincronizar = true;
  try {
    const ok = await fila.enviar();
    if (ok) { await carregar(); estado.ultimaSync = Date.now(); LS.set('ultimaSync', estado.ultimaSync); estado.erro = null; }
  } catch (e) {
    if (e instanceof AuthError) { api.logout(); estado.aSincronizar = false; return render(); }
    estado.erro = e.message;
  }
  estado.aSincronizar = false;
  barra();
  if (!document.querySelector('#main form.editar, #main .registo')) render();   // não interromper quem está a escrever
}

const editor = () => D.membro && D.membro.papel === 'editor';
const tipo = id => D.tipos.find(t => t.id === id) || { nome_curto: '—', cor: '#999' };
const estadoEm = id => D.estados.find(e => e.id === id);
const medsAtivas = () => D.medicacao.filter(m => m.ativo).sort((a, b) => String(a.nome_farmaco).localeCompare(b.nome_farmaco, 'pt'));

// ---------- elementos comuns ------------------------------------------
function barra() {
  const b = document.getElementById('barra');
  let txt = '';
  if (!navigator.onLine) txt = 'Sem rede — os registos ficam guardados e são enviados depois';
  if (fila.items.length) txt = `${txt ? txt + ' · ' : ''}${fila.items.length} por enviar`;
  else if (estado.erro && navigator.onLine) txt = `Erro de sincronização: ${estado.erro}`;
  b.textContent = txt; b.hidden = !txt;
}

let toastTimer;
function toast(msg, acao, ms = 4000) {
  const t = document.getElementById('toast');
  t.innerHTML = `<span>${h(msg)}</span>${acao ? `<a href="${h(acao.href)}">${h(acao.txt)}</a>` : ''}`;
  t.hidden = false; clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function modal(html) {
  const m = document.getElementById('modal');
  m.innerHTML = `<div class="modal-caixa">${html}</div>`; m.hidden = false;
}
function fecharModal() { const m = document.getElementById('modal'); m.hidden = true; m.innerHTML = ''; }

const porPreencher = '<span class="falta">⚠ Por preencher — transcrever da neurologista (Mais › Perfil e protocolo)</span>';
const campoTxt = v => v ? h(v).replace(/\n/g, '<br>') : porPreencher;

// ---------- ecrãs -----------------------------------------------------
const ecras = {};

ecras.login = () => `
  <section class="login">
    <h1>Acompanhamento</h1>
    <form id="f-login">
      <label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Palavra-passe<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn-prim" type="submit">Entrar</button>
      <p class="erro" id="login-erro"></p>
    </form>
  </section>`;

ecras.semConfig = () => `
  <section class="login"><h1>Configuração em falta</h1>
  <p>Preencher <code>config.js</code> com o URL e a chave do projeto Supabase (ver LEIA-ME).</p></section>`;

ecras.semAcesso = () => `
  <section class="login"><h1>Sem acesso</h1>
  <p>A conta <b>${h(api.session.email)}</b> entrou, mas não está na lista de membros.</p>
  <p>Quem gere a app tem de a acrescentar à tabela <code>membros</code>.</p>
  <button class="btn-sec" data-a="sair">Sair</button></section>`;

function contadores() {
  const agora = new Date(), hj = hoje();
  const doDia = D.crises.filter(c => diaKey(c.data_hora) === hj).length;
  const sete = D.crises.filter(c => agora - new Date(c.data_hora) < 7 * 864e5).length;
  const ult = D.crises[0];
  return { doDia, sete, ult };
}

function proximoMomento() {
  const hr = new Date().getHours();
  return hr < 11 ? 'Manhã' : hr < 16 ? 'Meio-dia' : 'Noite';
}

ecras.inicio = () => {
  const { doDia, sete, ult } = contadores();
  const prox = proximoMomento();
  const meds = medsAtivas();
  return `
  ${editor() ? `<a class="btn-crise" href="#registo">REGISTAR CRISE</a>` : ''}
  <div class="contadores">
    <div><b>${doDia}</b><span>hoje</span></div>
    <div><b>${sete}</b><span>últimos 7 dias</span></div>
    <div><b>${ult ? h(relTempo(ult.data_hora)) : '—'}</b><span>última crise</span></div>
  </div>
  <section class="cartao">
    <h2>Medicação de hoje</h2>
    ${meds.length ? MOMENTOS.map(m => {
      const l = meds.filter(x => (x.momentos || []).includes(m));
      if (!l.length) return '';
      return `<div class="momento ${m === prox ? 'atual' : ''}"><h3>${m}${m === prox ? ' <small>próxima</small>' : ''}</h3>
        <ul>${l.map(x => `<li><b>${h(x.nome_farmaco)}</b> ${h(fmtDose(x))}</li>`).join('')}</ul></div>`;
    }).join('') : `<p class="vazio">Sem medicação registada. ${editor() ? '<a href="#medicacao">Acrescentar</a>' : ''}</p>`}
  </section>
  <a class="cartao link-emerg" href="#emergencia">🚑 Ficha de emergência</a>`;
};

const fmtDose = m => `${Number(m.dose).toLocaleString('pt-PT')} ${m.unidade || ''}${m.via && m.via !== 'Oral' ? ' · ' + m.via : ''}`;

// --- registo rápido (4 toques: botão, tipo, intensidade, duração) ---
let reg = null;
ecras.registo = () => {
  if (!editor()) return '<p class="vazio">Só os editores registam crises.</p>';
  if (!reg) reg = { passo: 1, data_hora: new Date().toISOString(), horaEditada: false };
  const cab = `<div class="reg-cab">
      <a href="#inicio" data-a="cancelar-registo" class="voltar">✕</a>
      <span>${reg.horaEditada ? h(dataTxt(reg.data_hora)) + ' · ' : 'Agora · '}${h(horaTxt(reg.data_hora))}</span>
      <button class="link" data-a="editar-hora">alterar hora</button>
    </div>`;
  if (reg.passo === 1) {
    const tipos = D.tipos.filter(t => t.ativo);
    return `<section class="registo">${cab}<h2>Tipo de crise</h2>
      <div class="grelha">${tipos.map(t => `
        <button class="btn-opcao" style="--cor:${h(t.cor)}" data-a="reg-tipo" data-id="${h(t.id)}">
          <b>${h(t.nome_curto)}</b>${t.descricao_observavel ? `<small>${h(t.descricao_observavel)}</small>` : ''}</button>`).join('')}
      </div>${tipos.length ? '' : '<p class="vazio">Sem tipos de crise. Mais › Tipos de crise.</p>'}</section>`;
  }
  const t = tipo(reg.tipo_id);
  if (reg.passo === 2) {
    const desc = { Ligeira: t.desc_ligeira, 'Média': t.desc_media, Grave: t.desc_grave };
    return `<section class="registo">${cab}<p class="reg-escolha" style="--cor:${h(t.cor)}">${h(t.nome_curto)}</p>
      <h2>Intensidade</h2>
      <div class="lista-opcoes">${INTENSIDADES.map((i, n) => `
        <button class="btn-opcao int-${n}" data-a="reg-int" data-v="${i}"><b>${i}</b>${desc[i] ? `<small>${h(desc[i])}</small>` : ''}</button>`).join('')}
      </div><button class="link" data-a="reg-voltar">‹ voltar</button></section>`;
  }
  return `<section class="registo">${cab}<p class="reg-escolha" style="--cor:${h(t.cor)}">${h(t.nome_curto)} · ${h(reg.intensidade)}</p>
    <h2>Duração</h2>
    <div class="grelha">${DURACOES.map(d => `<button class="btn-opcao ${d === '>5 min' ? 'perigo' : ''}" data-a="reg-dur" data-v="${d}"><b>${d.replace('<', 'menos de ').replace('>', 'mais de ')}</b></button>`).join('')}</div>
    <p class="dica">O vídeo grava-se com a câmara do telemóvel e junta-se depois.</p>
    <button class="link" data-a="reg-voltar">‹ voltar</button></section>`;
};

function protocolo5min() {
  const p = D.perfil;
  modal(`<h2 class="perigo-txt">Mais de 5 minutos</h2>
    <div class="protocolo">
      <h3>Medicação de resgate</h3>
      <p>${p.resgate_medicamento ? `<b>${h(p.resgate_medicamento)}</b> ${h(p.resgate_dose || '')}<br>${h(p.resgate_quando || '')}` : porPreencher}</p>
      <p><small>Onde está:</small> ${campoTxt(p.resgate_onde)}</p>
      <h3>Quando ligar 112</h3><p>${campoTxt(p.quando_ligar_112)}</p>
    </div>
    <a class="btn-112" href="tel:112">📞 Ligar 112</a>
    <button class="btn-sec" data-a="fechar-modal">Fechar</button>`);
}

// --- lista de crises + gráfico ---
let crisesDias = 14;
ecras.crises = () => {
  const { doDia, sete } = contadores();
  const trinta = D.crises.filter(c => Date.now() - new Date(c.data_hora) < 30 * 864e5).length;
  const grupos = {};
  D.crises.forEach(c => { (grupos[diaKey(c.data_hora)] ||= []).push(c); });
  const dias = Object.keys(grupos).sort().reverse().slice(0, crisesDias);
  return `
  <div class="contadores">
    <div><b>${doDia}</b><span>hoje</span></div>
    <div><b>${sete}</b><span>7 dias</span></div>
    <div><b>${(trinta / 30).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}</b><span>média/dia (30 d)</span></div>
  </div>
  <section class="cartao">${grafico()}</section>
  <section class="lista-dias">
    ${dias.map(k => `<h3>${h(dataTxt(k + 'T12:00'))} <small>${grupos[k].length} crise${grupos[k].length > 1 ? 's' : ''}</small></h3>
      <ul>${grupos[k].map(c => { const t = tipo(c.tipo_id); const e = estadoEm(c.estado_id); return `
        <li><a href="#crise/${h(c.id)}">
          <span class="ponto" style="background:${h(t.cor)}"></span>
          <span class="hora">${h(horaTxt(c.data_hora))}</span>
          <span class="desc"><b>${h(t.nome_curto)}</b> · ${h(c.intensidade)} · ${h(c.duracao)}</span>
          <span class="extras">${e ? h(e.icone || '') : ''}${c.video_url ? ' 🎥' : ''}${c.med_resgate ? ' 💉' : ''}</span>
        </a></li>`; }).join('')}</ul>`).join('')}
    ${Object.keys(grupos).length > crisesDias ? '<button class="btn-sec" data-a="mais-dias">Ver mais dias</button>' : ''}
    ${D.crises.length ? '' : '<p class="vazio">Ainda sem crises registadas.</p>'}
  </section>`;
};

function grafico() {
  const N = 14, W = 340, H = 140, base = 116, topo = 14;
  const dias = [];
  for (let i = N - 1; i >= 0; i--) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); dias.push(d); }
  const cont = dias.map(d => D.crises.filter(c => diaKey(c.data_hora) === diaKey(d)));
  const max = Math.max(1, ...cont.map(c => c.length));
  const passo = W / N, larg = passo - 2;   // 2px de intervalo entre barras
  const barras = cont.map((l, i) => {
    const alt = (l.length / max) * (base - topo); const x = i * passo + 1;
    const r = Math.min(4, larg / 2, alt);
    const y = base - alt;
    const path = alt > 0 ? `M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + larg - r} Q${x + larg},${y} ${x + larg},${y + r} V${base} Z` : '';
    const porTipo = {}; l.forEach(c => { const n = tipo(c.tipo_id).nome_curto; porTipo[n] = (porTipo[n] || 0) + 1; });
    const det = Object.entries(porTipo).map(([n, q]) => `${q} ${n}`).join(', ');
    const info = `${dataTxt(dias[i])}: ${l.length} crise${l.length === 1 ? '' : 's'}${det ? ' (' + det + ')' : ''}`;
    const lbl = (i % 2 === (N - 1) % 2) ? `<text x="${x + larg / 2}" y="${H - 8}" text-anchor="middle">${dias[i].getDate()}</text>` : '';
    return `<g class="barra" data-a="info-barra" data-info="${h(info)}">
      <rect x="${i * passo}" y="0" width="${passo}" height="${base}" fill="transparent"/>
      ${path ? `<path d="${path}"/>` : ''}${lbl}</g>`;
  }).join('');
  return `<h2>Crises por dia — últimas 2 semanas</h2>
    <svg viewBox="0 0 ${W} ${H}" class="grafico" role="img" aria-label="Crises por dia nas últimas duas semanas">
      <line x1="0" x2="${W}" y1="${topo}" y2="${topo}" class="grelha-l"/>
      <text x="${W}" y="${topo - 3}" text-anchor="end" class="eixo">${max}</text>
      <line x1="0" x2="${W}" y1="${base}" y2="${base}" class="base-l"/>
      ${barras}
    </svg>
    <p class="grafico-info" id="grafico-info">Toque numa barra para ver o detalhe.</p>`;
}

// --- detalhe / completar uma crise ---
ecras.crise = id => {
  const c = D.crises.find(x => x.id === id);
  if (!c) return '<p class="vazio">Crise não encontrada.</p><a href="#crises">‹ Crises</a>';
  const ro = editor() ? '' : 'disabled';
  const chips = (nome, opcoes, sel, multi) => `<div class="chips" data-nome="${nome}" data-multi="${multi ? 1 : 0}">${opcoes.map(([v, txt, cor]) =>
    `<button type="button" class="chip ${(multi ? (sel || []).includes(v) : sel === v) ? 'sel' : ''}" data-v="${h(v)}" ${cor ? `style="--cor:${h(cor)}"` : ''} ${ro}>${txt}</button>`).join('')}</div>`;
  return `
  <form class="editar" id="f-crise" data-id="${h(c.id)}">
    <div class="topo-form"><a href="#crises" class="voltar">‹ Crises</a><small>registada por ${h(c.registado_por || '—')}</small></div>
    <label>Data e hora<input type="datetime-local" name="data_hora" value="${h(toLocalInput(c.data_hora))}" ${ro}></label>
    <fieldset><legend>Tipo</legend>${chips('tipo_id', D.tipos.filter(t => t.ativo || t.id === c.tipo_id).map(t => [t.id, h(t.nome_curto), t.cor]), c.tipo_id)}</fieldset>
    <fieldset><legend>Intensidade</legend>${chips('intensidade', INTENSIDADES.map(i => [i, i]), c.intensidade)}</fieldset>
    <fieldset><legend>Duração</legend>${chips('duracao', DURACOES.map(d => [d, h(d)]), c.duracao)}</fieldset>
    <fieldset><legend>Estado antes da crise <small>opcional</small></legend>
      <p class="aviso-suave">Deixar em branco é melhor do que adivinhar.</p>
      ${chips('estado_id', D.estados.filter(e => e.ativo).map(e => [e.id, `${h(e.icone || '')} ${h(e.nome_curto)}`]), c.estado_id)}</fieldset>
    <fieldset><legend>Contexto</legend>${chips('contexto', CONTEXTOS.map(x => [x, x]), c.contexto, true)}</fieldset>
    <fieldset><legend>Recuperação</legend>${chips('recuperacao', RECUPERACOES.map(x => [x, x]), c.recuperacao)}</fieldset>
    <label class="check"><input type="checkbox" name="med_resgate" ${c.med_resgate ? 'checked' : ''} ${ro}> Foi dada medicação de resgate</label>
    <label>Qual / dose<input name="qual_resgate" value="${h(c.qual_resgate)}" ${ro}></label>
    <label>Local<input name="local" value="${h(c.local)}" placeholder="Casa, escola, carro…" ${ro}></label>
    <label>Ferimentos<input name="ferimentos" value="${h(c.ferimentos)}" ${ro}></label>
    <label>Vídeo (link do Google Drive / Fotos)
      <input name="video_url" type="url" value="${h(c.video_url)}" placeholder="https://…" ${ro}></label>
    ${c.video_url ? `<a class="link-video" href="${h(c.video_url)}" target="_blank" rel="noopener">🎥 Abrir vídeo</a>` : ''}
    <label>Notas<textarea name="notas" rows="3" ${ro}>${h(c.notas)}</textarea></label>
    ${editor() ? `<button class="btn-prim" type="submit">Gravar</button>
      <button class="btn-apagar" type="button" data-a="apagar-crise" data-id="${h(c.id)}">Apagar esta crise</button>` : ''}
  </form>`;
};

// --- medicação ---
let verHistorico = false;
ecras.medicacao = () => {
  const ativas = medsAtivas();
  const inativas = D.medicacao.filter(m => !m.ativo);
  const recente = m => m.criado_em && Date.now() - new Date(m.criado_em) < 864e5;
  return `
  <div class="acoes-topo">
    <button class="btn-sec" data-a="imprimir-plano">🖨 Plano completo</button>
    <button class="btn-sec" data-a="imprimir-escola">🖨 Escola (meio-dia)</button>
  </div>
  ${MOMENTOS.map(mo => {
    const l = ativas.filter(m => (m.momentos || []).includes(mo));
    return `<section class="cartao"><h2>${mo}</h2>${l.length ? `<ul class="meds">${l.map(m => `
      <li><div><b>${h(m.nome_farmaco)}</b> ${h(fmtDose(m))}
        ${m.substancia_ativa ? `<small>${h(m.substancia_ativa)}</small>` : ''}
        ${m.notas ? `<small class="nota">${h(m.notas)}</small>` : ''}</div>
        ${editor() ? `<div class="med-acoes">
          <a href="#alterar-med/${h(m.id)}">Alterar dose</a>
          ${recente(m) ? `<a href="#editar/medicacao/${h(m.id)}">Corrigir</a>` : ''}
          <button class="link" data-a="suspender-med" data-id="${h(m.id)}">Suspender</button></div>` : ''}
      </li>`).join('')}</ul>` : '<p class="vazio">—</p>'}</section>`;
  }).join('')}
  ${editor() ? '<a class="btn-prim" href="#editar/medicacao/novo">+ Nova medicação</a>' : ''}
  <button class="link" data-a="historico-med">${verHistorico ? 'Esconder' : 'Ver'} histórico (${inativas.length})</button>
  ${verHistorico ? `<section class="cartao"><h2>Histórico</h2><ul class="meds hist">${inativas.map(m => `
    <li><div><b>${h(m.nome_farmaco)}</b> ${h(fmtDose(m))} · ${h((m.momentos || []).join(', '))}
      <small>${dataCurta(m.data_inicio)} → ${dataCurta(m.data_fim) || '—'}${m.motivo_alteracao ? ' · ' + h(m.motivo_alteracao) : ''}</small></div></li>`).join('')}</ul></section>` : ''}`;
};

ecras['alterar-med'] = id => {
  const m = D.medicacao.find(x => x.id === id);
  if (!m || !editor()) return '<p class="vazio">Indisponível.</p>';
  return `<form class="editar" id="f-alterar-med" data-id="${h(m.id)}">
    <div class="topo-form"><a href="#medicacao" class="voltar">‹ Medicação</a></div>
    <h2>Alterar ${h(m.nome_farmaco)}</h2>
    <p class="aviso-suave">A linha atual (${h(fmtDose(m))}, ${h((m.momentos || []).join(', '))}) fica fechada no histórico e é criada uma nova. É isto que permite, mais tarde, cruzar alterações de dose com a evolução das crises.</p>
    <label>Nova dose<input name="dose" type="number" step="any" inputmode="decimal" value="${h(m.dose)}" required></label>
    <label>Unidade<input name="unidade" value="${h(m.unidade)}"></label>
    <fieldset><legend>Momentos</legend>${MOMENTOS.map(mo => `<label class="check"><input type="checkbox" name="momentos" value="${mo}" ${(m.momentos || []).includes(mo) ? 'checked' : ''}> ${mo}</label>`).join('')}</fieldset>
    <label>A partir de<input name="data_inicio" type="date" value="${hoje()}" required></label>
    <label>Motivo<input name="motivo" required placeholder="ex.: aumento por manutenção de crises"></label>
    <label>Prescrito por<input name="prescrito_por" value="${h(m.prescrito_por)}"></label>
    <button class="btn-prim" type="submit">Gravar alteração</button>
    <p class="dica">Precisa de rede.</p>
  </form>`;
};

// --- emergência ---
ecras.emergencia = () => {
  const p = D.perfil;
  const contactos = D.contactos;
  return `
  <div class="emerg-barra">EMERGÊNCIA</div>
  <section class="cartao">
    <h2>${h(p.nome || 'Nome por preencher')}</h2>
    <dl class="vitais">
      <dt>Idade</dt><dd>${h(idade(p.data_nascimento)) || '—'}</dd>
      <dt>Peso</dt><dd>${p.peso_kg ? h(p.peso_kg) + ' kg' : '—'}${p.peso_atualizado ? ` <small>(${dataCurta(p.peso_atualizado)})</small>` : ''}</dd>
      <dt>Grupo sanguíneo</dt><dd>${h(p.grupo_sanguineo) || '—'}</dd>
      <dt>Alergias</dt><dd>${h(p.alergias) || '—'}</dd>
      <dt>Diagnóstico</dt><dd>${h(p.diagnostico) || '—'}</dd>
      <dt>Nº utente</dt><dd>${h(p.num_utente) || '—'}</dd>
    </dl>
  </section>
  <section class="cartao"><h2>Durante a crise</h2><p>${campoTxt(p.protocolo_crise)}</p></section>
  <section class="cartao destaque"><h2>Medicação de resgate</h2>
    <p>${p.resgate_medicamento ? `<b>${h(p.resgate_medicamento)}</b> — ${h(p.resgate_dose || '')}` : porPreencher}</p>
    ${p.resgate_quando ? `<p><small>Quando:</small> ${h(p.resgate_quando)}</p>` : ''}
    <p><small>Onde está:</small> ${campoTxt(p.resgate_onde)}</p></section>
  <section class="cartao"><h2>Quando ligar 112</h2><p>${campoTxt(p.quando_ligar_112)}</p></section>
  <a class="btn-112" href="tel:112">📞 Ligar 112</a>
  <section class="cartao"><h2>Contactos</h2><ul class="contactos">${contactos.map(c => `
    <li><div><b>${h(c.nome)}</b><small>${h([c.funcao, c.instituicao].filter(Boolean).join(' · '))}</small></div>
      ${c.telefone ? `<a class="tel" href="tel:${h(String(c.telefone).replace(/\s/g, ''))}">${h(c.telefone)}</a>` : ''}
      ${editor() ? `<a class="ed" href="#editar/contactos/${h(c.id)}">editar</a>` : ''}</li>`).join('')}</ul>
    ${editor() ? '<a class="btn-sec" href="#editar/contactos/novo">+ Contacto</a>' : ''}</section>
  <section class="cartao"><h2>Medicação habitual</h2>${MOMENTOS.map(mo => { const l = medsAtivas().filter(m => (m.momentos || []).includes(mo)); return l.length ? `<p><b>${mo}:</b> ${l.map(m => `${h(m.nome_farmaco)} ${h(fmtDose(m))}`).join('; ')}</p>` : ''; }).join('') || '<p class="vazio">—</p>'}</section>
  <div class="acoes-topo">
    <button class="btn-sec" data-a="imprimir-emergencia">🖨 Imprimir ficha</button>
    ${editor() ? '<a class="btn-sec" href="#editar/perfil/1">Editar perfil e protocolo</a>' : ''}
  </div>`;
};

// --- mais ---
ecras.mais = () => `
  <section class="cartao">
    <h2>Conta</h2>
    <p>${h(api.session.email)} · <b>${editor() ? 'editor' : 'só consulta'}</b></p>
    <p><small>Última sincronização: ${estado.ultimaSync ? h(dataTxt(estado.ultimaSync) + ' ' + horaTxt(estado.ultimaSync)) : 'nunca'}
      ${fila.items.length ? ` · ${fila.items.length} por enviar` : ''}</small></p>
    <button class="btn-sec" data-a="sincronizar">Sincronizar agora</button>
  </section>
  ${editor() ? `<section class="cartao"><h2>Configurar</h2>
    <a class="linha" href="#editar/perfil/1">Perfil e protocolo de emergência ›</a>
    <a class="linha" href="#tipos">Tipos de crise ›</a>
    <a class="linha" href="#emergencia">Contactos ›</a></section>` : ''}
  <button class="btn-sec" data-a="sair">Sair</button>
  <p class="dica">Os dados ficam no Supabase e é feita uma cópia diária para o Google Drive.</p>`;

ecras.tipos = () => `
  <div class="topo-form"><a href="#mais" class="voltar">‹ Mais</a></div>
  <h2>Tipos de crise</h2>
  <p class="aviso-suave">A ordem define a posição dos botões no registo. Um tipo já usado não se apaga — desativa-se.</p>
  <ul class="meds">${D.tipos.map(t => `<li><div><span class="ponto" style="background:${h(t.cor)}"></span>
    <b>${h(t.nome_curto)}</b> ${t.ativo ? '' : '<small>(inativo)</small>'}<small>${h(t.descricao_observavel)}</small></div>
    <a href="#editar/tipos_crise/${h(t.id)}">editar</a></li>`).join('')}</ul>
  <a class="btn-prim" href="#editar/tipos_crise/novo">+ Tipo de crise</a>`;

// --- formulários genéricos ---
const FORMS = {
  perfil: { titulo: 'Perfil e protocolo', volta: '#emergencia', campos: [
    ['nome', 'Nome'], ['data_nascimento', 'Data de nascimento', 'date'], ['num_utente', 'Nº de utente'], ['niss', 'NISS'],
    ['grupo_sanguineo', 'Grupo sanguíneo'], ['alergias', 'Alergias'], ['diagnostico', 'Diagnóstico'],
    ['data_diagnostico', 'Data do diagnóstico', 'date'], ['neurologista', 'Neurologista'], ['hospital_referencia', 'Hospital de referência'],
    ['peso_kg', 'Peso (kg)', 'number'], ['peso_atualizado', 'Peso medido em', 'date'],
    ['_', 'Protocolo — transcrever tal e qual da neurologista', 'titulo'],
    ['protocolo_crise', 'Durante a crise — o que fazer', 'textarea'],
    ['resgate_medicamento', 'Medicação de resgate — qual'], ['resgate_dose', 'Dose'],
    ['resgate_quando', 'Ao fim de quanto tempo'], ['resgate_onde', 'Onde está guardada', 'textarea'],
    ['quando_ligar_112', 'Quando ligar 112', 'textarea'], ['notas_gerais', 'Notas gerais', 'textarea'],
  ] },
  contactos: { titulo: 'Contacto', volta: '#emergencia', apagar: true, campos: [
    ['nome', 'Nome', 'text', true], ['funcao', 'Função (ex.: Mãe, Neurologista, Escola)'], ['instituicao', 'Instituição'],
    ['telefone', 'Telefone', 'tel'], ['email', 'Email', 'email'], ['morada', 'Morada'],
    ['prioridade', 'Prioridade (0 = emergência; 1 = pais; aparece primeiro)', 'int'], ['notas', 'Notas', 'textarea'],
  ] },
  tipos_crise: { titulo: 'Tipo de crise', volta: '#tipos', campos: [
    ['nome_curto', 'Nome (como aparece no botão)', 'text', true], ['descricao_observavel', 'O que se observa', 'textarea'],
    ['_', 'Intensidade — o que se observa em cada nível deste tipo', 'titulo'],
    ['desc_ligeira', 'Ligeira', 'textarea'], ['desc_media', 'Média', 'textarea'], ['desc_grave', 'Grave', 'textarea'],
    ['cor', 'Cor', 'color'], ['ordem', 'Ordem', 'int'], ['ativo', 'Ativo', 'bool'],
  ] },
  medicacao: { titulo: 'Medicação', volta: '#medicacao', campos: [
    ['nome_farmaco', 'Nome comercial', 'text', true], ['substancia_ativa', 'Substância ativa'],
    ['dose', 'Dose', 'number', true], ['unidade', 'Unidade (mg, ml, gotas…)', 'text', true],
    ['momentos', 'Momentos', 'momentos'], ['via', 'Via'], ['data_inicio', 'Início', 'date', true],
    ['prescrito_por', 'Prescrito por'], ['notas', 'Notas (ex.: com alimentos)', 'textarea'],
  ] },
};
const NOVOS = {
  contactos: () => ({ prioridade: 5 }),
  tipos_crise: () => ({ cor: '#5B8DEF', ordem: (D.tipos.length + 1), ativo: true }),
  medicacao: () => ({ unidade: 'mg', via: 'Oral', momentos: [], data_inicio: hoje(), ativo: true }),
};

ecras.editar = (tabela, id) => {
  const f = FORMS[tabela]; if (!f || !editor()) return '<p class="vazio">Indisponível.</p>';
  const novo = id === 'novo';
  const reg = tabela === 'perfil' ? D.perfil : novo ? NOVOS[tabela]() : (D[CHAVE[tabela]] || []).find(x => x.id === id);
  if (!reg) return '<p class="vazio">Não encontrado.</p>';
  const campo = ([n, label, tipo = 'text', obrig]) => {
    const v = reg[n]; const req = obrig ? 'required' : '';
    if (tipo === 'titulo') return `<h3 class="sub">${h(label)}</h3>`;
    if (tipo === 'textarea') return `<label>${h(label)}<textarea name="${n}" rows="3" ${req}>${h(v)}</textarea></label>`;
    if (tipo === 'bool') return `<label class="check"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}> ${h(label)}</label>`;
    if (tipo === 'momentos') return `<fieldset><legend>${h(label)}</legend>${MOMENTOS.map(mo => `<label class="check"><input type="checkbox" name="momentos" value="${mo}" ${(v || []).includes(mo) ? 'checked' : ''}> ${mo}</label>`).join('')}</fieldset>`;
    const t = { int: 'number', number: 'number' }[tipo] || tipo;
    const extra = tipo === 'number' ? 'step="any" inputmode="decimal"' : tipo === 'int' ? 'step="1" inputmode="numeric"' : '';
    return `<label>${h(label)}<input type="${t}" name="${n}" value="${h(v)}" ${extra} ${req}></label>`;
  };
  return `<form class="editar" id="f-editar" data-tabela="${tabela}" data-id="${h(novo ? '' : (reg.id ?? ''))}">
    <div class="topo-form"><a href="${f.volta}" class="voltar">‹ Voltar</a></div>
    <h2>${novo ? 'Novo — ' : ''}${h(f.titulo)}</h2>
    ${f.campos.map(campo).join('')}
    <button class="btn-prim" type="submit">Gravar</button>
    ${f.apagar && !novo ? `<button class="btn-apagar" type="button" data-a="apagar-generico" data-tabela="${tabela}" data-id="${h(reg.id)}">Apagar</button>` : ''}
  </form>`;
};

function lerForm(form, tabela) {
  const f = FORMS[tabela]; const fd = new FormData(form); const out = {};
  f.campos.forEach(([n, , tipo]) => {
    if (tipo === 'titulo') return;
    if (tipo === 'bool') out[n] = form.elements[n].checked;
    else if (tipo === 'momentos') out[n] = fd.getAll('momentos');
    else { const v = (fd.get(n) ?? '').toString().trim(); out[n] = v === '' ? null : (tipo === 'number' ? Number(v.replace(',', '.')) : tipo === 'int' ? parseInt(v, 10) : v); }
  });
  return out;
}

// ---------- impressão (Android: Imprimir › Guardar como PDF) ----------
function imprimir(html) {
  const p = document.getElementById('print');
  p.innerHTML = `<div class="folha">${html}<p class="rodape">Atualizado em ${h(dataCurta(hoje()))}. Confirmar sempre com a versão mais recente.</p></div>`;
  window.print();
}
const linhasMeds = l => `<table><thead><tr><th>Medicamento</th><th>Dose</th><th>Via</th><th>Notas</th></tr></thead><tbody>${l.map(m =>
  `<tr><td><b>${h(m.nome_farmaco)}</b>${m.substancia_ativa ? `<br><small>${h(m.substancia_ativa)}</small>` : ''}</td><td>${h(Number(m.dose).toLocaleString('pt-PT'))} ${h(m.unidade)}</td><td>${h(m.via)}</td><td>${h(m.notas)}</td></tr>`).join('')}</tbody></table>`;
const contactosPais = () => D.contactos.filter(c => (c.prioridade ?? 9) <= 1);

const IMPRESSOES = {
  plano() {
    const p = D.perfil;
    return `<h1>Plano de medicação — ${h(p.nome || '')}</h1>
      ${MOMENTOS.map(mo => { const l = medsAtivas().filter(m => (m.momentos || []).includes(mo)); return l.length ? `<h2>${mo}</h2>${linhasMeds(l)}` : ''; }).join('')}
      <h2>Contactos</h2><p>${contactosPais().map(c => `${h(c.nome)}${c.funcao ? ' (' + h(c.funcao) + ')' : ''}: <b>${h(c.telefone || '')}</b>`).join(' · ')}</p>`;
  },
  escola() {
    const p = D.perfil; const l = medsAtivas().filter(m => (m.momentos || []).includes('Meio-dia'));
    return `<h1>Medicação do meio-dia — ${h(p.nome || '')}</h1>
      ${l.length ? linhasMeds(l) : '<p>Sem medicação ao meio-dia.</p>'}
      <h2>Se a toma falhar, for recusada ou vomitada</h2><p>Contactar os pais:</p>
      <p>${contactosPais().filter(c => c.telefone !== '112').map(c => `${h(c.nome)}${c.funcao ? ' (' + h(c.funcao) + ')' : ''}: <b>${h(c.telefone || '')}</b>`).join('<br>') || '—'}</p>
      <h2>Em caso de crise</h2><p>Seguir a ficha de emergência.</p>`;
  },
  emergencia() {
    const p = D.perfil; const t = v => v ? h(v).replace(/\n/g, '<br>') : '<i>(por preencher)</i>';
    return `<h1 class="emerg">EMERGÊNCIA — ${h(p.nome || '')}</h1>
      <p>${[idade(p.data_nascimento), p.peso_kg ? p.peso_kg + ' kg' : '', p.grupo_sanguineo ? 'Grupo ' + p.grupo_sanguineo : '', p.alergias ? 'Alergias: ' + p.alergias : ''].filter(Boolean).map(h).join(' · ')}</p>
      <p><b>Diagnóstico:</b> ${h(p.diagnostico || '')} · <b>Nº utente:</b> ${h(p.num_utente || '')}</p>
      <h2>Durante a crise</h2><p>${t(p.protocolo_crise)}</p>
      <h2>Medicação de resgate</h2><p><b>${h(p.resgate_medicamento || '')}</b> ${h(p.resgate_dose || '')}<br>${t(p.resgate_quando)}<br><b>Onde está:</b> ${t(p.resgate_onde)}</p>
      <h2>Quando ligar 112</h2><p>${t(p.quando_ligar_112)}</p>
      <h2>Contactos</h2><table><tbody>${D.contactos.map(c => `<tr><td><b>${h(c.nome)}</b></td><td>${h(c.funcao || '')}</td><td><b>${h(c.telefone || '')}</b></td></tr>`).join('')}</tbody></table>
      <h2>Medicação habitual</h2>${MOMENTOS.map(mo => { const l = medsAtivas().filter(m => (m.momentos || []).includes(mo)); return l.length ? `<p><b>${mo}:</b> ${l.map(m => `${h(m.nome_farmaco)} ${h(Number(m.dose).toLocaleString('pt-PT'))} ${h(m.unidade)}`).join('; ')}</p>` : ''; }).join('')}`;
  },
};

// ---------- router ----------------------------------------------------
function render() {
  const nav = document.getElementById('nav');
  barra();
  if (!C.SUPABASE_URL || !C.SUPABASE_KEY) { nav.hidden = true; $main.innerHTML = ecras.semConfig(); return; }
  if (!api.session) { nav.hidden = true; $main.innerHTML = ecras.login(); return; }
  if (!D.membro) {
    nav.hidden = true;
    $main.innerHTML = estado.ultimaSync ? ecras.semAcesso() : '<p class="vazio">A carregar…</p>';
    return;
  }
  nav.hidden = false;
  const [rota, ...args] = (location.hash.slice(1) || 'inicio').split('/');
  if (rota !== 'registo') reg = null;
  const fn = ecras[rota] || ecras.inicio;
  $main.innerHTML = fn(...args);
  document.body.classList.toggle('modo-registo', rota === 'registo');
  const tab = { crise: 'crises', 'alterar-med': 'medicacao', tipos: 'mais', editar: args[0] === 'medicacao' ? 'medicacao' : args[0] === 'tipos_crise' ? 'mais' : 'emergencia' }[rota] || rota;
  nav.querySelectorAll('a').forEach(a => a.classList.toggle('ativo', a.dataset.tab === tab));
}

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
window.addEventListener('online', sincronizar);
window.addEventListener('offline', barra);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(); });

// ---------- ações -----------------------------------------------------
const acoes = {
  'reg-tipo'(el) { reg.tipo_id = el.dataset.id; reg.passo = 2; render(); },
  'reg-int'(el) { reg.intensidade = el.dataset.v; reg.passo = 3; render(); },
  'reg-voltar'() { reg.passo = Math.max(1, reg.passo - 1); render(); },
  'reg-dur'(el) {
    const id = uuid();
    gravar({ t: 'upsert', table: 'crises', row: { id, data_hora: reg.data_hora, tipo_id: reg.tipo_id, intensidade: reg.intensidade, duracao: el.dataset.v } });
    const longa = el.dataset.v === '>5 min';
    reg = null; location.hash = '#inicio';
    toast('Crise registada', { href: `#crise/${id}`, txt: 'Completar' }, 7000);
    if (longa) protocolo5min();
  },
  'cancelar-registo'() { reg = null; },
  'editar-hora'() {
    modal(`<h2>Hora da crise</h2><form id="f-hora"><input type="datetime-local" name="dh" value="${h(toLocalInput(reg.data_hora))}" required>
      <button class="btn-prim" type="submit">OK</button></form><button class="btn-sec" data-a="fechar-modal">Cancelar</button>`);
  },
  'fechar-modal': fecharModal,
  'info-barra'(el) { const p = document.getElementById('grafico-info'); if (p) p.textContent = el.dataset.info; },
  'mais-dias'() { crisesDias += 14; render(); },
  'apagar-crise'(el) {
    if (el.dataset.confirmar) { gravar({ t: 'delete', table: 'crises', id: el.dataset.id }); location.hash = '#crises'; toast('Crise apagada'); return; }
    el.dataset.confirmar = '1'; el.textContent = 'Tocar outra vez para confirmar';
  },
  'apagar-generico'(el) {
    if (el.dataset.confirmar) { gravar({ t: 'delete', table: el.dataset.tabela, id: el.dataset.id }); location.hash = FORMS[el.dataset.tabela].volta; return; }
    el.dataset.confirmar = '1'; el.textContent = 'Tocar outra vez para confirmar';
  },
  'suspender-med'(el) {
    if (el.dataset.confirmar) {
      gravar({ t: 'update', table: 'medicacao', id: el.dataset.id, patch: { ativo: false, data_fim: hoje() } });
      toast('Medicação suspensa (fica no histórico)'); render(); return;
    }
    el.dataset.confirmar = '1'; el.textContent = 'Confirmar suspensão';
  },
  'historico-med'() { verHistorico = !verHistorico; render(); },
  'imprimir-plano'() { imprimir(IMPRESSOES.plano()); },
  'imprimir-escola'() { imprimir(IMPRESSOES.escola()); },
  'imprimir-emergencia'() { imprimir(IMPRESSOES.emergencia()); },
  'sincronizar'() { sincronizar().then(() => toast(estado.erro ? 'Erro: ' + estado.erro : 'Sincronizado')); },
  'sair'(el) {
    if (fila.items.length && !el.dataset.confirmar) {
      el.dataset.confirmar = '1'; el.textContent = `Há ${fila.items.length} registo(s) por enviar — tocar outra vez para sair na mesma`; return;
    }
    api.logout(); D = Object.assign({}, VAZIO); LS.del('dados'); LS.del('ultimaSync'); estado.ultimaSync = null; render(); },
};

document.addEventListener('click', e => {
  const chip = e.target.closest('.chip');
  if (chip && !chip.disabled) {
    const grupo = chip.parentElement;
    if (grupo.dataset.multi === '1') chip.classList.toggle('sel');
    else { const ja = chip.classList.contains('sel'); grupo.querySelectorAll('.chip').forEach(c => c.classList.remove('sel')); if (!ja || grupo.dataset.nome !== 'estado_id' && grupo.dataset.nome !== 'recuperacao') chip.classList.add('sel'); }
    return;
  }
  const el = e.target.closest('[data-a]');
  if (el && acoes[el.dataset.a]) { if (el.tagName === 'BUTTON' || el.tagName === 'g') e.preventDefault(); acoes[el.dataset.a](el); }
});

document.addEventListener('submit', async e => {
  const f = e.target; e.preventDefault();
  if (f.id === 'f-login') {
    const erro = document.getElementById('login-erro'); erro.textContent = '';
    const btn = f.querySelector('button'); btn.disabled = true;
    try { await api.login(f.email.value.trim(), f.password.value); estado.ultimaSync = null; render(); await sincronizar(); }
    catch (err) {
      const m = String(err.message || '');
      erro.textContent = !(err instanceof AuthError) ? 'Sem ligação. Tentar outra vez.'
        : /invalid login credentials/i.test(m) ? 'Email ou palavra-passe errados.'
        : /not confirmed/i.test(m) ? 'Conta ainda não confirmada (Supabase › Authentication › Users).'
        : /logins are disabled|provider.*disabled/i.test(m) ? 'O login por email está desligado no Supabase (Sign In / Providers › Email).'
        : /invalid api key/i.test(m) ? 'Chave do Supabase errada no config.js.'
        : `Erro do Supabase: ${m}`;
    }
    btn.disabled = false; return;
  }
  if (f.id === 'f-hora') { reg.data_hora = new Date(f.dh.value).toISOString(); reg.horaEditada = true; fecharModal(); render(); return; }
  if (f.id === 'f-crise') {
    const sel = nome => [...f.querySelectorAll(`.chips[data-nome="${nome}"] .chip.sel`)].map(c => c.dataset.v);
    const um = nome => sel(nome)[0] || null;
    const val = n => (f.elements[n].value || '').trim() || null;
    if (!um('tipo_id') || !um('intensidade') || !um('duracao')) { toast('Tipo, intensidade e duração são obrigatórios'); return; }
    gravar({ t: 'update', table: 'crises', id: f.dataset.id, patch: {
      data_hora: new Date(f.data_hora.value).toISOString(), tipo_id: um('tipo_id'), intensidade: um('intensidade'), duracao: um('duracao'),
      estado_id: um('estado_id'), contexto: sel('contexto'), recuperacao: um('recuperacao'),
      med_resgate: f.med_resgate.checked, qual_resgate: val('qual_resgate'), local: val('local'), ferimentos: val('ferimentos'),
      video_url: val('video_url'), notas: val('notas'),
    } });
    toast('Gravado'); location.hash = '#crises'; return;
  }
  if (f.id === 'f-alterar-med') {
    const momentos = new FormData(f).getAll('momentos');
    if (!momentos.length) { toast('Escolher pelo menos um momento'); return; }
    if (!navigator.onLine) { toast('Alterar dose precisa de rede'); return; }
    try {
      await api.rpc('alterar_medicacao', { p_id: f.dataset.id, p_dose: Number(String(f.dose.value).replace(',', '.')), p_unidade: f.unidade.value || null,
        p_momentos: momentos, p_data_inicio: f.data_inicio.value, p_motivo: f.motivo.value, p_prescrito_por: f.prescrito_por.value || null, p_notas: null });
      await carregar(); toast('Dose alterada'); location.hash = '#medicacao';
    } catch (err) { toast('Erro: ' + err.message, null, 8000); }
    return;
  }
  if (f.id === 'f-editar') {
    const tabela = f.dataset.tabela; const dados = lerForm(f, tabela);
    if (tabela === 'medicacao' && !dados.momentos.length) { toast('Escolher pelo menos um momento'); return; }
    if (tabela === 'perfil') gravar({ t: 'upsert', table: 'perfil', row: Object.assign({ id: 1, atualizado_em: new Date().toISOString() }, dados) });
    else if (f.dataset.id) gravar({ t: 'update', table: tabela, id: f.dataset.id, patch: dados });
    else gravar({ t: 'upsert', table: tabela, row: Object.assign({ id: uuid() }, NOVOS[tabela](), dados) });
    toast('Gravado'); location.hash = FORMS[tabela].volta;
  }
});

// ---------- arranque --------------------------------------------------
render();
if (api.session) sincronizar();
