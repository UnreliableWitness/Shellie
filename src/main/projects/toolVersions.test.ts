import { afterEach, describe, expect, it, vi } from 'vitest';
import { macAppleStub } from '../platform/darwin';
import type { Command, Platform } from '../platform/Platform';
import {
  forgetToolVersion,
  readToolVersion,
  TOOL_GRACE_MS,
  TOOL_TIMEOUT_MS,
} from './toolVersions';
import type { ToolVersionDeps } from './toolVersions';

type Reply =
  | { code: number; stdout: string; stderr?: string }
  | 'throw'
  | 'hang';
const out = (stdout: string, stderr = ''): Reply => ({
  code: 0,
  stdout,
  stderr,
});
const notFound: Reply = { code: 127, stdout: '', stderr: 'not found' };

function deps(
  replies: Record<string, Reply>,
  o: { windows?: boolean; git?: string | null; tools?: Command } = {},
) {
  const calls: { key: string; timeoutMs: number }[] = [];
  let clock = 1_000_000;
  const toolCommand = (name: string, args: string[]) => ({
    command: 'tool',
    args: [name, ...args],
  });
  // As the two platforms say it: Windows asks the py launcher first and has no Apple stand-ins; a Mac (`tools`, its
  // xcode-select probe) has them.
  const d: ToolVersionDeps = {
    platform: {
      gitToolsProbe: o.tools ? () => o.tools as Command : undefined,
      toolCommand,
      pythonVersionArgs: () =>
        o.windows
          ? [
              ['py', '-3', '--version'],
              ['python', '--version'],
            ]
          : [
              ['python3', '--version'],
              ['python', '--version'],
            ],
      appleStub: o.tools
        ? (name: string) => macAppleStub(toolCommand, name)
        : undefined,
    } as unknown as Platform,
    findGit: () => (o.git === undefined ? '/opt/bin/git' : o.git),
    now: () => clock,
    run: async (cmd, timeoutMs) => {
      const key = [cmd.command, ...cmd.args].join(' ');
      calls.push({ key, timeoutMs });
      const r = replies[key];
      if (r === 'throw') throw new Error('spawn');
      if (r === 'hang') return new Promise(() => {});
      return r ?? notFound;
    },
  };
  return {
    d,
    calls,
    keys: () => calls.map((c) => c.key),
    later: (ms: number) => {
      clock += ms;
    },
  };
}

const ok = (version: string) => ({ state: 'ok', version });

