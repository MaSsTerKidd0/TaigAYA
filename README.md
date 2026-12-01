# TaigAYA

TaigAYA is a proposed internal frontend for Taiga. The first release should make it easy for developers to find and update their work and for the development lead to see the team's status and act on it from the offline network.

## Features

- **Sign-in with worker ID or LDAP.** People sign in with their worker ID (or `p<ID>`). LDAP is optional, and local accounts still work when LDAP is down. The sign-in screen has a System / Light / Dark theme picker. Sessions stay on the local dashboard server. Taiga tokens never reach the browser.
- **Starting password.** New accounts get the shared starting password and must choose their own on first sign-in: more than 8 characters, at least 1 capital letter and 1 number.
- **My projects.** Lists projects you are a member of. Team Leads and Admins can create private projects.
- **Project dashboard.** Work-item counts, progress, filters (open, mine, needs attention, done, blocked, overdue), and status updates.
- **Missions.** Add a mission (Taiga user story) with a title and due date. Project Leads and Team Leads can reassign missions.
- **Team activity.** Mission status changes per project, filterable by teammate.
- **Project members.** View the roster with each member's team. A ראש צוות picks people from their own team and makes them ראש פרויקט or מפתח. An אדמין can pick anyone. No email is typed.
- **My team / People.** Your team's roster with role tags. Admins see the full directory.
- **Add user.** Type the full name and the worker **ID**. The username is always `p<ID>`, the same as the network (LDAP) name. Admins pick any team and role. Team Leads create Developers, who join the lead's team automatically. No email or password is typed.
- **Users & teams.** Admins create and rename teams and set each account's TaigAYA role (Developer, Team Lead, Admin) and team.
- **My profile.** Activity by project, plus a saved theme (light, dark, or system) and preset avatar.
- **Analytics.** Team Leads see their own team. Admins see all teams. Both can export `.xlsx` and `.xls`.
- **Portable build.** A Windows ZIP with its own Node.js runtime, with an optional bundled local Taiga Docker stack.

## Repository

The remote is <https://github.com/MaSsTerKidd0/TaigAYA.git>. `upstream/`, `data/`, `dist/`, logs, and local env files are Git-ignored. `packaging/taigaya.env` is a template and stays tracked.

If Git reports *dubious ownership* because `G:` does not record file owners, trust this folder once:

```powershell
git config --global --add safe.directory G:/TaigAYA
```

## Roles and permissions

