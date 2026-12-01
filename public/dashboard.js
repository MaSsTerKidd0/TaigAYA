import { createProfile } from './profile.js';
import { createAnalytics } from './analytics.js';

const $ = (id) => document.getElementById(id);
const detail = $('detail');
const types = {
  userstories: { label: 'Mission', plural: 'Missions', statuses: 'us_statuses', view: 'view_us', edit: 'modify_us' },
  tasks: { label: 'Task', plural: 'Tasks', statuses: 'task_statuses', view: 'view_tasks', edit: 'modify_task' },
  issues: { label: 'Issue', plural: 'Issues', statuses: 'issue_statuses', view: 'view_issues', edit: 'modify_issue' },
};
const filterTitles = {
  all: 'Work items', open: 'Open work', mine: 'My open work', attention: 'Work needing attention',
  blocked: 'Blocked work', overdue: 'Overdue work', done: 'Completed work',
};
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const pageSize = 8;
// Display names only; ids match access.js.
const roleLabels = { developer: 'מפתח', 'team-lead': 'ראש צוות', admin: 'אדמין' };
// Taiga project role name -> label. Taiga keeps the English names.
const projectRoleLabels = { Developer: 'מפתח', 'Project Lead': 'ראש פרויקט' };
const projectRoleLabel = (name) => projectRoleLabels[name] || name;
const state = {
  user: null, projects: [], project: null, items: [], filter: 'all', page: 1,
  load: null, detailLoad: null, selected: null, saving: false, view: 'projects',
  roleTarget: null, people: null, teams: [],
};

const teamLabel = (id) => state.teams.find((team) => team.id === id)?.name;
// Capability scope from the server ('all', 'team') or undefined. See access.js.
const scope = (capability) => state.user?.capabilities?.[capability];

function fillTeamOptions(select, leading) {
  const value = select.value;
  select.replaceChildren(...leading.map(([id, label]) => new Option(label, id)),
    ...state.teams.map((team) => new Option(team.name, team.id)));
  if ([...select.options].some((option) => option.value === value)) select.value = value;
}

function renderTeamOptions() {
  fillTeamOptions($('people-filter'), [['all', 'All teams']]);
  $('people-filter').add(new Option('No team', 'unassigned'));
  fillTeamOptions($('account-team-choice'), [['', 'No team']]);
  fillTeamOptions($('new-user-team'), [['', 'No team']]);
}

