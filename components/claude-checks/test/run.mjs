// Offline tests for the claude-checks scripts. Usage: node components/claude-checks/test/run.mjs
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const COMP = dirname(HERE), TOOL = join(COMP, 'tool');
const TMP = mkdtempSync(join(tmpdir(), 'checks-test-'));
process.env.PROJECT_MAP_DIR = join(TMP, 'maps');
process.env.AGENTS_HOOK_ERRORS = join(TMP, 'hook-errors.log');
process.env.AGENTS_HOOK_HEALTH_SEEN = join(TMP, 'hook-health.seen');
process.env.CLAUDE_CHECKS_STATE = join(TMP, 'once'); // before any import: once.mjs fixes its folder on load
delete process.env.CLAUDE_CHECKS;
const imp = (f) => import(pathToFileURL(join(TOOL, f)).href);
const pe = await imp('post-edit.mjs'), dc = await imp('done-check.mjs'), ss = await imp('session-stats.mjs');
const sc = await imp('safe-commit.mjs'), pm = await imp('project-map.mjs');

let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) pass++; else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + String(detail).slice(0, 400) : '')); } };
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const hook = (script, input, env = {}, args = []) => spawnSync(process.execPath, [join(TOOL, script), ...args], { input: typeof input === 'string' ? input : JSON.stringify(input), env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30000 });
const file = (name, text) => { const p = join(TMP, 'src', name); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return p; };

// ---- post-edit
{
  const bs = String.fromCharCode(8);
  ok(pe.checkFile(file('a.mjs', `const re = /${bs}word/;\n`)).some(p => p.includes('0x08')), 'post-edit: backspace character found');
  eq(pe.checkFile(file('b.mjs', 'export const x = 1;\n')), [], 'post-edit: valid module passes');
  ok(pe.checkFile(file('c.mjs', 'export const = ;\n')).some(p => p.startsWith('node --check')), 'post-edit: syntax error reported');
  ok(pe.checkFile(file('d.json', '{"a": 1,}')).some(p => p.startsWith('JSON')), 'post-edit: bad JSON reported');
  eq(pe.checkFile(file('tsconfig.json', '{ // comment\n "a": 1 }')), [], 'post-edit: tsconfig comments allowed');
  ok(pe.checkFile(file('e.txt', 'a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> x\n')).some(p => p.includes('conflict')), 'post-edit: conflict markers reported');
  eq(pe.checkFile(file('f.txt', 'tab\tand\r\nansi \x1b[0m ok\n')), [], 'post-edit: tab, CR and ESC allowed');
  const bad = join(TMP, 'src', 'c.mjs');
  let r = hook('post-edit.mjs', { tool_name: 'Edit', tool_input: { file_path: bad }, cwd: TMP });
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* */ }
  ok(j?.decision === 'block' && j.reason.includes(bad), 'post-edit hook: block with reason', r.stdout + r.stderr);
  eq(hook('post-edit.mjs', { tool_input: { file_path: join(TMP, 'src', 'b.mjs') }, cwd: TMP }).stdout, '', 'post-edit hook: silent on a good file');
  eq(hook('post-edit.mjs', { tool_input: { file_path: bad }, cwd: TMP }, { CLAUDE_CHECKS: '0' }).stdout, '', 'post-edit hook: CLAUDE_CHECKS=0');
  r = hook('post-edit.mjs', 'not json');
  ok(r.status === 0 && r.stdout === '', 'post-edit hook: bad stdin fails open');
}

