'use strict';
const FIELD_GROUPS = {
  vetFields: [
    ['vetName','Nome completo / Full name','text',true],['registration','CRMV / UF','text',true],
    ['clinicName','Clínica / Clinic (opcional)','text',false],['vetCountry','País de registro / Registration country','text',true],['vetAddress','Endereço profissional / Professional address','text',true],
    ['vetCity','Cidade e UF / City and state','text',true],['vetPhone','Telefone / Phone','tel',true],['vetEmail','E-mail profissional / Email','email',true]
  ],
  ownerFields: [
    ['ownerName','Nome do tutor / Owner name','text',true],['ownerId','CPF ou passaporte / ID','text',false],
    ['ownerAddress','Endereço / Address','text',true],['ownerCity','Cidade / City','text',true],
    ['ownerCountry','País de residência / Country of residence','text',true],['ownerPhone','Telefone / Phone','tel',false]
  ],
  animalFields: [
    ['animalName','Nome / Name','text',true],['species','Espécie / Species','select',true,['Canina / Dog','Felina / Cat']],
    ['breed','Raça / Breed','text',true],['sex','Sexo / Sex','select',true,['Macho / Male','Fêmea / Female']],
    ['birth','Nascimento / Date of birth','date',false],['age','Idade / Age (se nascimento desconhecido)','text',false],
    ['color','Pelagem / Colour','text',true],['chip','Microchip (se aplicável) / Microchip','text',false],
    ['chipDate','Data de leitura/aplicação / Chip date','date',false]
  ],
  examFields: [
    ['origin','País de origem / Country of origin','text',true],['destination','País de destino / Destination','text',true],
    ['transit','Países de trânsito / Transit countries','text',false],['travelDate','Data prevista da viagem / Travel date','date',false],
    ['examDate','Data do exame presencial / Examination date','date',true],['examTime','Hora do exame / Examination time','time',true],
    ['issueCity','Local de emissão / Place of issue','text',true],['issueDate','Data de emissão / Issue date','date',true]
  ],
  rabiesFields: [
    ['rabiesStatus','Vacinação antirrábica / Rabies record','select',true,['Não informado / Not provided','Comprovante apresentado / Record reviewed']],
    ['rabiesDate','Data da vacina / Vaccination date','date',false],['rabiesExpiry','Validade registrada / Recorded expiry','date',false],
    ['rabiesProduct','Vacina / Vaccine product','text',false],['rabiesLot','Lote / Lot number','text',false],
    ['rabiesManufacturer','Fabricante / Manufacturer','text',false]
  ]
};
const escapeHTML = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function validateData(d, today) {
  const errors = [];
  if (!d.birth && !d.age) errors.push('Informe nascimento ou idade.');
  if (d.birth && d.birth > d.examDate) errors.push('Nascimento posterior ao exame.');
  if (d.examDate > d.issueDate || d.issueDate > today) errors.push('Confira as datas do exame e da emissão.');
  if (d.rabiesStatus?.startsWith('Comprovante') && (!d.rabiesDate || !d.rabiesProduct)) errors.push('Informe data e produto da vacina comprovada.');
  if (d.rabiesExpiry && d.rabiesDate && d.rabiesExpiry < d.rabiesDate) errors.push('Validade da vacina anterior à aplicação.');
  if (d.chipDate && !d.chip) errors.push('Informe o número do microchip.');
  return errors;
}
if (typeof module !== 'undefined' && module.exports) module.exports = {FIELD_GROUPS, escapeHTML, validateData};
if (typeof document !== 'undefined') (function () {
  const $ = id => document.getElementById(id);
  const form = $('form');
  const localToday = () => {
    const d = new Date();
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  };
  for (const [group, fields] of Object.entries(FIELD_GROUPS)) {
    for (const [name,label,type,required,options] of fields) {
      const wrap = document.createElement('label');
      wrap.textContent = label + (required ? ' *' : '');
      const el = document.createElement(type === 'select' ? 'select' : 'input');
      el.name = name; el.id = name; el.required = required;
      if (type === 'select') {
        if (name !== 'rabiesStatus') el.add(new Option('Selecione', ''));
        options.forEach(o => el.add(new Option(o,o)));
      } else el.type = type;
      if (type === 'text' || type === 'tel' || type === 'email') el.maxLength = 300;
      if (['vetName','registration'].includes(name)) el.readOnly = true;
      wrap.append(el); $(group).append(wrap);
    }
  }
  $('issueDate').value = localToday();
  $('vetCountry').value = 'Brasil'; $('origin').value = 'Brasil';
  $('destination').value = 'Canadá';
  let sb, user, vet;
  const status = msg => { $('status').textContent = msg; };
  const addTreatment = () => {
    const box = document.createElement('div'); box.className = 'card';
    box.innerHTML = '<label>Tipo<select data-key="type"><option>Interno / Internal</option><option>Externo / External</option><option>Outro / Other</option></select></label><div class="grid"></div><button type="button" class="secondary">Remover</button>';
    const grid = box.querySelector('.grid');
    for (const [key,label,type] of [['date','Data / Date','date'],['manufacturer','Laboratório / Manufacturer','text'],['product','Produto / Product','text'],['active','Princípio ativo / Active ingredient','text']]) {
      const l = document.createElement('label'); l.textContent = label;
      const i = document.createElement('input'); i.type = type; i.dataset.key = key; i.maxLength = 300; l.append(i); grid.append(l);
    }
    box.querySelector('button').onclick = () => box.remove(); $('treatments').append(box);
  };
  $('addTreatment').onclick = addTreatment;
  const collect = () => {
    const d = Object.fromEntries(new FormData(form).entries());
    d.treatments = Array.from($('treatments').children, box => Object.fromEntries(Array.from(box.querySelectorAll('[data-key]'), e => [e.dataset.key,e.value.trim()])));
    for (const key of Object.keys(d)) if (typeof d[key] === 'string') d[key] = d[key].trim();
    return d;
  };
  const dateText = s => s ? s.split('-').reverse().join('/') : 'Não informado / Not provided';
  function printDocument(d, id) {
    const e = escapeHTML;
    const rows = entries => entries.map(([k,v]) => '<tr><th>'+e(k)+'</th><td>'+e(v || 'Não informado / Not provided')+'</td></tr>').join('');
    const section = (title,entries) => '<section><h2>'+e(title)+'</h2><table>'+rows(entries)+'</table></section>';
    const paper = $('paper');
    paper.innerHTML = '<h1>Atestado de saúde veterinária<br>Veterinary health certificate</h1><p>VETRIXY NEXUS · '+e(id ? 'Registro / Record '+id : 'Prévia / Preview')+'</p>'
      +section('1 · Veterinário / Veterinarian',[['Nome / Name',d.vetName],['Clínica / Clinic',d.clinicName],['CRMV / Registration',d.registration],['País / Country',d.vetCountry],['Endereço / Address',d.vetAddress],['Cidade / City',d.vetCity],['Contato / Contact',d.vetPhone+' · '+d.vetEmail]])
      +section('2 · Responsável / Owner',[['Nome / Name',d.ownerName],['Documento / ID',d.ownerId],['Endereço / Address',d.ownerAddress],['Cidade / City',d.ownerCity],['País / Country',d.ownerCountry],['Telefone / Phone',d.ownerPhone]])
      +section('3 · Animal / Animal',[['Nome / Name',d.animalName],['Espécie / Species',d.species],['Raça / Breed',d.breed],['Sexo / Sex',d.sex],['Nascimento / Birth',dateText(d.birth)],['Idade / Age',d.age],['Pelagem / Colour',d.color],['Microchip',d.chip],['Data microchip / Chip date',dateText(d.chipDate)]])
      +section('4 · Viagem e exame / Travel and examination',[['Origem / Origin',d.origin],['Destino / Destination',d.destination],['Trânsito / Transit',d.transit],['Viagem / Travel',dateText(d.travelDate)],['Exame presencial / Physical examination',dateText(d.examDate)+' '+d.examTime]])
      +'<section><h2>Conclusão clínica / Clinical conclusion</h2><p>'+e(d.conclusion)+'</p><p>'+e(d.conclusionEn)+'</p></section>'
      +section('5 · Vacinação / Vaccination',[['Comprovante / Record',d.rabiesStatus],['Data / Date',dateText(d.rabiesDate)],['Validade / Expiry',dateText(d.rabiesExpiry)],['Produto / Product',d.rabiesProduct],['Lote / Lot',d.rabiesLot],['Fabricante / Manufacturer',d.rabiesManufacturer]])
      +d.treatments.map(t=>section('Tratamento / Treatment',[['Tipo / Type',t.type],['Data / Date',dateText(t.date)],['Produto / Product',t.product],['Fabricante / Manufacturer',t.manufacturer],['Princípio ativo / Active ingredient',t.active]])).join('')
      +'<p>'+e(d.issueCity)+' · '+e(dateText(d.issueDate))+'</p><p class="sig">Assinatura e identificação profissional / Veterinarian signature and identification</p><p>Documento clínico do veterinário. A certificação oficial de trânsito internacional, quando exigida, é emitida pela autoridade competente.</p>';
    window.print();
  }
  $('preview').onclick = () => {
    if (!form.reportValidity()) return;
    const d = collect(); const errors = validateData(d,localToday());
    if (errors.length) return status(errors.join('\n'));
    printDocument(d,null);
  };
  async function loadRecords() {
    const {data,error} = await sb.from('nexus_health_certificates').select('id,created_at,payload').eq('user_id',user.id).order('created_at',{ascending:false}).limit(50);
    const dest = $('records'); dest.replaceChildren();
    if (error) { dest.textContent = 'Registro indisponível. Verifique a migração do banco.'; return; }
    if (!data.length) { dest.textContent = 'Nenhum atestado registrado.'; return; }
    for (const row of data) {
      const el = document.createElement('div'); el.className = 'record';
      const name = document.createElement('p'); name.textContent = row.payload.animalName+' · '+row.payload.destination+' · '+row.payload.issueDate;
      const b = document.createElement('button'); b.textContent = 'Imprimir registro'; b.onclick = () => printDocument(row.payload,row.id);
      el.append(name,b);
      const upload = document.createElement('input'); upload.type='file'; upload.accept='application/pdf,.pdf'; upload.hidden=true;
      const attach = document.createElement('button'); attach.textContent='Anexar PDF assinado externamente'; attach.className='secondary';
      attach.onclick=()=>upload.click();
      upload.onchange=async()=>{
        const file=upload.files[0]; if(!file) return;
        if(file.size>10485760 || file.type!=='application/pdf' || await file.slice(0,5).text()!=='%PDF-') { status('Selecione um PDF de até 10 MB.'); return; }
        if(!window.confirm('Você conferiu externamente a assinatura e a correspondência deste PDF com o registro?')) return;
        const {error}=await sb.storage.from('nexus-health-signed').upload(user.id+'/'+row.id+'.pdf',file,{contentType:'application/pdf',upsert:false});
        status(error ? 'Não foi possível anexar. Pode já existir um arquivo para este registro.' : 'PDF anexado. A assinatura não foi validada pela Vetrixy.');
        upload.value='';
      };
      const download = document.createElement('button'); download.textContent='Abrir PDF anexado'; download.className='secondary';
      download.onclick=async()=>{
        const {data,error}=await sb.storage.from('nexus-health-signed').createSignedUrl(user.id+'/'+row.id+'.pdf',60);
        if(error || !data) return status('Nenhum PDF anexado disponível.');
        const a=document.createElement('a'); a.href=data.signedUrl; a.target='_blank'; a.rel='noopener'; a.click();
      };
      el.append(attach,upload,download); dest.append(el);
    }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    const d = collect(), errors = validateData(d,localToday());
    if (errors.length) return status(errors.join('\n'));
    if (!sb || !user || !vet) return status('Sessão profissional indisponível.');
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const {data:{user:current},error:authError} = await sb.auth.getUser();
      if (authError || current?.id !== user.id) throw Error('Sessão expirada. Entre novamente.');
      const {data,error} = await sb.from('nexus_health_certificates').insert({user_id:user.id,payload:d}).select('id,payload').single();
      if (error) throw Error('Não foi possível registrar. Confira a configuração do banco e tente novamente.');
      status('Registro criado. Salve o PDF na impressão e assine-o pelo serviço de assinatura adequado.');
      $('review').checked = false;
      printDocument(data.payload,data.id);
      await loadRecords();
    } catch (err) { status(err.message); } finally { btn.disabled = false; }
  };
  (async () => {
    try {
      sb = window.supabase.createClient('https://tyatloypqlhfbslnrvfg.supabase.co','sb_publishable_-FsUsTM6bRmSS0GOWffLsA_AymjZGNM');
      const {data:{user:u},error} = await sb.auth.getUser();
      if (error || !u) { $('access').textContent = 'Entre no painel profissional para acessar a central.'; return; }
      user = u;
      const result = await sb.from('veterinarios').select('nome,crmv,aprovado,tel,end,email').eq('user_id',u.id).maybeSingle();
      if (result.error || !result.data?.aprovado) { $('access').textContent = 'Acesso restrito a veterinários aprovados.'; return; }
      vet = result.data; $('vetName').value = vet.nome || ''; $('registration').value = vet.crmv || '';
      $('vetEmail').value = vet.email || u.email || '';
      $('vetPhone').value = vet.tel || ''; $('vetAddress').value = vet.end || '';
      $('access').classList.add('hide'); $('app').classList.remove('hide');
      await loadRecords();
    } catch (_) { $('access').textContent = 'Não foi possível verificar o acesso profissional. Volte ao painel e tente novamente.'; }
  })();
})();