async function loadTeams(signal) {
  const { data } = await request('/api/teams', { signal });
  state.teams = data;
  renderTeamOptions();
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function message(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

async function request(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(path, {
    method, signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.message || data._error_message || 'Taiga could not complete that request.');
    error.status = response.status;
    error.versionConflict = response.status === 400 && Boolean(data.version);
    throw error;
  }
  return { data, next: response.headers.get('X-Taiga-Next-Page') };
}

async function list(path, filters, signal) {
  const query = new URLSearchParams(filters);
  const items = [];
  let page = 1;
  do {
    query.set('page', page);
    const result = await request(`/api/${path}?${query}`, { signal });
    items.push(...result.data);
    if (!result.next) break;
    const next = Number(result.next);
    if (next <= page) throw new Error('Taiga returned an invalid next page.');
    page = next;
  } while (true);
  return items;
}

function showLogin(error = '') {
  state.load?.abort();
  state.detailLoad?.abort();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  profile.setUser(null);
  Object.assign(state, { user: null, projects: [], project: null, items: [], selected: null });
  $('workspace').hidden = true;
  $('user-roles').hidden = true;
  $('analytics-nav').hidden = true;
  analytics.reset();
  $('people-nav').hidden = true;
  state.roleTarget = null;
  state.people = null;
  $('boot').hidden = true;
  $('login').hidden = false;
  message($('login-error'), error);
  $('username').focus();
}

function handleFailure(error, target) {
  if (error.name === 'AbortError') return;
  if (error.status === 401) return showLogin(error.message);
  const text = error instanceof TypeError ? 'Could not reach the dashboard server. Try again.' : error.message;
  if (target === 'dashboard-error') {
    const banner = $(target);
    banner.querySelector('p').textContent = text;
    banner.hidden = false;
  } else {
    message($(target), text);
  }
}

function enabledTypes(project) {
  const includesWork = project.is_backlog_activated || project.is_kanban_activated;
  const enabled = { userstories: includesWork, tasks: includesWork, issues: project.is_issues_activated };
  return Object.keys(types).filter((type) => enabled[type] && project.my_permissions?.includes(types[type].view));
}

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

function formatDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '—';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? '—' : dateFormatter.format(date);
}

function belongsToMe(item) {
  return item.assigned_to === state.user.id || Boolean(item.assigned_users?.includes(state.user.id));
}

function overdue(item) {
  return !item.is_closed && Boolean(item.due_date && item.due_date < today());
}

const matchesFilter = {
  all: () => true,
  open: (item) => !item.is_closed,
  mine: (item) => !item.is_closed && belongsToMe(item),
  attention: (item) => !item.is_closed && (item.is_blocked || overdue(item)),
  blocked: (item) => !item.is_closed && item.is_blocked,
  overdue,
  done: (item) => item.is_closed,
};

function matchesSearch(item, query) {
  return `${item.subject} #${item.ref} ${item.assigned_to_extra_info?.full_name_display || ''}`.toLocaleLowerCase().includes(query);
}

function setFilter(filter) {
  state.filter = filter;
  state.page = 1;
  renderWork();
}

function resetFilters() {
  $('search').value = '';
  $('type-filter').value = 'all';
  setFilter('all');
}

function renderWork() {
  if (!state.project) return;
  const query = $('search').value.trim().toLocaleLowerCase();
  const type = $('type-filter').value;
  const matching = state.items.filter((item) => matchesFilter[state.filter](item) &&
    (type === 'all' || item.kind === type) && matchesSearch(item, query));
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * pageSize;
  $('items').replaceChildren(...matching.slice(start, start + pageSize).map(itemRow));
  $('work-title').textContent = filterTitles[state.filter];
  $('work-count').textContent = matching.length;
  $('reset-filters').hidden = !query && type === 'all' && state.filter === 'all';
  $('table-scroll').hidden = matching.length === 0;
  message($('work-empty'), matching.length ? '' : query || state.filter !== 'all' || type !== 'all'
    ? 'No work items match these filters.' : 'There are no work items to show for this project.');
  $('pages').hidden = pages === 1;
  $('previous').disabled = state.page === 1;
  $('next').disabled = state.page === pages;
  $('page-label').textContent = `Page ${state.page} of ${pages}`;

  for (const button of document.querySelectorAll('[data-filter]')) {
    const active = button.dataset.filter === state.filter;
    if (!button.classList.contains('nav-item')) button.setAttribute('aria-pressed', String(active));
    else if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function assignee(item) {
  const primary = item.assigned_to;
  const assigned = new Set(item.assigned_users || []);
  if (primary) assigned.add(primary);
  if (!assigned.size) return 'Unassigned';
  const name = item.assigned_to_extra_info?.full_name_display || item.assigned_to_extra_info?.username;
  if (name) return name + (assigned.size > 1 ? ` +${assigned.size - 1}` : '');
  return `${assigned.size} assigned`;
}

function itemRow(item) {
  const row = node('tr');
  const subject = node('td');
  const title = node('button', 'item-title', item.subject);
  title.type = 'button';
  title.addEventListener('click', () => openDetail(item));
  subject.append(title, node('span', 'item-meta', `#${item.ref} · ${types[item.kind].label}`));
  const statusCell = node('td');
  const statusClass = item.is_closed ? ' done' : item.is_blocked ? ' blocked' : '';
  statusCell.append(node('span', `status-pill${statusClass}`, item.status_extra_info?.name || '—'));
  const due = node('td', overdue(item) ? 'due-overdue' : '', formatDate(item.due_date));
  row.append(subject, statusCell, node('td', '', assignee(item)), due);
  return row;
}

function sortItems(items) {
  return items.sort((first, second) => {
    const rank = (item) => Number(item.is_closed) * 4 - Number(matchesFilter.attention(item)) * 2 - Number(belongsToMe(item));
    return rank(first) - rank(second) || (second.modified_date || '').localeCompare(first.modified_date || '') || second.ref - first.ref;
  });
}

function renderProject() {
  $('project-title').textContent = state.project.name;
  $('account-role').textContent = state.user.can_create_projects ? state.user.role_label
    : projectRoleLabel(state.project.members?.find((member) => member.id === state.user.id)?.role_name) || 'Project member';
  $('team-activity').hidden = !state.project.my_permissions?.includes('view_us');
  $('new-mission').hidden = !enabledTypes(state.project).includes('userstories') ||
    !state.project.my_permissions?.some((permission) => ['add_us', 'add_us_to_project'].includes(permission));
  const counts = Object.fromEntries(Object.entries(matchesFilter).map(([key, match]) => [key, state.items.filter(match).length]));
  for (const name of ['open', 'mine', 'attention', 'done', 'blocked', 'overdue']) {
    $(`${name}-count`).textContent = counts[name];
  }
  $('project-summary').textContent = `${counts.all} ${counts.all === 1 ? 'work item' : 'work items'} · ${counts.open} open`;
  const percent = counts.all ? Math.round(counts.done / counts.all * 100) : 0;
  $('progress-percent').textContent = `${percent}%`;
  $('project-progress').value = percent;
  $('progress-label').textContent = `${counts.done} of ${counts.all} completed`;
  renderWork();
}

async function loadProject(id, { reset = false } = {}) {
  state.load?.abort();
  const load = new AbortController();
  state.load = load;
  const signal = load.signal;
  $('dashboard-error').hidden = true;
  const switching = reset || state.project?.id !== id;
  if (switching) {
    state.project = null;
    state.items = [];
    message($('mission-confirmation'), '');
    $('project-dashboard').hidden = true;
    $('team-activity').hidden = true;
    message($('dashboard-state'), 'Loading project work…');
  }
  $('refresh').disabled = true;

  try {
    const { data: project } = await request(`/api/projects/${id}`, { signal });
    const available = enabledTypes(project);
    const groups = await Promise.all(available.map(async (kind) => {
      const items = await list(kind, { project: id }, signal);
      return items.map((item) => ({ ...item, kind, is_closed: Boolean(item.is_closed ?? item.status_extra_info?.is_closed) }));
    }));
    if (signal.aborted) return;
    state.project = project;
    state.items = sortItems(groups.flat());
    const typeSelect = $('type-filter');
    const oldType = switching ? 'all' : typeSelect.value;
    typeSelect.replaceChildren(new Option('All types', 'all'), ...available.map((kind) => new Option(types[kind].plural, kind)));
    typeSelect.value = available.includes(oldType) ? oldType : 'all';
    if (switching) resetFilters();
    renderProject();
    message($('dashboard-state'), '');
    $('project-dashboard').hidden = false;
  } catch (error) {
    if (!signal.aborted) {
      message($('dashboard-state'), '');
      handleFailure(error, 'dashboard-error');
    }
  } finally {
    if (state.load === load) $('refresh').disabled = false;
  }
}

function showPage(view) {
  state.view = view;
  profile.stopActivity();
  $('dashboard-error').hidden = true;
  message($('dashboard-state'), '');
  $('projects-page').hidden = view !== 'projects';
  $('profile-page').hidden = view !== 'profile';
  $('activity-page').hidden = view !== 'activity';
  $('roles-page').hidden = view !== 'roles';
  $('analytics-page').hidden = view !== 'analytics';
  $('people-page').hidden = view !== 'people';
  $('project-dashboard').hidden = view !== 'project' || !state.project;
  const inProject = view === 'project' || view === 'activity';
  $('project-controls').hidden = !inProject;
  $('views').hidden = !inProject;
  $('page-name').textContent = {
    projects: 'My projects', profile: 'My profile', project: 'Project dashboard', activity: 'Team activity', roles: 'User roles',
    people: $('people-nav-label').textContent, analytics: 'Analytics',
  }[view];
  for (const [id, page] of [['my-projects', 'projects'], ['my-profile', 'profile'], ['team-activity', 'activity'],
    ['user-roles', 'roles'], ['people-nav', 'people'], ['analytics-nav', 'analytics']]) {
    if (page === view) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  }
  for (const button of $('views').querySelectorAll('[data-filter]')) {
    if (view === 'project' && state.filter === button.dataset.filter) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (!inProject) $('account-role').textContent = state.user?.role_label || '';
}

function renderProjects() {
  $('projects-summary').textContent = state.projects.length + (state.projects.length === 1 ? ' assigned project' : ' assigned projects');
  $('projects-empty').hidden = Boolean(state.projects.length);
  $('new-project').hidden = !state.user?.can_create_projects;
  $('project-list').replaceChildren(...state.projects.map((project) => {
    const card = node('article', 'panel project-card');
    const name = node('h2', '', project.name);
    const open = node('button', 'secondary', 'Open project');
    open.type = 'button';
    open.setAttribute('aria-label', 'Open ' + project.name);
    open.addEventListener('click', () => openProject(project.id));
    card.append(name, node('p', 'muted', project.description || ''), open);
    return card;
  }));
}

function showProjects() {
  state.load?.abort();
  showPage('projects');
  renderProjects();
}

function openProject(id) {
  $('project-select').value = String(id);
  showPage('project');
  return loadProject(id, { reset: state.project?.id !== id });
}

function openProfile() {
  if (!state.user) return;
  state.load?.abort();
  showPage('profile');
  profile.openActivity('profile', state.projects, state.project);
}

function openTeamActivity() {
  if (!state.project) return;
  state.load?.abort();
  showPage('activity');
  $('activity-project-name').textContent = state.project.name;
  profile.openActivity('team', state.projects, state.project);
}

function teamTag(team) {
  return node('span', 'team-tag' + (team ? '' : ' no-team'), teamLabel(team) || 'No team');
}

function renderPeople() {
  const { admin, team, members } = state.people;
  const creation = scope('users.create');
  $('new-user').hidden = !creation || (creation === 'team' && !team);
  const filter = admin ? $('people-filter').value : 'all';
  const visible = filter === 'all' ? members : members.filter((person) => (person.team || 'unassigned') === filter);
  $('people-title').textContent = admin ? 'People' : 'My team';
  $('people-filter-label').hidden = !admin;
  $('people-summary').textContent = admin ? members.length + ' people' : teamLabel(team) || 'No team assigned';
  $('people-list').replaceChildren(...visible.map((person) => {
    const row = node('li', 'team-member');
    const identity = node('div');
    identity.append(node('strong', '', person.name), node('span', 'muted', '@' + person.username + ' · ID ' + person.id));
    const tags = node('span', 'team-tags');
    if (person.role && person.role !== 'developer') tags.append(node('span', 'role-tag', roleLabels[person.role] || person.role));
    tags.append(teamTag(person.team));
    if (scope('users.assignRole')) {
      const edit = node('button', 'secondary', 'Manage');
      edit.type = 'button';
      edit.setAttribute('aria-label', 'Manage ' + person.username);
      edit.addEventListener('click', () => openUserRoles(person.username));
      tags.append(edit);
    }
    row.append(identity, tags);
    return row;
  }));
  message($('people-status'), visible.length ? '' : (!admin && !team
    ? 'An Admin can assign you to a team.' : 'No members match this view.'));
}

async function openPeople() {
  if (!state.user) return;
  state.load?.abort();
  const load = new AbortController();
  state.load = load;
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

function openUserRoles(username) {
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
  if (username) {
    $('role-username').value = username;
    $('role-lookup').requestSubmit();
  }
}

function openAnalytics({ reset = false } = {}) {
  if (!scope('analytics.view')) return;
  state.load?.abort();
  const load = new AbortController();
  state.load = load;
  if (reset) analytics.reset();
  showPage('analytics');
  return analytics.load(load.signal);
}

function renderRoleTarget(target) {
  state.roleTarget = target;
  $('role-choice').value = target.role;
  $('role-edit').hidden = !target.editable;
  $('account-team-choice').value = target.team || '';
  $('account-team-edit').hidden = false;
  message($('role-result'), target.name + ' (@' + target.username + ') · ' + roleLabels[target.role] + ' · ' +
    (teamLabel(target.team) || 'No team') +
    (target.editable ? '' : ' · Protected role'));
}

$('role-lookup').addEventListener('submit', async (event) => {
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
});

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
      message($('role-feedback'), (field === 'role' ? 'Role' : 'Team') + ' saved for @' + data.username + '.');
    }
  } catch (error) {
    if (state.roleTarget === target) handleFailure(error, 'role-feedback');
  } finally {
    controls.forEach((control) => { control.disabled = false; });
  }
}
$('role-edit').addEventListener('submit', (event) => saveAccountField(event, 'role', $('role-choice').value));
$('account-team-edit').addEventListener('submit', (event) => saveAccountField(event, 'team', $('account-team-choice').value || null));

async function openWorkspace(preferredId) {
  $('login').hidden = true;
  $('boot').hidden = true;
  $('workspace').hidden = false;
  showPage('projects');
  $('projects-page').hidden = true;
  $('new-project').hidden = true;
  $('user-roles').hidden = true;
  $('analytics-nav').hidden = true;
  $('people-nav').hidden = true;
  $('dashboard-error').hidden = true;
  const selector = $('project-select');
  selector.disabled = true;
  selector.replaceChildren(new Option('Loading projects…'));
  message($('dashboard-state'), 'Loading your projects…');
  state.load?.abort();
  const load = new AbortController();
  state.load = load;
  const signal = load.signal;
  try {
    const { data: user } = await request('/api/users/me', { signal });
    const [projects] = await Promise.all([list('projects', { member: user.id }, signal), loadTeams(signal)]);
    if (signal.aborted) return;
    state.user = user;
    state.projects = projects;
    profile.setUser(user);
    $('new-project').hidden = !user.can_create_projects;
    $('account-role').textContent = user.role_label || '';
    $('user-roles').hidden = !user.capabilities?.['users.assignRole'];
    $('analytics-nav').hidden = !user.capabilities?.['analytics.view'];
    $('people-nav-label').textContent = user.capabilities?.['people.view'] === 'all' ? 'People' : 'My team';
    $('people-nav').hidden = false;
    const name = user.full_name || user.full_name_display || user.username;
    $('account-name').textContent = name;
    selector.replaceChildren(...projects.map((project) => new Option(project.name, project.id)));
    if (!projects.length) {
      selector.add(new Option('No projects'));
    } else {
      selector.disabled = false;
    }
    if (projects.some((project) => project.id === preferredId)) await openProject(preferredId);
    else showProjects();
  } catch (error) {
    if (!signal.aborted) {
      message($('dashboard-state'), '');
      handleFailure(error, 'dashboard-error');
    }
  }
}

function fillDetail(item) {
  const config = types[item.kind];
  const statuses = [...(state.project[config.statuses] || [])].sort((first, second) => (first.order || 0) - (second.order || 0));
  $('detail-reference').textContent = `${config.label} #${item.ref}`;
  $('detail-title').textContent = item.subject;
  $('detail-meta').textContent = [item.status_extra_info?.name, assignee(item), item.due_date && formatDate(item.due_date)].filter(Boolean).join(' · ');
  $('detail-description').textContent = item.description?.trim() || 'No description.';
  $('status-form').hidden = !statuses.length || !state.project.my_permissions?.includes(config.edit);
  $('status').replaceChildren(...statuses.map((status) => new Option(status.name, status.id)));
  $('status').value = item.status;
  const assignment = $('mission-assignee');
  $('assign-mission').hidden = item.kind !== 'userstories' || !state.project.can_assign_missions;
  const members = (state.project.members || []).filter((member) => member.is_active || member.id === item.assigned_to);
  assignment.replaceChildren(new Option('Unassigned', ''), ...members.map((member) => new Option(member.full_name_display, member.id)));
  assignment.value = item.assigned_to || '';
  $('save-status').disabled = true;
}

async function openDetail(item) {
  state.detailLoad?.abort();
  const load = new AbortController();
  state.detailLoad = load;
  state.selected = null;
  $('detail-reference').textContent = `${types[item.kind].label} #${item.ref}`;
  $('detail-title').textContent = item.subject;
  $('detail-meta').textContent = '';
  $('detail-description').textContent = 'Loading details…';
  $('status-form').hidden = true;
  message($('detail-error'), '');
  if (!detail.open) detail.showModal();
  try {
    const { data } = await request(`/api/${item.kind}/${item.id}?project=${state.project.id}`, { signal: load.signal });
    if (load.signal.aborted) return;
    state.selected = { ...data, kind: item.kind };
    fillDetail(state.selected);
  } catch (error) {
    if (!load.signal.aborted) {
      $('detail-description').textContent = '';
      handleFailure(error, 'detail-error');
    }
  }
}

function detailUpdate() {
  const item = state.selected;
  if (!item) return null;
  const status = Number($('status').value);
  if (!status) return null;
  const body = { status, version: item.version };
  const assignee = Number($('mission-assignee').value) || null;
  if (!$('assign-mission').hidden && (item.assigned_to || null) !== assignee) body.assigned_to = assignee;
  return status !== item.status || Object.hasOwn(body, 'assigned_to') ? body : null;
}

function updateDetailButton() {
  $('save-status').disabled = state.saving || !detailUpdate();
}
$('status').addEventListener('change', updateDetailButton);
$('mission-assignee').addEventListener('change', updateDetailButton);

$('status-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const item = state.selected;
  const body = detailUpdate();
  if (!body || state.saving) return;
  const projectId = state.project.id;
  state.load?.abort();
  state.saving = true;
  $('status').disabled = true;
  $('mission-assignee').disabled = true;
  $('save-status').disabled = true;
  $('close-detail').disabled = true;
  message($('detail-error'), '');
  try {
    const { data } = await request(`/api/${item.kind}/${item.id}?project=${projectId}`, { method: 'PATCH', body });
    const updated = { ...data, kind: item.kind, is_closed: Boolean(data.is_closed ?? data.status_extra_info?.is_closed) };
    state.items = sortItems(state.items.map((entry) => entry.id === item.id && entry.kind === item.kind ? updated : entry));
    detail.close();
    renderProject();
    $('announcement').textContent = `Saved changes to #${updated.ref}.`;
    $('work-title').setAttribute('tabindex', '-1');
    $('work-title').focus();
  } catch (error) {
    if (error.versionConflict || [409, 412].includes(error.status)) {
      await openDetail(item);
      if (state.selected) message($('detail-error'), 'This item changed in Taiga. Review the latest details and try again.');
    } else {
      handleFailure(error, 'detail-error');
    }
  } finally {
    state.saving = false;
    $('status').disabled = false;
    $('mission-assignee').disabled = false;
    $('close-detail').disabled = false;
    updateDetailButton();
  }
});

detail.addEventListener('cancel', (event) => { if (state.saving) event.preventDefault(); });
detail.addEventListener('close', () => {
  state.detailLoad?.abort();
  state.selected = null;
});
$('close-detail').addEventListener('click', () => detail.close());

function openForm(dialogId, formId, errorId) {
  $(formId).reset();
  message($(errorId), '');
  $(dialogId).showModal();
}

async function submitForm(form, errorId, work) {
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

for (const id of ['mission-dialog', 'project-dialog', 'team-dialog', 'user-dialog']) {
  $(id).addEventListener('cancel', (event) => { if ($(id).dataset.busy) event.preventDefault(); });
}
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => {
    const dialog = $(button.dataset.close);
    if (!dialog.dataset.busy) dialog.close();
  });
}

