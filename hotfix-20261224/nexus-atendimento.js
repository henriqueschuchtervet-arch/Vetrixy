/* ============================================================================
   VETRIXY — nexus-atendimento.js  (fluxo do TUTOR com pagamento antecipado)
   Só atua com VETRIXY_ATENDIMENTO.enabled = true. Não substitui o código original do index.html:
   encaixa-se em goStep/setConsultFlow/confirmConsulta. A liberação do atendimento NÃO acontece aqui:
   é o servidor (webhook do Asaas) que move a solicitação para a fila.
   ============================================================================ */
(() => {
  'use strict';
  const W = window;
  const CFG = Object.assign({ enabled: false, functionsUrl: '', valorLabel: 'R$ 49,90' }, W.VETRIXY_ATENDIMENTO || {});
  if (!CFG.enabled) return;
  const $ = id => document.getElementById(id);
  const FN = (CFG.functionsUrl || (typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL + '/functions/v1' : '')).replace(/\/$/, '');
  const KEY = typeof SUPABASE_KEY !== 'undefined' ? SUPABASE_KEY : '';
  const MIME = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'];
  const arquivos = [];
  const cpfValido = v => { const c=String(v||'').replace(/\D/g,''); if(c.length!==11||/^(\d)\1{10}$/.test(c))return false; const dv=(b,p)=>{const r=[...b].reduce((a,d,i)=>a+Number(d)*(p-i),0)*10%11;return r===10?0:r;};return dv(c.slice(0,9),10)===Number(c[9])&&dv(c.slice(0,10),11)===Number(c[10]); };
  const emergencia = () => /Urgente|Emergência/i.test(val('p-urg'));
  const avisoEmergencia = 'Se há urgência ou risco de vida, procure atendimento veterinário presencial imediatamente. A avaliação online pode indicar a necessidade de atendimento presencial.';
  const mk = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
  const fieldGroup = (...f) => mk(`<div class="field-group${f.length === 1 ? ' full' : ''}">${f.join('')}</div>`);
  const field = (label, control, nota) => `<div class="field"><label>${label}</label>${control}${nota ? `<small class="nxa-nota">${nota}</small>` : ''}</div>`;

  // ---------- campos adicionais (apenas o necessário) ----------
  function injetarCampos() {
    if ($('t-cpf')) return;
    const g1 = $('t-tel').closest('.field-group');
    g1.after(fieldGroup(
      field('CPF', '<input type="text" id="t-cpf" required inputmode="numeric" autocomplete="off" maxlength="14" placeholder="000.000.000-00">', 'Necessário para cobrança e identificação do atendimento; não será incluído em mensagens de WhatsApp.'),
      field('E-mail', '<input type="email" id="t-email" autocomplete="email" placeholder="voce@email.com">')));
    const consent = mk(`<div class="field-group full"><div class="field"><label><input type="checkbox" id="nxa-wa-optin"> Aceito receber atualizações deste atendimento por WhatsApp (opcional).</label><label><input type="checkbox" id="nxa-review-optin"> Aceito receber um convite de avaliação após o atendimento (opcional).</label><small class="nxa-nota">Você pode cancelar mensagens enviando SAIR. A recusa não impede o atendimento.</small></div></div>`);
    $('t-cpf').closest('.field-group').after(consent);
    $('nxa-wa-optin').addEventListener('change',()=>{if(!$('nxa-wa-optin').checked)$('nxa-review-optin').checked=false;});
    $('nxa-review-optin').addEventListener('change',()=>{if($('nxa-review-optin').checked)$('nxa-wa-optin').checked=true;});
    const sub1 = document.querySelector('#step1 .form-sub'); if (sub1) sub1.textContent = 'Preencha seus dados. Na próxima etapa, conte o que aconteceu com seu pet.';
    $('t-cpf').addEventListener('input', e => { const d = e.target.value.replace(/\D/g, '').slice(0, 11); e.target.value = d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); });
    const gIdade = $('p-idade').closest('.field-group');
    gIdade.after(fieldGroup(
      field('Sexo', '<select id="p-sexo"><option value="">Selecione...</option><option>Macho</option><option>Fêmea</option><option>Não sei</option></select>')));
    const gSint = $('p-sint').closest('.field-group');
    gSint.after(
      fieldGroup(`<div class="field"><label>Fotos ou vídeos (opcional)</label>
        <input type="file" id="p-arquivos" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple>
        <small class="nxa-nota">Até 6 arquivos de 25 MB (JPG, PNG, WebP, MP4 ou MOV). Só o veterinário que assumir o atendimento poderá vê-los.</small>
        <ul id="p-arquivos-lista" class="nxa-lista"></ul></div>`));
    $('p-arquivos').addEventListener('change', e => {
      for (const f of e.target.files) {
        if (arquivos.length >= 6) { erro('Máximo de 6 arquivos.', 2); break; }
        if (!MIME.includes(f.type) || f.size > 25 * 1024 * 1024) { erro(`“${f.name}”: formato ou tamanho não permitido.`, 2); continue; }
        arquivos.push(f);
      }
      e.target.value = ''; listar();
    });
  }
  function listar() {
    const ul = $('p-arquivos-lista'); ul.replaceChildren();
    arquivos.forEach((f, i) => { const li = document.createElement('li'); li.textContent = `${f.name} (${(f.size / 1048576).toFixed(1)} MB) `; const b = document.createElement('button'); b.type = 'button'; b.textContent = 'remover'; b.onclick = () => { arquivos.splice(i, 1); listar(); }; li.append(b); ul.append(li); });
  }
  // A mensagem aparece NO PASSO em que o tutor está (o elemento é movido para o passo visível).
  function erro(msg, passo) {
    let e = $('nxa-err'); if (!e) { e = mk('<div id="nxa-err" class="nxa-err" role="alert" hidden></div>'); }
    const alvo = passo ? $('step' + passo) : [1, 2, 3, 4].map(i => $('step' + i)).find(x => x && x.style.display === 'block') || $('step1');
    const corpo = alvo && alvo.querySelector('.form-body'); if (corpo && e.parentNode !== corpo) corpo.append(e);
    e.textContent = msg;
    if(msg&&passo===4){const a=document.createElement('a');a.href='https://wa.me/5532999413473';a.textContent=' Falar com a Vetrixy';a.style.color='#83edff';a.rel='noreferrer';a.target='_blank';e.append(a)}
    e.hidden = !msg; if (msg) e.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // ---------- ajustes de texto: pagamento ANTECIPADO em ambas as modalidades ----------
  function ajustarPasso4() {
    const s4 = $('step4'); if (!s4 || s4.style.display !== 'block') return;
    const sub = s4.querySelector('.form-sub'), nota = s4.querySelector('.form-body > p'), lbl = s4.querySelector('.price-row .lbl'), val = s4.querySelector('.price-row .val');
    if (sub) sub.textContent = 'Revise seus dados antes de pagar. A teletriagem orienta os próximos passos e não inclui diagnóstico, pedido de exames ou receita.';
    if (lbl) lbl.textContent = 'Valor (pagamento antecipado)'; if (val) val.textContent = CFG.valorLabel;
    if (nota) nota.textContent = consultFlow === 'agora' ? 'Após o pagamento, buscamos um veterinário disponível por até 10 minutos. Se ninguém assumir, solicitaremos o estorno integral.' : 'Após o pagamento, sua solicitação fica aguardando a confirmação do horário pela equipe.';
    const ol = $('nxc-next'); if (ol) ol.innerHTML = (consultFlow === 'agora'
      ? ['Confirmar o termo de ciência', 'Escolha a forma de pagamento no Asaas', 'Busca por veterinário disponível (até 10 min)', 'Se ninguém assumir, solicitaremos o estorno integral']
      : ['Confirmar o termo de ciência', 'Escolha a forma de pagamento no Asaas', 'Equipe confirma o horário', 'Atendimento no horário combinado']).map(t => `<li>${t}</li>`).join('');
    const b = s4.querySelector('.form-footer .btn-next'); if (b && !b.dataset.ocupado) b.textContent = 'CONFIRMAR E PAGAR →';
  }

  // ---------- envio ----------
  const iso = d => { const m = String(d || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null); };
  const val = id => ($(id) ? $(id).value.trim() : '');
  const PASSO = { tutor: 1, pet: 2, queixa: 2, agendamento: 3 };
  function campoInvalido(id,msg,passo){
    const el=$(id);
    if(el){el.setAttribute('aria-invalid','true');el.addEventListener('input',()=>el.removeAttribute('aria-invalid'),{once:true});}
    erro(msg,passo);
    if(el){el.focus({preventScroll:true});el.scrollIntoView({block:'center',behavior:'smooth'});}
    return false;
  }
  function validarTutor(){
    const nome=val('t-nome').replace(/\s+/g,' ');
    if(nome.length<3||nome.split(/\s+/).length<2)return campoInvalido('t-nome','Informe seu nome e sobrenome completos.',1);
    const tel=val('t-tel').replace(/\D/g,'').replace(/^55(?=\d{10,11}$)/,'');
    if(tel.length<10||tel.length>11)return campoInvalido('t-tel','Informe seu WhatsApp com DDD.',1);
    if(!cpfValido(val('t-cpf')))return campoInvalido('t-cpf','Informe um CPF válido.',1);
    if(!/^\S+@\S+\.\S+$/.test(val('t-email')))return campoInvalido('t-email','Informe um e-mail válido.',1);
    return true;
  }
  async function iniciar() {
    if (emergencia()) erro(avisoEmergencia, 4);
    if (!validarTutor()) { goStep(1); validarTutor(); return; }
    const btn = document.querySelector('#step4 .form-footer .btn-next'); erro('');
    if(btn.dataset.ocupado)return;
    const corpo = { retorno: location.origin==='https://vetrixy.com.br', modalidade: consultFlow,
      tutor: { nome: val('t-nome'), cpf: val('t-cpf'), email: val('t-email'), telefone: val('t-tel') },
      pet: { nome: val('p-nome'), especie: state.species, raca: val('p-raca'), idade: val('p-idade'), sexo: val('p-sexo'), peso: val('p-peso') },
      triagem: { queixa: val('p-sint').length >= 3 ? val('p-sint') : (val('p-sint') ? 'Relato breve do tutor: ' + val('p-sint') : 'Queixa não informada pelo tutor.'), duracao: val('p-duracao'), medicamentos: val('p-meds'), historico: val('p-hist'), info_adicional: val('p-info'), urgencia: val('p-urg') },
      agendamento: { data: consultFlow === 'agendado' ? iso(state.date) : null, horario: consultFlow === 'agendado' ? state.time : null },
      aceites: { condicoes: $('nxc-ok').checked, teletriagem: $('nxc-ok2') ? $('nxc-ok2').checked : true, termo_versao: (W.VETRIXY_TERMO || {}).versao || '' },
      notificacoes: { whatsapp: $('nxa-wa-optin').checked, avaliacao: $('nxa-review-optin').checked },
      anexos: arquivos.map(f => ({ nome: f.name, tipo: f.type, tamanho: f.size })) };
    btn.dataset.ocupado = '1'; btn.disabled = true; btn.textContent = 'GERANDO PAGAMENTO…';
    try {
      for(const row of (W.salasVtx?.list()||[])){
        const res=await fetch(FN+'/solicitacao-status',{method:'POST',headers:{'content-type':'application/json',apikey:KEY},body:JSON.stringify({token:row.t}),signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(9000):undefined});
        if(res.status===404){W.salasVtx.save(row.t,null,true);continue}
        if(!res.ok)throw Error();
        const prev=await res.json();
        if(['aguardando_pagamento','na_fila','agendada','assumida','em_atendimento'].includes(prev.status)&&prev.modalidade===corpo.modalidade&&prev.pet_nome.trim().toLowerCase()===corpo.pet.nome.trim().toLowerCase()&&(prev.modalidade==='agora'||(prev.agendamento?.data===corpo.agendamento.data&&prev.agendamento?.horario===corpo.agendamento.horario))){
          if(confirm('Há uma solicitação aberta para este pet. Retomar a triagem anterior? Os novos dados não serão enviados.'))location.href='/acompanhar.html?t='+row.t;
          else erro('Nenhuma cobrança nova foi criada. Para outra consulta deste pet, fale com a equipe pelo WhatsApp.',4);
          return;
        }
      }
      const r = await fetch(FN + '/solicitacao-criar', { method: 'POST', headers: { 'content-type': 'application/json', apikey: KEY }, body: JSON.stringify(corpo) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 422 && d.erros) {
        const k = Object.keys(d.erros)[0]; erro(d.erros[k]);
        const alvo = k.startsWith('tutor') ? 1 : k.startsWith('pet') || k === 'queixa' || k === 'anexos' || k === 'urgencia' ? 2 : k.startsWith('agend') ? 3 : null;
        if (alvo) { goStep(alvo); setTimeout(() => erro(d.erros[k], alvo), 50); } return;
      }
      if (!r.ok) { erro(d.mensagem || 'Não foi possível iniciar o pagamento agora.',4); return; }
      W.salasVtx?.save(d.token,d.referencia);
      let falhouAnexo = false;
      for (let i = 0; i < (d.uploads || []).length && i < arquivos.length; i++) {
        try {
          if (typeof authClient === 'undefined' || !authClient) throw new Error('sem cliente');
          const up = await authClient.storage.from('nexus-triagem').uploadToSignedUrl(d.uploads[i].path, d.uploads[i].token, arquivos[i], { contentType: arquivos[i].type });
          if (up.error) throw up.error;
        } catch (e) { falhouAnexo = true; }
      }
      if(!W.salasVtx) try { localStorage.setItem('vetrixy_atendimento_token', d.token); } catch (e) { /* modo privado */ }
      location.href = 'acompanhar.html?t=' + encodeURIComponent(d.token) + (falhouAnexo ? '&anexos=falhou' : '');
    } catch (e) { erro('Conexão interrompida. Se já pagou, não pague novamente. Retome a solicitação ou fale com a equipe pelo WhatsApp.'); }
    finally { btn.disabled = false; delete btn.dataset.ocupado; ajustarPasso4(); }
  }

  // ---------- encaixes ----------
  function encaixar() {
    const oGo = W.goStep, oFlow = W.setConsultFlow, oConfirm = W.confirmConsulta;
    if (typeof oGo !== 'function' || typeof oConfirm !== 'function' || oGo.__nxa) return;
    W.goStep = function (n) {
      if (n === 2 && $('step1') && $('step1').style.display !== 'none') {                // validação do passo 1 (CPF e e-mail)
        if (!validarTutor()) return;
      }
      if ((n === 3 || n === 4) && $('step2').style.display !== 'none') {
        if (!state.species) { erro('Selecione a espécie do seu pet.',2); return; }
        if (!val('p-nome')) return campoInvalido('p-nome','Informe o nome do seu pet.',2);
      }
      erro(''); const r = oGo.apply(this, arguments); ajustarPasso4(); return r;
    };
    W.goStep.__nxa = true;
    if (typeof oFlow === 'function') W.setConsultFlow = function () { const r = oFlow.apply(this, arguments); ajustarPasso4(); return r; };
    W.confirmConsulta = function () {
      const ok1 = $('nxc-ok') && $('nxc-ok').checked, ok2 = !$('nxc-ok2') || $('nxc-ok2').checked;
      if (!ok1 || !ok2) return oConfirm.apply(this, arguments);                        // deixa o código do termo mostrar os avisos
      if(navigator.locks?.request)return navigator.locks.request('vetrixy-criar',{ifAvailable:true},lock=>lock?iniciar():erro('Já estamos verificando sua solicitação.',4));
      return iniciar();
    };
  }
  const init = () => { try { injetarCampos(); encaixar(); ajustarPasso4(); } catch (e) { console.warn('[Nexus atendimento]', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
