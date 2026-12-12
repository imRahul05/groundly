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
  hints?: string[];
}

interface PortListener {
  command: string;
  pid: number;
  family: string;
  address: string;
  fullCommand: string;
  isDockerProxy: boolean;
  isGroundlyLocal: boolean;
}

interface DockerContainerInfo {
  name: string;
  status: string;
  ports: string;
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

function getProcessCommand(pid: number): string {
  const res = runCommandSafe('ps', ['-p', String(pid), '-o', 'command=']);
  if (!res.ok || !res.output) {
    return '';
  }
  return res.output.replace(/\s+/g, ' ').trim();
}

function getPortListeners(port: number): PortListener[] {
  const res = runCommandSafe('lsof', [
    '-nP',
    `-iTCP:${port}`,
    '-sTCP:LISTEN',
  ]);
  if (!res.ok || !res.output) {
    return [];
  }

  const lines = res.output.split(/\r?\n/).slice(1);
  const seen = new Set<string>();
  const listeners: PortListener[] = [];

  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 9) {
      continue;
    }
    const command = cols[0] ?? 'unknown';
    const pid = Number.parseInt(cols[1] ?? '', 10);
    const family = cols[4] ?? 'TCP';
    const address = cols[8] ?? `:${port}`;
    if (!Number.isFinite(pid)) {
      continue;
    }

