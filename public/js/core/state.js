// The one shared app state. Features read and change it; nothing else is global.
export const state = {
  user: null, projects: [], project: null, items: [], filter: 'all', page: 1,
  load: null, detailLoad: null, selected: null, saving: false, view: 'projects',
  roleTarget: null, people: null, teams: [],
};

// Capability scope from the server ('all', 'team') or undefined. See src/domain/access.js.
export const scope = (capability) => state.user?.capabilities?.[capability];

export const teamLabel = (id) => state.teams.find((team) => team.id === id)?.name;

// Replaces the current page load; returns its AbortSignal.
export function startLoad() {
  state.load?.abort();
  const load = new AbortController();
  state.load = load;
  return load;
}
