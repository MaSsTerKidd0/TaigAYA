// The signed-in shell: loads the user and their projects, and wires the sidebar.
import { $, message } from '../core/dom.js';
import { list, request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { scope, startLoad, state } from '../core/state.js';
import { loadTeams } from '../core/teams.js';
import { showPage } from './navigation.js';
import { analytics, profile } from './panels.js';
import { openProject, showProjects } from './projects.js';

function resetShell() {
  for (const id of ['login', 'boot', 'password-change']) $(id).hidden = true;
  $('workspace').hidden = false;
  showPage('projects');
  for (const id of ['projects-page', 'new-project', 'user-roles', 'analytics-nav', 'people-nav', 'dashboard-error']) $(id).hidden = true;
  const selector = $('project-select');
  selector.disabled = true;
  selector.replaceChildren(new Option('Loading projects…'));
  message($('dashboard-state'), 'Loading your projects…');
}

function showUser(user, projects) {
  state.user = user;
  state.projects = projects;
  profile.setUser(user);
  $('new-project').hidden = !user.can_create_projects;
  $('account-role').textContent = user.role_label || '';
  $('user-roles').hidden = !user.capabilities?.['users.assignRole'];
  $('analytics-nav').hidden = !user.capabilities?.['analytics.view'];
  $('people-nav-label').textContent = user.capabilities?.['people.view'] === 'all' ? 'People' : 'My team';
  $('people-nav').hidden = false;
  $('account-name').textContent = user.full_name || user.full_name_display || user.username;
  const selector = $('project-select');
  selector.replaceChildren(...projects.map((project) => new Option(project.name, project.id)));
  if (!projects.length) selector.add(new Option('No projects'));
  else selector.disabled = false;
}

// Opens the workspace; opens `preferredId` when it is one of the user's projects.
export async function openWorkspace(preferredId) {
  resetShell();
  const { signal } = startLoad();
  try {
    const { data: user } = await request('/api/users/me', { signal });
    const [projects] = await Promise.all([list('projects', { member: user.id }, signal), loadTeams(signal)]);
    if (signal.aborted) return;
    showUser(user, projects);
    if (projects.some((project) => project.id === preferredId)) await openProject(preferredId);
    else showProjects();
  } catch (error) {
    if (!signal.aborted) {
      message($('dashboard-state'), '');
      handleFailure(error, 'dashboard-error');
    }
  }
}

function openProfile() {
  if (!state.user) return;
  state.load?.abort();
  showPage('profile');
  profile.openActivity('profile', state.projects, state.project);
}

function openAnalytics({ reset = false } = {}) {
  if (!scope('analytics.view')) return;
  const load = startLoad();
  if (reset) analytics.reset();
  showPage('analytics');
  return analytics.load(load.signal);
}

export function initWorkspace() {
  $('retry').addEventListener('click', () => state.view === 'project' && $('project-select').value
    ? openProject(Number($('project-select').value)) : openWorkspace());
  $('my-profile').addEventListener('click', openProfile);
  $('account-profile').addEventListener('click', openProfile);
  $('analytics-nav').addEventListener('click', () => openAnalytics({ reset: state.view !== 'analytics' }));
  $('analytics-refresh').addEventListener('click', () => openAnalytics());
  $('analytics-project').addEventListener('change', () => openAnalytics());
}
