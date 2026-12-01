// Display names. Ids match src/domain/access.js; Taiga keeps English project role names.
import { workerIdOf } from '/shared/worker-id.js';

export const roleLabels = { developer: 'מפתח', 'team-lead': 'ראש צוות', admin: 'אדמין' };

const projectRoleLabels = { Developer: 'מפתח', 'Project Lead': 'ראש פרויקט' };
export const projectRoleLabel = (name) => projectRoleLabels[name] || name;

// [id, Taiga role name] for the project role pickers.
export const projectRoleChoices = [['developer', 'Developer'], ['project-lead', 'Project Lead']];

export const workTypes = {
  userstories: { label: 'Mission', plural: 'Missions', statuses: 'us_statuses', view: 'view_us', edit: 'modify_us' },
  tasks: { label: 'Task', plural: 'Tasks', statuses: 'task_statuses', view: 'view_tasks', edit: 'modify_task' },
  issues: { label: 'Issue', plural: 'Issues', statuses: 'issue_statuses', view: 'view_issues', edit: 'modify_issue' },
};

// "ID 12345" for worker accounts, "@admin" for others.
export function personHandle(person) {
  const workerId = person.workerId ?? person.worker_id ?? workerIdOf(person.username);
  return workerId ? 'ID ' + workerId : '@' + person.username;
}
