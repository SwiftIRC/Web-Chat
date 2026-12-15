// Modal dialogs. The browser's own <dialog> handles focus and Escape.
import { el, iconButton } from './dom.js';

/** Each action is {label, kind, run}. Returning false from run keeps the dialog open. */
export function openDialog({ title, body, actions = [], onClose, wide = false }) {
  const content = el('div', { class: 'dialog-body' }, body);
  const status = el('p', { class: 'form-status', role: 'status' });
  const close = () => dialog.close();
  const form = el('form', {
    method: 'dialog', novalidate: true,
    async onsubmit(event) {
      event.preventDefault();
      const action = actions[Number(event.submitter?.dataset.action ?? 0)];
      const buttons = [...form.querySelectorAll('.dialog-actions button')];
      buttons.forEach(b => { b.disabled = true; });
      let result = false;
      try {
        result = await action?.run?.(api);
      } catch (error) {
        console.error(error);
        api.say('Something went wrong. Close this and try again.');
      } finally {
        buttons.forEach(b => { b.disabled = false; });
      }
      if (result !== false) close();
    },
  },
  el('header', { class: 'dialog-header' }, el('h2', {}, title), iconButton('close', 'Close', { onclick: close })),
  content, status,
  actions.length ? el('footer', { class: 'dialog-actions' }, actions.map((a, i) =>
    el('button', { type: 'submit', class: `button ${a.kind ?? ''}`, data: { action: i } }, a.label))) : null);
  const dialog = el('dialog', { class: wide ? 'wide' : '', 'aria-label': title }, form);
  const api = {
    dialog, close,
    say(text, kind = 'error') { status.textContent = text; status.dataset.kind = kind; },
    setBody(...nodes) { content.replaceChildren(...nodes.flat().filter(Boolean)); },
  };
  dialog.addEventListener('close', () => {
    // Passwords should not linger in the page.
    for (const input of dialog.querySelectorAll('input')) input.value = '';
    dialog.remove();
    onClose?.();
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector('[autofocus], .dialog-body input, .dialog-body button, .dialog-actions button')?.focus();
  return api;
}

export const confirmDialog = ({ title, text, label, kind = 'danger', run }) =>
  openDialog({ title, body: el('p', {}, text), actions: [{ label, kind, run }, { label: 'Cancel' }] });

// Any name can be used with an account, so long as nobody else has registered it.
export const accountField = (name, value = '') =>
  field('Account name (optional)', { name, value, maxlength: 30, autocapitalize: 'off', spellcheck: 'false' }, 'Only if it’s different from the name you’re using.');

let nextField = 1;
export function field(label, props, hint) {
  const id = `field-${nextField++}`;
  return el('div', { class: 'field' }, el('label', { for: id }, label),
    el('input', { id, autocomplete: 'off', ...props, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}) }),
    hint ? el('p', { class: 'hint', id: `${id}-hint` }, hint) : null);
}
