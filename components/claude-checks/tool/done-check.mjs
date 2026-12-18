#!/usr/bin/env node
// Claude Code Stop hook: if Claude changed code files in this turn after its last test/build/check command (or ran
// none), send it back once to run the check or to name what is unverified. Rule-based, no model call.
import { tmpdir } from 'node:os';
import { resolve, extname, basename } from 'node:path';
import { optedOut, readStdinJson, tail, parseLines, isTypedPrompt, logHookError } from './common.mjs';

const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
// Prose and data files: editing these does not call for a test run.
const NON_CODE = new Set(['.md', '.mdx', '.txt', '.rst', '.adoc', '.csv', '.log', '.png', '.jpg', '.svg', '.html']);
export const VERIFY = /\b(test|tests|spec|pytest|jest|vitest|mocha|ctest|tsc|eslint|ruff|mypy|flake8|clippy|lint|typecheck|build|check|compile|msbuild|dotnet|cargo|gradle|gradlew|mvn|make|cmake|ninja|UnrealBuildTool|Build\.bat|RunUAT|py_compile|selftest)\b|node --check|bash -n|go (test|vet|build)/i;

const lower = (p) => process.platform === 'win32' ? p.toLowerCase() : p;
// The desktop app's preview-server list: starting the preview is its check (3 of 56 blocks in 11-27..12-18).
const isPreviewConfig = (p) => /[\\/]\.claude[\\/]launch\.json$/i.test(p);
const inTemp = (p) => lower(resolve(p)).startsWith(lower(resolve(tmpdir())));

// Returns the code files edited after the last verifying command in the current turn ([] = nothing to say).
export function unverifiedEdits(entries) {
  let start = 0;
  entries.forEach((e, i) => { if (isTypedPrompt(e)) start = i; });
  let edited = new Map(); // path -> true, reset by each verifying command
  for (const e of entries.slice(start)) {
    if (e.type !== 'assistant') continue;
    for (const c of e.message?.content || []) {
      if (c.type !== 'tool_use') continue;
      if (EDIT_TOOLS.has(c.name)) {
        const p = c.input?.file_path || c.input?.notebook_path;
        if (p && !NON_CODE.has(extname(p).toLowerCase()) && !inTemp(p) && !isPreviewConfig(p)) edited.set(p, true);
      } else if (SHELL_TOOLS.has(c.name)) {
        const cmd = String(c.input?.command || '');
        if (VERIFY.test(cmd)) edited = new Map();
        // Running or loading the edited file itself (a helper script, a config the command reads) checks it.
        else for (const p of [...edited.keys()]) if (cmd.includes(basename(p))) edited.delete(p);
      }
    }
  }
  return [...edited.keys()];
}

// The turn's last reply already says what is not verified, which is what the block would ask for. In a replay of
// 11-15..11-27 sessions, 49 of 137 blocks came after a reply like "Not checked: compile, in-game behaviour".
export const NAMES_UNVERIFIED = /\b(not checked|not verified|unverified|untested|not tested|not run)\b|не провер|непровер|не запуска|не компилир|не тестир/i;
export function namedUnverified(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (isTypedPrompt(e)) return false;
    if (e.type !== 'assistant') continue;
    const text = (e.message?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    if (text.trim()) return NAMES_UNVERIFIED.test(text);
  }
  return false;
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  try {
    const input = readStdinJson();
    // Reads Claude's transcript format only; Grok's transcript differs.
    if (input?.transcript_path && input.harness !== 'grok' && !input.stop_hook_active && !optedOut(input.cwd)) {
      const entries = parseLines(tail(input.transcript_path));
      const files = unverifiedEdits(entries);
      if (files.length && !namedUnverified(entries)) {
        const list = files.slice(0, 8).join(', ') + (files.length > 8 ? ` and ${files.length - 8} more` : '');
        console.log(JSON.stringify({ decision: 'block', reason: `Done-check: in this turn you changed ${list} after the last test/build/check command (or ran none). Run the check that covers these changes now; if none applies or it cannot run here, say in your final message which changes are not verified and why. Do not repeat earlier work.` }));
      }
    }
  } catch (e) { logHookError('done-check', e); /* never block on our own failure */ }
}