$('new-mission').addEventListener('click', () => {
  const project = state.project;
  if (!project) return;
  const form = $('mission-form');
  form.reset();
  form.dataset.projectId = project.id;
  $('mission-project').value = project.name;
  message($('mission-error'), '');
  $('mission-dialog').showModal();
});
$('mission-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const project = state.project;
  if (!project || String(project.id) !== form.dataset.projectId) {
    return message($('mission-error'), 'Open an assigned project and add the mission from there.');
  }
  submitForm(form, 'mission-error', async (values) => {
    const { data } = await request(`/api/projects/${project.id}/missions`, { method: 'POST', body: values });
    state.load?.abort();
    state.items = sortItems([...state.items.filter((item) => item.kind !== 'userstories' || item.id !== data.id), {
      ...data, kind: 'userstories', is_closed: Boolean(data.is_closed ?? data.status_extra_info?.is_closed),
    }]);
    $('mission-dialog').close();
    resetFilters();
    renderProject();
    message($('mission-confirmation'), `Mission #${data.ref} added to ${project.name}.`);
  });
});

$('new-project').addEventListener('click', () => openForm('project-dialog', 'project-form', 'project-error'));
$('project-form').addEventListener('submit', (event) => {
  event.preventDefault();
  submitForm(event.currentTarget, 'project-error', async (values) => {
    const { data } = await request('/api/projects', { method: 'POST', body: values });
    $('project-dialog').close();
    await openWorkspace(data.id);
    if (state.project?.id === data.id && state.project.can_manage_team) await openTeam();
  });
});

