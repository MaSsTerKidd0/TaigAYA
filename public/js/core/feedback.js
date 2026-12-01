// Shows request errors. Sign-out and the password screen are registered by
// main.js, so this module does not depend on any feature.
import { $, message } from './dom.js';

const handlers = { signedOut: () => {}, passwordRequired: () => {} };

export function onSignedOut(handler) {
  handlers.signedOut = handler;
}

export function onPasswordRequired(handler) {
  handlers.passwordRequired = handler;
}

// `target` is the id of the element that shows the error.
export function handleFailure(error, target) {
  if (error.name === 'AbortError') return;
  if (error.status === 401) return handlers.signedOut(error.message);
  if (error.code === 'password_change_required') return handlers.passwordRequired();
  const text = error instanceof TypeError ? 'Could not reach the dashboard server. Try again.' : error.message;
  if (target === 'dashboard-error') {
    const banner = $(target);
    banner.querySelector('p').textContent = text;
    banner.hidden = false;
  } else {
    message($(target), text);
  }
}
