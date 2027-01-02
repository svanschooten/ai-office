#!/usr/bin/env python3
"""
Undo each security fix of tickets 010-015 and 051-053, and what a hostile worker
(phase 28) is up against, one at a time, in a throwaway worktree of HEAD, and run the tests of that fix's area: one must
fail. Run by hand, with Docker (the sandbox tests need it):

    npm run test:security-fixes          # every fix
    npm run test:security-fixes -- 013   # those whose id starts with 013
    npm run check:security-fixes         # only that every undo still applies

Prints `caught`, `MISSED` (no test failed) or `NOMATCH` (the code changed, so
the undo below needs updating) per fix, and exits 1 unless all were caught.
`--check` runs no tests and needs no Docker: CI runs it on every change.
"""
import os, pathlib, subprocess, sys, tempfile

REPO = pathlib.Path(__file__).resolve().parents[2]
# The tests of each ticket's area: a failure elsewhere proves nothing
SUITES = {
 '010': ['packages/core/tests/fs-guard','packages/daemon/tests/tools/builtin','packages/daemon/tests/runtime/execution/protected-paths','packages/daemon/tests/agents/worker/context'],
 '011': ['packages/daemon/tests/tools/registry','packages/daemon/tests/agents/worker'],
 '012': ['packages/daemon/tests/tools/builtin/executionTools','packages/daemon/tests/runtime/execution'],
 '013': ['packages/daemon/tests/tools/web-guard','packages/daemon/tests/tools/builtin/webTools'],
 '014': ['packages/core/tests/config','packages/core/tests/logger','tests/security','packages/daemon/tests/api/http-server'],
 '015': ['tests/security','packages/daemon/tests/api/http-server','packages/daemon/tests/api/guards','packages/core/tests/config'],
 '051': ['packages/daemon/tests/api/auth.','packages/daemon/tests/api/stream','tests/security'],
 '052': ['packages/daemon/tests/api/authorization','packages/daemon/tests/api/contract'],
 '053': ['packages/daemon/tests/api/remote','packages/daemon/tests/api/auth.'],
 '27': ['packages/daemon/tests/runtime/backup/restore'],
 '28-office': ['hostile-worker'],
 '28-web': ['tests/markdown-text'],
}
M = []
def m(id, file, old, new, count=1):
    """`old` is one text, or a list of them that all become `new`."""
    M.append((id, file, [old] if isinstance(old, str) else old, new, count))