const teamChoices = [['developer', 'Developer'], ['project-lead', 'Project Lead']]; // [id, Taiga role name]

async function renderTeam(project) {
  const canManage = state.project.can_manage_team;
  const { data: members } = await request(`/api/projects/${project}/${canManage ? 'team' : 'members'}`);
  if (state.project?.id !== project || !$('team-dialog').open) return;
  $('team-members').replaceChildren(...members.map((member) => {
    const row = node('li', 'team-member');
    const info = node('div');
    const tags = node('span', 'team-tags');
    tags.append(node('span', 'muted',
      [projectRoleLabel(member.role), member.admin && 'Project admin', member.pending && 'Invitation pending'].filter(Boolean).join(' · ')));
    if (!member.pending) tags.append(teamTag(member.team));
    info.append(node('strong', '', member.name), tags);
    row.append(info);
    if (!canManage || member.admin) return row;
    const form = node('form', 'member-role');
    const roles = node('select');
    roles.name = 'role';
    roles.required = true;
    roles.setAttribute('aria-label', `Role for ${member.name}`);
    const current = teamChoices.find(([, label]) => label === member.role)?.[0] || '';
    if (!current) roles.add(new Option('Choose a role', ''));
    for (const [value, name] of teamChoices) roles.add(new Option(projectRoleLabel(name), value));
    roles.value = current;
    const save = node('button', 'secondary', 'Save');
    save.disabled = true;
    roles.addEventListener('change', () => { save.disabled = !roles.value || roles.value === current; });
    form.append(roles, save);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitForm(form, 'team-error', async (values) => {
        await request(`/api/projects/${project}/team/${member.id}`, { method: 'PATCH', body: values });
        message($('team-status'), `Updated ${member.name}’s project role.`);
        await renderTeam(project);
      });
    });
    row.append(form);
    return row;
  }));
  if (canManage) await renderCandidates(project, members);
}

