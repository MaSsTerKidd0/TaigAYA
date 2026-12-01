// The team list, shared by every team picker.
import { $ } from './dom.js';
import { request } from './api.js';
import { state } from './state.js';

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

export async function loadTeams(signal) {
  const { data } = await request('/api/teams', { signal });
  state.teams = data;
  renderTeamOptions();
}
