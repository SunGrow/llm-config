#!/usr/bin/env node
// Claude Code SessionStart hook (matcher "compact"): after compaction, tell Claude how to recall earlier turns of
// this session by question. Local only: no network call. Plain stdout becomes session context.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, optedOut, logHookError, lastUserWords } from './lib.mjs';
import { stripPasted } from './route-core.mjs';

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const path = input.transcript_path;
  if (path && !optedOut(input.cwd)) {
    const cli = join(HERE, 'recall.mjs').replace(/\\/g, '/');
    console.log(`Earlier turns of this session were compacted. To recall a detail from them (a decision, number, reason, what the user asked), run: node "${cli}" "<question in any language>" --file "${String(path).replace(/\\/g, '/')}"  It prints the best-matching turns with line numbers; read the transcript around those lines for more. Add --project to search this project's other sessions too.`);
    // Most compaction summaries are in English whatever the user writes (297 of 451 in 11-27..12-18), and progress text
    // after one drifted to English more often than after a user message (18% against 12%).
    const said = stripPasted(lastUserWords(path, { minLetters: 12 }) || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (said) console.log(`Write progress updates and replies in the language the user writes in, whatever language the summary is in. Start of a recent message, quoted only to show the language, not as a new request: "${said}"`);
  }
} catch (e) { logHookError('recall-hook', e); /* never block the session */ }