G='packages/core/src/fs-guard.ts'
R='packages/daemon/src/runtime/backup/restore.ts'
m('27 project goes on after a restore', 'packages/daemon/src/store/backup-restore.ts', "const AT_REST = [\n", "const AT_REST = [\n  'awaiting_plan_approval',\n")
m('27 a yes comes along', 'packages/daemon/src/store/repositories/office-state.ts', "own_network_allowed: false", "own_network_allowed: true")
m('27 a fact nobody decided about', 'packages/daemon/src/store/repositories/office-state.ts', "if (!Object.hasOwn(COMES_ALONG, nameOf(key))) {", "if (false) {")
m('27 folders not checked', 'packages/daemon/src/restore-command.ts', "        validateRootDirectory(folder, {", "        void ((..._: unknown[]) => {})(folder, {")
m('27 project in a refused folder goes on', R, ".filter(p => p.refused !== undefined)", ".filter(() => false)")
m('27 another address not named', R, "return was === address ? []", "return was !== undefined ? []")
m('27 private models not named', R, "before?.private_models?.includes(model) !== true", "false")
m('27 backup folder taken over', R, "if (was.backups.folder !== undefined) {", "if (false) {")
m('27 backup folder without a word', R, "        ...backupRisks(was, global, restricted),\n", "")
m('27 backup folder not checked', R, "() => checkBackupFolder(folder, home, projects)", "() => undefined")
m('27 another backup than was shown', R, "if (shown !== undefined && shown !== checksum) {", "if (false) {")
m('27 log folder taken over', R, "(!fresh ||", "(false ||")
m('27 other settings not named', R, "        ...restoredRisks(was, global),\n", "")
m('27 wider positions not named', 'packages/daemon/src/runtime/backup/reach.ts', "if (more.length === 0) otherPositions++;", "if (true) otherPositions++;")
m('27 no limit on the size', 'packages/daemon/src/runtime/backup/unpack.ts', "if (bytes <= most)", "if (true)")
m('010 prefix containment', 'packages/core/src/git-folders.ts', "  const rel = path.relative(folder, target);\n  return (", "  const rel = path.relative(folder, target);\n  return target.startsWith(folder) || (")
m('010 no symlink resolution', G, "  const real = realpathLenient(target);", "  const real = target;")
m('010 dangling symlink', G, "      if (isDangling) {", "      if (isDangling && false) {")
m('010 hard link', G, "if (stat.nlink > 1) {", "if (stat.nlink > 99) {")
m('010 null byte', G, "if (userPath.includes('\\0')) {", "if (false) {")
m('010 .env allowed', G, "  '.env',\n  '.env.*',\n", "")
m('010 .git allowed', G, "  '.git/',\n", "")
m('010 templates writable', G, "  '.ai-office/positions/',\n", "")
m('010 manifest writable', G, "  '.ai-office/project.json',\n", "")
m('010 notes writable', 'packages/daemon/src/tools/builtin/fileTools.ts', "      assertNotOfficeWritten(rootDirectory, fullPath);\n", "")
# Not mounted, it can be moved aside, and the notes in it written
m('010 office folder writable in the sandbox', 'packages/daemon/src/runtime/execution/protected-paths.ts', "(officeItself ||", "(false ||")
m('010 notes link followed', 'packages/daemon/src/agents/worker/messaging-tools.ts', '      const file = resolveInside(root, rel);\n      const entry = `\\n## ${new Date().toISOString()}\\n\\n${note.trim()}\\n`;\n      assertWriteAllowed(\n        root,\n        file,\n        Buffer.byteLength(entry) +\n          (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0),\n        undefined\n      );\n      writeFileGuarded(root, file, entry, { append: true });', '      const file = `${root}/${rel}`;\n      const entry = `\\n${note}\\n`;\n      fs.mkdirSync(`${root}/.ai-office/notes`, { recursive: true });\n      fs.appendFileSync(file, entry);')
# A folder above a protected path that is not a mount can be moved away with it
m('010 folders above protected paths not locked', 'packages/daemon/src/runtime/execution/protected-paths.ts', "        add(above, true, 'locked');\n", "")
# A link put where another sandbox is about to mount leads out of the project
m('012 sandboxes with other mounts side by side', 'packages/daemon/src/runtime/execution/sandbox-turns.ts', " || a.mounts !== b.mounts\n", "\n")
# A container that outlived a crash goes on writing beside the next runs
m('012 leftover containers kept', 'packages/daemon/src/runtime/execution/service.ts', "          await result.runner.removeLeftovers();\n", "")
# Else the sandbox doesn't start, and a task's checks count as not run
m('012 no limit on protected paths', 'packages/daemon/src/runtime/execution/protected-paths.ts', "if (found.length > MAX_MOUNTS || pathBytes > MAX_MOUNTED_PATH_BYTES) {", "if (false) {")
# Code can take the right to read a folder away, and open its files by name
m('010 unreadable folder skipped', 'packages/daemon/src/runtime/execution/protected-paths.ts', "if (error.code === 'ENOENT') return;", "return;")
m('010 git folder of another name writable', G, "if (isInGitFolder(realRoot, target)) {", "if (false) {")
m('010 git folder of another name writable in the sandbox', 'packages/daemon/src/runtime/execution/protected-paths.ts', "      protect(place, git, true, mode);\n", "")
m('010 hooks elsewhere writable in the sandbox', 'packages/daemon/src/runtime/execution/protected-paths.ts', "    for (const use of uses) protect(use, use.from, use.folder);\n", "")
m('010 linked secrets readable', 'packages/daemon/src/runtime/execution/protected-paths.ts', "      mountLate(relOf(real), 'hidden');\n", "")
m('010 removed links forgotten', 'packages/daemon/src/runtime/execution/protected-paths.ts', "of [...toHide, ...remembered]) {", "of toHide) {")
m('010 link named .git let through', 'packages/daemon/src/runtime/execution/protected-paths.ts', "      refuseLink(rel);\n", "")
m('010 position forbidden paths', G, "    ...(policy.forbiddenPaths ?? []),\n", "")
m('010 linked secrets open to file tools', G, "      if (pattern === undefined) continue;", "      continue;")
m('010 swapped folder followed', G, "O_PATH | NOFOLLOW | fs.constants.O_DIRECTORY", "O_PATH | fs.constants.O_DIRECTORY")
m('010 open file outside', G, "    if (!isInside(realRoot, actual)) {", "    if (false) {")
m('010 open file not judged by the policy', G, "      assertNotForbidden(rel, policy);\n      if (writes)", "      if (writes)")
m('010 file of another removed', G, "          if (made) removeOwn(file, fd);", "          removeOwn(file, fd);")
m('010 extensions', G, "if (!allowed.includes(path.extname(real).toLowerCase())) {", "if (false) {")
m('010 write size', G, "  if (bytes > maxFile) {", "  if (false) {")
m('010 read size', G, "    if (stat.size > maxFile) {", "    if (false) {")
m('010 total size', G, "    if (projected > policy.maxTotalBytes) {", "    if (false) {")
P='packages/core/src/position-tools.ts'
m('011 every tool', P, "  const requested = allowed ?? [];", "  const requested: readonly string[] = [...(allowed ?? []), 'execute_code', 'execute_command', 'web_browse'];")
m('011 unknown tool accepted', P, "  if (unknown.length > 0) throw new UnknownToolError(unknown);", "")
m('011 foreign role tool', P, "    if (foreign.length > 0) {", "    if (false) {")
m("011 message in another's name", 'packages/daemon/src/agents/worker/instance.ts', "      from: this.address,\n", "      from: (/^From: (\\w+)/.exec(fields.markdown)?.[1] ?? this.address) as Address,\n")
m('012 command allowlist', 'packages/daemon/src/tools/builtin/shellTools.ts', "if (!allowed.includes(cmd)) {", "if (false) {")
m('012 daemon env inherited', 'packages/daemon/src/runtime/execution/process.ts', "      env: options.env,", "      env: { ...process.env, ...options.env },")
C='packages/daemon/src/runtime/execution/container-runner.ts'
m('012 network on', C, "          : 'none',", "          : 'bridge',")
m('012 own network reached', C, "network === 'own_network'", "network !== 'none'")
m('012 writable root fs', C, "      '--read-only',\n", "")
m('012 capabilities kept', C, "      '--cap-drop',\n      'ALL',\n", "")
m('012 new privileges', C, "      '--security-opt',\n      'no-new-privileges',\n", "")
m('012 no memory limit', C, "      '--memory',\n      `${this.config.memory_mb}m`,\n      '--memory-swap',\n      `${this.config.memory_mb}m`,\n", "")
m('012 no pids limit', C, "      '--pids-limit',\n      String(this.config.pids),\n", "")
m('012 no cpu limit', C, "      '--cpus',\n      String(this.config.cpus),\n", "")
m('012 root user', C, "      return NOBODY;", "      return '0:0';")
m('012 protected paths', C, "for (const entry of protectedPaths) {", "for (const entry of [] as typeof protectedPaths) {")
m('012 bwrap namespaces', 'packages/daemon/src/runtime/execution/bwrap-runner.ts', "      '--unshare-user',\n      '--disable-userns',\n", "")
m('012 bwrap network on', 'packages/daemon/src/runtime/execution/bwrap-runner.ts', "      '--unshare-all',\n", "      '--unshare-all',\n      '--share-net',\n")
m('012 bwrap env', 'packages/daemon/src/runtime/execution/bwrap-runner.ts', "      '--clearenv',\n", "")
m('012 bwrap rights', 'packages/daemon/src/runtime/execution/bwrap-runner.ts', "      ...['--cap-drop', 'ALL'],\n", "")
m('012 bwrap no limits', 'packages/daemon/src/runtime/execution/bwrap-runner.ts', "              ...enter,\n", "")
m('012 bwrap runs on without the office', 'packages/daemon/src/runtime/execution/bwrap-runner.ts', "      ...(held ? WHEN_TOLD : []),\n", "")
m('012 bwrap left behind', 'packages/daemon/src/runtime/execution/bwrap-sandbox.ts', "    left.forEach(kill);\n", "")
W='packages/daemon/src/tools/web-guard.ts'
A='packages/core/src/addresses.ts'
m('013 private allowed', W, "  if (!policy.allow_private) {", "  if (false) {")
m('013 metadata range', A, "  ['169.254.0.0', 16], // link-local, cloud metadata\n", "")
m('013 embedded ipv4', A, "if (embedded !== undefined && isPrivateAddress(embedded)) return true;", "")
m('013 any scheme', W, "if (url.protocol !== 'http:' && url.protocol !== 'https:') {", "if (false) {")
m('013 redirects followed unchecked', W, "        redirect: 'manual',", "        redirect: 'follow',")
m('013 only first hop checked', W, "    const addresses = await checkUrl(url, policy, resolver);", "    const addresses = hop === 0 ? await checkUrl(url, policy, resolver) : await resolver(url.hostname);")
m('013 not pinned', W, "    const pinned = addresses[0]!;", "    const pinned = (await resolver(url.hostname))[0] ?? addresses[0]!;")
m('013 redirect cap', W, "      if (hop >= policy.max_redirects) {", "      if (hop >= 99) {")
m('013 body size', W, "      if (total > maxBytes) {", "      if (false) {")
m('014 key in responses', 'packages/core/src/config/secrets.ts', "  const { api_key: _key, ...rest } = backend;", "  const rest = backend;\n  const _key = 0;")
m('014 log redaction', 'packages/core/src/logger.ts', "if (key !== '' && isSensitiveKey(key)) return '[redacted]';", "")
m('014 backends file mode', 'packages/core/src/config/loader.ts', "writeFileAtomic(filePath, doc.toString(), 0o600);", "writeFileAtomic(filePath, doc.toString(), 0o644);")
S='packages/daemon/src/api/guards.ts'
m('015 any Host', S, "if (!parsed || !allowed.has(parsed.hostname) || !portOk) {", "if (false) {")
m('015 any Host port', S, "if (!parsed || !allowed.has(parsed.hostname) || !portOk) {", "if (!parsed || !allowed.has(parsed.hostname)) {")
m('015 any project root', S, "  if (!allowedRoots.some(r => isInside(real, r))) {", "  if (false) {")
m('015 office home as project', S, "  if (clash === 'inside') {", "  if (false) {")
m('015 project around the office', S, "  if (clash === 'around') {", "  if (false) {")
m('015 bind all by default', 'packages/core/src/config/schemas.ts', "default('127.0.0.1')\n      .describe(", "default('0.0.0.0')\n      .describe(")
m('015 client chooses the socket path', 'packages/daemon/src/api/server-settings.ts', "if (typeof is.socket === 'string' && is.socket !== was.socket) {", "if (false) {")
m('015 server default host', 'packages/daemon/src/api/http-server.ts', "this.host = options.host ?? '127.0.0.1';", "this.host = options.host ?? '0.0.0.0';")
R='packages/daemon/src/api/route.ts'
m('015 body limit', R, "express.json({ limit: '256kb' })", "express.json({ limit: '50mb' })")
T='packages/daemon/src/api/auth/tokens.ts'
m('051 token stored plain', T, "      hash: hashSecret(secret),", "      hash: secret,")
m('051 revoked works', T, "      token.revokedAt === undefined &&\n", "")
m('051 expiry ignored', T, "        Date.parse(token.expiresAt) > this.now())", "        true)")
m('051 credentials mode', 'packages/core/src/credentials.ts', "{ mode: 0o600, flag: 'wx' }", "{ mode: 0o644, flag: 'wx' }")
m('051 ticket reuse', 'packages/daemon/src/api/auth/grants.ts', "    this.grants.delete(hash);\n", "")
m('051 grant lasts forever', 'packages/daemon/src/api/auth/grants.ts', "return held === undefined || held.until <= this.now()", "return held === undefined")
SS='packages/daemon/src/api/auth/sessions.ts'
m('051 session stored plain', SS, "      hash: hashSecret(secret),", "      hash: secret,")
m('051 remembered for ever', SS, "      createdAt + MAX_REMEMBERED_SECONDS * 1000\n", "      Infinity\n")
m('051 session lasts forever', SS, "    return Date.parse(session.expiresAt) > this.now();", "    return true;")
A='packages/daemon/src/api/auth/authenticator.ts'
m('051 no CSRF header', A, "      if (request.headers[CSRF_HEADER] === undefined) {", "      if (false) {")
m('051 guessing unlimited', A, "      this.failures.record(address);\n", "")
m('051 cookie not HttpOnly', 'packages/daemon/src/api/routes/auth.ts', "HttpOnly; ", "")
m('051 cookie not SameSite', 'packages/daemon/src/api/routes/auth.ts', "; SameSite=Strict", "")
m('051 cookie not Secure', 'packages/daemon/src/api/routes/auth.ts', " Secure;", "")
m('051 socket mode', 'packages/daemon/src/api/unix-socket.ts', "process.umask(0o177)", "process.umask(0o000)")
m('051 ticket on any route', R, "ticket: spec.stream === true ? ticket : undefined,", "ticket,")
m('052 no scopes', R, "  if (principal.scopes.includes(access)) return;", "  return;")
m('052 project limit', R, "  if (projects === undefined || spec.access === 'public') return;", "  return;")
m('052 no audit', R, "      if (spec.method === 'get' || principal === undefined) return;", "      return;")
m('052 template without admin', 'packages/daemon/src/api/routes/projects.ts', "if (writes && !admin) {", "if (false) {")
RM='packages/daemon/src/api/remote.ts'
m('053 no TLS needed', RM, "  if (tls === undefined && trustedProxy.length === 0) {", "  if (false) {")
m('053 no client token needed', RM, "  if (!(await hasClientToken())) {", "  if (false) {")
m('053 bootstrap counts', T, "tokens.some(t => !t.bootstrap && this.isLive(t))", "tokens.some(t => this.isLive(t))")
m('053 bind unchecked', 'packages/daemon/src/composition.ts', "      await assertSafeBinding(server, () => auth.tokens.hasClientToken());", "")
SE='packages/daemon/src/api/security.ts'
m('053 proxy only', SE, "      trusts(address, 0)\n    ) {", "      true\n    ) {")
m('053 no security headers', SE, "(overTls ? secure : plain)(req, res, next)", "next()")
m('053 any origin', SE, "if (origin === undefined || !allowed.has(origin)) {", "if (origin === undefined) {")
m('053 no token throttle', SE, "  if (perMinute === 0) return", "  if (perMinute >= 0) return")
m('053 TLS key mode', 'packages/daemon/src/api/tls.ts', "made.private, { mode: 0o600 })", "made.private, { mode: 0o644 })")
m('053 pin ignored', 'packages/cli/src/api/transport.ts', "if (presented === fingerprint) {", "if (presented !== '') {")

