// New project and Add mission dialogs.
import { $, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { openForm, submitForm } from '../core/forms.js';
import { state } from '../core/state.js';
import { renderProject, resetFilters, sortItems, withClosedFlag } from './work-board.js';
import { openTeam } from './project-team.js';

function openMissionForm() {
  const project = state.project;
  if (!project) return;
  const form = $('mission-form');
  form.reset();
  form.dataset.projectId = project.id;
  $('mission-project').value = project.name;
  message($('mission-error'), '');
  $('mission-dialog').showModal();
}

function submitMission(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const project = state.project;
  if (!project || String(project.id) !== form.dataset.projectId) {
    return message($('mission-error'), 'Open an assigned project and add the mission from there.');
  }
  submitForm(form, 'mission-error', async (values) => {
    const { data } = await request(`/api/projects/${project.id}/missions`, { method: 'POST', body: values });
    state.load?.abort();
    state.items = sortItems([
      ...state.items.filter((item) => item.kind !== 'userstories' || item.id !== data.id),
      withClosedFlag(data, 'userstories'),
    ]);
    $('mission-dialog').close();
    resetFilters();
    renderProject();
    message($('mission-confirmation'), `Mission #${data.ref} added to ${project.name}.`);
  });
}

// `reopenWorkspace(projectId)` reloads the project list and opens the new project.
export function initCreateWork({ reopenWorkspace }) {
  $('new-mission').addEventListener('click', openMissionForm);
  $('mission-form').addEventListener('submit', submitMission);
  $('new-project').addEventListener('click', () => openForm('project-dialog', 'project-form', 'project-error'));
  $('project-form').addEventListener('submit', (event) => {
    event.preventDefault();
    submitForm(event.currentTarget, 'project-error', async (values) => {
      const { data } = await request('/api/projects', { method: 'POST', body: values });
      $('project-dialog').close();
      await reopenWorkspace(data.id);
      if (state.project?.id === data.id && state.project.can_manage_team) await openTeam();
    });
  });
}
