// The project dashboard body: counts, progress, filters and the work-item table.
import { $, node, message } from '../core/dom.js';
import { state } from '../core/state.js';
import { projectRoleLabel, workTypes } from '../core/labels.js';

const filterTitles = {
  all: 'Work items', open: 'Open work', mine: 'My open work', attention: 'Work needing attention',
  blocked: 'Blocked work', overdue: 'Overdue work', done: 'Completed work',
};
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const pageSize = 8;
let openItem = () => {};

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

export function formatDate(value) {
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

// Work types the project has turned on and the user may see.
export function enabledTypes(project) {
  const includesWork = project.is_backlog_activated || project.is_kanban_activated;
  const enabled = { userstories: includesWork, tasks: includesWork, issues: project.is_issues_activated };
  return Object.keys(workTypes).filter((type) => enabled[type] && project.my_permissions?.includes(workTypes[type].view));
}

export function withClosedFlag(item, kind) {
  return { ...item, kind, is_closed: Boolean(item.is_closed ?? item.status_extra_info?.is_closed) };
}

export function assignee(item) {
  const primary = item.assigned_to;
  const assigned = new Set(item.assigned_users || []);
  if (primary) assigned.add(primary);
  if (!assigned.size) return 'Unassigned';
  const name = item.assigned_to_extra_info?.full_name_display || item.assigned_to_extra_info?.username;
  if (name) return name + (assigned.size > 1 ? ` +${assigned.size - 1}` : '');
  return `${assigned.size} assigned`;
}

// Open work first, then items needing attention, then mine, then newest.
export function sortItems(items) {
  return items.sort((first, second) => {
    const rank = (item) => Number(item.is_closed) * 4 - Number(matchesFilter.attention(item)) * 2 - Number(belongsToMe(item));
    return rank(first) - rank(second) || (second.modified_date || '').localeCompare(first.modified_date || '') || second.ref - first.ref;
  });
}

function itemRow(item) {
  const row = node('tr');
  const subject = node('td');
  const title = node('button', 'item-title', item.subject);
  title.type = 'button';
  title.addEventListener('click', () => openItem(item));
  subject.append(title, node('span', 'item-meta', `#${item.ref} · ${workTypes[item.kind].label}`));
  const statusCell = node('td');
  const statusClass = item.is_closed ? ' done' : item.is_blocked ? ' blocked' : '';
  statusCell.append(node('span', `status-pill${statusClass}`, item.status_extra_info?.name || '—'));
  const due = node('td', overdue(item) ? 'due-overdue' : '', formatDate(item.due_date));
  row.append(subject, statusCell, node('td', '', assignee(item)), due);
  return row;
}

export function renderWork() {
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

export function setFilter(filter) {
  state.filter = filter;
  state.page = 1;
  renderWork();
}

export function resetFilters() {
  $('search').value = '';
  $('type-filter').value = 'all';
  setFilter('all');
}

export function renderProject() {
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

// `onOpenItem(item)` opens the detail dialog for a row.
export function initWorkBoard({ onOpenItem, onFilterFromActivity }) {
  openItem = onOpenItem;
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.addEventListener('click', () => {
      if (state.view === 'activity') onFilterFromActivity();
      setFilter(button.dataset.filter);
    });
  }
  $('search').addEventListener('input', () => setFilter(state.filter));
  $('type-filter').addEventListener('change', () => setFilter(state.filter));
  $('reset-filters').addEventListener('click', resetFilters);
  $('previous').addEventListener('click', () => { state.page -= 1; renderWork(); });
  $('next').addEventListener('click', () => { state.page += 1; renderWork(); });
}
