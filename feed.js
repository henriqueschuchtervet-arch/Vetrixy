/* ==========================================================================
   VETRIXY — COMUNIDADE (FEED PROFISSIONAL) — feed.js
   Página isolada: não toca no formulário público, no WhatsApp, nos leads nem
   no Nexus. Usa o MESMO projeto Supabase/sessão (somente tabelas feed_* e
   buckets feed-*). Todo conteúdo de usuário é inserido como TEXTO (nunca HTML).
   ========================================================================== */
(() => {
  'use strict';
  const SB_URL = 'https://tyatloypqlhfbslnrvfg.supabase.co', SB_KEY = 'sb_publishable_-FsUsTM6bRmSS0GOWffLsA_AymjZGNM';
  if (!window.supabase || !window.supabase.createClient) { document.getElementById('app').textContent = 'Não foi possível carregar a Comunidade.'; return; }
  const sb = window.supabase.createClient(SB_URL, SB_KEY);
  const PAGE = 10;
  const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
  const MOTIVOS = [['spam', 'Spam ou propaganda'], ['desinformacao', 'Desinformação clínica'], ['dados_pessoais', 'Expõe dados pessoais (tutor/clínica)'], ['conteudo_improprio', 'Conteúdo impróprio ou ofensivo'], ['outro', 'Outro motivo']];
  const POST_SEL = 'id,tipo,titulo,corpo,imagens,especie,status,created_at,curtidas_count,comentarios_count,autor_id,autor:feed_perfis!feed_posts_autor_id_fkey(user_id,nome,crmv_numero,crmv_uf,especialidade,avatar_path,selo:feed_selos!feed_selos_user_id_fkey(selo))';
  const PERFIL_SEL = 'user_id,nome,crmv_numero,crmv_uf,especialidade,cidade,bio,avatar_path,status_verificacao,created_at,selo:feed_selos!feed_selos_user_id_fkey(selo)';
  const S = { user: null, perfil: null, mod: false };
  let routeSeq = 0;

  // ---------------------------------------------------------------- utilidades
  const $ = (s, r = document) => r.querySelector(s);
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
    return el;
  }
  const firstName = n => { const t = String(n || '').trim().split(/\s+/).filter(Boolean); return (/^dra?\.?$/i.test(t[0] || '') && t[1]) ? t[0] + ' ' + t[1] : (t[0] || ''); };
  const one = v => (Array.isArray(v) ? v[0] : v) || null;
  const isTeam = p => { const s = one(p && p.selo); return !!(s && s.selo === 'equipe_vetrixy'); };
  const verified = () => !!(S.perfil && S.perfil.status_verificacao === 'verificado');
  const initials = n => { const t = String(n || '?').trim().split(/\s+/).filter(Boolean); return ((t[0] || '?')[0] + (t.length > 1 ? t[t.length - 1][0] : '')).toUpperCase(); };
  const pubUrl = path => sb.storage.from('feed-publico').getPublicUrl(path).data.publicUrl;
  function rel(iso) {
    const d = new Date(iso); if (isNaN(d)) return ''; const s = (Date.now() - d) / 1000;
    if (s < 60) return 'agora'; if (s < 3600) return `há ${Math.floor(s / 60)} min`; if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
    if (s < 604800) return `há ${Math.floor(s / 86400)} d`; return d.toLocaleDateString('pt-BR');
  }
  function errMsg(e) {
    const m = (e && (e.message || e.error_description)) || ''; const c = e && e.code;
    if (c === '42501' || /row-level security|permission denied/i.test(m)) return 'A publicação exige sessão ativa e CRMV verificado. Saia e entre novamente; se seu perfil já aparece verificado, avise a equipe Vetrixy.';
    if (c === 'PGRST201') return 'A comunidade encontrou uma relação ambígua no perfil. Atualize a página; se continuar, avise a equipe Vetrixy.';
    if (c === '23505') return 'Este registro já existe.';
    if (c === 'P0001') return m;
    if (/Invalid login/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/not confirmed/i.test(m)) return 'Confirme seu e-mail antes de entrar (veja sua caixa de entrada).';
    if (/already registered/i.test(m)) return 'Este e-mail já tem cadastro. Use “Entrar”.';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Sem conexão. Tente novamente.';
    return m || 'Algo deu errado. Tente novamente.';
  }
  function toast(msg, type) {
    const t = h('div', { class: 'fd-toast ' + (type || '') }, msg); $('#fd-toasts').append(t); setTimeout(() => t.remove(), 4200);
  }
  function openModal(title, content, opts = {}) {
    const prev = document.activeElement; const root = $('#fd-modal-root');
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); if (opts.onClose) opts.onClose(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    const bg = h('div', { class: 'fd-modal-bg', onclick: e => { if (e.target === bg) close(); } },
      h('div', { class: 'fd-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), content));
    root.append(bg); document.addEventListener('keydown', onKey);
    const f = bg.querySelector('input,select,textarea,button'); if (f) f.focus();
    return { close };
  }
  function confirmDialog(msg, okLabel = 'Confirmar') {
    return new Promise(res => {
      let m; const done = v => { res(v); m.close(); };
      m = openModal('Confirmar', h('div', { class: 'fd-form' }, h('p', { class: 'fd-sub' }, msg),
        h('div', { class: 'fd-row' }, h('button', { class: 'fd-btn danger grow', type: 'button', onclick: () => done(true) }, okLabel), h('button', { class: 'fd-btn grow', type: 'button', onclick: () => done(false) }, 'Cancelar'))), { onClose: () => res(false) });
    });
  }
  async function compress(file, max = 1600) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Formato não suportado. Use JPG, PNG ou WebP.');
    const bmp = await createImageBitmap(file); const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * sc)), hh = Math.max(1, Math.round(bmp.height * sc));
    const c = document.createElement('canvas'); c.width = w; c.height = hh; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, hh); x.drawImage(bmp, 0, 0, w, hh);   // re-codificação remove EXIF/GPS
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
    if (!blob) throw new Error('Não foi possível processar a imagem.');
    if (blob.size > 5 * 1024 * 1024) throw new Error('Imagem muito grande (máx. 5 MB).');
    return blob;
  }

  // ---------------------------------------------------------------- identidade
  async function refreshIdentity() {
    S.perfil = null; S.mod = false;
    if (S.user) {
      try {
        const [p, m] = await Promise.all([
          sb.from('feed_perfis').select(PERFIL_SEL).eq('user_id', S.user.id).maybeSingle(),
          sb.from('feed_moderadores').select('user_id').eq('user_id', S.user.id).maybeSingle()]);
        S.perfil = p.data || null; S.mod = !!m.data;
      } catch (e) { console.warn('[feed] identidade', e); }
    }
  }
  function requireVerified() {
    if (!S.user) { openAuth('login'); return false; }
    if (!S.perfil) { toast('Complete seu perfil profissional para participar.'); location.hash = '#/meu-perfil'; return false; }
    if (!verified()) { toast('Disponível após a verificação do seu CRMV pela equipe.'); return false; }
    return true;
  }

  // ---------------------------------------------------------------- topo
  function navLink(href, label) { return h('a', { href, 'aria-current': (location.hash || '#/') === href ? 'page' : null }, label); }
  function avatar(perfil, big) {
    const a = h('div', { class: 'fd-av' + (big ? ' lg' : ''), 'aria-hidden': 'true' });
    if (perfil && perfil.avatar_path) a.append(h('img', { src: pubUrl(perfil.avatar_path) + '?v=' + encodeURIComponent(perfil.updated_at || ''), alt: '', loading: 'lazy', decoding: 'async' }));
    else a.textContent = initials(perfil && perfil.nome);
    return a;
  }
  function renderTop() {
    const menu = h('div', { class: 'fd-menu', hidden: true, role: 'menu' },
      h('a', { href: '#/', role: 'menuitem' }, 'Feed'),
      S.user ? h('a', { href: '#/meu-perfil', role: 'menuitem' }, 'Meu perfil') : null,
      S.mod ? h('a', { href: '#/moderacao', role: 'menuitem' }, 'Moderação') : null,
      h('a', { href: 'dashboard.html', role: 'menuitem' }, 'Nexus (painel clínico)'),
      h('a', { href: 'index.html', role: 'menuitem' }, 'Site Vetrixy'),
      h('button', { type: 'button', role: 'menuitem', onclick: async () => { await sb.auth.signOut(); S.user = null; await refreshIdentity(); location.hash = '#/'; route(); } }, 'Sair'));
    const trigger = h('button', { class: 'fd-btn sm', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: e => { e.stopPropagation(); const o = menu.hidden; menu.hidden = !o; trigger.setAttribute('aria-expanded', String(o)); } },
      S.perfil ? firstName(S.perfil.nome) : 'Conta', ' ▾');
    document.addEventListener('click', () => { menu.hidden = true; trigger.setAttribute('aria-expanded', 'false'); }, { once: true });
    $('#top').replaceChildren(
      h('a', { class: 'fd-brand', href: '#/' }, h('img', { src: 'assets/vetrixy-logo.png', alt: '', width: 30, height: 30 }), h('div', null, h('b', null, 'VETRIXY'), h('small', null, 'COMUNIDADE'))),
      h('nav', { class: 'fd-nav', 'aria-label': 'Principal' }, navLink('#/', 'Feed'), S.user ? navLink('#/meu-perfil', 'Meu perfil') : null, S.mod ? navLink('#/moderacao', 'Moderação') : null),
      h('div', { class: 'fd-sp' }),
      S.user ? h('div', { class: 'fd-user' }, trigger, menu) : h('button', { class: 'fd-btn pri sm', type: 'button', onclick: () => openAuth('login') }, 'Entrar'));
  }

  // ---------------------------------------------------------------- autenticação (mesmo Supabase Auth do site)
  function openAuth(mode0 = 'login') {
    let mode = mode0, m; const err = h('div', { class: 'fd-err', hidden: true, role: 'alert' });
    const nome = h('input', { class: 'fd-in', type: 'text', autocomplete: 'name', maxlength: '80' });
    const email = h('input', { class: 'fd-in', type: 'email', autocomplete: 'email', required: true });
    const senha = h('input', { class: 'fd-in', type: 'password', autocomplete: 'current-password', minlength: '6', required: true });
    const nomeF = h('div', { class: 'fd-field' }, h('label', null, 'Nome completo'), nome);
    const senhaF = h('div', { class: 'fd-field' }, h('label', null, 'Senha'), senha);
    const sub = h('button', { class: 'fd-btn pri', type: 'submit' });
    const swap = h('button', { class: 'fd-btn sm', type: 'button' });
    const forgot = h('button', { class: 'fd-btn sm', type: 'button', onclick: () => { mode = 'forgot'; paint(); } }, 'Esqueci minha senha');
    const note = h('p', { class: 'fd-sub' });
    function paint() {
      err.hidden = true; nomeF.hidden = mode !== 'signup'; senhaF.hidden = mode === 'forgot'; senha.required = mode !== 'forgot';
      senha.autocomplete = mode === 'signup' ? 'new-password' : 'current-password'; forgot.hidden = mode !== 'login';
      sub.textContent = mode === 'login' ? 'Entrar' : mode === 'signup' ? 'Criar conta' : 'Enviar link de redefinição';
      swap.textContent = mode === 'login' ? 'Criar conta' : 'Já tenho conta';
      note.textContent = mode === 'signup' ? 'Depois de entrar, informe seu CRMV. A equipe verifica o registro antes de liberar publicações e casos clínicos.' : '';
      swap.hidden = mode === 'forgot';
    }
    swap.onclick = () => { mode = mode === 'login' ? 'signup' : 'login'; paint(); };
    const form = h('form', { class: 'fd-form', novalidate: true,
      onsubmit: async e => {
        e.preventDefault(); err.hidden = true; sub.disabled = true;
        try {
          const em = email.value.trim(); if (!/^\S+@\S+\.\S+$/.test(em)) throw new Error('Informe um e-mail válido.');
          if (mode === 'forgot') { const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + '/?recovery=1' }); if (error) throw error; m.close(); toast('Se o e-mail existir, enviamos o link de redefinição.', 'ok'); return; }
          if (senha.value.length < 6) throw new Error('A senha precisa ter ao menos 6 caracteres.');
          if (mode === 'signup') {
            if (nome.value.trim().length < 2) throw new Error('Informe seu nome completo.');
            const { data, error } = await sb.auth.signUp({ email: em, password: senha.value, options: { data: { nome: nome.value.trim() } } });
            if (error) throw error;
            if (!data.session) { m.close(); toast('Conta criada! Confirme seu e-mail para continuar.', 'ok'); return; }
            S.user = data.session.user;
          } else {
            const { data, error } = await sb.auth.signInWithPassword({ email: em, password: senha.value }); if (error) throw error;
            S.user = data.user || (data.session && data.session.user);
          }
          m.close(); await refreshIdentity(); route();
          if (!S.perfil) { toast('Agora complete seu perfil profissional.'); location.hash = '#/meu-perfil'; }
        } catch (ex) { err.textContent = errMsg(ex); err.hidden = false; } finally { sub.disabled = false; }
      } },
      h('div', { class: 'fd-field' }, h('label', null, 'E-mail'), email), nomeF, senhaF, err, note,
      h('div', { class: 'fd-row' }, sub, swap, forgot));
    m = openModal('Comunidade Vetrixy', form); paint();
  }

  // ---------------------------------------------------------------- cartões de publicação
  function whoBlock(p, link = true) {
    if (!p) return h('div', { class: 'fd-who' }, h('div', { class: 'fd-name' }, 'Profissional'));
    const nm = link ? h('a', { href: '#/perfil/' + p.user_id }, p.nome) : h('span', null, p.nome);
    return h('div', { class: 'fd-who' },
      h('div', { class: 'fd-name' }, nm, isTeam(p) ? h('span', { class: 'fd-badge team', title: 'Médico-veterinário da equipe Vetrixy' }, '✦ EQUIPE VETRIXY') : null),
      h('div', { class: 'fd-meta' }, `CRMV-${p.crmv_uf} ${p.crmv_numero}`, p.especialidade ? ' · ' + p.especialidade : ''));
  }
  async function decorate(posts, liked) {
    const casos = [];
    posts.forEach(p => { if (p.tipo === 'geral') p._urls = (p.imagens || []).map(pubUrl); else (p.imagens || []).forEach(x => casos.push(x)); });
    if (casos.length) {
      try { const { data } = await sb.storage.from('feed-casos').createSignedUrls(casos, 3600); const map = {}; (data || []).forEach(r => { if (r.signedUrl) map[r.path] = r.signedUrl; });
        posts.forEach(p => { if (p.tipo === 'caso_clinico') p._urls = (p.imagens || []).map(x => map[x]).filter(Boolean); }); } catch (e) { console.warn('[feed] urls', e); }
    }
    if (verified() && posts.length) {
      try { const { data } = await sb.from('feed_curtidas').select('post_id').in('post_id', posts.map(p => p.id)); (data || []).forEach(r => liked.add(r.post_id)); } catch (e) { /* curtidas são opcionais */ }
    }
  }
  function postCard(p, ctx) {
    const card = h('article', { class: 'fd-card fd-post', 'aria-label': 'Publicação de ' + (p.autor ? p.autor.nome : 'profissional') });
    const own = S.user && p.autor_id === S.user.id;
    const body = h('div', { class: 'fd-body' }, p.corpo);
    const imgs = (p._urls || []).length ? h('div', { class: 'fd-imgs n' + Math.min(p._urls.length, 2) }, p._urls.map(u => h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Abrir imagem' }, h('img', { src: u, alt: 'Imagem da publicação', loading: 'lazy', decoding: 'async' })))) : null;
    const likeBtn = h('button', { class: 'fd-act', type: 'button', 'aria-pressed': String(ctx.liked.has(p.id)), 'aria-label': 'Curtir' });
    const cBtn = h('button', { class: 'fd-act', type: 'button', 'aria-expanded': 'false' });
    const paintLike = () => { likeBtn.replaceChildren(ctx.liked.has(p.id) ? '♥' : '♡', ' ', String(p.curtidas_count || 0)); likeBtn.setAttribute('aria-pressed', String(ctx.liked.has(p.id))); };
    const paintC = () => { cBtn.replaceChildren('💬 ', String(p.comentarios_count || 0)); };
    paintLike(); paintC();
    likeBtn.onclick = async () => {
      if (!requireVerified()) return; const was = ctx.liked.has(p.id);
      if (was) { ctx.liked.delete(p.id); p.curtidas_count = Math.max(0, p.curtidas_count - 1); } else { ctx.liked.add(p.id); p.curtidas_count++; } paintLike();
      try { const r = was ? await sb.from('feed_curtidas').delete().eq('post_id', p.id).eq('user_id', S.user.id) : await sb.from('feed_curtidas').insert({ post_id: p.id, user_id: S.user.id }); if (r.error) throw r.error; }
      catch (e) { if (was) { ctx.liked.add(p.id); p.curtidas_count++; } else { ctx.liked.delete(p.id); p.curtidas_count = Math.max(0, p.curtidas_count - 1); } paintLike(); toast(errMsg(e), 'err'); }
    };
    const cBox = h('div', { class: 'fd-cmts', hidden: true });
    cBtn.onclick = () => { const open = cBox.hidden; cBox.hidden = !open; cBtn.setAttribute('aria-expanded', String(open)); if (open) loadComments(p, cBox, n => { p.comentarios_count = n; paintC(); }); };
    const acts = h('div', { class: 'fd-acts' }, likeBtn, cBtn,
      S.user && !own ? h('button', { class: 'fd-act end', type: 'button', onclick: () => openReport({ post_id: p.id }) }, '⚑ Denunciar') : null,
      own || S.mod ? h('button', { class: 'fd-act' + (own ? ' end' : ''), type: 'button', onclick: async () => {
        if (!(await confirmDialog(own ? 'Excluir esta publicação definitivamente?' : 'Excluir esta publicação como moderador?', 'Excluir'))) return;
        const { error } = await sb.from('feed_posts').delete().eq('id', p.id); if (error) return toast(errMsg(error), 'err');
        const bucket = p.tipo === 'caso_clinico' ? 'feed-casos' : 'feed-publico'; if ((p.imagens || []).length) sb.storage.from(bucket).remove(p.imagens).catch(() => {});
        card.remove(); toast('Publicação excluída.', 'ok'); } }, '🗑 Excluir') : null);
    card.append(
      h('div', { class: 'fd-ph' }, avatar(p.autor), whoBlock(p.autor), h('div', { class: 'fd-meta' }, p.tipo === 'caso_clinico' ? h('span', { class: 'fd-badge caso' }, 'CASO CLÍNICO') : null, ' ', rel(p.created_at))),
      p.titulo ? h('div', { class: 'fd-title' }, p.titulo) : null,
      p.especie && p.tipo === 'caso_clinico' ? h('div', { class: 'fd-meta' }, 'Espécie: ' + p.especie) : null,
      body, imgs, acts, cBox);
    return card;
  }
  async function loadComments(p, box, onCount) {
    box.replaceChildren(h('div', { class: 'fd-meta' }, 'Carregando comentários…'));
    try {
      const { data, error } = await sb.from('feed_comentarios').select('id,corpo,created_at,autor_id,autor:feed_perfis!feed_comentarios_autor_id_fkey(user_id,nome,crmv_numero,crmv_uf,avatar_path,selo:feed_selos!feed_selos_user_id_fkey(selo))').eq('post_id', p.id).eq('status', 'publicado').order('created_at', { ascending: true }).limit(100);
      if (error) throw error; const rows = data || []; box.replaceChildren();
      const list = h('div', { class: 'fd-cmts' }); box.append(list);
      const add = c => {
        const mine = S.user && c.autor_id === S.user.id;
        const row = h('div', { class: 'fd-cmt' }, avatar(c.autor), h('div', { class: 'fd-cb' },
          h('div', { class: 'fd-ph' }, whoBlock(c.autor), h('span', { class: 'fd-meta' }, rel(c.created_at))),
          h('div', { class: 'fd-body' }, c.corpo),
          h('div', { class: 'fd-row' },
            S.user && !mine ? h('button', { class: 'fd-act', type: 'button', onclick: () => openReport({ comentario_id: c.id }) }, '⚑ Denunciar') : null,
            mine || S.mod ? h('button', { class: 'fd-act', type: 'button', onclick: async () => { if (!(await confirmDialog('Excluir este comentário?', 'Excluir'))) return; const r = await sb.from('feed_comentarios').delete().eq('id', c.id); if (r.error) return toast(errMsg(r.error), 'err'); row.remove(); n--; onCount(n); } }, '🗑 Excluir') : null)));
        list.append(row);
      };
      let n = rows.length; rows.forEach(add);
      if (!rows.length) list.append(h('div', { class: 'fd-meta' }, 'Seja o primeiro a comentar.'));
      if (verified()) {
        const ta = h('textarea', { class: 'fd-ta', style: 'min-height:70px', maxlength: '2000', placeholder: 'Escreva um comentário profissional…', 'aria-label': 'Comentário' });
        const send = h('button', { class: 'fd-btn pri sm', type: 'submit' }, 'Comentar'); const er = h('div', { class: 'fd-err', hidden: true, role: 'alert' });
        box.append(h('form', { class: 'fd-form', onsubmit: async e => {
          e.preventDefault(); const t = ta.value.trim(); if (!t) return; send.disabled = true; er.hidden = true;
          try { const { data: c, error: e2 } = await sb.from('feed_comentarios').insert({ post_id: p.id, autor_id: S.user.id, corpo: t }).select('id,corpo,created_at,autor_id,autor:feed_perfis!feed_comentarios_autor_id_fkey(user_id,nome,crmv_numero,crmv_uf,avatar_path,selo:feed_selos!feed_selos_user_id_fkey(selo))').single();
            if (e2) throw e2; if (!rows.length && list.firstChild && !list.firstChild.classList.contains('fd-cmt')) list.replaceChildren(); add(c); n++; onCount(n); ta.value = ''; }
          catch (ex) { er.textContent = errMsg(ex); er.hidden = false; } finally { send.disabled = false; } } }, ta, er, h('div', { class: 'fd-row' }, send)));
      } else if (!S.user) box.append(h('div', { class: 'fd-meta' }, h('a', { href: '#', onclick: e => { e.preventDefault(); openAuth('login'); } }, 'Entre'), ' como profissional verificado para comentar.'));
    } catch (e) { box.replaceChildren(h('div', { class: 'fd-err' }, errMsg(e))); }
  }
  function openReport(target) {
    if (!S.user) return openAuth('login'); if (!requireVerified()) return;
    let m; const motivo = h('select', { class: 'fd-sel', 'aria-label': 'Motivo' }, MOTIVOS.map(([v, l]) => h('option', { value: v }, l)));
    const det = h('textarea', { class: 'fd-ta', style: 'min-height:80px', maxlength: '500', placeholder: 'Detalhes (opcional)' }); const er = h('div', { class: 'fd-err', hidden: true, role: 'alert' });
    const go = h('button', { class: 'fd-btn pri', type: 'submit' }, 'Enviar denúncia');
    m = openModal('Denunciar conteúdo', h('form', { class: 'fd-form', onsubmit: async e => {
      e.preventDefault(); go.disabled = true; er.hidden = true;
      const { error } = await sb.from('feed_denuncias').insert({ denunciante_id: S.user.id, motivo: motivo.value, detalhe: det.value.trim() || null, status: 'aberta', ...target });
      go.disabled = false; if (error) { er.textContent = error.code === '23505' ? 'Você já denunciou este conteúdo. Nossa equipe vai analisar.' : errMsg(error); er.hidden = false; return; }
      m.close(); toast('Denúncia enviada. Obrigado por cuidar da comunidade.', 'ok'); } }, motivo, det, er, h('div', { class: 'fd-row' }, go)));
  }

  // ---------------------------------------------------------------- lista paginada
  function createList(opts) {
    const st = { cursor: null, more: false, loading: false, seq: 0, tab: opts.tab || 'todos', liked: new Set() };
    const list = h('div', { class: 'fd-col' }); const more = h('button', { class: 'fd-btn', type: 'button', hidden: true }, 'Carregar mais');
    const el = h('div', { class: 'fd-col' }, list, more);
    async function load(reset) {
      if (st.loading && !reset) return; const my = ++st.seq; st.loading = true; more.hidden = true;
      if (reset) { st.cursor = null; list.replaceChildren(h('div', { class: 'fd-skel' }), h('div', { class: 'fd-skel' })); }
      try {
        let q = sb.from('feed_posts').select(POST_SEL).eq('status', 'publicado').order('created_at', { ascending: false }).limit(PAGE + 1);
        if (opts.autorId) q = q.eq('autor_id', opts.autorId);
        if (st.tab === 'geral') q = q.eq('tipo', 'geral'); if (st.tab === 'caso') q = q.eq('tipo', 'caso_clinico');
        if (st.cursor) q = q.lt('created_at', st.cursor);
        const { data, error } = await q; if (error) throw error; if (my !== st.seq) return;
        const rows = data || []; st.more = rows.length > PAGE; const page = rows.slice(0, PAGE);
        await decorate(page, st.liked); if (my !== st.seq) return;
        if (reset) list.replaceChildren(); page.forEach(p => list.append(postCard(p, st)));
        if (page.length) st.cursor = page[page.length - 1].created_at;
        if (!list.children.length) list.append(h('div', { class: 'fd-card fd-empty' }, st.tab === 'caso' && !verified() ? 'Casos clínicos são visíveis apenas para veterinários verificados.' : 'Nenhuma publicação por aqui ainda.'));
        more.hidden = !st.more;
      } catch (e) { if (my !== st.seq) return; list.replaceChildren(h('div', { class: 'fd-card fd-empty' }, h('p', null, errMsg(e)), h('button', { class: 'fd-btn sm', type: 'button', onclick: () => load(true) }, 'Tentar novamente'))); }
      finally { if (my === st.seq) st.loading = false; }
    }
    more.onclick = () => load(false);
    return { el, load, setTab: t => { st.tab = t; return load(true); },
      async prepend(p) { await decorate([p], st.liked); if (list.querySelector('.fd-empty,.fd-skel')) list.replaceChildren(); list.prepend(postCard(p, st)); } };
  }

  // ---------------------------------------------------------------- composer (somente verificados)
  function composer(onPublished) {
    const wrap = h('div', { class: 'fd-card' }); let open = false;
    function bar() {
      wrap.replaceChildren(h('button', { class: 'fd-compose-bar', type: 'button', onclick: () => { open = true; form(); } }, avatar(S.perfil), h('span', null, 'Compartilhe algo com a comunidade, ' + firstName(S.perfil.nome) + '…')));
    }
    function form() {
      let tipo = 'geral'; const files = [];
      const titulo = h('input', { class: 'fd-in', type: 'text', maxlength: '140', placeholder: 'Título (obrigatório para caso clínico)', 'aria-label': 'Título' });
      const corpo = h('textarea', { class: 'fd-ta', maxlength: '5000', placeholder: 'Escreva sua publicação…', 'aria-label': 'Texto da publicação' });
      const cnt = h('span', { class: 'fd-count' }, '0/5000'); corpo.oninput = () => { cnt.textContent = corpo.value.length + '/5000'; };
      const especie = h('select', { class: 'fd-sel', 'aria-label': 'Espécie' }, ['', 'Canina', 'Felina', 'Equina', 'Bovina', 'Silvestre/Exótica', 'Outra'].map(v => h('option', { value: v }, v || 'Espécie (opcional)')));
      const auth = h('input', { type: 'checkbox', id: 'fd-auth' });
      const authBox = h('label', { class: 'fd-check', for: 'fd-auth' }, auth, h('span', null, 'Declaro que tenho autorização do tutor para compartilhar este caso e que removi nomes, telefones, endereços e qualquer dado que identifique o tutor, o animal ou a clínica (LGPD).'));
      const prev = h('div', { class: 'fd-previews' }); const er = h('div', { class: 'fd-err', hidden: true, role: 'alert' });
      const fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true, 'aria-label': 'Adicionar imagens' });
      const paintPrev = () => { prev.replaceChildren(...files.map((f, i) => h('div', { class: 'fd-prev' }, h('img', { src: f.url, alt: 'Pré-visualização' }), h('button', { type: 'button', 'aria-label': 'Remover imagem', onclick: () => { URL.revokeObjectURL(f.url); files.splice(i, 1); paintPrev(); } }, '×')))); };
      fileIn.onchange = async () => { er.hidden = true;
        for (const f of fileIn.files) { if (files.length >= 4) { er.textContent = 'Máximo de 4 imagens.'; er.hidden = false; break; } try { const blob = await compress(f); files.push({ blob, url: URL.createObjectURL(blob) }); } catch (ex) { er.textContent = ex.message; er.hidden = false; } }
        fileIn.value = ''; paintPrev(); };
      const segG = h('button', { type: 'button', 'aria-pressed': 'true' }, 'Publicação'); const segC = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Caso clínico');
      const setTipo = t => { tipo = t; segG.setAttribute('aria-pressed', String(t === 'geral')); segC.setAttribute('aria-pressed', String(t === 'caso_clinico')); authBox.hidden = especie.hidden = t !== 'caso_clinico'; };
      segG.onclick = () => setTipo('geral'); segC.onclick = () => setTipo('caso_clinico'); setTipo('geral');
      const send = h('button', { class: 'fd-btn pri', type: 'submit' }, 'Publicar');
      const f = h('form', { class: 'fd-form', novalidate: true, onsubmit: async e => {
        e.preventDefault(); er.hidden = true; const t = corpo.value.trim(), ti = titulo.value.trim();
        try {
          if (!t) throw new Error('Escreva o texto da publicação.');
          if (tipo === 'caso_clinico') { if (ti.length < 3) throw new Error('Informe um título para o caso clínico.'); if (!auth.checked) throw new Error('Confirme a autorização do tutor e a remoção de dados identificáveis.'); }
          else if (ti && ti.length < 3) throw new Error('O título precisa ter ao menos 3 caracteres.');
        } catch (ex) { er.textContent = ex.message; er.hidden = false; return; }
        send.disabled = true; send.textContent = 'Publicando…'; const bucket = tipo === 'caso_clinico' ? 'feed-casos' : 'feed-publico'; const paths = [];
        try {
          for (const fl of files) { const path = `${S.user.id}/${crypto.randomUUID()}.jpg`; const { error } = await sb.storage.from(bucket).upload(path, fl.blob, { contentType: 'image/jpeg', upsert: false }); if (error) throw error; paths.push(path); }
          const { data, error } = await sb.from('feed_posts').insert({ autor_id: S.user.id, tipo, titulo: ti || null, corpo: t, imagens: paths, especie: tipo === 'caso_clinico' && especie.value ? especie.value : null, caso_autorizado: tipo === 'caso_clinico' }).select(POST_SEL).single();
          if (error) throw error;
          files.forEach(x => URL.revokeObjectURL(x.url)); open = false; bar(); toast('Publicado!', 'ok'); onPublished(data);
        } catch (ex) { if (paths.length) sb.storage.from(bucket).remove(paths).catch(() => {}); er.textContent = errMsg(ex); er.hidden = false; send.disabled = false; send.textContent = 'Publicar'; }
      } },
        h('div', { class: 'fd-row' }, h('div', { class: 'fd-seg', role: 'group', 'aria-label': 'Tipo de publicação' }, segG, segC)),
        titulo, corpo, h('div', { class: 'fd-row' }, especie, cnt), authBox, prev, er,
        h('div', { class: 'fd-row' }, h('button', { class: 'fd-btn sm', type: 'button', onclick: () => fileIn.click() }, '🖼 Imagens (até 4)'), fileIn,
          h('span', { class: 'grow' }), h('button', { class: 'fd-btn sm', type: 'button', onclick: () => { open = false; bar(); } }, 'Cancelar'), send));
      wrap.replaceChildren(f); corpo.focus();
    }
    bar(); return wrap;
  }

  // ---------------------------------------------------------------- views
  function sideCard() {
    return h('aside', { class: 'fd-col fd-side' },
      h('div', { class: 'fd-card' }, h('h3', null, 'COMUNIDADE VETRIXY'), h('p', { class: 'fd-sub' }, 'Espaço profissional para médicos-veterinários de todo o Brasil trocarem experiências, casos e boas práticas.')),
      h('div', { class: 'fd-card' }, h('h3', null, 'REGRAS DE CONVIVÊNCIA'), h('ul', null,
        h('li', null, 'Respeito e ética profissional.'), h('li', null, 'Casos clínicos: com autorização do tutor e sem dados identificáveis.'),
        h('li', null, 'Sem propaganda, spam ou diagnóstico a tutores.'), h('li', null, 'Conteúdo é apoio entre colegas, não substitui a avaliação clínica.'))),
      h('div', { class: 'fd-card' }, h('h3', null, 'VERIFICAÇÃO DO CRMV'), h('p', { class: 'fd-sub' }, 'Publicar, comentar e curtir ficam disponíveis após a conferência do seu CRMV pela equipe.')));
  }
  function identityBanner() {
    if (!S.user) return h('div', { class: 'fd-banner' }, h('div', null, h('strong', null, 'Você está vendo as publicações abertas. '), 'Entre e verifique seu CRMV para participar e acessar os casos clínicos.'), h('button', { class: 'fd-btn pri sm', type: 'button', onclick: () => openAuth('signup') }, 'Entrar / Cadastrar'));
    if (!S.perfil) return h('div', { class: 'fd-banner warn' }, h('div', null, h('strong', null, 'Complete seu perfil profissional. '), 'Informe seu CRMV para solicitar a verificação.'), h('a', { class: 'fd-btn pri sm', href: '#/meu-perfil' }, 'Completar perfil'));
    const s = S.perfil.status_verificacao;
    if (s === 'pendente') return h('div', { class: 'fd-banner warn' }, h('div', null, h('strong', null, 'Cadastro em análise. '), 'Estamos conferindo seu CRMV. Você já pode ler as publicações abertas.'));
    if (s === 'recusado') return h('div', { class: 'fd-banner bad' }, h('div', null, h('strong', null, 'Cadastro não verificado. '), 'Confira os dados do seu CRMV e atualize seu perfil.'), h('a', { class: 'fd-btn sm', href: '#/meu-perfil' }, 'Atualizar perfil'));
    if (s === 'suspenso') return h('div', { class: 'fd-banner bad' }, h('div', null, h('strong', null, 'Participação suspensa. '), 'Entre em contato com a equipe Vetrixy.'));
    return null;
  }
  async function viewFeed() {
    const app = $('#app'); app.className = 'fd-wrap'; const lst = createList({ tab: 'todos' });
    const tabs = h('div', { class: 'fd-tabs', role: 'group', 'aria-label': 'Filtrar publicações' });
    [['todos', 'Todos'], ['geral', 'Publicações'], ['caso', 'Casos clínicos']].forEach(([k, l]) => { const b = h('button', { class: 'fd-tab', type: 'button', 'aria-pressed': String(k === 'todos'), onclick: () => { tabs.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); lst.setTab(k); } }, l); tabs.append(b); });
    app.replaceChildren(h('div', { class: 'fd-col' }, h('div', null, h('h1', { class: 'fd-h1' }, 'Comunidade'), h('p', { class: 'fd-sub' }, 'Feed profissional de médicos-veterinários')),
      identityBanner(), verified() ? composer(p => lst.prepend(p)) : null, tabs, lst.el), sideCard());
    lst.load(true);
  }
  async function viewProfile(id) {
    const my = routeSeq; const app = $('#app'); app.className = 'fd-wrap'; app.replaceChildren(h('div', { class: 'fd-col' }, h('div', { class: 'fd-skel' })), sideCard());
    const { data: p, error } = await sb.from('feed_perfis').select(PERFIL_SEL).eq('user_id', id).maybeSingle(); if (my !== routeSeq) return;
    const col = h('div', { class: 'fd-col' }); app.replaceChildren(col, sideCard());
    if (error || !p) return col.append(h('div', { class: 'fd-card fd-empty' }, 'Perfil não encontrado.', h('div', null, h('a', { href: '#/' }, '← Voltar ao feed'))));
    col.append(h('div', { class: 'fd-card fd-prof' }, avatar(p, true), h('div', null,
      h('h1', { class: 'fd-h1' }, p.nome), h('div', { class: 'fd-row' }, isTeam(p) ? h('span', { class: 'fd-badge team' }, '✦ EQUIPE VETRIXY') : null,
        h('span', { class: 'fd-badge ' + (p.status_verificacao === 'verificado' ? 'ok' : 'pend') }, p.status_verificacao === 'verificado' ? '✓ CRMV VERIFICADO' : 'EM ANÁLISE')),
      h('p', { class: 'fd-sub' }, `CRMV-${p.crmv_uf} ${p.crmv_numero}`, p.especialidade ? ' · ' + p.especialidade : '', p.cidade ? ' · ' + p.cidade : ''),
      p.bio ? h('p', { class: 'fd-body' }, p.bio) : null,
      S.user && S.user.id === p.user_id ? h('a', { class: 'fd-btn sm', href: '#/meu-perfil' }, 'Editar perfil') : null)));
    const lst = createList({ autorId: id }); col.append(h('h2', { class: 'fd-sub' }, 'Publicações'), lst.el); lst.load(true);
  }
  async function viewMyProfile() {
    const app = $('#app'); app.className = 'fd-wrap one';
    if (!S.user) { app.replaceChildren(h('div', { class: 'fd-card fd-empty' }, h('p', null, 'Entre para criar seu perfil profissional.'), h('button', { class: 'fd-btn pri', type: 'button', onclick: () => openAuth('login') }, 'Entrar'))); return; }
    let pre = {}; if (!S.perfil) { try { const { data } = await sb.from('veterinarios').select('nome,crmv').eq('user_id', S.user.id).maybeSingle(); if (data) { pre.nome = data.nome; const raw = String(data.crmv || ''); const uf0 = (raw.toUpperCase().match(/\b[A-Z]{2}\b/g) || []).find(x => UFS.includes(x)); const n0 = raw.match(/\d{1,12}/); if (uf0) pre.uf = uf0; if (n0) pre.num = n0[0]; } } catch (e) { /* tabela opcional */ } }
    const pf = S.perfil || {}; const meta = (S.user.user_metadata || {});
    const nome = h('input', { class: 'fd-in', type: 'text', maxlength: '80', value: pf.nome || pre.nome || meta.nome || '', autocomplete: 'name' });
    const num = h('input', { class: 'fd-in', type: 'text', maxlength: '12', inputmode: 'text', value: pf.crmv_numero || pre.num || '', placeholder: 'Ex.: 12345' });
    const uf = h('select', { class: 'fd-sel' }, h('option', { value: '' }, 'UF'), UFS.map(u => h('option', { value: u, selected: (pf.crmv_uf || pre.uf) === u }, u)));
    const esp = h('input', { class: 'fd-in', type: 'text', maxlength: '80', value: pf.especialidade || '', placeholder: 'Ex.: Clínica de pequenos animais' });
    const cid = h('input', { class: 'fd-in', type: 'text', maxlength: '80', value: pf.cidade || '', placeholder: 'Cidade / UF' });
    const bio = h('textarea', { class: 'fd-ta', style: 'min-height:90px', maxlength: '400', placeholder: 'Conte um pouco da sua atuação (até 400 caracteres)' }); bio.value = pf.bio || '';
    const er = h('div', { class: 'fd-err', hidden: true, role: 'alert' }); const save = h('button', { class: 'fd-btn pri', type: 'submit' }, S.perfil ? 'Salvar alterações' : 'Enviar para verificação');
    const avIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, 'aria-label': 'Foto de perfil' });
    avIn.onchange = async () => { const f = avIn.files[0]; if (!f) return; try { const blob = await compress(f, 512); const path = `${S.user.id}/avatar.jpg`; const up = await sb.storage.from('feed-publico').upload(path, blob, { contentType: 'image/jpeg', upsert: true }); if (up.error) throw up.error;
      const { error } = await sb.from('feed_perfis').update({ avatar_path: path }).eq('user_id', S.user.id); if (error) throw error; S.perfil.avatar_path = path; S.perfil.updated_at = new Date().toISOString(); toast('Foto atualizada.', 'ok'); viewMyProfile(); } catch (ex) { toast(errMsg(ex), 'err'); } };
    const status = S.perfil ? h('span', { class: 'fd-badge ' + (S.perfil.status_verificacao === 'verificado' ? 'ok' : 'pend') }, { pendente: 'EM ANÁLISE', verificado: '✓ CRMV VERIFICADO', recusado: 'NÃO VERIFICADO', suspenso: 'SUSPENSO' }[S.perfil.status_verificacao]) : null;
    app.replaceChildren(h('div', { class: 'fd-col' }, h('div', { class: 'fd-card' },
      h('h1', { class: 'fd-h1' }, S.perfil ? 'Meu perfil profissional' : 'Perfil profissional'), status,
      h('p', { class: 'fd-sub' }, 'O CRMV é conferido pela equipe Vetrixy. Nome, CRMV, especialidade, cidade e bio ficam visíveis publicamente após a verificação. Não publicamos seu e-mail ou telefone.'),
      h('form', { class: 'fd-form', novalidate: true, onsubmit: async e => {
        e.preventDefault(); er.hidden = true;
        try {
          const row = { nome: nome.value.trim(), crmv_numero: num.value.trim(), crmv_uf: uf.value, especialidade: esp.value.trim() || null, cidade: cid.value.trim() || null, bio: bio.value.trim() || null };
          if (row.nome.length < 2) throw new Error('Informe seu nome completo.'); if (!/^[0-9A-Za-z.-]{1,12}$/.test(row.crmv_numero)) throw new Error('Informe o número do CRMV (apenas números/letras).'); if (!row.crmv_uf) throw new Error('Selecione a UF do CRMV.');
          if (S.perfil && S.perfil.status_verificacao === 'verificado' && (row.crmv_numero !== S.perfil.crmv_numero || row.crmv_uf !== S.perfil.crmv_uf) && !(await confirmDialog('Alterar o CRMV exige nova verificação e suspende suas publicações até lá. Continuar?', 'Continuar'))) return;
          save.disabled = true;
          const r = S.perfil ? await sb.from('feed_perfis').update(row).eq('user_id', S.user.id).select(PERFIL_SEL).single() : await sb.from('feed_perfis').insert({ user_id: S.user.id, ...row }).select(PERFIL_SEL).single();
          if (r.error) throw (r.error.code === '23505' ? new Error('Este CRMV já está cadastrado na comunidade. Se for o seu, fale com a equipe Vetrixy.') : r.error);
          S.perfil = r.data; toast(S.perfil.status_verificacao === 'pendente' ? 'Perfil enviado! Aguarde a verificação do CRMV.' : 'Perfil atualizado.', 'ok'); renderTop(); viewMyProfile();
        } catch (ex) { er.textContent = ex.message ? errMsg(ex) : String(ex); er.hidden = false; } finally { save.disabled = false; } } },
        h('div', { class: 'fd-field' }, h('label', null, 'Nome completo'), nome),
        h('div', { class: 'fd-row' }, h('div', { class: 'fd-field grow' }, h('label', null, 'Número do CRMV'), num), h('div', { class: 'fd-field' }, h('label', null, 'UF'), uf)),
        h('div', { class: 'fd-field' }, h('label', null, 'Especialidade'), esp), h('div', { class: 'fd-field' }, h('label', null, 'Cidade'), cid), h('div', { class: 'fd-field' }, h('label', null, 'Bio'), bio), er,
        h('div', { class: 'fd-row' }, save, S.perfil && verified() ? h('button', { class: 'fd-btn sm', type: 'button', onclick: () => avIn.click() }, '📷 Trocar foto') : null, avIn, S.perfil ? h('a', { class: 'fd-btn sm', href: '#/perfil/' + S.user.id }, 'Ver perfil público') : null)))));
  }
  async function viewModeration() {
    const app = $('#app'); app.className = 'fd-wrap one'; const my = routeSeq;
    if (!S.mod) { app.replaceChildren(h('div', { class: 'fd-card fd-empty' }, 'Acesso restrito a moderadores.')); return; }
    const col = h('div', { class: 'fd-col' }, h('h1', { class: 'fd-h1' }, 'Moderação'), h('p', { class: 'fd-sub' }, 'Confira o CRMV no conselho regional do estado antes de verificar um cadastro.'));
    app.replaceChildren(col);
    const secP = h('div', { class: 'fd-card' }, h('h2', null, 'CADASTROS PENDENTES')), secD = h('div', { class: 'fd-card' }, h('h2', null, 'DENÚNCIAS ABERTAS')), secV = h('div', { class: 'fd-card' }, h('h2', null, 'PROFISSIONAIS VERIFICADOS'));
    col.append(secP, secD, secV);
    const row = (left, ...btns) => h('div', { class: 'fd-list-row' }, h('div', null, ...left), h('div', { class: 'fd-row' }, ...btns));
    async function act(promise, rowEl, msg) { const r = await promise; if (r.error) return toast(errMsg(r.error), 'err'); if (rowEl) rowEl.remove(); toast(msg, 'ok'); }
    try {
      const [pend, den, ver] = await Promise.all([
        sb.from('feed_perfis').select(PERFIL_SEL).eq('status_verificacao', 'pendente').order('created_at', { ascending: true }).limit(50),
        sb.from('feed_denuncias').select('id,motivo,detalhe,created_at,post_id,comentario_id,post:feed_posts(id,titulo,corpo,tipo,status),comentario:feed_comentarios(id,corpo,status)').eq('status', 'aberta').order('created_at', { ascending: true }).limit(50),
        sb.from('feed_perfis').select(PERFIL_SEL).eq('status_verificacao', 'verificado').order('nome', { ascending: true }).limit(100)]);
      if (my !== routeSeq) return;
      (pend.data || []).forEach(p => { const r = row([h('strong', null, p.nome), h('div', { class: 'fd-meta' }, `CRMV-${p.crmv_uf} ${p.crmv_numero}`, p.especialidade ? ' · ' + p.especialidade : '', p.cidade ? ' · ' + p.cidade : '', ' · ' + rel(p.created_at))],
        h('button', { class: 'fd-btn pri sm', type: 'button', onclick: () => act(sb.from('feed_perfis').update({ status_verificacao: 'verificado' }).eq('user_id', p.user_id), r, 'Perfil verificado.') }, 'Verificar'),
        h('button', { class: 'fd-btn danger sm', type: 'button', onclick: () => act(sb.from('feed_perfis').update({ status_verificacao: 'recusado' }).eq('user_id', p.user_id), r, 'Cadastro recusado.') }, 'Recusar')); secP.append(r); });
      if (!(pend.data || []).length) secP.append(h('div', { class: 'fd-meta' }, 'Nenhum cadastro pendente.'));
      (den.data || []).forEach(d => { const alvo = d.post || d.comentario; const txt = alvo ? (alvo.titulo ? alvo.titulo + ' — ' : '') + alvo.corpo : '(conteúdo removido)';
        const r = row([h('strong', null, (MOTIVOS.find(m => m[0] === d.motivo) || [0, d.motivo])[1]), h('div', { class: 'fd-meta' }, (d.post_id ? 'Publicação' : 'Comentário') + ' · ' + rel(d.created_at) + (d.detalhe ? ' · “' + d.detalhe + '”' : '')), h('div', { class: 'fd-body' }, txt.length > 220 ? txt.slice(0, 220) + '…' : txt)],
          alvo ? h('button', { class: 'fd-btn danger sm', type: 'button', onclick: async () => { const t = d.post_id ? 'feed_posts' : 'feed_comentarios'; const idv = d.post_id || d.comentario_id; const u = await sb.from(t).update({ status: 'oculto' }).eq('id', idv); if (u.error) return toast(errMsg(u.error), 'err'); act(sb.from('feed_denuncias').update({ status: 'resolvida' }).eq('id', d.id), r, 'Conteúdo ocultado.'); } }, 'Ocultar conteúdo') : null,
          h('button', { class: 'fd-btn sm', type: 'button', onclick: () => act(sb.from('feed_denuncias').update({ status: d.post || d.comentario ? 'descartada' : 'resolvida' }).eq('id', d.id), r, 'Denúncia encerrada.') }, 'Descartar')); secD.append(r); });
      if (!(den.data || []).length) secD.append(h('div', { class: 'fd-meta' }, 'Nenhuma denúncia aberta.'));
      (ver.data || []).forEach(p => { let team = isTeam(p); const b = h('button', { class: 'fd-btn sm', type: 'button' });
        const paint = () => { b.textContent = team ? 'Remover selo Equipe' : '✦ Conceder selo Equipe'; };
        b.onclick = async () => { const r = team ? await sb.from('feed_selos').delete().eq('user_id', p.user_id) : await sb.from('feed_selos').insert({ user_id: p.user_id, concedido_por: S.user.id }); if (r.error) return toast(errMsg(r.error), 'err'); team = !team; paint(); toast(team ? 'Selo concedido.' : 'Selo removido.', 'ok'); };
        paint(); const r = row([h('strong', null, p.nome), h('div', { class: 'fd-meta' }, `CRMV-${p.crmv_uf} ${p.crmv_numero}`)], b,
          h('button', { class: 'fd-btn danger sm', type: 'button', onclick: async () => { if (await confirmDialog('Suspender este profissional da comunidade?', 'Suspender')) act(sb.from('feed_perfis').update({ status_verificacao: 'suspenso' }).eq('user_id', p.user_id), r, 'Profissional suspenso.'); } }, 'Suspender')); secV.append(r); });
      if (!(ver.data || []).length) secV.append(h('div', { class: 'fd-meta' }, 'Nenhum profissional verificado ainda.'));
    } catch (e) { col.append(h('div', { class: 'fd-err' }, errMsg(e))); }
  }

  // ---------------------------------------------------------------- roteamento / inicialização
  async function route() {
    const my = ++routeSeq; renderTop(); window.scrollTo(0, 0);
    const parts = (location.hash || '#/').replace(/^#\/?/, '').split('/');
    try {
      if (parts[0] === 'perfil' && parts[1]) await viewProfile(parts[1]);
      else if (parts[0] === 'meu-perfil') await viewMyProfile();
      else if (parts[0] === 'moderacao') await viewModeration();
      else await viewFeed();
    } catch (e) { if (my === routeSeq) $('#app').replaceChildren(h('div', { class: 'fd-card fd-empty' }, errMsg(e))); }
  }
  async function boot() {
    try { const { data } = await sb.auth.getSession(); S.user = (data && data.session && data.session.user) || null; } catch (e) { S.user = null; }
    await refreshIdentity(); route(); window.addEventListener('hashchange', route);
    sb.auth.onAuthStateChange((_ev, sess) => { const u = (sess && sess.user) || null; if ((u && u.id) !== (S.user && S.user.id)) { S.user = u; refreshIdentity().then(route); } });
  }
  boot();
})();

