// Markdown table of every setting, for docs/architecture/settings.md (scripts/settings-doc.ts writes it).
import { GROUPS, SETTINGS, type SettingDef } from './registry';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function type(d: SettingDef): string {
  if (d.type === 'number') return `number ${d.min}..${d.max} (step ${d.step}${d.unit ? `, ${d.unit}` : ''})`;
  if (d.type === 'enum') return d.options.map((o) => `\`${o.value}\``).join(' / ');
  return d.type;
}

function dflt(d: SettingDef): string {
  if (d.default === null) return 'auto';
  if (d.type === 'bool') return d.default ? 'on' : 'off';
  return `\`${d.default}\``;
}

export function settingsMarkdown(): string {
  const out = [
    '# Client settings',
    '',
    'Last reviewed: 2026-12-25',
    '',
    '<!-- generated from src/settings/registry.ts by `npx tsx scripts/settings-doc.ts`; do not edit by hand -->',
    '',
    'Every setting is a URL parameter and a control in the Settings menu (hidden panel > Settings). Precedence: URL',
    'parameter > saved on this device > default ("auto" = the module default, or the server\'s `/api/config` value).',
    'Visibility: **public** settings show for every visitor; the rest with `?debug=1` or the panel\'s "Advanced"',
    'switch. **Debug-only** settings take effect only with `?debug=1` or Advanced on; **dev** ones only in dev builds.',
    'See [client.md, Settings](client.md#settings-srcsettings).',
    '',
  ];
  for (const g of GROUPS) {
    out.push(`## ${g.label}`, '', '| URL | Setting | Type | Default | Applies | Visibility | Help |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const d of SETTINGS.filter((s) => s.group === g.id)) {
      const vis = [d.public ? 'public' : 'advanced', d.debugOnly ? 'debug-only' : '', d.devOnly ? 'dev' : ''].filter(Boolean).join(', ');
      out.push(`| ${d.url.map((u) => `\`?${u}=\``).join(' ')} | ${cell(d.label)} | ${cell(type(d))} | ${dflt(d)} | ${d.apply} | ${vis} | ${cell(d.help)} |`);
    }
    out.push('');
  }
  return out.join('\n');
}