// People the actor may add: own team for ראש צוות, everyone for אדמין.
async function renderCandidates(project, members) {
  const { data } = await request(`/api/projects/${project}/candidates`);
  if (state.project?.id !== project || !$('team-dialog').open) return;
  const onProject = new Set(members.map((member) => member.userId));
  const people = data.people.filter((person) => !onProject.has(person.id));
  const picker = $('team-person');
  const groups = new Map();
  for (const person of people) {
    const key = teamLabel(person.team) || 'No team';
    if (!groups.has(key)) groups.set(key, []);
    const option = new Option(person.name + ' (@' + person.username + ')' + (person.ready ? '' : ' · must sign in once'), person.id);
    option.disabled = !person.ready;
    groups.get(key).push(option);
  }
  picker.replaceChildren(new Option(people.length ? 'Choose a person' : 'Everyone is already on this project', ''));
  for (const [label, options] of groups) {
    if (data.scope === 'team') {
      picker.append(...options);
    } else {
      const group = document.createElement('optgroup');
      group.label = label;
      group.append(...options);
      picker.append(group);
    }
  }
  picker.value = '';
  $('team-person-label').textContent = data.scope === 'team' ? 'Person from ' + (teamLabel(data.team) || 'your team') : 'Person';
  $('team-form').querySelector('button[type="submit"]').disabled = !people.some((person) => person.ready);
}

