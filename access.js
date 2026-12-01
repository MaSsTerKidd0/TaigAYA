// Role catalog and permission checks. Kept free of I/O so every route and
// future role can share it. Add a role here; the rest of the app follows.
//
// Each capability maps to a scope:
//   'all'  - every team
//   'team' - only the actor's own team
// A missing capability means no access.

export const roleCatalog = {
  developer: {
    label: 'מפתח',
    capabilities: {},
    assignableRoles: [],
  },
  'team-lead': {
    label: 'ראש צוות',
    capabilities: {
      'projects.create': 'all',
      // Adds ראש פרויקט and מפתחים to own projects, picked from own team only.
      'projects.manageTeam': 'team',
      'users.create': 'team',
      'analytics.view': 'team',
      'people.view': 'team',
    },
    // Users a Team Lead creates always join the lead's team as Developers.
    assignableRoles: ['developer'],
  },
  admin: {
    label: 'אדמין',
    capabilities: {
      'projects.create': 'all',
      'projects.manageTeam': 'all',
      'users.create': 'all',
      'users.assignRole': 'all',
      'users.assignTeam': 'all',
      'teams.manage': 'all',
      'analytics.view': 'all',
      'people.view': 'all',
    },
    assignableRoles: ['developer', 'team-lead', 'admin'],
  },
};

export const roleIds = Object.keys(roleCatalog);

// Roles inside a single project. The Taiga role name stays English so existing
// memberships keep matching; the label is what people see.
export const projectRoles = {
  developer: { taigaName: 'Developer', label: 'מפתח' },
  'project-lead': { taigaName: 'Project Lead', label: 'ראש פרויקט' },
};

export function isRole(role) {
  return Object.hasOwn(roleCatalog, role);
}

export function scopeOf(role, capability) {
  return (isRole(role) && roleCatalog[role].capabilities[capability]) || null;
}

export function can(role, capability) {
  return scopeOf(role, capability) !== null;
}

export function capabilitiesFor(role) {
  return isRole(role) ? { ...roleCatalog[role].capabilities } : {};
}

export function canAssignRole(actorRole, targetRole) {
  return isRole(actorRole) && roleCatalog[actorRole].assignableRoles.includes(targetRole);
}

// Decide the team and role for a user the actor creates.
// Returns { team, role } or throws a { status, message } object via the supplied error factory.
export function placementFor(actor, requested, fail) {
  const scope = scopeOf(actor.role, 'users.create');
  if (!scope) throw fail(403, 'Your role cannot create users.');
  if (scope === 'team') {
    if (!actor.team) throw fail(400, 'Ask an Admin to assign you to a team before creating users.');
    return { team: actor.team, role: roleCatalog[actor.role].assignableRoles[0] };
  }
  const role = requested.role ?? 'developer';
  if (!canAssignRole(actor.role, role)) throw fail(400, 'Choose a supported role.');
  return { team: requested.team ?? null, role };
}
