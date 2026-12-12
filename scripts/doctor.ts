import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';

type CheckStatus = 'pass' | 'warn' | 'fail';

interface CheckResult {
  group: string;
  label: string;
  status: CheckStatus;
  detail: string;
  hint?: string;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, '..');

function runCommandSafe(
  command: string,
  args: readonly string[]
): { ok: boolean; output: string } {
  try {
    const out = execFileSync(command, [...args], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    });
    return { ok: true, output: out.trim() };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'command failed';
    return { ok: false, output: message };
  }
}

function parseSemverMajor(versionText: string): number | null {
  const match = versionText.match(/(\d+)\.(\d+)/);
  if (!match || !match[1]) {
    return null;
  }
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) ? major : null;
}

function isPortOpen(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(800);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

function parseEnvKeys(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const map: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    map[key] = value;
  }
  return map;
}

function renderStatusBadge(status: CheckStatus): string {
  if (status === 'pass') {
    return chalk.bgGreen.black.bold(' PASS ');
  }
  if (status === 'warn') {
    return chalk.bgYellow.black.bold(' WARN ');
  }
  return chalk.bgRed.white.bold(' FAIL ');
}

function computeGrade(results: readonly CheckResult[]): {
  grade: string;
  summaryColor: (text: string) => string;
} {
  const fails = results.filter((r) => r.status === 'fail').length;
  const warns = results.filter((r) => r.status === 'warn').length;

  if (fails === 0 && warns === 0) {
    return { grade: 'A+ (All green)', summaryColor: chalk.green.bold };
  }
  if (fails === 0 && warns <= 2) {
    return { grade: 'A  (Ready)', summaryColor: chalk.green.bold };
  }
  if (fails === 0) {
    return { grade: 'B  (Usable with warnings)', summaryColor: chalk.yellow.bold };
  }
  if (fails <= 2) {
    return { grade: 'C  (Action needed)', summaryColor: chalk.yellow.bold };
  }
  return { grade: 'D  (Setup incomplete)', summaryColor: chalk.red.bold };
}

