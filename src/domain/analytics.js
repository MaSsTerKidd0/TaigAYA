import { WorkError } from '../errors.js';
import { listTaiga } from '../taiga/client.js';

function counts() {
  return { total: 0, open: 0, completed: 0, overdue: 0 };
}

function count(totals, mission) {
  totals.total++;
  if (mission.completed) totals.completed++;
  else totals.open++;
  if (mission.overdue) totals.overdue++;
}

function reportDate() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

// reach 'all': every team, every project the actor can see in Taiga.
// reach 'team': the actor's member projects, counting only missions assigned to the actor's team.
export async function missionAnalytics(call, roles, userId, selected, reach = 'all') {
  if (selected !== null && (!/^[1-9]\d*$/.test(selected) || !Number.isSafeInteger(Number(selected)))) {
    throw new WorkError(400, 'Choose a valid project.');
  }
  const ownTeam = reach === 'team' ? await roles.teamFor(userId) : null;
  if (reach === 'team' && !ownTeam) throw new WorkError(400, 'Ask an Admin to assign you to a team to see team analytics.');
  const knownTeams = await roles.listTeams();
  const projects = (await listTaiga(call, 'projects', reach === 'all' ? {} : { member: userId }))
    .filter((project) => (reach === 'all' || project.i_am_member || project.i_am_owner) &&
      project.my_permissions?.includes('view_us'))
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  const scope = selected === null ? projects : projects.filter((project) => project.id === Number(selected));
  if (selected !== null && !scope.length) throw new WorkError(403, 'You cannot view missions for this project.');

  const asOf = reportDate();
  const summary = counts();
  const progress = [];
  const statuses = new Map();
  const teams = new Map(knownTeams.filter((team) => !ownTeam || team.id === ownTeam)
    .map(({ id, name }) => [id, { id, name, ...counts() }]));
  const missions = [];
  const assigneeTeams = new Map();

  for (const project of scope) {
    const totals = { ...project, ...counts() };
    const stories = await listTaiga(call, 'userstories', { project: project.id });
    for (const story of stories) {
      if (story.project !== project.id) continue;
      const assignee = story.assigned_to;
      if (assignee && !assigneeTeams.has(assignee)) assigneeTeams.set(assignee, await roles.teamFor(assignee));
      const team = assignee ? assigneeTeams.get(assignee) || 'no-team' : 'unassigned';
      if (ownTeam && team !== ownTeam) continue;
      if (!teams.has(team)) teams.set(team, { name: team === 'no-team' ? 'No team' : 'Unassigned', ...counts() });
      const person = story.assigned_to_extra_info;
      const status = story.status_extra_info?.name || 'Unknown';
      const completed = Boolean(story.is_closed ?? story.status_extra_info?.is_closed);
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(story.due_date || '') ? story.due_date : null;
      const mission = {
        project: project.name, projectId: project.id, ref: story.ref, title: story.subject,
        status, completed, overdue: Boolean(!completed && dueDate && dueDate < asOf),
        blocked: Boolean(story.is_blocked), dueDate, team: teams.get(team).name,
        assignee: assignee ? person?.full_name_display || person?.full_name || person?.username || `User #${assignee}` : '',
      };
      count(summary, mission);
      count(totals, mission);
      count(teams.get(team), mission);
      statuses.set(status, (statuses.get(status) || 0) + 1);
      missions.push(mission);
    }
    progress.push(totals);
  }

  return {
    asOf, projects, reach, team: ownTeam && teams.get(ownTeam)?.name, selected: scope.length === 1 && selected !== null ? scope[0] : null,
    summary, progress, teams: [...teams.values()], missions,
    statuses: [...statuses].map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
  };
}
