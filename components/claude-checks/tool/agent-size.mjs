#!/usr/bin/env node
// Subagent context size. Every call a subagent makes re-reads its whole context, so a long-lived agent costs more
// with each step. In one 17-hour jam session, calls at 200k tokens of context or more were 63% of the spend, and the
// two biggest agents compacted 20 and 18 times. Two checks, both fail open:
// - agentSizeNote (PostToolUse inside a subagent, run by post-tool.mjs): when the agent's context passes LIMIT, and
//   again every STEP above it, tell it to finish the step it is on and end with a handoff.
// - sendDecision (PreToolUse SendMessage on the main thread, this file's CLI): when the target subagent's context is
//   past LIMIT, deny once per STEP band and point to a fresh agent; re-issuing the same call goes through.
// The state file per agent (ctx, last band told) also shows that the hook found the agent's transcript.
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, unlinkSync, openSync, readSync, closeSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { tail, optedOut, readStdinJson, logHookError } from './common.mjs';
import { firstTime } from './once.mjs';

export const LIMIT = Number(process.env.CLAUDE_CHECKS_AGENT_LIMIT) || 150000;
export const STEP = 50000;
const STATE = process.env.CLAUDE_CHECKS_AGENT_STATE || join(homedir(), '.agents', 'cache', 'claude-checks-agent-size');
// Agent ids: "a" + hex, or for an agent-team teammate "a" + its name + "-" + 16 hex (aq-build-7276edfc2c290b89).
// Without the second form, 76 teammates (54 past 150k tokens) got no note at all, 12-20..12-21.
export const ID = /^a(?:[0-9a-f]{12,}|[A-Za-z0-9._-]*-[0-9a-f]{16})$/;
const LAUNCH_ID = /agent_?[Ii]d: (a[A-Za-z0-9._-]{12,})/; // "agentId: …" (subagent) or "agent_id: …" (teammate)

// The subagent's own transcript: the hook's transcript_path itself, or <session>/subagents/agent-<id>.jsonl beside it,
// or <session>/subagents/workflows/<run>/agent-<id>.jsonl for an agent started by a Workflow script. Without the last
// place, 343 workflow agents passed 150k tokens unwarned (11-27..12-18), up to 368 turns and 367k tokens each.
export function agentTranscript(transcriptPath, sessionId, agentId) {
  if (!transcriptPath || !agentId) return null;
  if (basename(transcriptPath) === `agent-${agentId}.jsonl`) return transcriptPath;
  const dir = dirname(transcriptPath), name = `agent-${agentId}.jsonl`;
  for (const base of [basename(transcriptPath, '.jsonl'), sessionId].filter(Boolean)) {
    const p = join(dir, base, 'subagents', name);
    if (existsSync(p)) return p;
    const runs = join(dir, base, 'subagents', 'workflows');
    let ids = []; try { ids = readdirSync(runs); } catch { /* no workflow in this session */ }
    for (const r of ids) { const w = join(runs, r, name); if (existsSync(w)) return w; }
  }
  const up = join(dirname(dir), name); // transcript_path already inside subagents/
  return existsSync(up) ? up : null;
}

