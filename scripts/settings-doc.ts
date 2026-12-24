// Writes docs/architecture/settings.md from the settings registry (src/settings/registry.ts):
//   npx tsx scripts/settings-doc.ts
import { writeFileSync } from 'node:fs';
import { settingsMarkdown } from '../src/settings/doc';

writeFileSync(new URL('../docs/architecture/settings.md', import.meta.url), settingsMarkdown());
console.log('wrote docs/architecture/settings.md');
