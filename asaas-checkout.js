/*
 * Vetrixy: checkout Asaas para solicitações agendadas.
 * O valor e os dados do checkout são definidos no backend; dados clínicos
 * permanecem no formulário e nunca são enviados à Asaas por este arquivo.
 */
(() => {
  'use strict';

  const SUPABASE_URL = window.VETRIXY_SUPABASE_URL;
  const SUPABASE_KEY = window.VETRIXY_SUPABASE_KEY;
  const TERMS_VERSION = 'asaas-prepayment-2026-11-26-v1+termo-2026-11-v3';
  const allowedOrigins = new Set(['https://vetrixy.com.br', 'https://www.vetrixy.com.br']);
  const originalConfirm = window.confirmConsulta;
  if (!SUPABASE_URL || !SUPABASE_KEY || typeof originalConfirm !== 'function') return;
  window.VETRIXY_ASAAS_READY = true;

  let reference = null;
  let checkoutBusy = false;
  let paymentConfirmed = false;
  let originalButtonText = '';

  function finalButton() {
    return document.querySelector('#step4 .form-footer .btn-next');
  }

  function setButton(text, disabled) {
    const button = finalButton();
    if (!button) return;
    if (!originalButtonText) originalButtonText = button.textContent;
    button.textContent = text;
    button.disabled = !!disabled;
  }

  function restoreButton() {
    const button = finalButton();
    if (!button) return;
    button.textContent = originalButtonText || '⚡ CONFIRMAR E IR AO WHATSAPP';
    button.disabled = false;
  }

  async function callFunction(name, body) {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`
      },
      body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Não foi possível consultar o pagamento.');
    return result;
  }

  function scheduledIntake() {
    const urgency = document.getElementById('p-urg').value.trim();
    const symptoms = document.getElementById('p-sint').value.trim();
    return {
      tutor_nome: document.getElementById('t-nome').value.trim(),
      tutor_telefone: document.getElementById('t-tel').value.trim(),
      pet_nome: document.getElementById('p-nome').value.trim(),
      pet_especie: state.species || '',
      pet_raca: document.getElementById('p-raca').value.trim(),
      pet_idade: document.getElementById('p-idade').value.trim(),
      pet_peso: document.getElementById('p-peso').value.trim(),
      motivo: symptoms + (urgency ? '\nUrgência informada pelo tutor: ' + urgency : ''),
      data_preferida: state.date || '',
      horario_preferido: state.time || '',
      tipo_atendimento: document.getElementById('tipo').value.trim()
    };
  }

  function validateScheduledIntake() {
    const intake = scheduledIntake();
    if (intake.tutor_nome.length < 2 || intake.tutor_telefone.replace(/\D/g, '').length < 8) {
      window.alert('Confira o nome e o WhatsApp do tutor.');
      return false;
    }
    if (!intake.pet_nome || !intake.pet_especie || intake.motivo.trim().length < 3) {
      window.alert('Preencha o nome e a espécie do pet e descreva brevemente o motivo da consulta.');
      return false;
    }
    if (!(intake.data_preferida && intake.horario_preferido && intake.tipo_atendimento)) {
      window.alert('Escolha a data, o horário e o tipo de atendimento.');
      return false;
    }
    return true;
  }

  function acceptedPrepaymentTerms() {
    const checkbox = document.getElementById('prepayment-terms-accept');
    if (checkbox && checkbox.checked) return true;
    window.alert('Antes de abrir o pagamento, leia e aceite as condições de pagamento e estorno exibidas nesta tela.');
    if (checkbox) checkbox.focus();
    return false;
  }

  async function submitPaidIntake() {
    const result = await callFunction('asaas-submit-intake', {
      reference,
      intake: scheduledIntake()
    });
    if (!result.requestId) throw new Error('A triagem não foi registrada. Tente enviar novamente.');
    return result;
  }

  async function beginCheckout() {
    if (checkoutBusy) return;
    if (!validateScheduledIntake()) return;
    if (!(state.date && state.time)) {
      window.alert('Escolha uma data e um horário antes de iniciar o pagamento.');
      return;
    }
    if (!acceptedPrepaymentTerms()) return;
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      window.alert('Permita a abertura de uma nova aba para continuar ao pagamento seguro.');
      return;
    }

    checkoutBusy = true;
    paymentConfirmed = false;
    reference = crypto.randomUUID();
    setButton('ABRINDO PAGAMENTO SEGURO…', true);

    try {
      const result = await callFunction('asaas-create-checkout', { reference, acceptTerms: true, termsVersion: TERMS_VERSION });
      if (!result.checkoutUrl || !/^https:\/\/asaas\.com\//i.test(result.checkoutUrl)) {
        throw new Error('A Asaas não retornou um link de pagamento válido.');
      }
      popup.location.replace(result.checkoutUrl);
      setButton('AGUARDANDO PAGAMENTO…', false);
      const note = document.querySelector('#step4 .form-sub');
      if (note) note.textContent = 'Finalize o pagamento na outra aba e volte aqui. A triagem só será enviada após a confirmação automática da Asaas.';
    } catch (error) {
      popup.close();
      reference = null;
      restoreButton();
      window.alert(error.message || 'Não foi possível iniciar o pagamento. Tente novamente.');
    } finally {
      checkoutBusy = false;
    }
  }

  async function refreshPaymentStatus() {
    if (!reference || checkoutBusy) return;
    checkoutBusy = true;
    setButton('CONFERINDO PAGAMENTO…', true);
    try {
      const result = await callFunction('asaas-checkout-status', { reference });
      if (result.status === 'paid') {
        paymentConfirmed = true;
        setButton('PAGAMENTO CONFIRMADO — ENVIAR TRIAGEM', false);
        const note = document.querySelector('#step4 .form-sub');
        if (note) note.textContent = 'Pagamento confirmado. Toque novamente para enviar os dados da triagem à equipe pelo WhatsApp.';
      } else if (['canceled', 'expired', 'failed'].includes(result.status)) {
        reference = null;
        restoreButton();
        const note = document.querySelector('#step4 .form-sub');
        if (note) note.textContent = 'O pagamento não foi concluído. Você pode iniciar uma nova tentativa.';
      } else {
        setButton('PAGAMENTO PENDENTE — CONFERIR NOVAMENTE', false);
        const note = document.querySelector('#step4 .form-sub');
        if (note) note.textContent = 'Ainda aguardando a confirmação automática da Asaas. Aguarde alguns instantes e toque para conferir novamente.';
      }
    } catch (error) {
      setButton('NÃO FOI POSSÍVEL CONFERIR — TENTAR NOVAMENTE', false);
      const note = document.querySelector('#step4 .form-sub');
      if (note) note.textContent = error.message || 'A confirmação ainda não está disponível.';
    } finally {
      checkoutBusy = false;
    }
  }

  window.addEventListener('message', event => {
    if (!allowedOrigins.has(event.origin)) return;
    const data = event.data;
    if (!data || data.source !== 'vetrixy-asaas-return' || data.reference !== reference) return;
    refreshPaymentStatus();
  });

  window.confirmConsulta = function (...args) {
    const isScheduled = typeof consultFlow !== 'undefined' && consultFlow === 'agendado';
    if (!isScheduled) return originalConfirm.apply(this, args);
    if (paymentConfirmed) {
      if (checkoutBusy) return;
      checkoutBusy = true;
      setButton('SALVANDO TRIAGEM…', true);
      return submitPaidIntake()
        .then(() => {
          paymentConfirmed = false;
          window.VETRIXY_PAYMENT_CONFIRMED = true;
          try { return originalConfirm.apply(this, args); }
          finally { window.VETRIXY_PAYMENT_CONFIRMED = false; }
        })
        .catch(error => {
          setButton('PAGAMENTO CONFIRMADO — TENTAR ENVIO', false);
          window.alert(error.message || 'O pagamento foi confirmado, mas não conseguimos registrar a triagem. Tente novamente.');
        })
        .finally(() => { checkoutBusy = false; });
    }
    if (reference) return refreshPaymentStatus();
    return beginCheckout();
  };
})();