// ---- done-check
{
  const user = (t) => ({ type: 'user', message: { content: t } });
  const tool = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  const code = process.platform === 'win32' ? 'D:/proj/src/a.ts' : '/srv/proj/src/a.ts';
  eq(dc.unverifiedEdits([user('fix it'), tool('Edit', { file_path: code })]), [code], 'done-check: edit without a check');
  eq(dc.unverifiedEdits([user('fix it'), tool('Edit', { file_path: code }), tool('Bash', { command: 'npm test' })]), [], 'done-check: edit then test');
  eq(dc.unverifiedEdits([user('fix it'), tool('Bash', { command: 'npm test' }), tool('Write', { file_path: code })]), [code], 'done-check: test then edit');
  eq(dc.unverifiedEdits([user('docs'), tool('Edit', { file_path: code.replace('a.ts', 'README.md') })]), [], 'done-check: prose edits ignored');
  eq(dc.unverifiedEdits([user('x'), tool('Write', { file_path: code.replace('a.ts', '.claude/launch.json') })]), [], 'done-check: preview config ignored');
  eq(dc.unverifiedEdits([user('x'), tool('Write', { file_path: join(tmpdir(), 'scratch.mjs') })]), [], 'done-check: temp files ignored');
  eq(dc.unverifiedEdits([user('a'), tool('Edit', { file_path: code }), user('now explain'), tool('Read', { file_path: code })]), [], 'done-check: only the current turn counts');
  eq(dc.unverifiedEdits([user('a'), tool('Edit', { file_path: code }), user('<task-notification>x</task-notification>')]), [code], 'done-check: harness messages do not start a turn');
  eq(dc.unverifiedEdits([user('a'), tool('Edit', { file_path: code }), tool('PowerShell', { command: 'dotnet build' })]), [], 'done-check: PowerShell build counts');
  eq(dc.unverifiedEdits([user('a'), tool('Write', { file_path: code.replace('a.ts', 'agg.py') }), tool('Bash', { command: 'python src/agg.py --n 3' })]), [], 'done-check: running the edited script counts');
  ok(!dc.VERIFY.test('git checkout main') && dc.VERIFY.test('node components/jev/test/run.mjs'), 'done-check: verify pattern');
  const say = (t) => ({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
  eq([dc.namedUnverified([user('a'), tool('Edit', { file_path: code }), say('Changed a.ts. Not checked: compile, in-game behaviour.')]),
    dc.namedUnverified([user('a'), tool('Edit', { file_path: code }), say('Готово. Не проверено: компиляция.')]),
    dc.namedUnverified([user('a'), tool('Edit', { file_path: code }), say('Done, the fix is in.')]),
    dc.namedUnverified([user('a'), say('Not checked: x'), user('b'), tool('Edit', { file_path: code })])],
  [true, true, false, false], 'done-check: a last reply that names what is unverified (English, Russian), only in this turn');
  const trn = join(TMP, 'tn.jsonl');
  writeFileSync(trn, [user('fix'), tool('Edit', { file_path: code }), say('Edited a.ts. Not checked: the build.')].map(x => JSON.stringify(x)).join('\n') + '\n');
  eq(hook('done-check.mjs', { transcript_path: trn, cwd: TMP, stop_hook_active: false }).stdout, '', 'done-check hook: silent when the reply names what is unverified');
  const tr = join(TMP, 't.jsonl');
  writeFileSync(tr, [user('fix'), tool('Edit', { file_path: code })].map(x => JSON.stringify(x)).join('\n') + '\n');
  let r = hook('done-check.mjs', { transcript_path: tr, cwd: TMP, stop_hook_active: false });
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* */ }
  ok(j?.decision === 'block' && j.reason.includes(code), 'done-check hook: block with files', r.stdout + r.stderr);
  eq(hook('done-check.mjs', { transcript_path: tr, cwd: TMP, stop_hook_active: true }).stdout, '', 'done-check hook: once per stop');
  mkdirSync(join(TMP, 'off', '.claude'), { recursive: true }); writeFileSync(join(TMP, 'off', '.claude', 'checks-off'), '');
  eq(hook('done-check.mjs', { transcript_path: tr, cwd: join(TMP, 'off') }).stdout, '', 'done-check hook: project opt-out');
  eq(hook('done-check.mjs', { transcript_path: join(TMP, 'missing.jsonl'), cwd: TMP }).stdout, '', 'done-check hook: missing transcript fails open');
}

// ---- session-stats
{
  const s = ss.sessionStats([
    { type: 'user', timestamp: '2026-10-29T10:00:00Z', message: { content: 'do the thing' } },
    { type: 'assistant', message: { id: 'm1', model: 'opus', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 }, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'assistant', message: { id: 'm1', model: 'opus', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'x' }] } },
    { type: 'assistant', message: { id: 'm2', usage: { output_tokens: 7 }, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { content: '<task-notification>x</task-notification>' } },
    { type: 'user', message: { content: 'This session is being continued from a previous conversation ...' } },
    { type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
    { type: 'attachment', attachment: { type: 'hook_success', hookEvent: 'PreToolUse', toolUseID: 't1', stdout: '{"hookSpecificOutput":{"permissionDecision":"ask"}}' }, uuid: 'u1' },
    { type: 'attachment', attachment: { type: 'hook_additional_context', hookEvent: 'PreToolUse', toolUseID: 't1', content: ['Jev gate: high-impact command'] }, uuid: 'u2' },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'grep output quoting "permissionDecision":"ask"' }] } },
    { type: 'user', timestamp: '2026-10-29T12:00:00Z', message: { content: 'next' } },
    { type: 'user', message: { content: [{ type: 'text', text: 'see screenshot' }, { type: 'image', source: {} }] } },
    { type: 'attachment', attachment: { type: 'queued_command', prompt: 'typed while busy', origin: { kind: 'human' } } },
    { type: 'attachment', attachment: { type: 'queued_command', prompt: 'from an agent', origin: { kind: 'peer' } } },
  ]);
  eq([s.prompts, s.compactions, s.interrupts, s.toolCalls, s.toolErrors, s.repeatedCommands, s.gateAsks], [4, 1, 1, 3, 1, 1, 1], 'session-stats: counts (prompts with images and typed while busy included)');
  eq([s.tokens.output, s.tokens.cacheRead], [12, 100], 'session-stats: usage counted once per message id');
  eq(s.activeMs, 15 * 60e3, 'session-stats: idle gaps capped at 15 min');
  const r = spawnSync(process.execPath, [join(TOOL, 'session-stats.mjs'), '--days', '1', '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: join(TMP, 'noclaude') }, timeout: 20000 });
  ok(r.status !== 0 || r.stdout.includes('"total"'), 'session-stats CLI: runs (missing projects dir is an error, not a crash loop)', r.stderr);
}

// ---- safe-commit
{
  ok(sc.ATTRIBUTION.test('Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>') && sc.ATTRIBUTION.test('Generated with Claude Code') && !sc.ATTRIBUTION.test('Fix\n\nCo-Authored-By: Jane Doe <jane@example.com>'), 'safe-commit: attribution detection');
  const home = homedir();
  const diff = ['+++ b/a.txt', '+path ' + home.replace(/\\/g, '/') + '/x', '-old ' + home + '/y', '+key sk-or-' + 'v1-abcdefghijklmnopqrstuvwxyz0123', '+++ b/b.txt', '+fine line'].join('\n');
  const hits = sc.scanDiff(diff, sc.privatePatterns());
  ok(hits.some(h => h.startsWith('a.txt: secret')) && hits.some(h => h.includes('private pattern')) && !hits.some(h => h.startsWith('b.txt')), 'safe-commit: added secrets and home paths flagged', JSON.stringify(hits));
  ok(sc.scanDiff('+++ b/a.txt\n-removed ' + home, sc.privatePatterns()).length === 0, 'safe-commit: removed lines may contain them');
  const r = spawnSync(process.execPath, [join(TOOL, 'safe-commit.mjs'), '-F', 'x'], { encoding: 'utf8', input: '', timeout: 20000 });
  eq(r.status, 3, 'safe-commit: refuses without a terminal');
  eq(['y', 'y\\', 'Y', '\r', ' ', 'д', 'n', 'N', 'т', '\x1b', '\x03', '\x04'].map(sc.isYes), [true, true, true, true, true, true, false, false, false, false, false, false], 'safe-commit: any key confirms except n, Esc, Ctrl-C, Ctrl-D');
}

// ---- project-map
{
  const repo = join(TMP, 'proj');
  mkdirSync(join(repo, 'src', 'core'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', build: 'vite build' } }));
  writeFileSync(join(repo, 'CLAUDE.md'), '# rules\n'); writeFileSync(join(repo, 'src', 'core', 'a.ts'), ''); writeFileSync(join(repo, 'src', 'b.ts'), '');
  const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  g('init', '-q'); g('add', '.');
  let m = pm.ensureMap(repo);
  const text = readFileSync(m.path, 'utf8');
  ok(!m.fresh && text.includes('`test`=vitest run') && text.includes('- CLAUDE.md') && text.includes('src/ — 2 files') && text.includes('core/ — 1'), 'project-map: content', text);
  ok(pm.ensureMap(repo).fresh, 'project-map: cached while files unchanged');
  writeFileSync(join(repo, 'src', 'c.ts'), ''); g('add', '.');
  ok(!pm.ensureMap(repo).fresh, 'project-map: rebuilt when tracked files change');
  eq(pm.ensureMap(TMP), null, 'project-map: null outside git');
  const r = hook('project-map.mjs', { cwd: repo, source: 'startup' }, {}, ['--hook']);
  ok(r.status === 0 && r.stdout.includes('Project map') && r.stdout.includes(m.path.replace(/\\/g, '/')), 'project-map hook: names the map', r.stdout + r.stderr);
  eq(hook('project-map.mjs', { cwd: TMP }, {}, ['--hook']).stdout, '', 'project-map hook: silent outside git');
  eq(hook('project-map.mjs', 'bad', {}, ['--hook']).status, 0, 'project-map hook: bad stdin fails open');
}

// ---- shell-guard
{
  const sg = await imp('shell-guard.mjs');
  for (const c of ['sleep 240; cat log', 'make & sleep 90; tail out', 'until grep -q done log; do sleep 5; done', 'for i in $(seq 1 30); do [ -f x ] && break; sleep 2; done',
    '$d=(Get-Date).AddSeconds(300); while ((Get-Date) -lt $d) { Start-Sleep 5 }', 'do { Start-Sleep -Seconds 5 } until (Test-Path x)', "timeout 150 bash -c 'until [ -f x ]; do read -t 5 < <(:); done'", 'Start-Sleep -Seconds 60'])
    ok(sg.isPollWait(c), 'shell-guard: flags ' + c);
  for (const c of ['npm test', 'sleep 2; ls', 'Start-Sleep 10', 'for k in a b c; do tmux send-keys $k; sleep 1; done', "python - <<'EOF'\nwhile True:\n    time.sleep(5)\nEOF\necho ok", 'grep -n "sleep 300" notes.md'])
    ok(!sg.isPollWait(c), 'shell-guard: passes ' + c);
  const env = { CLAUDE_CHECKS_STATE: join(TMP, 'once-sg') };
  const cmd = 'until [ -f done ]; do sleep 5; done ' + Date.now();
  const r1 = hook('shell-guard.mjs', { tool_name: 'Bash', cwd: TMP, tool_input: { command: cmd } }, env);
  ok(JSON.parse(r1.stdout || '{}').hookSpecificOutput?.permissionDecision === 'deny', 'shell-guard hook: denies first time', r1.stdout + r1.stderr);
  eq(hook('shell-guard.mjs', { tool_name: 'Bash', cwd: TMP, tool_input: { command: cmd } }, env).stdout, '', 'shell-guard hook: same command passes on re-issue');
  eq(hook('shell-guard.mjs', { tool_name: 'Bash', cwd: TMP, tool_input: { command: cmd + ' x', run_in_background: true } }, env).stdout, '', 'shell-guard hook: background passes');
  eq(hook('shell-guard.mjs', 'bad', env).status, 0, 'shell-guard hook: bad stdin fails open');
  const tr = join(TMP, 'sg-transcript.jsonl');
  writeFileSync(tr, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_mon1', name: 'Monitor', input: { command: cmd } }] } }) + '\n');
  eq(sg.startedBy({ transcript_path: tr, tool_use_id: 'toolu_mon1' }), 'Monitor', 'shell-guard: finds the tool that started a command');
  eq(sg.startedBy({ transcript_path: tr, tool_use_id: 'toolu_other' }, 1), null, 'shell-guard: unknown id starts nothing');
  eq(hook('shell-guard.mjs', { tool_name: 'Bash', cwd: TMP, transcript_path: tr, tool_use_id: 'toolu_mon1', tool_input: { command: cmd + ' m' } }, env).stdout, '', 'shell-guard hook: a Monitor poll loop passes');
}

// ---- fanout-nudge
{
  const fn = await imp('fanout-nudge.mjs');
  const user = (t) => ({ type: 'user', uuid: 'u-' + t, message: { content: t } });
  const call = (i, name = 'Bash') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't' + i, name, input: {} }] } });
  const calls = (n, from = 0) => Array.from({ length: n }, (_, i) => call(from + i));
  eq(fn.turnState([user('old'), ...calls(50), user('new'), ...calls(3, 100)]), { calls: 3, delegated: false, promptId: 'u-new' }, 'fanout: counts the current turn only');
  eq(fn.turnState([user('p'), ...calls(5), call(9, 'Agent')]).delegated, true, 'fanout: an Agent call counts as delegated');
  const tr = join(TMP, 'fan.jsonl');
  writeFileSync(tr, [user('go'), ...calls(fn.NUDGE_AT)].map(e => JSON.stringify(e)).join('\n') + '\n');
  const env = { CLAUDE_CHECKS_STATE: join(TMP, 'once-fan') };
  const inp = { transcript_path: tr, session_id: 's' + Date.now(), cwd: TMP, tool_name: 'Bash' };
  const r1 = hook('post-tool.mjs', inp, env);
  ok(JSON.parse(r1.stdout || '{}').hookSpecificOutput?.additionalContext === fn.NOTE, 'fanout hook: nudges at the threshold', r1.stdout + r1.stderr);
  eq(hook('post-tool.mjs', inp, env).stdout, '', 'fanout hook: once per turn');
  eq(hook('post-tool.mjs', { ...inp, session_id: 'x' + Date.now(), agent_id: 'a1' }, env).stdout, '', 'fanout hook: silent inside a subagent');
}

