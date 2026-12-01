// First sign-in: replace the shared starting password before anything else.
import { $, node, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { brokenPasswordRules, passwordRules } from '/shared/password-policy.js';
import { signOut } from './login.js';

let afterChange = () => {};

function renderRules() {
  const value = $('new-password').value;
  for (const rule of passwordRules) {
    $('rule-' + rule.id).dataset.met = String(rule.test(value));
  }
}

export function showPasswordChange() {
  for (const id of ['login', 'workspace', 'boot']) $(id).hidden = true;
  $('password-change-form').reset();
  renderRules();
  message($('password-change-error'), '');
  $('password-change').hidden = false;
  $('new-password').focus();
}

export function initPasswordChange({ onChanged }) {
  afterChange = onChanged;
  $('password-rules').replaceChildren(...passwordRules.map((rule) => {
    const item = node('li', '', rule.label);
    item.id = 'rule-' + rule.id;
    return item;
  }));
  $('new-password').addEventListener('input', renderRules);

  $('password-change-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = $('new-password').value;
    const broken = brokenPasswordRules(password);
    if (broken.length) return message($('password-change-error'), 'The password needs: ' + broken.join(', ').toLowerCase() + '.');
    if (password !== $('confirm-password').value) return message($('password-change-error'), 'The two passwords do not match.');
    $('password-change-submit').disabled = true;
    message($('password-change-error'), '');
    try {
      await request('/session/password', { method: 'POST', body: { password } });
      $('password-change-form').reset();
      $('password-change').hidden = true;
      await afterChange();
    } catch (error) {
      handleFailure(error, 'password-change-error');
    } finally {
      $('password-change-submit').disabled = false;
    }
  });

  $('password-change-cancel').addEventListener('click', async () => {
    try {
      await signOut();
    } catch (error) {
      handleFailure(error, 'password-change-error');
    }
  });
}
