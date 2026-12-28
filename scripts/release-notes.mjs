// pi session 01a20104 · 2026-11-22 03:34 UTC
import { readFileSync } from 'node:fs';

const version = process.argv[2];
const sections = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').split(/^## /m).slice(1);
const matches = sections.filter(section => section.split('\n', 1)[0] === version);
const notes = matches.length === 1 && matches[0].slice(version.length).trim();
if (!notes) throw new Error(`Expected one nonempty CHANGELOG.md section for ${version}`);
console.log(notes);
