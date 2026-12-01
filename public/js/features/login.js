// Sign-in screen (with its theme picker) and sign-out.
import { $, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { state } from '../core/state.js';
import { applyTheme, storedTheme } from '../core/theme.js';
import { analytics, profile } from './panels.js';

function hideApp() {
  state.load?.abort();
  state.detailLoad?.abort();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  profile.setUser(null);
  Object.assign(state, { user: null, projects: [], project: null, items: [], selected: null, roleTarget: null, people: null });
  for (const id of ['workspace', 'user-roles', 'analytics-nav', 'people-nav', 'boot', 'password-change']) $(id).hidden = true;
  analytics.reset();
}

export function showLogin(error = '') {
  hideApp();
  $('login-theme').value = storedTheme();
  $('login').hidden = false;
  message($('login-error'), error);
  $('username').focus();
}

export async function signOut() {
  await request('/session', { method: 'DELETE' });
  showLogin();
}

// `afterSignIn(result)` gets { mustChangePassword } from the server.
export function initLogin({ loginType, afterSignIn }) {
  if (loginType === 'ldap') $('login-hint').textContent = 'Use your network (LDAP) account. The admin can also use a local account.';

  $('login-theme').addEventListener('change', (event) => applyTheme(event.target.value));

  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    $('login-submit').disabled = true;
    message($('login-error'), '');
    try {
      const { data } = await request('/session', { method: 'POST', body: Object.fromEntries(fields) });
      $('password').value = '';
      $('login').hidden = true;
      await afterSignIn(data);
    } catch (error) {
      $('password').value = '';
      handleFailure(error, 'login-error');
    } finally {
      $('login-submit').disabled = false;
    }
  });

  $('sign-out').addEventListener('click', async () => {
    $('sign-out').disabled = true;
    try {
      await signOut();
    } catch (error) {
      handleFailure(error, 'dashboard-error');
    } finally {
      $('sign-out').disabled = false;
    }
  });
}
