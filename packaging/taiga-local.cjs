const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseEnv } = require('node:util');

const envFile = join(__dirname, 'taiga.local.env');
const ldapEnvFile = join(__dirname, 'taiga-ldap.env');
const secret = () => randomBytes(32).toString('hex');
// Creates or resets the "admin" superuser. The password comes from an env var so it never
// appears in a command line. Keep in sync with tools/Set-TaigaAdmin.ps1.
const adminScript = "import os; from django.contrib.auth import get_user_model; U = get_user_model(); " +
  "u = U.objects.filter(username='admin').first() or U(username='admin', email='admin@taigaya.local', full_name='Admin'); " +
  "u.is_active = True; u.is_superuser = True; setattr(u, 'verified_email', True); " +
  "u.set_password(os.environ['TAIGAYA_ADMIN_PASSWORD']); u.save(); print(u.id)";

function settings(action, port) {
  if (!existsSync(envFile)) {
    if (action !== 'start') throw new Error('Start the local Taiga stack first.');
    const values = {
      TAIGA_LOCAL_PORT: port, TAIGA_SCHEME: 'http', TAIGA_DOMAIN: `localhost:${port}`,
      SUBPATH: '', WEBSOCKETS_SCHEME: 'ws',
      SECRET_KEY: secret(), POSTGRES_USER: 'taiga', POSTGRES_PASSWORD: secret(),
      EMAIL_BACKEND: 'console', EMAIL_DEFAULT_FROM: 'taiga@localhost',
      EMAIL_USE_TLS: 'False', EMAIL_USE_SSL: 'False', EMAIL_HOST: 'localhost',
      EMAIL_PORT: '25', EMAIL_HOST_USER: '', EMAIL_HOST_PASSWORD: '',
      RABBITMQ_USER: 'taiga', RABBITMQ_PASS: secret(), RABBITMQ_VHOST: 'taiga',
      RABBITMQ_ERLANG_COOKIE: secret(), ATTACHMENTS_MAX_AGE: '360', ENABLE_TELEMETRY: 'False',
    };
    const contents = Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
    try {
      writeFileSync(envFile, contents, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return parseEnv(readFileSync(envFile, 'utf8'));
}

async function run() {
  const [action = 'start', argument, ...extra] = process.argv.slice(2);
  const requestedPort = action === 'start' ? argument : undefined;
  if (!['start', 'stop', 'admin'].includes(action) || (argument && action === 'stop') || extra.length) {
    throw new Error('Usage: Start-Taiga.cmd [start [port] | admin [password] | stop]');
  }
  if (requestedPort && (!/^\d{1,5}$/.test(requestedPort) || Number(requestedPort) < 1 || Number(requestedPort) > 65535)) {
    throw new Error('Choose a port between 1 and 65535.');
  }
  const config = settings(action, requestedPort || '9000');
  const port = config.TAIGA_LOCAL_PORT;
  if (requestedPort && port !== requestedPort) {
    throw new Error(`This installation already uses port ${port}. Use Start-Taiga.cmd to restart it.`);
  }
  const environment = { ...process.env };
  for (const name of Object.keys(config)) delete environment[name];
  const invoke = (args, stdio = 'pipe') => spawnSync('docker.exe', args, {
    cwd: __dirname, env: environment, stdio, encoding: 'utf8',
  });
  function docker(...args) {
    const result = invoke(args, 'inherit');
    if (result.error?.code === 'ENOENT') throw new Error('Install Docker Desktop with Docker Compose and try again.');
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Docker ${args[0]} failed. Check the output above.`);
  }
  const project = process.env.TAIGAYA_DOCKER_PROJECT || 'taigaya-offline';
  const envFiles = ['--env-file', envFile, ...(existsSync(ldapEnvFile) ? ['--env-file', ldapEnvFile] : [])];
  const overrides = existsSync(join(__dirname, 'compose.taigaya.yml')) ? ['-f', 'compose.taigaya.yml'] : [];
  const compose = (...args) => docker(
    'compose', '--project-name', project, ...envFiles,
    '-f', 'docker-compose.yml', '-f', 'compose.offline.yml', ...overrides, ...args,
  );
  if (action === 'stop') {
    compose('stop');
    return;
  }
  if (action === 'admin') {
    // Simple on purpose: the admin account is for setup and is not forced to change it.
    const password = argument || 'admin';
    console.log('Setting up the Taiga account "admin". Its ID (for TAIGAYA_ADMIN_IDS in taigaya.env):');
    environment.TAIGAYA_ADMIN_PASSWORD = password;
    compose('exec', '-T', '-e', 'TAIGAYA_ADMIN_PASSWORD', 'taiga-back', 'python', 'manage.py', 'shell', '-c', adminScript);
    console.log(`Sign in to TaigAYA as admin with password "${password}".`);
    return;
  }

  const runtime = invoke(['info', '--format', '{{.OSType}}']);
  if (runtime.error?.code === 'ENOENT') throw new Error('Install Docker Desktop with Docker Compose and try again.');
  if (runtime.status !== 0 || runtime.stdout?.trim() !== 'linux') {
    throw new Error('Start Docker Desktop and switch to Linux containers.');
  }
  const images = Object.entries(JSON.parse(readFileSync(join(__dirname, 'images.json'), 'utf8')));
  const imagesReady = () => images.every(([tag, fingerprint]) => {
    const result = invoke(['image', 'inspect', '--format', '{{.Os}}/{{.Architecture}} {{json .RootFS.Layers}}', tag]);
    return result.status === 0 && result.stdout.trim() === fingerprint;
  });
  if (!imagesReady()) {
    docker('image', 'load', '--input', join(__dirname, 'images.tar'));
    if (!imagesReady()) throw new Error('The imported Docker images do not match this bundle.');
  }
  compose('up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '150');
  const api = `http://localhost:${port}/api/v1/`;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const result = await fetch(`${api}projects`, { signal: AbortSignal.timeout(2000) });
      if (result.ok) {
        console.log(`Local Taiga API is ready at ${api}`);
        console.log('For a new database, run Start-Taiga.cmd admin to create the admin account (password: admin).');
        console.log('Set TAIGA_API_URL and TAIGAYA_ADMIN_IDS in taigaya.env, then run Start-TaigAYA.cmd.');
        return;
      }
    } catch {
      // The backend may still be running its first migrations.
    }
    await delay(2000);
  }
  throw new Error('Taiga did not become ready. Check the taiga-back service in Docker Desktop.');
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
