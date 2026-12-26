// Rewrites the generated tables of docs/art/realism-checks.md (tools/likeness/checks-doc.ts):
//   npx tsx scripts/realism-checks-doc.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { BASELINE, DOC, render } from '../tools/likeness/checks-doc';

const at = (f: string) => new URL(`../${f}`, import.meta.url);
writeFileSync(at(DOC), render(readFileSync(at(DOC), 'utf8'), readFileSync(at(BASELINE), 'utf8')));
console.log(`wrote ${DOC}`);
