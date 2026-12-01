// My team (or People, for Admins): the roster with role and team tags.
import { $, node, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { scope, startLoad, state, teamLabel } from '../core/state.js';
import { personHandle, roleLabels } from '../core/labels.js';
import { showPage } from './navigation.js';
import { teamTag } from './project-team.js';
import { openUserRoles } from './users-teams.js';

function personRow(person) {
  const row = node('li', 'team-member');
  const identity = node('div');
  identity.append(node('strong', '', person.name), node('span', 'muted', personHandle(person)));
  const tags = node('span', 'team-tags');
  if (person.role && person.role !== 'developer') tags.append(node('span', 'role-tag', roleLabels[person.role] || person.role));
  tags.append(teamTag(person.team));
  if (scope('users.assignRole')) {
    const edit = node('button', 'secondary', 'Manage');
    edit.type = 'button';
    edit.setAttribute('aria-label', 'Manage ' + person.name);
    edit.addEventListener('click', () => openUserRoles(person.workerId || person.username));
    tags.append(edit);
  }
  row.append(identity, tags);
  return row;
}

export function renderPeople() {
  const { admin, team, members } = state.people;
  const creation = scope('users.create');
  $('new-user').hidden = !creation || (creation === 'team' && !team);
  const filter = admin ? $('people-filter').value : 'all';
  const visible = filter === 'all' ? members : members.filter((person) => (person.team || 'unassigned') === filter);
  $('people-title').textContent = admin ? 'People' : 'My team';
  $('people-filter-label').hidden = !admin;
  $('people-summary').textContent = admin ? members.length + ' people' : teamLabel(team) || 'No team assigned';
  $('people-list').replaceChildren(...visible.map(personRow));
  message($('people-status'), visible.length ? '' : (!admin && !team
    ? 'An Admin can assign you to a team.' : 'No members match this view.'));
}

export async function openPeople() {
  if (!state.user) return;
  const load = startLoad();
  showPage('people');
  $('people-title').textContent = $('people-nav-label').textContent;
  $('people-summary').textContent = '';
  $('people-filter-label').hidden = true;
  $('people-filter').value = 'all';
  $('people-list').replaceChildren();
  message($('people-status'), 'Loading members…');
  try {
    const { data } = await request('/api/people', { signal: load.signal });
    if (load.signal.aborted) return;
    state.people = data;
    renderPeople();
  } catch (error) {
    if (!load.signal.aborted) handleFailure(error, 'people-status');
  }
}

export function initPeople() {
  $('people-nav').addEventListener('click', openPeople);
  $('people-filter').addEventListener('change', () => { if (state.people) renderPeople(); });
}
