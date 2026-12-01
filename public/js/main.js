// TaigAYA browser app entry. Each feature lives in js/features/, shared helpers in js/core/.
import { request } from './core/api.js';
import { onPasswordRequired, onSignedOut } from './core/feedback.js';
import { initDialogs } from './core/forms.js';
import { showPage } from './features/navigation.js';
import { initLogin, showLogin } from './features/login.js';
import { initPasswordChange, showPasswordChange } from './features/password-change.js';
import { initWorkspace, openWorkspace } from './features/workspace.js';
import { initProjects } from './features/projects.js';
import { initWorkBoard } from './features/work-board.js';
import { initItemDetail, openDetail } from './features/item-detail.js';
import { initCreateWork } from './features/create-work.js';
import { initProjectTeam } from './features/project-team.js';
import { initPeople } from './features/people.js';
import { initUsersTeams } from './features/users-teams.js';
import { initAddUser } from './features/add-user.js';

async function enter({ mustChangePassword }) {
  if (mustChangePassword) showPasswordChange();
  else await openWorkspace();
}

onSignedOut(showLogin);
onPasswordRequired(showPasswordChange);
initDialogs();
initWorkspace();
initProjects();
initWorkBoard({ onOpenItem: openDetail, onFilterFromActivity: () => showPage('project') });
initItemDetail();
initCreateWork({ reopenWorkspace: openWorkspace });
initProjectTeam();
initPeople();
initUsersTeams();
initAddUser();
initPasswordChange({ onChanged: () => openWorkspace() });

try {
  const { data } = await request('/session');
  initLogin({ loginType: data.loginType, afterSignIn: enter });
  if (data.signedIn) await enter(data);
  else showLogin();
} catch {
  initLogin({ loginType: 'normal', afterSignIn: enter });
  showLogin('Could not open the dashboard session. Sign in to try again.');
}
