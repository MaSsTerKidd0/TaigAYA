// TaigAYA's own data: teams and each Taiga user's team and role.
// One SQLite file per Taiga API (data/<instance>/taigaya.db), using Node's built-in node:sqlite.
// Taiga stays the source of truth for accounts, projects and memberships.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const defaultTeams = [
  { id: 'software', name: 'Software' },
  { id: 'avionics', name: 'Avionics' },
  { id: 'takshaon', name: 'Takshaon' },
];

function readText(file) {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
}

// Columns added after the first release. Each runs once on an older database.
function migrate(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(users)').all().map((column) => column.name));
  if (!columns.has('must_change_password')) {
    // 1 = the account still has the shared starting password from Add user.
    db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  }
}

export function openStore(directory, roleIds) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'taigaya.db'));
  const roleList = roleIds.map((role) => `'${role.replace(/'/g, "''")}'`).join(', ');
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,               -- Taiga user id
      username TEXT,
      name TEXT,
      email TEXT,                           -- used only to add the user to Taiga projects
      team_id TEXT REFERENCES teams(id) ON UPDATE CASCADE ON DELETE SET NULL,
      role TEXT CHECK (role IS NULL OR role IN (${roleList})),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS users_team ON users(team_id);
  `);
  migrate(db);

  const statements = {
    meta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    teams: db.prepare('SELECT id, name FROM teams ORDER BY rowid'),
    team: db.prepare('SELECT id, name FROM teams WHERE id = ?'),
    teamByName: db.prepare('SELECT id, name FROM teams WHERE name = ? COLLATE NOCASE'),
    addTeam: db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)'),
    renameTeam: db.prepare('UPDATE teams SET name = ? WHERE id = ?'),
    user: db.prepare('SELECT id, username, name, email, team_id AS team, role FROM users WHERE id = ?'),
    users: db.prepare('SELECT id, username, name, email, team_id AS team, role FROM users'),
    usersInTeam: db.prepare('SELECT id, username, name, email, team_id AS team, role FROM users WHERE team_id = ?'),
    identity: db.prepare(`
      INSERT INTO users (id, username, name, email) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET username = excluded.username, name = excluded.name,
        email = COALESCE(excluded.email, users.email), updated_at = CURRENT_TIMESTAMP`),
    ensure: db.prepare('INSERT INTO users (id) VALUES (?) ON CONFLICT(id) DO NOTHING'),
    setTeam: db.prepare('UPDATE users SET team_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
    setRole: db.prepare('UPDATE users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
    mustChange: db.prepare('SELECT must_change_password AS value FROM users WHERE id = ?'),
    setMustChange: db.prepare('UPDATE users SET must_change_password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
  };

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  // One-time import from the older per-user files in the same folder.
  function importFiles() {
    if (statements.meta.get('imported_files')) return;
    transaction(() => {
      let teams = defaultTeams;
      const listed = readText(join(directory, 'teams.json'));
      if (listed) {
        try {
          const parsed = JSON.parse(listed);
          if (Array.isArray(parsed)) teams = parsed.filter((team) => typeof team?.id === 'string' && typeof team?.name === 'string');
        } catch {
          // Keep the defaults when the old list cannot be read.
        }
      }
      for (const team of teams) {
        if (!statements.team.get(team.id) && !statements.teamByName.get(team.name)) statements.addTeam.run(team.id, team.name);
      }
      const ids = new Set();
      for (const file of existsSync(directory) ? readdirSync(directory) : []) {
        const match = file.match(/^([1-9]\d*)\.(role|team|member\.json)$/);
        if (match) ids.add(Number(match[1]));
      }
      for (const id of ids) {
        statements.ensure.run(id);
        const person = readText(join(directory, `${id}.member.json`));
        if (person) {
          try {
            const { username, name } = JSON.parse(person);
            statements.identity.run(id, username ?? null, name ?? null, null);
          } catch {
            // Skip unreadable identity files; the next sign-in refreshes them.
          }
        }
        const team = readText(join(directory, `${id}.team`));
        if (team && statements.team.get(team)) statements.setTeam.run(team, id);
        const role = readText(join(directory, `${id}.role`));
        if (role && roleIds.includes(role)) statements.setRole.run(role, id);
      }
      statements.setMeta.run('imported_files', new Date().toISOString());
    });
  }
  importFiles();

  return {
    transaction,
    listTeams: () => statements.teams.all().map((row) => ({ ...row })),
    team: (id) => statements.team.get(id) ?? null,
    teamByName: (name) => statements.teamByName.get(name) ?? null,
    addTeam: (id, name) => statements.addTeam.run(id, name),
    renameTeam: (id, name) => statements.renameTeam.run(name, id),
    user: (id) => {
      const row = statements.user.get(id);
      return row ? { ...row } : null;
    },
    users: () => statements.users.all().map((row) => ({ ...row })),
    usersInTeam: (team) => statements.usersInTeam.all(team).map((row) => ({ ...row })),
    saveIdentity: ({ id, username, name, email }) => statements.identity.run(id, username, name, email ?? null),
    setTeam: (id, team) => {
      statements.ensure.run(id);
      statements.setTeam.run(team, id);
    },
    setRole: (id, role) => {
      statements.ensure.run(id);
      statements.setRole.run(role, id);
    },
    mustChangePassword: (id) => statements.mustChange.get(id)?.value === 1,
    setMustChangePassword: (id, value) => {
      statements.ensure.run(id);
      statements.setMustChange.run(value ? 1 : 0, id);
    },
    close: () => db.close(),
  };
}