// ---- agent-size (note inside post-tool, SendMessage check as its own hook)
{
  const env = { CLAUDE_CHECKS_STATE: join(TMP, 'once-as'), CLAUDE_CHECKS_AGENT_STATE: join(TMP, 'agent-size') };
  Object.assign(process.env, env); // before the import: the module reads its state folder once
  const as = await imp('agent-size.mjs');
  const sid = 'sess' + Date.now(), id = 'a0123456789abcdef', main = join(TMP, 'proj', sid + '.jsonl');
  const sub = join(TMP, 'proj', sid, 'subagents', `agent-${id}.jsonl`);
  mkdirSync(dirname(sub), { recursive: true });
  const asst = (ctx) => JSON.stringify({ type: 'assistant', message: { id: 'm' + ctx, usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: ctx - 1002 }, content: [] } });
  const setCtx = (ctx) => writeFileSync(sub, [asst(5000), JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(100) }] } }), asst(ctx)].join('\n') + '\n');
  writeFileSync(main, [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { name: 'kit-modeler', prompt: 'p' } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: `Async agent launched successfully. agentId: ${id} (internal ID)` }] }] } }),
  ].join('\n') + '\n');
  setCtx(120000);
  eq(as.agentTranscript(main, sid, id), sub, 'agent-size: subagent transcript beside the session transcript');
  eq(as.agentTranscript(sub, sid, id), sub, 'agent-size: transcript_path that is already the subagent file');
  eq(as.agentTranscript(main, sid, 'a00000000000000ff'), null, 'agent-size: missing subagent transcript');
  const wid = 'a0123456789abcdee', wsub = join(TMP, 'proj', sid, 'subagents', 'workflows', 'wf_1', `agent-${wid}.jsonl`);
  mkdirSync(dirname(wsub), { recursive: true });
  writeFileSync(wsub, asst(170000) + '\n');
  eq(as.agentTranscript(main, sid, wid), wsub, 'agent-size: transcript of a Workflow agent');
  const wn = as.agentSizeNote({ session_id: sid, transcript_path: main, agent_id: wid });
  ok(wn?.includes('170k') && wn.includes('return your result') && !wn.includes('coordinator'), 'agent-size note: a Workflow agent returns its result', wn);
  {
    const fid = 'a0123456789abcdff', fsub = join(TMP, 'proj', sid, 'subagents', `agent-${fid}.jsonl`);
    const fork = (ctx) => writeFileSync(fsub, [JSON.stringify({ type: 'fork-context-ref' }), asst(140000), asst(ctx)].join('\n') + '\n');
    const ask = () => as.agentSizeNote({ session_id: sid, transcript_path: main, agent_id: fid });
    const send = () => as.sendDecision({ tool_name: 'SendMessage', session_id: sid, transcript_path: main, cwd: TMP, tool_input: { to: fid } });
    fork(220000);
    eq(ask(), null, 'agent-size: a fork is not charged for the context it inherited');
    eq(send(), {}, 'agent-size: message to a fork below its own limit goes through');
    fork(265000);
    ok(ask()?.includes('265k') && ask() === null, 'agent-size: a fork is told once it added a full budget');
    ok(send().deny?.includes('260k'), 'agent-size: message to a fork past its limit is pushed back');
  }
  {
    const tid = 'aq-build-7276edfc2c290b89', tsub = join(TMP, 'proj', sid, 'subagents', `agent-${tid}.jsonl`);
    writeFileSync(tsub, asst(160000) + '\n');
    writeFileSync(tsub.replace('.jsonl', '.meta.json'), JSON.stringify({ name: 'q-build', taskKind: 'in_process_teammate' }));
    const tn = as.agentSizeNote({ session_id: sid, transcript_path: main, agent_id: tid });
    ok(tn?.includes("teammate's context is 160k") && tn.includes('SendMessage'), 'agent-size note: a teammate hands off to the lead', tn);
    ok(as.ID.test('a0123456789abcdef') && as.ID.test(tid) && !as.ID.test('a../../x-0123456789abcdef') && !as.ID.test('q-build'), 'agent-size: both id forms, no paths or bare names');
    const tmain = join(TMP, 'proj', 'team.jsonl');
    writeFileSync(tmain, [
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_9', name: 'Agent', input: { name: 'q-build', prompt: 'p' } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: [{ type: 'text', text: `Spawned successfully.\nagent_id: ${tid}\nname: q-build` }] }] } }),
    ].join('\n') + '\n');
    eq(as.resolveAgent('q-build', tmain), tid, 'agent-size: teammate name resolves to its id');
  }
  {
    const ai = await imp('agent-idle.mjs');
    const iid = 'a0123456789abcd01', isub = join(TMP, 'proj', sid, 'subagents', `agent-${iid}.jsonl`);
    const at = (ms) => writeFileSync(isub, JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), message: { id: 'm1', content: [] } }) + '\n');
    const now = Date.now(), call = (extra = {}) => ai.agentIdleNote({ session_id: sid, transcript_path: main, agent_id: iid, tool_name: 'Bash', tool_input: { command: 'x' }, ...extra }, now);
    at(now - 60e3);
    eq(call(), null, 'agent-idle: a short call draws no note');
    at(now - 9 * 60e3);
    ok(call()?.includes('ran 9 minutes'), 'agent-idle: a call past 5 minutes is noted');
    {
      const big = (ms, ctx) => writeFileSync(isub, JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), message: { id: 'm2', usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: ctx - 1002 }, content: [] } }) + '\n');
      const send = () => as.sendDecision({ tool_name: 'SendMessage', session_id: sid, transcript_path: main, cwd: TMP, tool_input: { to: iid } }, now);
      big(now - 9 * 60e3, 120000);
      ok(send().deny?.includes('idle 9 minutes'), 'agent-size: message to an idle large agent is pushed back');
      eq(send(), {}, 'agent-size: re-issued message to the idle agent goes through');
      big(now - 2 * 60e3, 120000);
      eq(send(), {}, 'agent-size: message to a recently active agent goes through');
      big(now - 30 * 60e3, 60000);
      eq(send(), {}, 'agent-size: message to an idle small agent goes through');
      at(now - 9 * 60e3);
    }
    eq(call(), null, 'agent-idle: the long-call note comes once per agent');
    ok(call({ tool_input: { command: 'x', run_in_background: true } })?.includes('do not wait for it'), 'agent-idle: a background job is noted');
    eq(call({ tool_input: { command: 'x', run_in_background: true } }), null, 'agent-idle: the background note comes once per agent');
    eq(ai.agentIdleNote({ session_id: sid, transcript_path: main, tool_name: 'Bash', tool_input: { run_in_background: true } }, now), null, 'agent-idle: the lead is not noted');
  }
  eq(as.lastContext(sub), 120000, 'agent-size: context of the newest call');
  const inp = { tool_name: 'Bash', session_id: sid, cwd: TMP, transcript_path: main, agent_id: id, tool_response: { stdout: 'ok' } };
  eq(hook('post-tool.mjs', inp, env).stdout, '', 'agent-size note: silent below the limit');
  setCtx(160000);
  const n1 = JSON.parse(hook('post-tool.mjs', inp, env).stdout || '{}').hookSpecificOutput?.additionalContext || '';
  ok(n1.includes("this subagent's context is 160k") && n1.includes('handoff'), 'agent-size note: told past the limit', n1);
  eq(hook('post-tool.mjs', inp, env).stdout, '', 'agent-size note: once per 50k band');
  setCtx(205000);
  ok((JSON.parse(hook('post-tool.mjs', inp, env).stdout || '{}').hookSpecificOutput?.additionalContext || '').includes('205k'), 'agent-size note: told again in the next band');
  ok(JSON.parse(readFileSync(join(TMP, 'agent-size', id + '.json'), 'utf8')).ctx === 205000, 'agent-size: state file records the measured context');
  eq(hook('post-tool.mjs', { ...inp, agent_id: undefined }, env).stdout.includes('subagent'), false, 'agent-size note: main thread silent');
  eq(as.resolveAgent('kit-modeler', main), id, 'agent-size: SendMessage name resolved to its agent id');
  eq(as.resolveAgent('nobody', main), null, 'agent-size: unknown name');
  const send = { tool_name: 'SendMessage', session_id: sid, cwd: TMP, transcript_path: main, tool_input: { to: 'kit-modeler', message: 'more work' } };
  const d1 = hook('agent-size.mjs', send, env);
  let j = null; try { j = JSON.parse(d1.stdout); } catch { /* */ }
  ok(j?.hookSpecificOutput?.permissionDecision === 'deny' && /205k tokens.*fresh agent/.test(j.hookSpecificOutput.permissionDecisionReason), 'agent-size SendMessage: large agent denied once', d1.stdout + d1.stderr);
  eq(hook('agent-size.mjs', send, env).stdout, '', 'agent-size SendMessage: re-issued goes through');
  setCtx(90000);
  eq(as.sendDecision({ ...send, session_id: sid + 'b' }), {}, 'agent-size SendMessage: small agent allowed');
  eq(as.sendDecision({ ...send, tool_input: { to: 'main', message: 'x' } }), {}, 'agent-size SendMessage: to main allowed');
  eq(hook('agent-size.mjs', 'bad', env).stdout, '', 'agent-size hook: bad stdin fails open');
  for (const k of Object.keys(env)) delete process.env[k];
}