async function main(): Promise<void> {
  const results: CheckResult[] = [];

  // 1. Runtime toolchain
  const nodeVersion = process.version;
  const nodeMajor = parseSemverMajor(nodeVersion);
  results.push({
    group: 'Runtime & Workspace',
    label: 'Node.js (>= 22)',
    status: nodeMajor !== null && nodeMajor >= 22 ? 'pass' : 'fail',
    detail: nodeVersion,
    hint:
      nodeMajor !== null && nodeMajor >= 22
        ? undefined
        : 'Install Node.js 22+ (e.g. `nvm install 22 && nvm use 22`).',
  });

  const pnpmCheck = runCommandSafe('pnpm', ['--version']);
  const pnpmMajor = pnpmCheck.ok ? parseSemverMajor(pnpmCheck.output) : null;
  results.push({
    group: 'Runtime & Workspace',
    label: 'pnpm (>= 10)',
    status: pnpmMajor !== null && pnpmMajor >= 10 ? 'pass' : 'fail',
    detail: pnpmCheck.ok ? `v${pnpmCheck.output}` : 'not installed',
    hint:
      pnpmMajor !== null && pnpmMajor >= 10
        ? undefined
        : 'Run `corepack enable && corepack prepare pnpm@10.26.2 --activate`.',
  });

  const hasNodeModules = fs.existsSync(path.join(repoRoot, 'node_modules'));
  results.push({
    group: 'Runtime & Workspace',
    label: 'Workspace dependencies',
    status: hasNodeModules ? 'pass' : 'warn',
    detail: hasNodeModules ? 'node_modules present' : 'not installed yet',
    hint: hasNodeModules
      ? undefined
      : 'Run `pnpm install` (only needed for local pnpm dev; Docker installs inside containers).',
  });

  // 2. Docker stack (Option 3: one-command sandbox)
  const dockerVersion = runCommandSafe('docker', ['--version']);
  const dockerInfo = dockerVersion.ok
    ? runCommandSafe('docker', ['info', '--format', '{{.ServerVersion}}'])
    : { ok: false, output: '' };
  const composeVersion = dockerVersion.ok
    ? runCommandSafe('docker', ['compose', 'version', '--short'])
    : { ok: false, output: '' };

  results.push({
    group: 'Docker (One-Command Local Sandbox)',
    label: 'Docker CLI',
    status: dockerVersion.ok ? 'pass' : 'warn',
    detail: dockerVersion.ok ? dockerVersion.output : 'not found in PATH',
    hint: dockerVersion.ok
      ? undefined
      : 'Install Docker Desktop / OrbStack to use `docker compose up --build`.',
  });

  results.push({
    group: 'Docker (One-Command Local Sandbox)',
    label: 'Docker daemon',
    status: dockerInfo.ok ? 'pass' : dockerVersion.ok ? 'fail' : 'warn',
    detail: dockerInfo.ok
      ? `running (engine ${dockerInfo.output})`
      : 'daemon not running',
    hint: dockerInfo.ok
      ? undefined
      : 'Start Docker Desktop (or OrbStack / Colima), then re-run `pnpm run doctor`.',
  });

  results.push({
    group: 'Docker (One-Command Local Sandbox)',
    label: 'Docker Compose v2',
    status: composeVersion.ok ? 'pass' : 'warn',
    detail: composeVersion.ok ? `v${composeVersion.output}` : 'unavailable',
    hint: composeVersion.ok
      ? undefined
      : 'Ensure Docker Compose v2 (`docker compose`) is enabled.',
  });

  const composeValid =
    dockerVersion.ok && composeVersion.ok
      ? runCommandSafe('docker', ['compose', 'config', '--quiet'])
      : { ok: false, output: '' };
  if (dockerVersion.ok && composeVersion.ok) {
    results.push({
      group: 'Docker (One-Command Local Sandbox)',
      label: 'docker-compose.yml syntax',
      status: composeValid.ok ? 'pass' : 'fail',
      detail: composeValid.ok ? 'valid (postgres + api + web)' : 'invalid config',
      hint: composeValid.ok
        ? undefined
        : 'Run `docker compose config` to inspect syntax errors.',
    });
  }

  // 3. Ports (3000 web, 4000 api, 5432 postgres)
  const [port3000, port4000, port5432] = await Promise.all([
    isPortOpen(3000),
    isPortOpen(4000),
    isPortOpen(5432),
  ]);

  results.push({
    group: 'Local Ports',
    label: 'Port 3000 (Next.js web)',
    status: port3000 ? 'warn' : 'pass',
    detail: port3000 ? 'already in use' : 'available',
    hint: port3000
      ? 'If Groundly is not already running there, free port 3000 before starting Docker or `pnpm dev`.'
      : undefined,
  });

  results.push({
    group: 'Local Ports',
    label: 'Port 4000 (Express API)',
    status: port4000 ? 'warn' : 'pass',
    detail: port4000 ? 'already in use' : 'available',
    hint: port4000
      ? 'If Groundly API is not already running there, free port 4000 before starting.'
      : undefined,
  });

  results.push({
    group: 'Local Ports',
    label: 'Port 5432 (PostgreSQL)',
    status: port5432 ? 'warn' : 'pass',
    detail: port5432 ? 'already in use' : 'available',
    hint: port5432
      ? 'Stop any local Postgres service on 5432 if `docker compose up` reports a port conflict.'
      : undefined,
  });

  // 4. Environment configuration (only required for Option 2: local pnpm dev)
  const rootEnvPath = path.join(repoRoot, '.env');
  const webEnvPath = path.join(repoRoot, 'apps/web/.env.local');
  const hasRootEnv = fs.existsSync(rootEnvPath);
  const hasWebEnv = fs.existsSync(webEnvPath);
  const envMap = parseEnvKeys(rootEnvPath);

  results.push({
    group: 'Local pnpm dev Env (Not needed for Docker)',
    label: 'Root .env file',
    status: hasRootEnv ? 'pass' : 'warn',
    detail: hasRootEnv ? 'present' : 'missing (optional for Docker)',
    hint: hasRootEnv
      ? undefined
      : 'For local `pnpm dev`, run `cp .env.example .env`. Skip this if using Docker.',
  });

  results.push({
    group: 'Local pnpm dev Env (Not needed for Docker)',
    label: 'apps/web/.env.local',
    status: hasWebEnv ? 'pass' : 'warn',
    detail: hasWebEnv ? 'present' : 'missing (optional for Docker)',
    hint: hasWebEnv
      ? undefined
      : 'For local `pnpm dev`, copy NEON_AUTH_* and API_URL into `apps/web/.env.local`.',
  });

  const hasDbUrl = Boolean(envMap.DATABASE_URL);
  const hasNeonAuth = Boolean(envMap.NEON_AUTH_BASE_URL);
  const hasAnyDemoKey = Boolean(
    envMap.DEMO_GOOGLE_API_KEY ||
      envMap.DEMO_OPENAI_API_KEY ||
      envMap.DEMO_ANTHROPIC_API_KEY
  );

  if (hasRootEnv) {
    results.push({
      group: 'Local pnpm dev Env (Not needed for Docker)',
      label: 'DATABASE_URL',
      status: hasDbUrl ? 'pass' : 'fail',
      detail: hasDbUrl ? 'configured' : 'unset',
      hint: hasDbUrl ? undefined : 'Set DATABASE_URL in `.env` (Neon or local Postgres).',
    });

    results.push({
      group: 'Local pnpm dev Env (Not needed for Docker)',
      label: 'NEON_AUTH_BASE_URL',
      status: hasNeonAuth ? 'pass' : 'warn',
      detail: hasNeonAuth
        ? 'configured (Google OAuth active)'
        : 'unset (use Docker sandbox or set Neon Auth URL)',
      hint: hasNeonAuth
        ? undefined
        : 'Set NEON_AUTH_BASE_URL for Google sign-in, or use `docker compose up --build` for zero-auth local sandbox.',
    });

    results.push({
      group: 'Local pnpm dev Env (Not needed for Docker)',
      label: 'Optional server demo LLM key',
      status: hasAnyDemoKey ? 'pass' : 'warn',
      detail: hasAnyDemoKey
        ? 'configured'
        : 'unset (add your own key in the UI Key Vault)',
    });
  }

  // Render report
  console.log('');
  console.log(
    chalk.bold.cyan('┌──────────────────────────────────────────────────────────┐')
  );
  console.log(
    chalk.bold.cyan('│') +
      chalk.bold.white('  Groundly Local Setup Doctor                             ') +
      chalk.bold.cyan('│')
  );
  console.log(
    chalk.bold.cyan('└──────────────────────────────────────────────────────────┘')
  );

  let currentGroup = '';
  for (const item of results) {
    if (item.group !== currentGroup) {
      currentGroup = item.group;
      console.log('');
      console.log(chalk.bold.underline.white(currentGroup));
    }
    const badge = renderStatusBadge(item.status);
    const labelText = chalk.white(item.label.padEnd(32));
    const detailColor =
      item.status === 'pass'
        ? chalk.green
        : item.status === 'warn'
          ? chalk.yellow
          : chalk.red;
    console.log(`  ${badge} ${labelText} ${detailColor(item.detail)}`);
    if (item.hint) {
      console.log(`         ${chalk.dim('↳')} ${chalk.gray(item.hint)}`);
    }
  }

  const passCount = results.filter((r) => r.status === 'pass').length;
  const warnCount = results.filter((r) => r.status === 'warn').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const { grade, summaryColor } = computeGrade(results);

  console.log('');
  console.log(chalk.dim('────────────────────────────────────────────────────────────'));
  console.log(
    `  ${chalk.bold('Health Grade:')} ${summaryColor(grade)}  ` +
      `${chalk.green(`${passCount} passed`)} · ` +
      `${chalk.yellow(`${warnCount} warnings`)} · ` +
      `${chalk.red(`${failCount} failed`)}`
  );

  const dockerReady = dockerVersion.ok && dockerInfo.ok && composeVersion.ok;
  console.log('');
  if (dockerReady) {
    console.log(
      `  ${chalk.green.bold('Quickest local run:')} ${chalk.cyan('docker compose up --build')}`
    );
    console.log(
      `  ${chalk.dim('Then open http://localhost:3000 and add any LLM key in API Keys.')}`
    );
  } else {
    console.log(
      `  ${chalk.yellow.bold('Next step:')} Start Docker Desktop for ${chalk.cyan('docker compose up --build')}, or see ${chalk.cyan('docs/setup.md')}.`
    );
  }
  console.log('');

  if (failCount > 0) {
    process.exitCode = 1;
  }
}

void main();
