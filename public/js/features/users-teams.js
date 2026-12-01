// Users & teams (Admin): manage teams, and find an account to set its role and team.
import { $, node, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { scope, state, teamLabel } from '../core/state.js';
import { loadTeams } from '../core/teams.js';
import { personHandle, roleLabels } from '../core/labels.js';
import { showPage } from './navigation.js';

function teamRow(team, manage) {
  const row = node('li', 'team-member');
  if (!manage) {
    row.append(node('strong', '', team.name));
    return row;
  }
  const form = node('form', 'member-role team-rename');
  const name = node('input');
  Object.assign(name, { name: 'name', value: team.name, maxLength: 60, required: true });
  name.setAttribute('aria-label', 'Name for team ' + team.name);
  const save = node('button', 'secondary', 'Rename');
  save.type = 'submit';
  save.disabled = true;
  name.addEventListener('input', () => { save.disabled = !name.value.trim() || name.value.trim() === team.name; });
  form.append(name, save);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    message($('teams-feedback'), '');
    try {
      await request('/api/teams/' + encodeURIComponent(team.id), { method: 'PATCH', body: { name: name.value } });
      await loadTeams();
      renderTeams();
      message($('teams-feedback'), 'Team renamed to ' + teamLabel(team.id) + '.');
    } catch (error) {
      handleFailure(error, 'teams-feedback');
      save.disabled = false;
    }
  });
  row.append(form);
  return row;
}

function renderTeams() {
  const manage = scope('teams.manage');
  $('team-create').hidden = !manage;
  $('teams-summary').textContent = state.teams.length + (state.teams.length === 1 ? ' team' : ' teams');
  $('teams-list').replaceChildren(...state.teams.map((team) => teamRow(team, manage)));
}

function renderRoleTarget(target) {
  state.roleTarget = target;
  $('role-choice').value = target.role;
  $('role-edit').hidden = !target.editable;
  $('account-team-choice').value = target.team || '';
  $('account-team-edit').hidden = false;
  message($('role-result'), target.name + ' (' + personHandle(target) + ') · ' + roleLabels[target.role] + ' · ' +
    (teamLabel(target.team) || 'No team') + (target.editable ? '' : ' · Protected role'));
}

// `lookup` is a worker ID or a username to look up right away.
export function openUserRoles(lookup) {
  if (!scope('users.assignRole')) return;
  state.load?.abort();
  showPage('roles');
  state.roleTarget = null;
  $('role-lookup').reset();
  $('role-edit').hidden = true;
  $('account-team-edit').hidden = true;
  message($('role-result'), '');
  message($('role-feedback'), '');
  renderTeams();
  $('role-username').focus();
  if (lookup) {
    $('role-username').value = lookup;
    $('role-lookup').requestSubmit();
  }
}

async function findAccount(event) {
  event.preventDefault();
  const submit = event.currentTarget.querySelector('button');
  const account = state.user;
  const query = new URLSearchParams({ username: $('role-username').value.trim() });
  submit.disabled = true;
  $('role-edit').hidden = true;
  $('account-team-edit').hidden = true;
  state.roleTarget = null;
  message($('role-result'), '');
  message($('role-feedback'), 'Looking up account…');
  try {
    const { data } = await request('/api/admin/users?' + query);
    if (state.user === account && state.view === 'roles') {
      renderRoleTarget(data);
      message($('role-feedback'), '');
    }
  } catch (error) {
    if (state.user === account && state.view === 'roles') handleFailure(error, 'role-feedback');
  } finally {
    submit.disabled = false;
  }
}

async function saveAccountField(event, field, value) {
  event.preventDefault();
  const target = state.roleTarget;
  if (!target || (field === 'role' && !target.editable) || $('role-save').disabled) return;
  const controls = [$('role-save'), $('account-team-save'), $('role-lookup').querySelector('button')];
  controls.forEach((control) => { control.disabled = true; });
  message($('role-feedback'), '');
  try {
    const { data } = await request('/api/admin/users/' + target.id + '/' + field, {
      method: 'PUT', body: { username: target.username, [field]: value },
    });
    if (state.roleTarget === target) {
      renderRoleTarget(data);
      message($('role-feedback'), (field === 'role' ? 'Role' : 'Team') + ' saved for ' + personHandle(data) + '.');
    }
  } catch (error) {
    if (state.roleTarget === target) handleFailure(error, 'role-feedback');
  } finally {
    controls.forEach((control) => { control.disabled = false; });
  }
}

async function createTeam(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  submit.disabled = true;
  message($('teams-feedback'), '');
  try {
    const { data } = await request('/api/teams', { method: 'POST', body: { name: $('team-create-name').value } });
    form.reset();
    await loadTeams();
    renderTeams();
    message($('teams-feedback'), 'Created team ' + data.name + '.');
  } catch (error) {
    handleFailure(error, 'teams-feedback');
  } finally {
    submit.disabled = false;
  }
}

export function initUsersTeams() {
  $('user-roles').addEventListener('click', () => openUserRoles());
  $('role-lookup').addEventListener('submit', findAccount);
  $('role-edit').addEventListener('submit', (event) => saveAccountField(event, 'role', $('role-choice').value));
  $('account-team-edit').addEventListener('submit', (event) => saveAccountField(event, 'team', $('account-team-choice').value || null));
  $('team-create').addEventListener('submit', createTeam);
}