// ---- agent-turns (note inside post-tool near a role agent's maxTurns)
{
  const at = await imp('agent-turns.mjs');
  const home = join(TMP, 'claude-home-at');
  mkdirSync(join(home, 'agents'), { recursive: true });
  writeFileSync(join(home, 'agents', 'runner.md'), '---\nname: runner\nmodel: sonnet\nmaxTurns: 10\n---\nbody\n');
  writeFileSync(join(home, 'agents', 'nocap.md'), '---\nname: nocap\nmodel: sonnet\n---\nbody\n');
  const env = { CLAUDE_CHECKS_STATE: join(TMP, 'once-at'), CLAUDE_CONFIG_DIR: home, CLAUDE_CHECKS_AGENT_STATE: join(TMP, 'agent-size-at') };
  Object.assign(process.env, env);
  eq(at.maxTurns('runner', TMP), 10, 'agent-turns: maxTurns from the definition');
  eq(at.maxTurns('nocap', TMP), null, 'agent-turns: definition without maxTurns');
  eq(at.maxTurns('general-purpose', TMP), null, 'agent-turns: built-in type has no cap');
  const sid = 'sessat' + Date.now(), id = 'a0123456789abcd01', main = join(TMP, 'proj', sid + '.jsonl');
  const sub = join(TMP, 'proj', sid, 'subagents', `agent-${id}.jsonl`);
  mkdirSync(dirname(sub), { recursive: true });
  writeFileSync(main, '');
  const prompt = (u, text) => JSON.stringify({ type: 'user', uuid: u, message: { role: 'user', content: text } });
  const result = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } });
  // Two lines per turn (text block and tool_use block share one message id), as in real transcripts.
  const turns = (n, p = 'm') => Array.from({ length: n }, (_, i) => [
    JSON.stringify({ type: 'assistant', message: { id: `msg_${p}${i}`, content: [{ type: 'text', text: 't' }] } }),
    JSON.stringify({ type: 'assistant', message: { id: `msg_${p}${i}`, content: [{ type: 'tool_use', name: 'Bash' }] } }), result]).flat();
  writeFileSync(sub, [prompt('u1', 'brief'), ...turns(3)].join('\n') + '\n');
  eq(at.turnsSincePrompt(sub), { turns: 3, prompt: 'u1' }, 'agent-turns: turns counted by message id since the brief');
  const inp = { tool_name: 'Bash', session_id: sid, cwd: TMP, transcript_path: main, agent_id: id, agent_type: 'runner', tool_response: { stdout: 'ok' } };
  eq(hook('post-tool.mjs', inp, env).stdout, '', 'agent-turns note: silent with turns to spare');
  writeFileSync(sub, [prompt('u1', 'brief'), ...turns(4)].join('\n') + '\n');
  const n1 = JSON.parse(hook('post-tool.mjs', inp, env).stdout || '{}').hookSpecificOutput?.additionalContext || '';
  ok(n1.includes('used 4 of its 10 turns') && n1.includes('final report'), 'agent-turns note: told when 6 turns are left', n1);
  writeFileSync(sub, [prompt('u1', 'brief'), ...turns(5)].join('\n') + '\n');
  eq(hook('post-tool.mjs', inp, env).stdout, '', 'agent-turns note: once per prompt');
  writeFileSync(sub, [prompt('u1', 'brief'), ...turns(10), prompt('u2', 'resume: write the report'), ...turns(2, 'r')].join('\n') + '\n');
  eq(at.turnsSincePrompt(sub), { turns: 2, prompt: 'u2' }, 'agent-turns: a resume message starts a new count');
  eq(hook('post-tool.mjs', inp, env).stdout, '', 'agent-turns note: silent early in a resumed run');
  eq(hook('post-tool.mjs', { ...inp, agent_type: 'nocap' }, env).stdout, '', 'agent-turns note: no cap, no note');
  eq(hook('post-tool.mjs', { ...inp, agent_id: undefined }, env).stdout, '', 'agent-turns note: main thread silent');
  for (const k of Object.keys(env)) delete process.env[k];
}

