// Forced alignment of the test clips (and so of every pre-baked clip) with Montreal Forced Aligner (MIT; models
// english_us_arpa, CC BY 4.0), offline: the phone timings are the eval's ground truth and `--revisemes` times the
// filler and greeting tracks from them. Install once:
//   micromamba create -p ~/.cache/owyn-ai/mamba/mfa -c conda-forge montreal-forced-aligner
//   mfa model download acoustic english_us_arpa && mfa model download dictionary english_us_arpa
// Usage: npx tsx tools/lipsync/align.ts   (rewrites tools/lipsync/alignments.json)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { decodeAll, loadClips } from './audio.ts';

export const ALIGNMENTS = 'tools/lipsync/alignments.json';
/** clip id -> phones as [ARPAbet with stress, start, end], seconds in the decoded clip */
export type Alignments = Record<string, Array<[string, number, number]>>;

const MFA = process.env.OWYN_MFA ?? path.join(homedir(), '.cache/owyn-ai/mamba/mfa/bin/mfa');

function wav(pcm: Float32Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40);
  pcm.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

if (process.argv[1]?.endsWith('align.ts')) {
  const clips = loadClips();
  const audio = await decodeAll(clips, 16000);
  const dir = mkdtempSync(path.join(tmpdir(), 'owyn-mfa-'));
  const [inDir, outDir] = [path.join(dir, 'in'), path.join(dir, 'out')];
  mkdirSync(inDir);
  for (const c of clips) {
    const a = audio.get(c.id)!;
    writeFileSync(path.join(inDir, `${c.id}.wav`), wav(a.pcm, a.rate));
    writeFileSync(path.join(inDir, `${c.id}.txt`), c.text.replace(/\[[^\]]*\]/g, '').replace(/-/g, ' '));
  }
  execFileSync(MFA, ['align', inDir, 'english_us_arpa', 'english_us_arpa', outDir, '--output_format', 'json', '--clean', '--single_speaker', '--beam', '100', '--retry_beam', '400'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PATH: `${path.dirname(MFA)}:${process.env.PATH}` },
  });
  const out: Alignments = {};
  for (const c of clips) {
    try {
      const j = JSON.parse(readFileSync(path.join(outDir, `${c.id}.json`), 'utf8')) as { tiers: { phones: { entries: Array<[number, number, string]> } } };
      out[c.id] = j.tiers.phones.entries.map(([s, e, p]) => [p, +s.toFixed(3), +e.toFixed(3)]);
    } catch {
      console.warn(`${c.id}: no alignment`);
    }
  }
  writeFileSync(ALIGNMENTS, JSON.stringify(out) + '\n');
  console.log(`${Object.keys(out).length}/${clips.length} clips aligned`);
  rmSync(dir, { recursive: true, force: true });
}
