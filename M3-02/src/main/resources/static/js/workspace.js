const current = location.pathname;
const sidebar = document.getElementById('workspace-navigation');
const toggle = document.getElementById('menu-toggle');
const close = document.getElementById('menu-close');
const backdrop = document.getElementById('menu-backdrop');
const mobile = matchMedia('(max-width: 900px)');
const currentFilter = new URLSearchParams(location.search).get('estado');
for (const link of sidebar.querySelectorAll('.nav-links a')) {
  const url = new URL(link.href);
  const target = url.pathname;
  if (link.dataset.navMatch === 'query') {
    // Two operator links share a path: "Por revisar" (?estado=revisar) and the full list (any other filter or a detail).
    const linkFilter = url.searchParams.get('estado');
    const active = linkFilter ? current === target && currentFilter === linkFilter
      : current.startsWith(target) && currentFilter !== 'revisar';
    if (active) link.setAttribute('aria-current', 'page');
    continue;
  }
  if (current === target || current.startsWith(target + '/') ||
      (target === '/ui/documents' && /^\/ui\/drivers\/[^/]+\/documents/.test(current))) {
    link.setAttribute('aria-current', 'page');
  }
}
function setOpen(open, restoreFocus = false) {
  const expanded = mobile.matches && open;
  document.body.classList.toggle('menu-open', expanded);
  toggle.setAttribute('aria-expanded', String(expanded));
  sidebar.inert = mobile.matches && !expanded;
  backdrop.hidden = !expanded;
  if (expanded) close.focus();
  else if (restoreFocus) toggle.focus();
}
toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
close.addEventListener('click', () => setOpen(false, true));
backdrop.addEventListener('click', () => setOpen(false, true));
sidebar.addEventListener('keydown', event => {
  if (!mobile.matches || toggle.getAttribute('aria-expanded') !== 'true') return;
  if (event.key === 'Escape') { event.preventDefault(); setOpen(false, true); }
  if (event.key === 'Tab') {
    const items = [...sidebar.querySelectorAll('a,button')].filter(item => item.offsetParent !== null);
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});
mobile.addEventListener('change', () => setOpen(false));
setOpen(false);

for (const form of document.querySelectorAll('[data-document-review-form]')) {
  const decision = form.querySelector('[data-document-review-decision]');
  const reason = form.querySelector('[data-document-review-reason]');
  const reasonContainer = form.querySelector('[data-document-review-reason-container]');
  const label = form.querySelector('[data-document-review-reason-label]');
  const hint = form.querySelector('[data-document-review-reason-hint]');
  const updateReasonRequirement = () => {
    const required = decision.value !== 'APPROVED';
    reasonContainer.hidden = !required;
    reason.required = required;
    reason.setAttribute('aria-required', String(required));
    label.textContent = required ? 'Motivo de la decisión *' : 'Motivo de la decisión (opcional)';
    hint.textContent = required
      ? 'Obligatorio para observar o rechazar un documento.'
      : 'Opcional al aprobar.';
  };
  decision.addEventListener('change', updateReasonRequirement);
  updateReasonRequirement();
}

// Ayuda en pantalla; M3 vuelve a comprobar los mismos datos antes de guardarlos.
for (const form of document.querySelectorAll('[data-document-form]')) {
  const number = form.querySelector('[data-document-number]');
  const issuer = form.querySelector('[data-document-issuer]');
  const issued = form.querySelector('[data-document-issued]');
  const expiry = form.querySelector('[data-document-expiry]');
  const validate = () => {
    const value = number.value.trim();
    const validNumber = /^(?=.*[0-9])[\p{L}\p{N} ./_-]{3,80}$/u.test(value);
    number.setCustomValidity(value && !validNumber
      ? 'Ingresá de 3 a 80 caracteres e incluí al menos un número. Usá letras, espacios, puntos, guiones o barras.' : '');
    if (issuer) {
      const name = issuer.value.trim();
      const validIssuer = /^(?=.*\p{L})[\p{L}\p{N} .,'&/-]{2,100}$/u.test(name);
      issuer.setCustomValidity(name && !validIssuer ? 'La entidad emisora debe contener letras.' : '');
    }
    issued.setCustomValidity(issued.value && issued.max && issued.value > issued.max
      ? 'La fecha de emisión no puede ser futura.' : '');
    expiry.setCustomValidity(issued.value && expiry.value && expiry.value <= issued.value
      ? 'El vencimiento debe ser posterior a la emisión.' : '');
  };
  form.addEventListener('input', validate);
  form.addEventListener('change', validate);
  validate();
}