// ---- context notes (inside post-tool)
{
  const cn = await imp('context-note.mjs');
  const env = { CLAUDE_CHECKS_COUNTERS: join(TMP, 'img'), CLAUDE_CHECKS_STATE: join(TMP, 'once-cn') };
  const sid = 'cn' + Date.now();
  const img = { tool_name: 'mcp__Claude_Browser__computer', session_id: sid, cwd: TMP, tool_response: [{ type: 'image', source: {} }] };
  const outs = [1, 2, 3, 4, 5, 6].map(() => hook('post-tool.mjs', img, env).stdout);
  ok(outs.slice(0, 5).every(o => o === '') && outs[5].includes('6 image/screenshot results'), 'context note: every sixth image', JSON.stringify(outs));
  eq(hook('post-tool.mjs', { tool_name: 'Bash', session_id: sid, cwd: TMP, tool_response: { stdout: 'small' } }, env).stdout, '', 'context note: small result silent');
  eq(hook('post-tool.mjs', { ...img, agent_id: 'a' }, env).stdout, '', 'context note: silent in subagents');
}

// ---- spill (inside post-tool)
{
  const sp = await imp('spill.mjs');
  const env = { CLAUDE_CHECKS_SPILL_DIR: join(TMP, 'spill'), CLAUDE_CHECKS_STATE: join(TMP, 'once-sp') };
  const sid = 'sp' + Date.now();
  const big = Array.from({ length: 2000 }, (_, i) => `line ${i} ` + 'x'.repeat(10)).join('\n');
  const post = (input) => JSON.parse(hook('post-tool.mjs', { session_id: sid, cwd: TMP, tool_use_id: 'toolu_' + Math.random().toString(36).slice(2), ...input }, env).stdout || '{}').hookSpecificOutput || {};
  let o = post({ tool_name: 'Bash', tool_response: { stdout: big, stderr: '', interrupted: false, isImage: false, noOutputExpected: false } });
  const u = o.updatedToolOutput, path = u?.stdout?.match(/Full output \(\d+ characters\): (\S+)/)?.[1];
  ok(u && u.stdout.length < 4000 && u.stdout.startsWith('line 0 ') && u.stdout.endsWith(big.slice(-50)), 'spill: Bash stdout keeps head and tail only', JSON.stringify(o).slice(0, 300));
  eq(Object.keys(u || {}).sort(), ['interrupted', 'isImage', 'noOutputExpected', 'stderr', 'stdout'], 'spill: Bash result keeps its shape');
  ok(path && readFileSync(path, 'utf8').includes('line 1999 '), 'spill: full output saved to the named file', path);
  ok(!o.additionalContext, 'spill: no size note once spilled');
  eq(post({ tool_name: 'Bash', tool_response: { stdout: 'x'.repeat(sp.SPILL_AT - 10), stderr: '' } }).updatedToolOutput, undefined, 'spill: under the threshold untouched');
  const mid5k = 'x'.repeat(sp.SPILL_AT_SUB + 500);
  eq(post({ tool_name: 'Bash', tool_response: { stdout: mid5k, stderr: '' } }).updatedToolOutput, undefined, 'spill: main thread keeps a result between the two caps');
  ok(post({ tool_name: 'Bash', agent_id: 'sub1', tool_response: { stdout: mid5k, stderr: '' } }).updatedToolOutput?.stdout?.includes('characters not shown'), 'spill: subagent cut at its lower cap');
  o = post({ tool_name: 'mcp__blueprint-extractor__extract_blueprint', tool_response: [{ type: 'text', text: big }, { type: 'image', source: { data: 'abc' } }] });
  ok(Array.isArray(o.updatedToolOutput) && o.updatedToolOutput[0].text.length < 4000 && o.updatedToolOutput[1].source.data === 'abc', 'spill: MCP text shrinks, images untouched', JSON.stringify(o).slice(0, 200));
  o = post({ tool_name: 'Glob', tool_response: { filenames: Array.from({ length: 900 }, (_, i) => `D:/proj/src/some/deep/folder/file${i}.ts`), numFiles: 900, truncated: false } });
  ok(o.updatedToolOutput?.filenames.length === 51 && /850 more entries/.test(o.updatedToolOutput.filenames[50]) && o.updatedToolOutput.numFiles === 900, 'spill: long file lists keep the first entries', JSON.stringify(o).slice(0, 200));
  eq(post({ tool_name: 'Agent', tool_response: { content: [{ type: 'text', text: big }] } }).updatedToolOutput, undefined, 'spill: subagent reports untouched');
  eq(post({ tool_name: 'mcp__visualize__read_me', tool_response: [{ type: 'text', text: big }] }).updatedToolOutput, undefined, 'spill: instruction pages untouched');
  const content = Array.from({ length: 4000 }, (_, i) => `${i + 1}\tconst value${i} = ${i};`).join('\n');
  o = post({ tool_name: 'Read', tool_response: { type: 'text', file: { filePath: 'D:/x.ts', content, numLines: 4000, startLine: 1, totalLines: 4000 } } });
  const rc = o.updatedToolOutput?.file?.content || '';
  const m = rc.match(/lines 1-(\d+) of 4000 shown\. Continue with Read offset=(\d+)/);
  ok(rc.length < sp.READ_AT + 400 && m && Number(m[2]) === Number(m[1]) + 1 && rc.includes(`${m[1]}\tconst value${m[1] - 1} =`), 'spill: Read keeps a contiguous head and names the next offset', rc.slice(-200));
  eq(post({ tool_name: 'Read', tool_response: { type: 'text', file: { filePath: 'D:/y.ts', content: 'short', numLines: 1, startLine: 1, totalLines: 1 } } }).updatedToolOutput, undefined, 'spill: short Read untouched');
  const mid = content.slice(0, sp.READ_AT_SUB + 5000);
  eq(post({ tool_name: 'Read', tool_response: { type: 'text', file: { filePath: 'D:/z.ts', content: mid, numLines: 1, startLine: 1, totalLines: 4000 } } }).updatedToolOutput, undefined, 'spill: main-thread Read under its cap untouched');
  const sr = post({ tool_name: 'Read', agent_id: 'sub1', tool_response: { type: 'text', file: { filePath: 'D:/z.ts', content: mid, numLines: 1, startLine: 1, totalLines: 4000 } } }).updatedToolOutput?.file?.content || '';
  ok(sr.length < sp.READ_AT_SUB + 400 && sr.includes(`cut at ${sp.READ_AT_SUB} characters`), 'spill: subagent Read gets the lower cap', sr.slice(-160));
  eq(post({ tool_name: 'Read', agent_id: 'sub1', tool_input: { file_path: 'D:/z.ts', limit: 4000 }, tool_response: { type: 'text', file: { filePath: 'D:/z.ts', content: mid, numLines: 1, startLine: 1, totalLines: 4000 } } }).updatedToolOutput, undefined, 'spill: subagent Read with an explicit range keeps the main-thread cap');
  eq(post({ tool_name: 'Read', agent_id: 'sub1', tool_response: { type: 'image', file: { base64: 'x'.repeat(200000), type: 'image/png' } } }).updatedToolOutput, undefined, 'spill: subagent image Read untouched');
}

