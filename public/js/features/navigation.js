// Switches the visible page and keeps the sidebar in step.
import { $, message } from '../core/dom.js';
import { state } from '../core/state.js';
import { profile } from './panels.js';

const pages = {
  projects: 'projects-page', profile: 'profile-page', activity: 'activity-page',
  roles: 'roles-page', analytics: 'analytics-page', people: 'people-page',
};
const navButtons = [['my-projects', 'projects'], ['my-profile', 'profile'], ['team-activity', 'activity'],
  ['user-roles', 'roles'], ['people-nav', 'people'], ['analytics-nav', 'analytics']];

export function showPage(view) {
  state.view = view;
  profile.stopActivity();
  $('dashboard-error').hidden = true;
  message($('dashboard-state'), '');
  for (const [page, id] of Object.entries(pages)) $(id).hidden = view !== page;
  $('project-dashboard').hidden = view !== 'project' || !state.project;
  const inProject = view === 'project' || view === 'activity';
  $('project-controls').hidden = !inProject;
  $('views').hidden = !inProject;
  $('page-name').textContent = {
    projects: 'My projects', profile: 'My profile', project: 'Project dashboard', activity: 'Team activity', roles: 'User roles',
    people: $('people-nav-label').textContent, analytics: 'Analytics',
  }[view];
  for (const [id, page] of navButtons) {
    if (page === view) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  }
  for (const button of $('views').querySelectorAll('[data-filter]')) {
    if (view === 'project' && state.filter === button.dataset.filter) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (!inProject) $('account-role').textContent = state.user?.role_label || '';
}
