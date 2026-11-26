// Subagent turn budget. A role agent with maxTurns in its definition is stopped at that many turns without warning,
// and a run cut off there returns no report: in one review fan-out, 4 of 8 transcript readers on a 40-turn cap
// stopped with nothing written, one of them after being told the budget in a message. Agents do not see a turn count,
// so this note tells them when few turns are left. PostToolUse inside a subagent (run by post-tool.mjs), fails open.
// A turn is one assistant message (distinct message id); turns are counted since the agent's latest prompt, its
// brief or a resume message, since a resumed run gets its own budget (Assumption: as the resumed runs observed did).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { tail } from './common.mjs';
import { firstTime } from './once.mjs';
import { agentTranscript } from './agent-size.mjs';

export const RESERVE = 6;
const ID = /^a[0-9a-f]{12,}$/;

// maxTurns from the agent definition (project .claude/agents first, then the user's), or null.
export function maxTurns(type, cwd, claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  if (!type || !/^[\w.-]+$/.test(type)) return null;
  for (const dir of [cwd && join(cwd, '.claude', 'agents'), join(claudeHome, 'agents')].filter(Boolean)) {
    const f = join(dir, type + '.md');
    if (!existsSync(f)) continue;
    const m = readFileSync(f, 'utf8').match(/^---[\s\S]*?^maxTurns:\s*["']?(\d+)/m);
    return m ? Number(m[1]) : null;
  }
  return null;
}

const isPrompt = (e) => {
  if (e.type !== 'user' || e.isMeta) return false;
  const c = e.message?.content;
  return typeof c === 'string' || (Array.isArray(c) && !c.some(b => b?.type === 'tool_result'));
};

// { turns, prompt } since the latest prompt in the agent transcript; prompt is that entry's uuid (or line index).
export function turnsSincePrompt(path) {
  let text;
  try { text = statSync(path).size <= 16 << 20 ? readFileSync(path, 'utf8') : tail(path, 16 << 20); } catch { return null; }
  const lines = text.split('\n'), ids = new Set();
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l) continue;
    if (l.includes('"assistant"')) { const m = l.match(/"id":"(msg_[^"]+)"/); if (m) ids.add(m[1]); continue; }
    if (!l.includes('"user"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (isPrompt(e)) return { turns: ids.size, prompt: e.uuid || String(i) };
  }
  return null;
}

export const NOTE = (used, max) => `Turn note: this agent has used ${used} of its ${max} turns, and the run stops at ${max} without warning and without a report. Stop gathering now. Use the turns left to write your final report: what is done (with evidence), what is left or not checked, the files involved.`;

// PostToolUse inside a subagent: the note, or null. Once per agent and prompt.
export function agentTurnNote(input) {
  if (!input?.agent_id || input.harness === 'grok' || !ID.test(String(input.agent_id))) return null;
  const max = maxTurns(input.agent_type, input.cwd);
  if (!max || max <= RESERVE) return null;
  const p = agentTranscript(input.transcript_path, input.session_id, String(input.agent_id));
  const t = p && turnsSincePrompt(p);
  if (!t || max - t.turns > RESERVE) return null;
  return firstTime(`agent-turns\n${input.agent_id}\n${t.prompt}`, 7 * 86400e3) ? NOTE(t.turns, max) : null;
}