// ---- read-guard
{
  const env = { CLAUDE_CHECKS_READS: join(TMP, 'reads'), CLAUDE_CHECKS_STATE: join(TMP, 'once-rg') };
  const f = file('rg.txt', 'one\n'), sid = 'rg' + Date.now();
  const read = (extra = {}, ti = {}) => JSON.parse(hook('read-guard.mjs', { tool_name: 'Read', session_id: sid, cwd: TMP, tool_input: { file_path: f, ...ti }, ...extra }, env).stdout || '{}').hookSpecificOutput?.permissionDecision || 'allow';
  eq(read(), 'allow', 'read-guard: first read allowed');
  eq(read(), 'deny', 'read-guard: unchanged re-read refused');
  eq(read(), 'allow', 'read-guard: re-issued read goes through');
  eq(read({}, { offset: 10, limit: 5 }), 'allow', 'read-guard: another range is a new read');
  eq(read({ agent_id: 'sub1' }), 'allow', 'read-guard: a subagent has its own reads');
  const g = file('rg2.txt', 'a\n');
  const read2 = () => JSON.parse(hook('read-guard.mjs', { tool_name: 'Read', session_id: sid, cwd: TMP, tool_input: { file_path: g } }, env).stdout || '{}').hookSpecificOutput?.permissionDecision || 'allow';
  eq(read2(), 'allow', 'read-guard: second file first read');
  writeFileSync(g, 'a changed file\n');
  eq(read2(), 'allow', 'read-guard: changed file allowed');
  const g3 = file('rg3.txt', 'b\n');
  const read3 = () => JSON.parse(hook('read-guard.mjs', { tool_name: 'Read', session_id: sid, cwd: TMP, tool_input: { file_path: g3 } }, env).stdout || '{}').hookSpecificOutput?.permissionDecision || 'allow';
  read3();
  eq(hook('read-guard.mjs', { session_id: sid, cwd: TMP, source: 'compact' }, env, ['--reset']).status, 0, 'read-guard: reset runs');
  eq(read3(), 'allow', 'read-guard: after compaction the same read is allowed');
  eq(hook('read-guard.mjs', 'bad', env).status, 0, 'read-guard: bad stdin fails open');
  // image stop: refused once per dozen images in the main thread, never for a subagent or a text file
  const cd = join(TMP, 'img-counters'), ienv = { ...env, CLAUDE_CHECKS_COUNTERS: cd }; mkdirSync(cd, { recursive: true });
  const isid = 'img' + Date.now(), count = (n) => writeFileSync(join(cd, isid + '.img'), String(n));
  const img = (name, extra = {}) => JSON.parse(hook('read-guard.mjs', { tool_name: 'Read', session_id: isid, cwd: TMP, tool_input: { file_path: file(name, 'x') }, ...extra }, ienv).stdout || '{}').hookSpecificOutput?.permissionDecision || 'allow';
  count(11); eq(img('i1.png'), 'allow', 'image stop: under a dozen passes');
  count(12); eq(img('i2.png', { agent_id: 'sub1' }), 'allow', 'image stop: subagent passes');
  eq(img('i2.txt'), 'allow', 'image stop: text file passes');
  eq(img('i3.png'), 'deny', 'image stop: refused at a dozen');
  eq(img('i3.png'), 'allow', 'image stop: re-issued read goes through');
  count(20); eq(img('i4.png'), 'allow', 'image stop: quiet until the next dozen');
  count(24); eq(img('i5.png'), 'deny', 'image stop: refused again at two dozen');
}