async function openTeam() {
  if (!state.project) return;
  $('team-project').textContent = state.project.name;
  $('team-form').hidden = !state.project.can_manage_team;
  $('team-members').replaceChildren();
  message($('team-status'), 'Loading team…');
  openForm('team-dialog', 'team-form', 'team-error');
  try {
    await renderTeam(state.project.id);
    message($('team-status'), '');
  } catch (error) {
    message($('team-status'), '');
    handleFailure(error, 'team-error');
  }
}

$('project-team').addEventListener('click', openTeam);
$('team-form').addEventListener('submit', (event) => {
  event.preventDefault();
  submitForm(event.currentTarget, 'team-error', async (values) => {
    const project = state.project.id;
    await request(`/api/projects/${project}/team`, { method: 'POST', body: { userId: Number(values.userId), role: values.role } });
    const name = $('team-person').selectedOptions[0]?.textContent.split(' (@')[0] || 'Person';
    message($('team-status'), name + ' added as ' + projectRoleLabel(teamChoices.find(([id]) => id === values.role)?.[1]) + '.');
    await renderTeam(project);
  });
});

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  $('login-submit').disabled = true;
  message($('login-error'), '');
  try {
    await request('/session', { method: 'POST', body: Object.fromEntries(fields) });
    $('password').value = '';
    await openWorkspace();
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
    await request('/session', { method: 'DELETE' });
    showLogin();
  } catch (error) {
    handleFailure(error, 'dashboard-error');
  } finally {
    $('sign-out').disabled = false;
  }
});