[src/domain/access.js](src/domain/access.js) holds the role catalog. Each role lists capabilities, and each capability has a scope: `all` (every team) or `team` (the actor's own team). Routes and the UI check capabilities, never role names. To add a role or change what one can do, edit that file only.

Account roles show in Hebrew: `developer` is מפתח, `team-lead` is ראש צוות, `admin` is אדמין. Inside a project, a person is ראש פרויקט (Project Lead) or מפתח (Developer). Taiga keeps the English project role names.

| Capability | מפתח (developer) | ראש צוות (team-lead) | אדמין (admin) |
| --- | --- | --- | --- |
| `projects.create` | | all | all |
| `projects.manageTeam` (add ראש פרויקט and מפתחים) | | team (own team's people only) | all |
| `users.create` | | team (new users join as Developers) | all |
| `analytics.view` | | team | all |
| `people.view` | own team | team | all |
| `users.assignRole`, `users.assignTeam`, `teams.manage` | | | all |

TaigAYA keeps its own data in one SQLite file per Taiga API, `data/<instance>/taigaya.db`, using Node's built-in `node:sqlite`. Nothing extra to install. It has a `teams` table and a `users` table keyed by the Taiga user id, with username, name, email, team and role. Software, Avionics, and Takshaon are the default teams until an Admin adds or renames one. Older `*.role`, `*.team`, `*.member.json` and `teams.json` files in the same folder are imported once on first start and then left alone. Back up the `.db` file (with its `-wal` file while TaigAYA runs, or stop TaigAYA first).

#### Adding people to projects offline

Taiga adds an existing account to a project by username or email. A plain username only works if the person already shares a project with the lead, so TaigAYA uses the person's stored email as Taiga's lookup key. Nobody types it, and no invitation is sent. TaigAYA learns the email when it creates the account, when the person signs in, or when a Taiga superuser Admin looks them up. Until then the picker shows the person as "must sign in once". **Add user** stores `p<ID>@taigaya.local`, which is never mailed. A first LDAP sign-in replaces it with the real address.

## Code layout

```text
server.js              Entry point: reads settings, starts the server
src/
  config.js            All environment settings, checked once
  app.js               Wires routes, sessions and static files together
  http/                Sessions, router, static files, JSON helpers
  routes/              One file per area: session, projects, work-items, people, analytics, profile
  domain/              Rules with no HTTP: roles (access.js), accounts, sign-in, projects, analytics
  store/store.js       TaigAYA's SQLite database
  taiga/client.js      The only code that calls the Taiga API
shared/                Pure rules used by server and browser: password policy, worker ID
public/
  index.html
  css/                 dashboard, login, profile, analytics, theme (dark)
  js/main.js           Browser entry: wires the features
  js/core/             api, dom, state, theme, forms, labels, teams
  js/features/         One file per screen or dialog
tools/                 Developer scripts (Set-TaigaAdmin.ps1)
docs/                  LDAP guide, window layout
```

Each route file only maps URLs to domain calls. Domain files do not know about HTTP. To add a screen, add a file under `public/js/features/` with an `init…` function and call it from `main.js`.

## Accounts and passwords

- **Admin.** `admin` is a local Taiga superuser with a simple password, for setup. It is never forced to change it. Create or reset it with `Start-Taiga.cmd admin [password]` in the ZIP, or `./tools/Set-TaigaAdmin.ps1 [-Password admin]` for the dev stack (default password `admin`). Put its printed ID in `TAIGAYA_ADMIN_IDS`.
- **New users.** **Add user** creates `p<ID>` with `TAIGAYA_DEFAULT_PASSWORD` from `taigaya.env`. Add user stays off until it is set. On first sign-in with that password, TaigAYA shows **Choose a new password** and blocks everything else until it is saved.
- **Signing in with an ID.** A bare number in the sign-in box means `p<number>`. **Users & teams** search accepts an ID too.
- **LDAP.** See [docs/LDAP.md](docs/LDAP.md). Recommended: `TAIGAYA_LOGIN_TYPE=ldap` with local fallback, so `admin` and LDAP outages still work.

## Architecture

Build TaigAYA as a separate frontend against Taiga's REST API. Taiga remains the source of truth for projects, work items, membership, and permissions. Start with a same-origin gateway for the app and API, and use each signed-in user's Taiga permissions for reads and writes. Keep the official UI available internally during the pilot for project administration and workflows that the pilot has yet to cover. Pick the frontend stack after validating the first workflow against a pinned Taiga version.

| Upstream repository | How we’ll use it |
| --- | --- |
| [taiga-docker](https://github.com/taigaio/taiga-docker) | Start with the `stable` Compose configuration. Record its commit and pin the images we test, including initialization images. |
| [taiga-back](https://github.com/taigaio/taiga-back) | Look up API and permission behavior when the [REST API docs](https://docs.taiga.io/api.html) leave a question. Check the source corresponding to the deployed image. |
| [taiga-front](https://github.com/taigaio/taiga-front) | Use the stock frontend as a reference for existing workflows and the official image for comparisons in the pilot. |

The source checkouts live in `upstream/` with their own Git histories. This workspace starts with `taiga-docker` at `stable` (`e12c106`) and the backend and frontend references at `main` (`8ab6a4e3` and `da8afa50b`).

## Local development

- Stock Taiga UI is at <http://localhost:9000/>. The Taiga 6.10.2 API base is `http://localhost:9000/api/v1/`.
- Sign in as `taigaya-dev` using the password in `upstream/taigaya-dev-login.json`. The private **TaigAYA Sandbox** project contains an assigned sample user story. REST sign-in, profile lookup, project creation, and user-story creation and readback were verified.
- The Compose project is `taigaya-dev`. Its gateway is bound to loopback, telemetry is disabled, and the local configuration and credentials are Git-ignored.

### TaigAYA dashboard

From the repository root with Node.js 22 or newer, run `./run.ps1` when Taiga is already running. To start both with the existing local Docker configuration and cached images, open Docker Desktop and run:

```powershell
./run.ps1 -StartTaiga
```

Open <http://localhost:9100/> and use your Taiga login. Use `-Port 9200` if you need a different dashboard port. Ctrl+C stops the foreground dashboard process. The Docker stack keeps running.

**My projects** lists your assigned projects. Open one to reach the dashboard and **Team activity**, where you can filter real mission status changes by teammate. **My profile** shows your activity by project and lets you save a theme and preset avatar to your Taiga account.

**My team** lists people who share your team identifier. Every project member can open **Project members** to see the project's roster and the teams represented there. Admins use **People** to view the full TaigAYA directory and **Users & teams** to create teams and assign each account's team and role. The directory includes people who have signed in, accounts an Admin has looked up, and users visible to the Admin through Taiga. Project membership is independent of team assignment. An Admin with Taiga project admin access can add members from any team.

| Role | Workflow |
| --- | --- |
| Developer | Open assigned projects and add a mission with a title and due date. New missions are assigned to their creator and stored as Taiga user stories. |
| Project Lead | Work in assigned projects and reassign missions to active project members. |
| Team Lead | Create private projects with a description, then use **Project members** to pick people from your team and make them ראש פרויקט or מפתח. Use **Add user** on **My team** to create Developers in your team, and **Analytics** for your team's missions. |
| Admin | Use **Users & teams** to create teams, add users in any team and role, and change an account's role or team. **Analytics** covers all teams. Admins also have the Team Lead workflow. |

**New project** shows only for the Team Lead and Admin TaigAYA roles. The per-project Project Lead role does not grant it. If an Admin changes your role while you are signed in, reload the page to pick up the change.

**Analytics** summarizes mission status, project completion, and open and overdue work by the primary assignee's team. A Team Lead's view counts only missions assigned to their team, in projects they belong to. An Admin's view covers every team and every project Taiga lets the Admin see. **Export .xlsx** and **Export .xls** download the same scope with summary tables and individual missions. Both formats are generated locally using the bundled [SheetJS Community Edition](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).

The local **Development Workflow** project is available for trying the workflows. Sign in as `taigaya-dev` for Admin. The **Project Lead** and **Developer** accounts are in `upstream/taigaya-workflow-logins.json`. For the local Taiga stack, the launcher reads `upstream/taigaya-admin-ids.txt` and `upstream/taigaya-team-lead-ids.txt` as defaults.

Create user accounts with **Add user**, through LDAP sign-in, or in Taiga. An account created elsewhere starts with the Developer role in TaigAYA and gains project access through Taiga project membership. A Team Lead can assign the Project Lead role for a specific project. Account role and team changes made in **Users & teams** persist in `data/<instance>/taigaya.db`, scoped to the configured API URL. Back up `data/` with the dashboard configuration. The Admin IDs set at launch are protected from changes in the UI.

Point the launcher at the department API with its own Taiga user IDs:

```powershell
./run.ps1 -ApiUrl 'https://taiga.example.org/api/v1/' -AdminIds '12' -TeamLeadIds '34'
```

The dashboard still listens on loopback when using a department API. The launcher also reads `TAIGA_API_URL`, `TAIGAYA_PORT`, `TAIGAYA_ADMIN_IDS`, `TAIGAYA_TEAM_LEAD_IDS`, and `TAIGAYA_LOGIN_TYPE` (`normal` or `ldap`) from the environment. Use `npm start` to run the Node server directly with environment settings. Team Leads and Admins need Taiga permission to create projects. A verified Taiga account with project admin access can change that project's team. If users can reach Taiga directly, set project-creation limits there for Developers and Project Leads. Verify these permissions against the department instance before wider use.

### Account creation and LDAP

Taiga has no admin API for creating users, so **Add user** calls Taiga's register endpoint. That needs `PUBLIC_REGISTER_ENABLED=True` on Taiga, which [packaging/compose.taigaya.yml](packaging/compose.taigaya.yml) sets. Anyone who can reach Taiga directly could then register too. Keep Taiga reachable only through TaigAYA, or block `/api/v1/auth/register` at the gateway for everyone except the TaigAYA host.

TaigAYA's Taiga backend image ([packaging/taiga-back](packaging/taiga-back)) adds:

- **LDAP sign-in** with [taiga-contrib-ldap-auth-ext](https://pypi.org/project/taiga-contrib-ldap-auth-ext/) 0.5. The first LDAP sign-in creates the Taiga account.
- **Fallback** to local Taiga accounts when LDAP rejects a login, cannot be reached, or does not answer within `LDAP_CONNECT_TIMEOUT` seconds. LDAP users keep their last LDAP password locally, so they can still sign in while LDAP is down.
- **Verified email for accounts TaigAYA creates.** Without it, Taiga stops new Team Leads from adding project members on a network without mail.
- **A fix for the plugin's username mapping**, which crashes on first sign-in in 0.5.

Step-by-step guide: [docs/LDAP.md](docs/LDAP.md). In short: set `TAIGAYA_LOGIN_TYPE=ldap` in `taigaya.env`. Fill in `docker/taiga-ldap.env` (template: [packaging/taiga-ldap.env](packaging/taiga-ldap.env)), set `LDAP_ENABLED=True`, and restart with `Start-Taiga.cmd`. Against a department Taiga, build the image with `docker build --build-arg TAIGA_BACK_IMAGE=<their image> -t taigaya/taiga-back packaging/taiga-back` and pass the same `LDAP_*` variables to `taiga-back`. With `TAIGAYA_LOGIN_TYPE=ldap` and a stock Taiga image, sign-in reports that LDAP is not set up.

### Portable Windows build

Run `./build.ps1` to create `dist/TaigAYA-win-x64.zip`. The first build fetches and checks the official [Node.js Windows x64 archive](https://nodejs.org/en/blog/release/v22.23.5). To build with no internet access, use the cached archive or pass a downloaded copy with `./build.ps1 -NodeArchive <path-to-node-zip>`.

Extract the TaigAYA ZIP on the destination PC, edit `taigaya.env` with the Taiga API URL and admin user IDs, and double-click `Start-TaigAYA.cmd`. Open <http://localhost:9100/> or use the port set in `taigaya.env`. The ZIP includes the runtime and Excel export library. The destination PC needs access to its configured Taiga server. To move existing TaigAYA role and team settings for the same API URL, copy the existing `data/` folder and configuration separately.

Run `./build.ps1 -IncludeDocker` with Docker running and the Taiga images cached to build `dist/TaigAYA-win-x64-with-docker.zip`. This package includes the Linux x64 images (with TaigAYA's taiga-back image, which needs network access for `pip` at build time), Compose configuration, the LDAP template, and a launcher for a local Taiga API. Use Docker Desktop in Linux container mode, run `Start-Taiga.cmd`, then run `Start-Taiga.cmd admin` to create the first account. Set the displayed numeric ID in `taigaya.env` and launch TaigAYA. The local Taiga stack starts with a fresh database. Migrate Docker volumes and the generated `docker/taiga.local.env` separately to carry over an existing local Taiga database and attachments. [Docker volume transfer documentation](https://docs.docker.com/desktop/settings-and-maintenance/backup-and-restore/)

### Isolated demo database

The `taigaya-demo` Compose project has separate database volumes and serves its Taiga API on port 9010. Its dashboard is at <http://localhost:9110/>. Sign in as `demo-dana` to see the Software roster and the cross-team **Flight Integration Lab** project, or `demo-admin` for the full directory and **Analytics**. Local passwords are in `upstream/taigaya-demo-logins.json`.

To restart the seeded demo after stopping Docker, use the existing cached images and demo configuration:

```powershell
docker compose --project-name taigaya-demo --env-file upstream/taigaya-demo.env `
  -f upstream/taiga-docker/docker-compose.yml -f upstream/taigaya-demo.compose.yml up -d --pull never
$demoAdminId = (Get-Content 'upstream/taigaya-demo-admin-id.txt' -Raw).Trim()
./run.ps1 -Port 9110 -ApiUrl 'http://localhost:9010/api/v1/' -AdminIds $demoAdminId
```

## Implementation roadmap

| Phase | Work | Done when |
| --- | --- | --- |
| 1. Establish the baseline | Run the stock Taiga stack locally with sample data, a developer account, and a lead account. Confirm whether deployment will connect to an existing Taiga instance or start fresh. | Both accounts can sign in and work in a sample project. The tested Compose commit, image versions, and setup steps are recorded. |
| 2. Define the tabs | Use the development lead’s chat and designs to capture each tab’s audience, purpose, actions, data, and permissions. Mark the tabs needed for the pilot and check which API operations support them. | Each pilot tab has agreed acceptance criteria, including access rules and where its data comes from. |
| 3. Build one end-to-end workflow | Start with sign-in, project selection, and one agreed tab. Let a developer open an assigned item and update its status. Compare the result in the stock UI and check what each account can see and change. | The update persists in Taiga, and the UI handles expired sessions, denied access, and failed updates clearly. |
| 4. Pilot with one team | Build the remaining pilot tabs and exercise the developer and lead workflows with the pilot team. Capture gaps that would make users switch back to the stock UI. | The team can finish the agreed daily workflows, and the lead can complete the review and management actions agreed for the pilot. |
| 5. Deploy offline | Build on a connected machine. Prepare pinned images and configuration templates for transfer as archives or through an internal registry. Serve assets locally, use internal DNS and TLS, and validate any required internal mail or identity service. Document backup, restore, and rollback. | A clean target can install and run with internet access blocked. A restore test recovers both the database and attachments, and the agreed workflows pass on the offline network. |

The first workflow is a proposal. The lead’s designs may change which tab goes first. If a tab needs data or an action the Taiga API cannot provide, document that gap before deciding whether it needs an additional internal service.
