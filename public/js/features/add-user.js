// Add user. Admin: any team and role. Team Lead: own team, Developer only.
// The person signs in with their worker ID (or "p<ID>") and the starting
// password, then must choose their own password.
import { $, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { openForm, submitForm } from '../core/forms.js';
import { scope, state, teamLabel } from '../core/state.js';
import { roleLabels } from '../core/labels.js';
import { usernameForWorkerId, isWorkerId } from '/shared/worker-id.js';
import { openPeople } from './people.js';

function showUsername() {
  const value = $('new-user-worker-id').value.trim();
  $('new-user-username').textContent = isWorkerId(value) ? 'Username: ' + usernameForWorkerId(value) : 'Username: p + ID';
}

function openUserForm() {
  const creation = scope('users.create');
  if (!creation) return;
  openForm('user-dialog', 'user-form', 'user-error');
  showUsername();
  const fixedTeam = creation === 'team';
  $('user-placement').hidden = fixedTeam;
  $('new-user-team').disabled = fixedTeam;
  $('new-user-role').disabled = fixedTeam;
  $('user-context').textContent = (fixedTeam
    ? 'The new user joins your team, ' + (teamLabel(state.user.team) || 'your team') + ', as ' + roleLabels.developer + '. '
    : 'Choose the team and TaigAYA role. ') +
    'They sign in with their ID and the starting password, then choose their own password.';
  const filter = $('people-filter').value;
  if (!fixedTeam && state.view === 'people' && filter !== 'all' && filter !== 'unassigned') {
    $('new-user-team').value = filter;
  }
}

function submitUser(event) {
  event.preventDefault();
  submitForm(event.currentTarget, 'user-error', async (values) => {
    const body = { ...values };
    if (scope('users.create') === 'team') {
      delete body.team;
      delete body.role;
    } else {
      body.team = values.team || null;
    }
    const { data } = await request('/api/users', { method: 'POST', body });
    $('user-dialog').close();
    const note = 'Created ID ' + data.workerId + ' (' + data.username + ') · ' + roleLabels[data.role] + ' · ' +
      (teamLabel(data.team) || 'No team') + '. They sign in with the starting password.';
    if (state.view === 'people') {
      await openPeople();
      message($('people-status'), note);
    } else if (state.view === 'roles') {
      message($('role-feedback'), note);
    }
  });
}

export function initAddUser() {
  $('new-user').addEventListener('click', openUserForm);
  $('roles-new-user').addEventListener('click', openUserForm);
  $('new-user-worker-id').addEventListener('input', showUsername);
  $('user-form').addEventListener('submit', submitUser);
}