$('project-select').addEventListener('change', (event) => openProject(Number(event.target.value)));
$('refresh').addEventListener('click', () => loadProject(state.project.id));
$('retry').addEventListener('click', () => state.view === 'project' && $('project-select').value
  ? openProject(Number($('project-select').value)) : openWorkspace());
$('my-projects').addEventListener('click', () => { if (state.user) showProjects(); });
$('my-profile').addEventListener('click', openProfile);
$('user-roles').addEventListener('click', () => openUserRoles());
$('analytics-nav').addEventListener('click', () => openAnalytics({ reset: state.view !== 'analytics' }));
$('analytics-refresh').addEventListener('click', () => openAnalytics());
$('analytics-project').addEventListener('change', () => openAnalytics());
$('people-nav').addEventListener('click', openPeople);
$('people-filter').addEventListener('change', () => { if (state.people) renderPeople(); });
$('account-profile').addEventListener('click', openProfile);
$('team-activity').addEventListener('click', openTeamActivity);
$('back-to-project').addEventListener('click', () => openProject(state.project.id));
for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => {
    if (state.view === 'activity') showPage('project');
    setFilter(button.dataset.filter);
  });
}
$('search').addEventListener('input', () => setFilter(state.filter));
$('type-filter').addEventListener('change', () => setFilter(state.filter));
$('reset-filters').addEventListener('click', resetFilters);
$('previous').addEventListener('click', () => { state.page -= 1; renderWork(); });
$('next').addEventListener('click', () => { state.page += 1; renderWork(); });

