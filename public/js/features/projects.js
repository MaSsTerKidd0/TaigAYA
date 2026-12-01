// My projects list, opening a project, and Team activity.
import { $, node, message } from '../core/dom.js';
import { list, request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { state, startLoad } from '../core/state.js';
import { workTypes } from '../core/labels.js';
import { showPage } from './navigation.js';
import { profile } from './panels.js';
import { enabledTypes, renderProject, resetFilters, sortItems, withClosedFlag } from './work-board.js';

export async function loadProject(id, { reset = false } = {}) {
  const load = startLoad();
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
      return items.map((item) => withClosedFlag(item, kind));
    }));
    if (signal.aborted) return;
    state.project = project;
    state.items = sortItems(groups.flat());
    const typeSelect = $('type-filter');
    const oldType = switching ? 'all' : typeSelect.value;
    typeSelect.replaceChildren(new Option('All types', 'all'), ...available.map((kind) => new Option(workTypes[kind].plural, kind)));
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

export function showProjects() {
  state.load?.abort();
  showPage('projects');
  renderProjects();
}

export function openProject(id) {
  $('project-select').value = String(id);
  showPage('project');
  return loadProject(id, { reset: state.project?.id !== id });
}

function openTeamActivity() {
  if (!state.project) return;
  state.load?.abort();
  showPage('activity');
  $('activity-project-name').textContent = state.project.name;
  profile.openActivity('team', state.projects, state.project);
}

export function initProjects() {
  $('project-select').addEventListener('change', (event) => openProject(Number(event.target.value)));
  $('refresh').addEventListener('click', () => loadProject(state.project.id));
  $('my-projects').addEventListener('click', () => { if (state.user) showProjects(); });
  $('team-activity').addEventListener('click', openTeamActivity);
  $('back-to-project').addEventListener('click', () => openProject(state.project.id));
}