    const dedupeKey = `${pid}:${family}:${address}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    const fullCommand = getProcessCommand(pid);
    const lowerCmd = `${command} ${fullCommand}`.toLowerCase();
    const isDockerProxy =
      lowerCmd.includes('docker') ||
      lowerCmd.includes('vpnkit') ||
      lowerCmd.includes('orbstack') ||
      lowerCmd.includes('lima') ||
      lowerCmd.includes('colima');
    const isGroundlyLocal =
      !isDockerProxy &&
      (fullCommand.includes(repoRoot) ||
        lowerCmd.includes('verilens') ||
        lowerCmd.includes('groundly'));

    listeners.push({
      command,
      pid,
      family,
      address,
      fullCommand,
      isDockerProxy,
      isGroundlyLocal,
    });
  }

  return listeners;
}

function getGroundlyContainers(): DockerContainerInfo[] {
  const res = runCommandSafe('docker', [
    'ps',
    '-a',
    '--filter',
    'name=groundly-',
    '--format',
    '{{.Names}}||{{.Status}}||{{.Ports}}',
  ]);
  if (!res.ok || !res.output) {
    return [];
  }
  return res.output
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [name = '', status = '', ports = ''] = line.split('||');
      return { name, status, ports };
    });
}

async function probeHealthEndpoint(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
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

function truncateCommand(cmd: string, maxLen = 68): string {
  if (cmd.length <= maxLen) {
    return cmd;
  }
  return `${cmd.slice(0, maxLen - 1)}…`;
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
    return {
      grade: 'B  (Usable with warnings)',
      summaryColor: chalk.yellow.bold,
    };
  }
  if (fails <= 2) {
    return { grade: 'C  (Conflicts / action needed)', summaryColor: chalk.red.bold };
  }
  return { grade: 'D  (Setup incomplete)', summaryColor: chalk.red.bold };
}

async function inspectPort(params: {
  port: number;
  serviceLabel: string;
  expectedContainer: string;
  containers: readonly DockerContainerInfo[];
}): Promise<CheckResult> {
  const { port, serviceLabel, expectedContainer, containers } = params;
  const listeners = getPortListeners(port);
  const container = containers.find(
    (c) => c.name === expectedContainer && c.status.toLowerCase().startsWith('up')
  );

  // Fallback when lsof isn't available or hides another user's socket
  if (listeners.length === 0) {
    const open = (await isPortOpen(port, '127.0.0.1')) || (await isPortOpen(port, '::1'));
    if (!open) {
      return {
        group: 'Local Ports & Conflicts',
        label: `Port ${port} (${serviceLabel})`,
        status: 'pass',
        detail: 'free & available',
      };
    }
    return {
      group: 'Local Ports & Conflicts',
      label: `Port ${port} (${serviceLabel})`,
      status: 'warn',
      detail: 'in use (process hidden from lsof)',
      hints: [`Check what owns port ${port} with: sudo lsof -nP -iTCP:${port} -sTCP:LISTEN`],
    };
  }

  const unrelated = listeners.filter(
    (l) => !l.isDockerProxy && !l.isGroundlyLocal
  );
  const groundlyLocal = listeners.filter((l) => l.isGroundlyLocal);
  const dockerProxy = listeners.filter((l) => l.isDockerProxy);

  if (unrelated.length > 0) {
    const primary = unrelated[0]!;
    const pids = unrelated.map((u) => u.pid).join(' ');
    const hints: string[] = [];
    if (primary.fullCommand) {
      hints.push(`Process: ${truncateCommand(primary.fullCommand)}`);
    }
    if (dockerProxy.length > 0 || container) {
      hints.push(
        `CRITICAL: Both Docker AND ${primary.command} (PID ${primary.pid}, ${primary.family}) are bound to port ${port}! On macOS, localhost resolves to IPv6 first and hides Docker.`
      );
    } else if (primary.family === 'IPv6') {
      hints.push(
        `On macOS, an IPv6 listener on port ${port} will hijack http://localhost:${port} even after \`docker compose up\` succeeds.`
      );
    }
    hints.push(`Fix: kill ${pids}`);

    return {
      group: 'Local Ports & Conflicts',
      label: `Port ${port} (${serviceLabel})`,
      status: 'fail',
      detail: `CONFLICT: ${primary.command} (PID ${primary.pid}, ${primary.family} ${primary.address})`,
      hints,
    };
  }

  if (groundlyLocal.length > 0 && (dockerProxy.length > 0 || container)) {
    const localProc = groundlyLocal[0]!;
    return {
      group: 'Local Ports & Conflicts',
      label: `Port ${port} (${serviceLabel})`,
      status: 'fail',
      detail: `CONFLICT: both pnpm dev (PID ${localProc.pid}) and Docker are using port ${port}`,
      hints: [
        `Stop local pnpm dev (kill ${localProc.pid}) OR stop Docker (docker compose down) so only one runs at a time.`,
      ],
    };
  }

  if (container || dockerProxy.length > 0) {
    const statusText = container ? container.status : 'Docker container';
    const isUnhealthy = statusText.toLowerCase().includes('unhealthy');
    return {
      group: 'Local Ports & Conflicts',
      label: `Port ${port} (${serviceLabel})`,
      status: isUnhealthy ? 'fail' : 'pass',
      detail: `Groundly Docker (${expectedContainer}: ${statusText})`,
      hints: isUnhealthy
        ? [`Inspect logs: docker logs ${expectedContainer} --tail 50`]
        : undefined,
    };
  }

  const localProc = groundlyLocal[0]!;
  return {
    group: 'Local Ports & Conflicts',
    label: `Port ${port} (${serviceLabel})`,
    status: 'warn',
    detail: `Groundly pnpm dev (PID ${localProc.pid}, ${localProc.family})`,
    hints: [
      `Stop \`pnpm dev\` (kill ${localProc.pid}) before running \`docker compose up --build\` so Docker can bind port ${port}.`,
    ],
  };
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
    hints:
      nodeMajor !== null && nodeMajor >= 22
        ? undefined
        : ['Install Node.js 22+ (e.g. `nvm install 22 && nvm use 22`).'],
  });

  const pnpmCheck = runCommandSafe('pnpm', ['--version']);
  const pnpmMajor = pnpmCheck.ok ? parseSemverMajor(pnpmCheck.output) : null;
  results.push({
    group: 'Runtime & Workspace',
    label: 'pnpm (>= 10)',
    status: pnpmMajor !== null && pnpmMajor >= 10 ? 'pass' : 'fail',
    detail: pnpmCheck.ok ? `v${pnpmCheck.output}` : 'not installed',
    hints:
      pnpmMajor !== null && pnpmMajor >= 10
        ? undefined
        : ['Run `corepack enable && corepack prepare pnpm@10.26.2 --activate`.'],
  });

  const hasNodeModules = fs.existsSync(path.join(repoRoot, 'node_modules'));
  results.push({
    group: 'Runtime & Workspace',
    label: 'Workspace dependencies',
    status: hasNodeModules ? 'pass' : 'warn',
    detail: hasNodeModules ? 'node_modules present' : 'not installed yet',
    hints: hasNodeModules
      ? undefined
      : ['Run `pnpm install` for local dev (Docker installs inside containers).'],
  });

  // 2. Docker stack (Option 2: one-command zero-config sandbox)
  const dockerVersion = runCommandSafe('docker', ['--version']);
  const dockerInfo = dockerVersion.ok
    ? runCommandSafe('docker', ['info', '--format', '{{.ServerVersion}}'])
    : { ok: false, output: '' };
  const composeVersion = dockerVersion.ok
    ? runCommandSafe('docker', ['compose', 'version', '--short'])
    : { ok: false, output: '' };

  results.push({
    group: 'Docker (Zero-Config Local Sandbox)',
    label: 'Docker engine & Compose v2',
    status:
      dockerVersion.ok && dockerInfo.ok && composeVersion.ok
        ? 'pass'
        : dockerVersion.ok
          ? 'fail'
          : 'warn',
    detail:
      dockerVersion.ok && dockerInfo.ok && composeVersion.ok
        ? `engine ${dockerInfo.output}, compose v${composeVersion.output}`
        : dockerVersion.ok
          ? 'Docker daemon is NOT running'
          : 'Docker CLI not found',
    hints:
      dockerVersion.ok && dockerInfo.ok && composeVersion.ok
        ? undefined
        : ['Start Docker Desktop (or OrbStack / Colima), then re-run `pnpm run doctor`.'],
  });

  const composePath = path.join(repoRoot, 'docker-compose.yml');
  const composeRaw = fs.existsSync(composePath)
    ? fs.readFileSync(composePath, 'utf8')
    : '';
  const hasSandboxFlag = /LOCAL_DOCKER_SANDBOX:\s*["']?true["']?/.test(
    composeRaw
  );
  const composeValid =
    dockerVersion.ok && composeVersion.ok
      ? runCommandSafe('docker', ['compose', 'config', '--quiet']).ok
      : fs.existsSync(composePath);

  results.push({
    group: 'Docker (Zero-Config Local Sandbox)',
    label: 'docker-compose.yml & sandbox',
    status: composeValid && hasSandboxFlag ? 'pass' : 'fail',
    detail:
      composeValid && hasSandboxFlag
        ? 'valid · LOCAL_DOCKER_SANDBOX=true (zero .env needed)'
        : !composeValid
          ? 'docker-compose.yml syntax error'
          : 'LOCAL_DOCKER_SANDBOX=true missing in docker-compose.yml',
    hints:
      composeValid && hasSandboxFlag
        ? undefined
        : [
            'Ensure `LOCAL_DOCKER_SANDBOX: "true"` is set under `api.environment` in docker-compose.yml so Docker requires no login or .env.',
          ],
  });

  const containers = dockerInfo.ok ? getGroundlyContainers() : [];
  const runningContainers = containers.filter((c) =>
    c.status.toLowerCase().startsWith('up')
  );
  if (runningContainers.length > 0) {
    const apiHealthy = await probeHealthEndpoint(
      'http://127.0.0.1:4000/api/health'
    );
    results.push({
      group: 'Docker (Zero-Config Local Sandbox)',
      label: 'Live API health (/api/health)',
      status: apiHealthy ? 'pass' : 'fail',
      detail: apiHealthy
        ? 'HTTP 200 OK on http://127.0.0.1:4000/api/health'
        : 'API container running but /api/health did not respond 200',
      hints: apiHealthy
        ? undefined
        : ['Check API logs with: docker logs groundly-api --tail 40'],
    });
  }

  // 3. Ports with exact process & conflict identification
  const portResults = await Promise.all([
    inspectPort({
      port: 3000,
      serviceLabel: 'Next.js web',
      expectedContainer: 'groundly-web',
      containers,
    }),
    inspectPort({
      port: 4000,
      serviceLabel: 'Express API',
      expectedContainer: 'groundly-api',
      containers,
    }),
    inspectPort({
      port: 5432,
      serviceLabel: 'PostgreSQL',
      expectedContainer: 'groundly-postgres',
      containers,
    }),
  ]);
  results.push(...portResults);

  // 4. Environment configuration (only required for Option 3: local pnpm dev)
  const rootEnvPath = path.join(repoRoot, '.env');
  const webEnvPath = path.join(repoRoot, 'apps/web/.env.local');
  const hasRootEnv = fs.existsSync(rootEnvPath);
  const hasWebEnv = fs.existsSync(webEnvPath);
  const envMap = parseEnvKeys(rootEnvPath);

  results.push({
    group: 'Local pnpm dev Env (Optional — skipped by Docker)',
    label: 'Root .env',
    status: hasRootEnv ? 'pass' : 'warn',
    detail: hasRootEnv ? 'present' : 'not created (not needed for Docker)',
    hints: hasRootEnv
      ? undefined
      : ['Only needed for `pnpm dev`: run `cp .env.example .env`.'],
  });

  if (hasRootEnv) {
    results.push({
      group: 'Local pnpm dev Env (Optional — skipped by Docker)',
      label: 'apps/web/.env.local',
      status: hasWebEnv ? 'pass' : 'warn',
      detail: hasWebEnv ? 'present' : 'missing (optional if root .env loaded)',
    });

    results.push({
      group: 'Local pnpm dev Env (Optional — skipped by Docker)',
      label: 'DATABASE_URL & NEON_AUTH',
      status:
        Boolean(envMap.DATABASE_URL) && Boolean(envMap.NEON_AUTH_BASE_URL)
          ? 'pass'
          : 'warn',
      detail:
        Boolean(envMap.DATABASE_URL) && Boolean(envMap.NEON_AUTH_BASE_URL)
          ? 'configured (Google OAuth + DB ready)'
          : 'incomplete (fine for Docker; required for pnpm dev)',
    });
  }

  // Render colorful report
  console.log('');
  console.log(
    chalk.bold.cyan('┌──────────────────────────────────────────────────────────────────┐')
  );
  console.log(
    chalk.bold.cyan('│') +
      chalk.bold.white('  Groundly Local Setup Doctor                                     ') +
      chalk.bold.cyan('│')
  );
  console.log(
    chalk.bold.cyan('└──────────────────────────────────────────────────────────────────┘')
  );

  let currentGroup = '';
  for (const item of results) {
    if (item.group !== currentGroup) {
      currentGroup = item.group;
      console.log('');
      console.log(chalk.bold.underline.cyan(currentGroup));
    }
    const badge = renderStatusBadge(item.status);
    const labelText = chalk.white.bold(item.label.padEnd(30));
    const detailColor =
      item.status === 'pass'
        ? chalk.green
        : item.status === 'warn'
          ? chalk.yellow
          : chalk.red.bold;
    console.log(`  ${badge} ${labelText} ${detailColor(item.detail)}`);
    if (item.hints) {
      for (const hint of item.hints) {
        const hintColor = item.status === 'fail' ? chalk.red : chalk.gray;
        console.log(`         ${chalk.dim('↳')} ${hintColor(hint)}`);
      }
    }
  }

  const passCount = results.filter((r) => r.status === 'pass').length;
  const warnCount = results.filter((r) => r.status === 'warn').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const { grade, summaryColor } = computeGrade(results);

  console.log('');
  console.log(
    chalk.dim('────────────────────────────────────────────────────────────────────')
  );
  console.log(
    `  ${chalk.bold('Health Grade:')} ${summaryColor(grade)}  ` +
      `${chalk.green.bold(`${passCount} passed`)} · ` +
      `${chalk.yellow.bold(`${warnCount} warnings`)} · ` +
      `${chalk.red.bold(`${failCount} failed`)}`
  );

  console.log('');
  if (failCount > 0) {
    console.log(
      `  ${chalk.bgRed.white.bold(' ACTION NEEDED ')} ${chalk.red.bold('Fix the red FAIL items above before opening http://localhost:3000.')}`
    );
  } else if (dockerVersion.ok && dockerInfo.ok && composeVersion.ok) {
    console.log(
      `  ${chalk.bgGreen.black.bold(' READY ')} Run ${chalk.cyan.bold('docker compose up --build')} and open ${chalk.cyan.underline('http://localhost:3000')}`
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