// Teams (Admin) -------------------------------------------------------------

function renderTeams() {
  const manage = scope('teams.manage');
  $('team-create').hidden = !manage;
  $('teams-summary').textContent = state.teams.length + (state.teams.length === 1 ? ' team' : ' teams');
  $('teams-list').replaceChildren(...state.teams.map((team) => {
    const row = node('li', 'team-member');
    if (!manage) {
      row.append(node('strong', '', team.name));
      return row;
    }
    const form = node('form', 'member-role team-rename');
    const name = node('input');
    name.name = 'name';
    name.value = team.name;
    name.maxLength = 60;
    name.required = true;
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
  }));
}

$('team-create').addEventListener('submit', async (event) => {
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
});

// Add user. Admin: any team and role. Team Lead: own team, Developer only.

function openUserForm() {
  const creation = scope('users.create');
  if (!creation) return;
  openForm('user-dialog', 'user-form', 'user-error');
  const fixedTeam = creation === 'team';
  $('user-placement').hidden = fixedTeam;
  $('new-user-team').disabled = fixedTeam;
  $('new-user-role').disabled = fixedTeam;
  $('user-context').textContent = fixedTeam
    ? 'The new user joins your team, ' + (teamLabel(state.user.team) || 'your team') + ', as ' + roleLabels.developer + '.'
    : 'Choose the team and TaigAYA role. The user signs in with this username and starting password.';
  const filter = $('people-filter').value;
  if (!fixedTeam && state.view === 'people' && filter !== 'all' && filter !== 'unassigned') {
    $('new-user-team').value = filter;
  }
}

$('new-user').addEventListener('click', openUserForm);
$('roles-new-user').addEventListener('click', openUserForm);
$('user-form').addEventListener('submit', (event) => {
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
    const note = 'Created @' + data.username + ' · ' + roleLabels[data.role] + ' · ' + (teamLabel(data.team) || 'No team') + '.';
    if (state.view === 'people') {
      await openPeople();
      message($('people-status'), note);
    } else if (state.view === 'roles') {
      message($('role-feedback'), note);
    }
  });
});

const profile = createProfile({ node, request, message, handleFailure });
const analytics = createAnalytics({ node, request, message, handleFailure });

try {
  const { data } = await request('/session');
  if (data.loginType === 'ldap') {
    $('login-hint').textContent = 'Use your network (LDAP) account or a local TaigAYA account.';
    $('username').labels[0].textContent = 'Network username or email';
  }
  if (data.signedIn) await openWorkspace();
  else showLogin();
} catch {
  showLogin('Could not open the dashboard session. Sign in to try again.');
}