// ---- Grok (runs ~/.claude/settings.json hooks with its own names and shapes; payloads as Grok 1.0.70 sends them)
{
  const sp = await imp('spill.mjs');
  const env = { CLAUDE_CHECKS_SPILL_DIR: join(TMP, 'spill-g'), CLAUDE_CHECKS_STATE: join(TMP, 'once-g'), CLAUDE_CHECKS_READS: join(TMP, 'reads-g') };
  const sid = 'g' + Date.now();
  const grok = (event, toolName, toolInput, extra = {}) => ({ hookEventName: event.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase()), hook_event_name: event, sessionId: sid, session_id: sid, cwd: TMP,
    toolName, tool_name: toolName, toolInput, tool_input: toolInput, toolUseId: 'call_' + Math.random().toString(36).slice(2), tool_use_id: 'call_x' + Math.random().toString(36).slice(2), ...extra });
  const out = (r) => JSON.parse(r.stdout || '{}').hookSpecificOutput || {};
  const big = Array.from({ length: 800 }, (_, i) => `row ${i} ` + 'y'.repeat(10)).join('\n');
  const bash = (text) => ({ type: 'Bash', output: [], output_for_prompt: text, exit_code: 0, command: 'x', truncated: false, signal: null, timed_out: false });
  let o = out(hook('post-tool.mjs', grok('PostToolUse', 'run_terminal_command', { command: 'x' }, { toolResult: bash(big), tool_response: bash(big) }), env));
  const path = typeof o.updatedToolOutput === 'string' && o.updatedToolOutput.match(/Full output \(\d+ characters\): (\S+)/)?.[1];
  ok(path && o.updatedToolOutput.length < 4000 && readFileSync(path, 'utf8').includes('row 799 '), 'grok: large shell output spills as text with the saved path', JSON.stringify(o).slice(0, 200));
  eq(out(hook('post-tool.mjs', grok('PostToolUse', 'run_terminal_command', { command: 'x' }, { tool_response: bash('small') }), env)).updatedToolOutput, undefined, 'grok: small shell output untouched');
  const grep = { type: 'GrepSearch', stdout: [...Buffer.from(big)], stderr: [], exit_code: 0, match_count: 800 };
  ok(String(out(hook('post-tool.mjs', grok('PostToolUse', 'grep', { pattern: 'row' }, { tool_response: grep }), env)).updatedToolOutput).includes('row 0 '), 'grok: grep bytes decoded and spilled');
  const content = Array.from({ length: 4000 }, (_, i) => `${i + 1}→const v${i} = ${i};`).join('\n');
  const rf = (c) => ({ type: 'ReadFile', FileContent: { content: c, content_concise: c, absolute_path: join(TMP, 'big.ts') } });
  o = out(hook('post-tool.mjs', grok('PostToolUse', 'read_file', { target_file: 'big.ts' }, { tool_response: rf(content) }), env));
  ok(typeof o.updatedToolOutput === 'string' && o.updatedToolOutput.length < sp.READ_AT + 400 && o.updatedToolOutput.includes(`cut at ${sp.READ_AT}`), 'grok: long read cut at the main cap', String(o.updatedToolOutput).slice(-160));
  o = out(hook('post-tool.mjs', grok('PostToolUse', 'read_file', { target_file: 'big.ts' }, { tool_response: rf(content.slice(0, sp.READ_AT_SUB + 5000)), subagentType: 'heavy-output-runner' }), env));
  ok(String(o.updatedToolOutput).includes(`cut at ${sp.READ_AT_SUB}`), 'grok: subagent read gets the lower cap');
  eq(out(hook('post-tool.mjs', grok('PostToolUse', 'spawn_subagent', { prompt: 'p' }, { tool_response: { type: 'SubagentCompleted', output: big } }), env)).updatedToolOutput, undefined, 'grok: subagent reports untouched');
  const cmd = 'until [ -f done ]; do sleep 5; done ' + Date.now();
  eq(out(hook('shell-guard.mjs', grok('PreToolUse', 'run_terminal_command', { command: cmd }), env)).permissionDecision, 'deny', 'grok: shell-guard denies a poll loop');
  file('grok-rg.txt', 'one\n');
  const rg = () => out(hook('read-guard.mjs', grok('PreToolUse', 'read_file', { target_file: 'src/grok-rg.txt' }), env)).permissionDecision || 'allow';
  eq(rg() + ' ' + rg(), 'allow deny', 'grok: read-guard resolves a relative path and refuses the unchanged re-read');
  const tr = join(TMP, 'grok-transcript.jsonl');
  writeFileSync(tr, '{"not":"claude"}\n');
  eq(hook('done-check.mjs', grok('Stop', undefined, undefined, { transcript_path: tr, stop_hook_active: false }), env).stdout, '', 'grok: done-check stays out (other transcript format)');
}

