// Dialog forms: open, submit with busy state, close buttons.
import { $, message } from './dom.js';
import { handleFailure } from './feedback.js';

export function openForm(dialogId, formId, errorId) {
  $(formId).reset();
  message($(errorId), '');
  $(dialogId).showModal();
}

// Disables the form while `work(values)` runs and shows its error in `errorId`.
export async function submitForm(form, errorId, work) {
  const dialog = form.closest('dialog');
  if (dialog.dataset.busy) return;
  const values = Object.fromEntries(new FormData(form));
  const controls = [...form.querySelectorAll('button, input, select, textarea')];
  dialog.dataset.busy = 'true';
  controls.forEach((control) => { control.disabled = true; });
  message($(errorId), '');
  try {
    await work(values);
  } catch (error) {
    handleFailure(error, errorId);
  } finally {
    controls.forEach((control) => { control.disabled = false; });
    delete dialog.dataset.busy;
  }
}

// Busy dialogs ignore Escape and Cancel buttons.
export function initDialogs() {
  for (const id of ['mission-dialog', 'project-dialog', 'team-dialog', 'user-dialog']) {
    $(id).addEventListener('cancel', (event) => { if ($(id).dataset.busy) event.preventDefault(); });
  }
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => {
      const dialog = $(button.dataset.close);
      if (!dialog.dataset.busy) dialog.close();
    });
  }
}