// Context of the newest assistant call: input + cache write + cache read tokens. Null when none is found.
export function lastContext(path) {
  for (const bytes of [1 << 20, 8 << 20, 32 << 20]) {
    let text; try { text = tail(path, bytes); } catch { return null; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"assistant"') || !lines[i].includes('"usage"')) continue;
      try {
        const u = JSON.parse(lines[i]).message?.usage;
        if (u) return (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      } catch { /* partial line */ }
    }
    try { if (statSync(path).size <= bytes) return null; } catch { return null; }
  }
  return null;
}

// The limit for one agent. A fork starts with its parent's whole context, so only what it adds counts: it gets the room
// a fresh agent has (one starts at about 30k). Against the plain limit, forks that started at 136k to 278k were told
// to finish after a few calls, and two of three stopped with their task not done.
const FRESH_START = 30000;
export function limitFor(path) {
  try {
    const b = Buffer.alloc(256 << 10), fd = openSync(path, 'r');
    let n; try { n = readSync(fd, b, 0, b.length, 0); } finally { closeSync(fd); }
    const lines = b.toString('utf8', 0, n).split('\n');
    if (!lines[0].includes('"type":"fork-context-ref"')) return LIMIT;
    for (const l of lines) {
      if (!l.includes('"type":"assistant"') || !l.includes('"usage"')) continue;
      const u = JSON.parse(l).message?.usage;
      if (u) return Math.max(LIMIT, (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + LIMIT - FRESH_START);
    }
  } catch { /* unreadable head: the plain limit */ }
  return LIMIT;
}

// Time of the newest assistant entry in an agent transcript (ms), or null.
export function lastCallTime(path) {
  let text; try { text = tail(path, 1 << 20); } catch { return null; }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"type":"assistant"')) continue;
    const m = lines[i].match(/"timestamp":"([^"]+)"/);
    const t = m && Date.parse(m[1]);
    if (t) return t;
  }
  return null;
}

const band = (ctx, limit) => Math.floor((ctx - limit) / STEP);
const k = (n) => Math.round(n / 1000) + 'k';

function record(agentId, data) {
  try {
    mkdirSync(STATE, { recursive: true });
    for (const f of readdirSync(STATE)) { const p = join(STATE, f); try { if (Date.now() - statSync(p).mtimeMs > 3 * 86400e3) unlinkSync(p); } catch { /* raced */ } }
    const p = join(STATE, agentId.replace(/[^A-Za-z0-9-]/g, '') + '.json');
    let old = {}; try { old = JSON.parse(readFileSync(p, 'utf8')); } catch { /* first */ }
    writeFileSync(p, JSON.stringify({ ...old, ...data, t: new Date().toISOString() }));
    return old;
  } catch { return {}; }
}

export const NOTE = (ctx, limit = LIMIT) => `Context note: this subagent's context is ${k(ctx)} tokens, past the ${k(limit)} working limit, and each further call re-reads all of it. Finish the step you are on, then end with a handoff in your final report: what is done (with evidence), what is left, the files involved and open questions. The coordinator starts a fresh agent for the rest.`;

// A workflow agent has no coordinator to hand off to: its return value goes to the script.
export const WORKFLOW_NOTE = (ctx, limit = LIMIT) => `Context note: this subagent's context is ${k(ctx)} tokens, past the ${k(limit)} working limit, and each further call re-reads all of it. Finish the step you are on, then return your result in the format you were given: what is done (with evidence) and, in the same result, what is left or not checked.`;
const inWorkflow = (p) => /[\\/]subagents[\\/]workflows[\\/]/.test(p);
// A teammate reports to the team lead by SendMessage and gets new work by message, so it has no final report.
export const TEAMMATE_NOTE = (ctx, limit = LIMIT) => `Context note: this teammate's context is ${k(ctx)} tokens, past the ${k(limit)} working limit, and each further call re-reads all of it. Finish the step you are on, then send the team lead a handoff with SendMessage: what is done (with evidence), what is left, the files involved and open questions. Take no new work after that; the lead starts a fresh teammate for the rest.`;
export function isTeammate(p) {
  try { return JSON.parse(readFileSync(p.replace(/\.jsonl$/, '.meta.json'), 'utf8')).taskKind === 'in_process_teammate'; } catch { return false; }
}