describe('readToolVersion', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads Node, past a login shell that prints first', async () => {
    const { d, keys } = deps({
      'tool node --version': out('Welcome back!\nnvm: using v99\nv22.11.0\n'),
    });
    expect(await readToolVersion(d, 'node')).toEqual(ok('22.11.0'));
    expect(keys()).toEqual(['tool node --version']);
  });

  it('reads every installed .NET SDK, preview included, the newest as its version', async () => {
    const { d, keys } = deps({
      'tool dotnet --list-sdks': out(
        '8.0.404 [/usr/local/share/dotnet/sdk]\n9.0.100-rc.2.24474.11 [/usr/local/share/dotnet/sdk]\n',
      ),
    });
    expect(await readToolVersion(d, 'dotnet')).toEqual({
      state: 'ok',
      version: '9.0.100-rc.2.24474.11',
      versions: ['8.0.404', '9.0.100-rc.2.24474.11'],
    });
    expect(keys()).toEqual(['tool dotnet --list-sdks']);
    // Windows writes its paths with backslashes and CRLF.
    const win = deps(
      {
        'tool dotnet --list-sdks': out(
          '9.0.100 [C:\\Program Files\\dotnet\\sdk]\r\n8.0.404 [C:\\Program Files\\dotnet\\sdk]\r\n',
        ),
      },
      { windows: true },
    );
    expect(await readToolVersion(win.d, 'dotnet')).toEqual({
      state: 'ok',
      version: '9.0.100',
      versions: ['9.0.100', '8.0.404'],
    });
  });

  it('counts a dotnet with runtimes only, no SDK, as missing', async () => {
    const { d } = deps({ 'tool dotnet --list-sdks': out('') });
    expect(await readToolVersion(d, 'dotnet')).toEqual({ state: 'missing' });
  });

  it('counts dotnet without an SDK as missing', async () => {
    const { d } = deps({
      'tool dotnet --list-sdks': {
        code: 145,
        stdout:
          'The command could not be loaded, possibly because:\n  * You intended to execute a .NET SDK command:\n      No .NET SDKs were found.\n',
      },
    });
    expect(await readToolVersion(d, 'dotnet')).toEqual({ state: 'missing' });
  });

  it("reads Java's version from stderr, and Java 8's 1.8 as 8", async () => {
    const java = (stderr: string) =>
      deps({ 'tool java -version': { code: 0, stdout: '', stderr } });
    expect(
      await readToolVersion(
        java(
          'openjdk version "17.0.11" 2024-04-16\nOpenJDK Runtime Environment Temurin-17.0.11+9 (build 17.0.11+9)\n',
        ).d,
        'java',
      ),
    ).toEqual(ok('17.0.11'));
    expect(
      await readToolVersion(
        java(
          'Picked up JAVA_TOOL_OPTIONS: -Dfile.encoding=UTF-8\nopenjdk version "21" 2023-09-19\n',
        ).d,
        'java',
      ),
    ).toEqual(ok('21'));
    expect(
      await readToolVersion(
        java('java version "1.8.0_381"\nJava(TM) SE Runtime Environment\n').d,
        'java',
      ),
    ).toEqual(ok('8.0.381'));
  });

  it("counts the Mac's java stub without a runtime as missing", async () => {
    const { d } = deps({
      'tool java -version': {
        code: 1,
        stdout: '',
        stderr:
          'The operation couldn’t be completed. Unable to locate a Java Runtime.\nPlease visit http://www.java.com for information on installing Java.\n',
      },
    });
    expect(await readToolVersion(d, 'java')).toEqual({ state: 'missing' });
  });

  it("never runs a Mac's java stub when java_home finds no JDK", async () => {
    const xcode = { command: 'xcode-select', args: ['-p'] };
    const stub = deps(
      {
        'tool command -v java': out('/usr/bin/java\n'),
        '/usr/libexec/java_home': {
          code: 1,
          stdout: '',
          stderr:
            'The operation couldn’t be completed. Unable to locate a Java Runtime.',
        },
      },
      { tools: xcode },
    );
    expect(await readToolVersion(stub.d, 'java')).toEqual({ state: 'missing' });
    expect(stub.keys()).toEqual([
      'tool command -v java',
      '/usr/libexec/java_home',
    ]);

    const jdk = deps(
      {
        'tool command -v java': out('/usr/bin/java\n'),
        '/usr/libexec/java_home': out(
          '/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home\n',
        ),
        'tool java -version': {
          code: 0,
          stdout: '',
          stderr: 'openjdk version "21.0.3" 2024-04-16 LTS\n',
        },
      },
      { tools: xcode },
    );
    expect(await readToolVersion(jdk.d, 'java')).toEqual(ok('21.0.3'));

    const brew = deps(
      {
        'tool command -v java': out('/opt/homebrew/opt/openjdk/bin/java\n'),
        'tool java -version': {
          code: 0,
          stdout: '',
          stderr: 'openjdk version "23" 2024-09-17\n',
        },
      },
      { tools: xcode },
    );
    expect(await readToolVersion(brew.d, 'java')).toEqual(ok('23'));
    expect(brew.keys()).not.toContain('/usr/libexec/java_home');
  });

  it('reads Go without its platform', async () => {
    const { d } = deps({
      'tool go version': out('go version go1.22.3 darwin/arm64\n'),
    });
    expect(await readToolVersion(d, 'go')).toEqual(ok('1.22.3'));
  });

  it('reads Docker without its build', async () => {
    const { d } = deps({
      'tool docker --version': out('Docker version 27.0.3, build 7d4bcd8\n'),
    });
    expect(await readToolVersion(d, 'docker')).toEqual(ok('27.0.3'));
  });

  it("reads the Azure CLI's JSON", async () => {
    const { d, calls } = deps({
      'tool az version --output json': out(
        'some profile line {not json}\n{\n  "azure-cli": "2.61.0",\n  "azure-cli-core": "2.61.0",\n  "azure-cli-telemetry": "1.1.0",\n  "extensions": {\n    "azure-devops": "1.0.1"\n  }\n}\n',
      ),
    });
    expect(await readToolVersion(d, 'az')).toEqual(ok('2.61.0'));
    // az starts Python: it gets the setup check's longer limit.
    expect(calls[0].timeoutMs).toBeGreaterThan(TOOL_TIMEOUT_MS);
  });

  it('reads git the way the setup check does, never the Mac stub', async () => {
    const found = deps({
      '/opt/bin/git --version': out('git version 2.45.1.windows.1\n'),
    });
    expect(await readToolVersion(found.d, 'git')).toEqual(
      ok('2.45.1.windows.1'),
    );
    const stub = deps(
      { 'xcode-select -p': { code: 2, stdout: '' } },
      { git: '/usr/bin/git', tools: { command: 'xcode-select', args: ['-p'] } },
    );
    expect(await readToolVersion(stub.d, 'git')).toEqual({ state: 'missing' });
    expect(stub.keys()).toEqual(['xcode-select -p']);
    expect(await readToolVersion(deps({}, { git: null }).d, 'git')).toEqual({
      state: 'missing',
    });
  });

  describe('Python', () => {
    it('prefers python3 on a Mac', async () => {
      const { d, keys } = deps({
        'tool python3 --version': out('Python 3.12.4\n'),
        'tool python --version': {
          code: 0,
          stdout: '',
          stderr: 'Python 2.7.18\n',
        },
      });
      expect(await readToolVersion(d, 'python')).toEqual(ok('3.12.4'));
      expect(keys()).toEqual(['tool python3 --version']);
    });

    it('falls back to python, and says Python 2 as it is', async () => {
      const { d, keys } = deps({
        'tool python --version': {
          code: 0,
          stdout: '',
          stderr: 'Python 2.7.18\n',
        },
      });
      expect(await readToolVersion(d, 'python')).toEqual(ok('2.7.18'));
      expect(keys()).toEqual([
        'tool python3 --version',
        'tool python --version',
      ]);
    });

    it("never runs a Mac's python3 stub without the command line tools", async () => {
      const xcode = { command: 'xcode-select', args: ['-p'] };
      const at = (path: string): Reply => out(`some profile line\n${path}\n`);
      const stub = deps(
        {
          'tool command -v python3': at('/usr/bin/python3'),
          'xcode-select -p': { code: 2, stdout: '' },
        },
        { tools: xcode },
      );
      expect(await readToolVersion(stub.d, 'python')).toEqual({
        state: 'missing',
      });
      // `python` is no stub on a Mac (and absent on current ones): it may run.
      expect(stub.keys()).toEqual([
        'tool command -v python3',
        'xcode-select -p',
        'tool python --version',
      ]);

      const tools = deps(
        {
          'tool command -v python3': at('/usr/bin/python3'),
          'xcode-select -p': out('/Library/Developer/CommandLineTools\n'),
          'tool python3 --version': out('Python 3.9.6\n'),
        },
        { tools: xcode },
      );
      expect(await readToolVersion(tools.d, 'python')).toEqual(ok('3.9.6'));

      // python.org's or Homebrew's python3 runs as usual, tools or not.
      const own = deps(
        {
          'tool command -v python3': at(
            '/Library/Frameworks/Python.framework/Versions/3.12/bin/python3',
          ),
          'tool python3 --version': out('Python 3.12.4\n'),
        },
        { tools: xcode },
      );
      expect(await readToolVersion(own.d, 'python')).toEqual(ok('3.12.4'));
      expect(own.keys()).toEqual([
        'tool command -v python3',
        'tool python3 --version',
      ]);

      // No python3 on PATH: nothing to run.
      const none = deps({}, { tools: xcode });
      expect(await readToolVersion(none.d, 'python')).toEqual({
        state: 'missing',
      });
      expect(none.keys()).not.toContain('tool python3 --version');

      const unsure = deps(
        {
          'tool command -v python3': at('/usr/bin/python3'),
          'xcode-select -p': { code: -1, stdout: '' },
        },
        { tools: xcode },
      );
      expect(await readToolVersion(unsure.d, 'python')).toEqual({
        state: 'unreadable',
      });
      expect(unsure.keys()).not.toContain('tool python3 --version');
    });

    it('asks the py launcher first on Windows', async () => {
      const { d, keys } = deps(
        { 'tool py -3 --version': out('Python 3.11.9\r\n') },
        { windows: true },
      );
      expect(await readToolVersion(d, 'python')).toEqual(ok('3.11.9'));
      expect(keys()).toEqual(['tool py -3 --version']);
    });

    it("never counts the Windows Store's stub as installed", async () => {
      // The App Execution Alias prints nothing on stdout and exits 9009.
      const stub = deps(
        {
          'tool python --version': {
            code: 9009,
            stdout: '',
            stderr:
              'Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Manage App Execution Aliases.\r\n',
          },
        },
        { windows: true },
      );
      expect(await readToolVersion(stub.d, 'python')).toEqual({
        state: 'missing',
      });
      expect(stub.keys()).toEqual([
        'tool py -3 --version',
        'tool python --version',
      ]);
      // A stub that prints nothing at all and says it worked is no Python either.
      const silent = deps(
        { 'tool python --version': out('') },
        { windows: true },
      );
      expect(await readToolVersion(silent.d, 'python')).toEqual({
        state: 'unreadable',
      });
    });
  });

  it('says missing when the shell cannot find the tool', async () => {
    const { d } = deps({
      'tool go version': {
        code: 1,
        stdout: '',
        stderr:
          "& : The term 'go' is not recognized as the name of a cmdlet, function, script file, or operable program.",
      },
    });
    expect(await readToolVersion(d, 'go')).toEqual({ state: 'missing' });
  });

  it('says unreadable for output it does not know, and when the run fails', async () => {
    expect(
      await readToolVersion(
        deps({ 'tool docker --version': out('podman version 4.9.3\n') }).d,
        'docker',
      ),
    ).toEqual({ state: 'unreadable' });
    expect(
      await readToolVersion(deps({ 'tool node --version': 'throw' }).d, 'node'),
    ).toEqual({ state: 'unreadable' });
  });

  it('gives each run five seconds, and a hang cut at the limit is unreadable', async () => {
    // The runner kills a run at its limit and resolves with code -1 and what it printed so far.
    const { d, calls } = deps({
      'tool node --version': { code: -1, stdout: 'v22.1' },
    });
    expect(await readToolVersion(d, 'node')).toEqual({ state: 'unreadable' });
    expect(calls).toEqual([
      { key: 'tool node --version', timeoutMs: TOOL_TIMEOUT_MS },
    ]);
    expect(TOOL_TIMEOUT_MS).toBe(5000);
  });

  it('answers at the limit when the run never ends; a fresh read asks again', async () => {
    vi.useFakeTimers();
    const { d, keys } = deps({ 'tool az version --output json': 'hang' });
    const read = readToolVersion(d, 'az');
    await vi.advanceTimersByTimeAsync(15_000 + TOOL_GRACE_MS - 1);
    let done = false;
    void read.then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await read).toEqual({ state: 'unreadable' });
    // A plain read leaves it alone for two minutes; a fresh one runs it again.
    expect(await readToolVersion(d, 'az')).toEqual({ state: 'unreadable' });
    expect(keys()).toHaveLength(1);
    const again = readToolVersion(d, 'az', { fresh: true });
    await vi.advanceTimersByTimeAsync(15_000 + TOOL_GRACE_MS);
    await again;
    expect(keys()).toHaveLength(2);
  });

  it('cuts a hung git the same way', async () => {
    vi.useFakeTimers();
    const { d } = deps({ '/opt/bin/git --version': 'hang' });
    const read = readToolVersion(d, 'git');
    await vi.advanceTimersByTimeAsync(TOOL_TIMEOUT_MS + TOOL_GRACE_MS);
    expect(await read).toEqual({ state: 'unreadable' });
  });

  it('keeps an unreadable answer two minutes for a plain read, never for a fresh one', async () => {
    const { d, keys, later } = deps({
      'tool docker --version': out('podman version 4.9.3\n'),
    });
    await readToolVersion(d, 'docker');
    later(119_000);
    expect(await readToolVersion(d, 'docker')).toEqual({ state: 'unreadable' });
    expect(keys()).toHaveLength(1);
    await readToolVersion(d, 'docker', { fresh: true });
    expect(keys()).toHaveLength(2);
    later(2 * 60_000 + 1);
    await readToolVersion(d, 'docker');
    expect(keys()).toHaveLength(3);
  });

  it('forgets a kept answer when told (the setup check found the tool changed)', async () => {
    const { d, keys } = deps({ 'tool node --version': out('v22.1.0\n') });
    await readToolVersion(d, 'node');
    forgetToolVersion(d, 'node');
    await readToolVersion(d, 'node');
    expect(keys()).toHaveLength(2);
  });

  it('runs nothing for a tool outside the table', async () => {
    const { d, calls } = deps({});
    for (const name of ['rust', 'node; rm -rf ~', '$(whoami)', 'NodeJS'])
      expect(await readToolVersion(d, name)).toEqual({ state: 'unreadable' });
    expect(calls).toEqual([]);
  });

  it('keeps a result for ten minutes per tool, and reads again when asked', async () => {
    const { d, keys, later } = deps({
      'tool node --version': out('v22.1.0\n'),
      'tool go version': out('go version go1.22.3 linux/amd64\n'),
    });
    await readToolVersion(d, 'node');
    await readToolVersion(d, 'go');
    later(9 * 60_000);
    await readToolVersion(d, 'node');
    expect(keys()).toEqual(['tool node --version', 'tool go version']);
    await readToolVersion(d, 'node', { fresh: true });
    expect(keys()).toHaveLength(3);
    later(9 * 60_000); // 9 minutes after the fresh read: still kept
    await readToolVersion(d, 'node');
    expect(keys()).toHaveLength(3);
    later(2 * 60_000);
    await readToolVersion(d, 'node');
    expect(keys()).toHaveLength(4);
    // A missing tool is kept too: a stub is not asked again every time.
    await readToolVersion(d, 'docker');
    await readToolVersion(d, 'docker');
    expect(keys().filter((k) => k.includes('docker'))).toHaveLength(1);
  });

  it('shares one run between reads that arrive together', async () => {
    const { d, keys } = deps({ 'tool node --version': out('v22.1.0\n') });
    const [a, b] = await Promise.all([
      readToolVersion(d, 'node'),
      readToolVersion(d, 'node'),
    ]);
    expect(a).toEqual(b);
    expect(keys()).toHaveLength(1);
  });
});