// ---- hook-health
{
  const hh = await imp('hook-health.mjs'), cm = await imp('common.mjs');
  const u = (content) => ({ type: 'user', message: { content } });
  eq([cm.isTypedPrompt(u('fix it')), cm.isTypedPrompt(u('Another Claude session sent a message:\n<teammate-message teammate_id="x">done</teammate-message>')), cm.isTypedPrompt(u([{ type: 'text', text: '[Request interrupted by user]' }]))], [true, false, false], 'isTypedPrompt: teammate messages and the interrupt marker do not start a turn');
  const rem = '<system-reminder>\nLinked sessions now: a = b (idle)\n</system-reminder>\n', from = (kind, content) => ({ ...u(content), origin: { kind } });
  eq([cm.isTypedPrompt(from('human', [{ type: 'text', text: rem }, { type: 'text', text: 'fix it' }])), cm.isTypedPrompt(u(rem + 'fix it')), cm.isTypedPrompt(from('human', [{ type: 'image', source: {} }])), cm.isTypedPrompt(u(rem)), cm.isTypedPrompt(from('task-notification', 'done')), cm.isTypedPrompt(from('peer', 'hi'))], [true, true, true, false, false, false], 'isTypedPrompt: prompts behind app reminders and image-only prompts count, notifications do not');
  const cfg = join(TMP, 'cfg'), proj = join(TMP, 'hhproj');
  mkdirSync(cfg, { recursive: true }); mkdirSync(join(proj, '.claude'), { recursive: true });
  const real = join(TOOL, 'post-edit.mjs').replace(/\\/g, '/'), gone = join(TMP, 'gone', 'x.mjs').replace(/\\/g, '/');
  writeFileSync(join(cfg, 'settings.json'), JSON.stringify({ hooks: {
    PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: process.execPath, args: [real] }, { type: 'command', command: process.execPath, args: [gone] }] }],
    Stop: [{ hooks: [{ type: 'command', command: `node "${gone}" --x` }, { type: 'command', command: 'pwsh -File $HOME/a.ps1' }] }],
  } }));
  writeFileSync(join(proj, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: join(TMP, 'nope.exe'), args: [] }] }] } }));
  const env = { CLAUDE_CONFIG_DIR: cfg };
  const prevCfg = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = cfg;
  const miss = hh.missingFiles(hh.settingsFiles(proj));
  eq(miss.map(m => m.event).sort(), ['PostToolUse', 'SessionStart', 'Stop'], 'hook-health: finds missing scripts and programs, skips $vars and existing files');
  if (prevCfg === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prevCfg;
  cm.logHookError('fanout-nudge', new Error('boom one')); cm.logHookError('fanout-nudge', new Error('boom two'));
  const errs = hh.recentErrors('').filter(e => e.hook === 'fanout-nudge');
  ok(errs.length === 1 && errs[0].count === 2 && errs[0].err.includes('boom two'), 'hook-health: errors counted per hook', JSON.stringify(errs));
  eq(hh.recentErrors('9999'), [], 'hook-health: only errors after the last report');
  const r1 = hook('hook-health.mjs', { cwd: proj, source: 'startup' }, env, ['--hook']);
  ok(r1.stdout.includes('Hook health') && r1.stdout.includes('x.mjs') && r1.stdout.includes('boom two'), 'hook-health hook: reports problems', r1.stdout + r1.stderr);
  eq(hook('hook-health.mjs', { cwd: proj, source: 'startup' }, env, ['--hook']).stdout, '', 'hook-health hook: same problems not repeated');
  eq(hook('hook-health.mjs', { cwd: TMP, source: 'startup' }, { CLAUDE_CONFIG_DIR: join(TMP, 'empty-cfg') }, ['--hook']).stdout, '', 'hook-health hook: silent when healthy');
  eq(hook('hook-health.mjs', 'bad', env, ['--hook']).status, 0, 'hook-health hook: bad stdin fails open');
}

// ---- Lua syntax (needs luac or nvim)
if (spawnSync('nvim', ['--version']).status === 0 || spawnSync('luac', ['-v']).status === 0) {
  eq(pe.checkFile(file('ok.lua', 'local x = 1\nreturn x\n')), [], 'lua: valid file passes');
  ok(pe.checkFile(file('bad.lua', 'local x = \n')).some(p => p.startsWith('Lua syntax')), 'lua: syntax error reported');
} else console.log('skip lua: no nvim or luac');

// ---- manifest
{
  const c = JSON.parse(readFileSync(join(COMP, 'component.json'), 'utf8'));
  ok(c.id === 'claude-checks' && c.default === false, 'manifest: opt-in');
  for (const a of c.actions) ok(spawnSync(process.execPath, ['-e', `require('fs').accessSync(${JSON.stringify(join(COMP, a.from))})`]).status === 0, 'manifest: source exists ' + a.from);
  JSON.parse(readFileSync(join(COMP, 'settings.checks.json.tmpl'), 'utf8'));
}

rmSync(TMP, { recursive: true, force: true });
console.log(fail ? `FAILED ${fail} of ${pass + fail}` : `OK ${pass} checks (node ${process.version} ${process.platform})`);
process.exitCode = fail ? 1 : 0;
