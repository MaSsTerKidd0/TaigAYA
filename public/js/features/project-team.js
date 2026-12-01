// Project members dialog: roster, project roles, and adding people.
import { $, node, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { openForm, submitForm } from '../core/forms.js';
import { state, teamLabel } from '../core/state.js';
import { personHandle, projectRoleChoices, projectRoleLabel } from '../core/labels.js';

export function teamTag(team) {
  return node('span', 'team-tag' + (team ? '' : ' no-team'), teamLabel(team) || 'No team');
}

function memberRoleForm(project, member) {
  const form = node('form', 'member-role');
  const roles = node('select');
  roles.name = 'role';
  roles.required = true;
  roles.setAttribute('aria-label', `Role for ${member.name}`);
  const current = projectRoleChoices.find(([, name]) => name === member.role)?.[0] || '';
  if (!current) roles.add(new Option('Choose a role', ''));
  for (const [value, name] of projectRoleChoices) roles.add(new Option(projectRoleLabel(name), value));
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
  return form;
}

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
    if (canManage && !member.admin) row.append(memberRoleForm(project, member));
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
    const option = new Option(person.name + ' (' + personHandle(person) + ')' + (person.ready ? '' : ' · must sign in once'), person.id);
    option.dataset.name = person.name;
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

export async function openTeam() {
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

export function initProjectTeam() {
  $('project-team').addEventListener('click', openTeam);
  $('team-form').addEventListener('submit', (event) => {
    event.preventDefault();
    submitForm(event.currentTarget, 'team-error', async (values) => {
      const project = state.project.id;
      await request(`/api/projects/${project}/team`, { method: 'POST', body: { userId: Number(values.userId), role: values.role } });
      const name = $('team-person').selectedOptions[0]?.dataset.name || 'Person';
      const role = projectRoleChoices.find(([id]) => id === values.role)?.[1];
      message($('team-status'), name + ' added as ' + projectRoleLabel(role) + '.');
      await renderTeam(project);
    });
  });
}
