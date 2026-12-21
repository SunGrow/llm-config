// Subagent idle time. A subagent's prompt cache lives 5 minutes (the lead's lives an hour), so a subagent that waits
// longer than that between two calls re-sends its whole context at the cache-write price on the next one. In
// 11-27..12-21, 215 subagent pauses of 5 to 60 minutes rewrote the cache 189 times: 70 after a foreground command that
// ran that long, about 46 while waiting on a background job (one F1 session: 61 of 63 such pauses, the lead 1 of 55).
// PostToolUse inside a subagent (run by post-tool.mjs), once per agent for each of the two cases, fails open.
import { firstTime } from './once.mjs';
import { agentTranscript, ID, lastCallTime } from './agent-size.mjs';

export { lastCallTime };
export const IDLE_MS = 5 * 60e3;
const SHELL = new Set(['Bash', 'PowerShell']);

export const BACKGROUND_NOTE = `Idle note: a subagent's prompt cache expires after 5 minutes without a call, and the next call then re-sends the whole context at full price; the lead's cache lasts an hour. If this job runs longer than about 4 minutes, do not wait for it: end your step with the job's id or command, its log path and the check to run on it, so the lead watches it.`;
export const LONG_NOTE = (min) => `Idle note: this call ran ${min} minutes, past the 5 minutes a subagent's prompt cache lasts, so your next call re-sends the whole context at full price. Run commands that take longer than about 4 minutes in the background and end your step with the job's id, log path and the check to run, so the lead watches it.`;

// The note, or null.
export function agentIdleNote(input, now = Date.now()) {
  if (!input?.agent_id || input.harness === 'grok' || !ID.test(String(input.agent_id))) return null;
  const id = String(input.agent_id);
  if (SHELL.has(input.tool_name) && input.tool_input?.run_in_background)
    return firstTime(`agent-idle-bg\n${input.session_id}\n${id}`, 7 * 86400e3) ? BACKGROUND_NOTE : null;
  const p = agentTranscript(input.transcript_path, input.session_id, id);
  const t = p && lastCallTime(p);
  if (!t || now - t < IDLE_MS) return null;
  return firstTime(`agent-idle-long\n${input.session_id}\n${id}`, 7 * 86400e3) ? LONG_NOTE(Math.round((now - t) / 60e3)) : null;
}