// PostToolUse inside a subagent: the note, or null.
export function agentSizeNote(input) {
  if (!input?.agent_id || input.harness === 'grok' || !ID.test(String(input.agent_id))) return null;
  const id = String(input.agent_id);
  const p = agentTranscript(input.transcript_path, input.session_id, id);
  if (!p) { if (firstTime('agent-size-missing\n' + id, 86400e3)) logHookError('agent-size', `no transcript for agent ${id} near ${input.transcript_path}`); return null; }
  const ctx = lastContext(p);
  if (ctx == null) return null;
  const limit = ctx >= LIMIT ? limitFor(p) : LIMIT;
  const b = ctx >= limit ? band(ctx, limit) : -1;
  const old = record(id, { ctx, told: b });
  return b >= 0 && (old.told ?? -1) < b ? (inWorkflow(p) ? WORKFLOW_NOTE : isTeammate(p) ? TEAMMATE_NOTE : NOTE)(ctx, limit) : null;
}

// Agent id for a SendMessage target: an agentId as given, or the id returned by the latest Agent call with that
// name (a newer agent takes over a name).
export function resolveAgent(to, mainTranscript) {
  const s = String(to || '').trim();
  if (ID.test(s)) return s;
  if (!s || s === 'main' || !mainTranscript) return null;
  let text; try { text = readFileSync(mainTranscript, 'utf8'); } catch { return null; }
  let useId = null, found = null;
  for (const line of text.split('\n')) {
    if (line.includes('"name":"Agent"') && line.includes(JSON.stringify(s))) {
      try { for (const c of JSON.parse(line).message?.content || []) if (c.type === 'tool_use' && c.name === 'Agent' && c.input?.name === s) useId = c.id; } catch { /* */ }
    } else if (useId && line.includes(useId)) {
      const m = line.match(LAUNCH_ID);
      if (m) { found = m[1]; useId = null; }
    }
  }
  return found;
}

export const DENY = (ctx, limit = LIMIT) => `This subagent's context is ${k(ctx)} tokens, past the ${k(limit)} working limit, so each call it makes re-reads all of that. For new work, start a fresh agent with a brief built from this one's last report. To answer a question it is waiting on, or to let it finish its current step, re-issue the same message.`;

// A message to an agent idle past its 5-minute cache re-sends its whole context at the cache-write price: resuming an
// idle Opus teammate at 200k costs about $1.25, a fresh agent with a 30k brief about $0.19. In one game-mod session,
// 107 such resumes cost $108 (12-18..12-21). Below IDLE_CTX a resume is about as cheap as a fresh start.
export const IDLE_MS = 5 * 60e3;
export const IDLE_CTX = 100000;
export const IDLE_DENY = (ctx, min) => `This agent has been idle ${min} minutes, past the 5 minutes its prompt cache lasts, so this message would re-send its ${k(ctx)} tokens of context at full price. For new work, start a fresh agent with a short brief built from its last report. To answer a question it asked, or if it must keep its context, re-issue this call unchanged.`;

// PreToolUse SendMessage on the main thread: { deny } or {}.
export function sendDecision(input, now = Date.now()) {
  if (input?.agent_id || input?.tool_name !== 'SendMessage' || optedOut(input.cwd)) return {};
  const id = resolveAgent(input.tool_input?.to, input.transcript_path);
  if (!id) return {};
  const p = agentTranscript(input.transcript_path, input.session_id, id);
  const ctx = p && lastContext(p);
  if (!ctx) return {};
  const limit = ctx < LIMIT ? LIMIT : limitFor(p);
  if (ctx >= limit) return firstTime(`send-size\n${input.session_id}\n${id}\n${band(ctx, limit)}`, 7 * 86400e3) ? { deny: DENY(ctx, limit) } : {};
  const t = ctx >= IDLE_CTX && lastCallTime(p);
  if (!t || now - t < IDLE_MS) return {};
  return firstTime(`send-idle\n${input.session_id}\n${id}\n${t}`, 7 * 86400e3) ? { deny: IDLE_DENY(ctx, Math.round((now - t) / 60e3)) } : {};
}

if (process.argv[1]?.endsWith('agent-size.mjs')) {
  try {
    const input = readStdinJson();
    const d = input ? sendDecision(input) : {};
    if (d.deny) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.deny } }));
  } catch (e) { logHookError('agent-size', e); /* fail open */ }
}