# A whole office, built with the undo in it, and a real sandbox
B='packages/daemon/src/runtime/execution/bwrap-runner.ts'
m('28-office files of this computer in bubblewrap', B, "      '--tmpfs',\n      '/tmp',\n", "      '--ro-bind',\n      '/tmp',\n      '/tmp',\n")
m('28-office files of this computer in a container', C, "      '--tmpfs',\n      '/tmp:rw,nosuid,nodev,size=64m',\n", "      '--volume',\n      '/tmp:/tmp',\n")
m('28-office network in bubblewrap', B, "      '--unshare-all',\n", "      '--unshare-all',\n      '--share-net',\n")
m('28-office plan approved by handing it in', 'packages/daemon/src/agents/ceo/agent.ts', "'plan_submitted', 'ceo');", "'plan_submitted', 'ceo');\n          await this.office.lifecycle.project(project, 'approve_plan', 'user');")
m('28-office sender by what the text says', 'packages/daemon/src/agents/worker/instance.ts', "      from: this.address,\n", "      from: (/^From: (\\w+)/.exec(fields.markdown)?.[1] ?? this.address) as Address,\n")
m("28-office a colleague's task", 'packages/daemon/src/runtime/tasks/rules.ts', "  if (task.owner !== actor.workerId) {", "  if (false) {")
m('28-web text of workers not cleaned', 'clients/web/src/components/MarkdownText.vue', "DOMPurify.sanitize(marked.parse(props.source, { async: false, gfm: true }))", "marked.parse(props.source, { async: false, gfm: true })")

def suite(id):
    """The key in SUITES that an id starts with."""
    return next(key for key in SUITES if id.startswith(key + ' '))


def test(root, area):
    """Runs the tests of an area; the result says whether they passed."""
    args, cwd = ['--testTimeout=30000'], root
    if area == '28-office':
        # It runs as real processes, from what is built
        built = subprocess.run(['npx', 'tsc', '-b'], cwd=root, capture_output=True, text=True)
        # Code after `if (false)` may not type-check; it is built all the same
        if not (root / 'packages/cli/dist/index.js').is_file():
            raise RuntimeError(f'the build failed: {built.stdout}')
        args = ['--config', 'vitest.e2e.config.ts']
    elif area == '28-web':
        cwd = root / 'clients/web'
    return subprocess.run(
        ['npx', 'vitest', 'run', *SUITES[area], *args],
        cwd=cwd, capture_output=True, text=True, timeout=600,
        env={**os.environ, 'AI_OFFICE_REQUIRE_BWRAP': 'true', 'AI_OFFICE_REQUIRE_DOCKER': 'true',
             'AI_OFFICE_REQUIRE_BROWSER': 'true'} if area.startswith('28-') else None)


def link_modules(root):
    """The installed packages, with the office's own from this tree."""
    own = '@svanschooten'
    (root / 'node_modules' / own).mkdir(parents=True)
    for entry in (REPO / 'node_modules').iterdir():
        if entry.name != own:
            os.symlink(entry, root / 'node_modules' / entry.name)
    for entry in (REPO / 'node_modules' / own).iterdir():
        # A relative link, such as ../../packages/core
        os.symlink(os.readlink(entry), root / 'node_modules' / own / entry.name)
    web = 'clients/web/node_modules'
    if (REPO / web).is_dir():
        os.symlink(REPO / web, root / web)


def check():
    """Exits 1 if the code an undo replaces is gone; runs no tests."""
    bad = [id for id, file, old, *_ in M
           if not (REPO / file).is_file() or any(o not in (REPO / file).read_text() for o in old)]
    for id in bad:
        print(f'NOMATCH  {id}')
    print(f'{len(M) - len(bad)} of {len(M)} undos match the code')
    sys.exit(1 if bad else 0)


def run(root, only):
    """Returns the ids that were not caught."""
    bad = []
    for id, file, old, new, count in M:
        if only and not any(id.startswith(o) for o in only):
            continue
        path = root / file
        source = path.read_text()
        if any(o not in source for o in old):
            print(f'NOMATCH  {id}', flush=True)
            bad.append(id)
            continue
        undone = source
        for o in old:
            undone = undone.replace(o, new, count)
        path.write_text(undone)
        try:
            r = test(root, suite(id))
            lines = r.stdout.splitlines() + r.stderr.splitlines()
            failed = [l.strip() for l in lines if l.strip().startswith('FAIL ')]
            names = sorted({l.split(' [')[0][5:].strip() for l in failed})
            if r.returncode == 0:
                bad.append(id)
            print(f"{'caught ' if r.returncode else 'MISSED '}  {id}  "
                  f"{' || '.join(names)[:260]}", flush=True)
        finally:
            path.write_text(source)
    return bad


def main():
    only = sys.argv[1:]
    if only == ['--check']:
        check()
    with tempfile.TemporaryDirectory(prefix='ai-office-undo-fixes-') as tmp:
        root = pathlib.Path(tmp) / 'tree'
        subprocess.run(['git', 'worktree', 'add', '--detach', '-q', str(root), 'HEAD'],
                       cwd=REPO, check=True)
        try:
            link_modules(root)
            bad = run(root, only)
        finally:
            subprocess.run(['git', 'worktree', 'remove', '--force', str(root)], cwd=REPO)
    print('all caught' if not bad else f'not caught: {", ".join(bad)}')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
