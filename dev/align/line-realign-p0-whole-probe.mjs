// Probe: can the sherpa forced aligner align an entire song's lyrics text over the full
// audio in one call? No ASR. Reports runtime and word/line timing error vs sidecar reference.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readWav, resampleLinear } from './wav.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const ART = join(REPO, 'data', 'artifacts', 'line-realign-p0');
const require = createRequire(import.meta.url);
const sherpa = require('sherpa-onnx-node');
const SAMPLE_RATE = 16000;
const key = process.argv[2] || 'my-heart';
const lang = key === 'my-heart' ? 'en' : 'zh';
const modelDir = [join(REPO, 'data', 'components', 'models', `align-${lang}`), join(REPO, 'models', `align-${lang}`)].find(d => existsSync(join(d, 'lexicon.txt')));
const ref = JSON.parse(readFileSync(join(ART, 'reference', `${key}.json`), 'utf8'));
const wav = readWav(join(ART, 'audio', `${key}.wav`));
const pcm = wav.sampleRate === SAMPLE_RATE ? wav.samples : resampleLinear(wav.samples, wav.sampleRate, SAMPLE_RATE);
const duration = pcm.length / SAMPLE_RATE;
const lines = ref.lines.map(l => ({ ...l, text: String(l.text ?? '').trim() })).filter(l => l.text);
const text = lines.map(l => l.text).join(' ');
console.log(`song=${key} duration=${duration.toFixed(1)}s lines=${lines.length} chars=${text.length}`);
const t0 = Date.now();
const aligner = new sherpa.ForcedAligner({ modelDir, lexicon: join(modelDir, 'lexicon.txt'), options: { beam: 40, retryBeam: 100 } });
console.log(`load=${Date.now() - t0}ms rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
const t1 = Date.now();
const stream = aligner.createStream();
stream.acceptWaveform({ samples: pcm, sampleRate: SAMPLE_RATE });
const result = aligner.compute(stream, text);
const ms = Date.now() - t1;
const tier = result?.tiers?.find(e => e.name === 'words');
const words = (tier?.intervals || []).filter(w => w && w.text).map(w => ({ text: String(w.text), start: Number(w.start), end: Number(w.end) }));
console.log(`align=${ms}ms words=${words.length} rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
if (!words.length) { console.log('NO WORDS', Object.keys(result || {})); process.exit(0); }
// Map each line's first unit greedily into words, then report start error.
const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
let wi = 0;
let ok = 0, total = 0;
const absErr = [];
for (let li = 0; li < lines.length; li += 1) {
    const units = (lines[li].text.match(/[\p{L}\p{N}]+/gu) || []).flatMap(p => /[\u3400-\u9fff]/.test(p) ? Array.from(p) : [p]);
    const target = norm(units[0]);
    let found = -1;
    for (let k = wi; k < Math.min(words.length, wi + 40); k += 1) if (norm(words[k].text) === target) { found = k; break; }
    if (found < 0) continue;
    wi = found;
    total += 1;
    const err = words[found].start - lines[li].start;
    absErr.push(Math.abs(err));
    if (Math.abs(err) <= 0.5) ok += 1;
    if (li < 8 || li >= lines.length - 3) console.log(`line ${li} ref=${lines[li].start.toFixed(2)} pred=${words[found].start.toFixed(2)} err=${err.toFixed(2)} text=${lines[li].text.slice(0, 16)}`);
}
absErr.sort((a, b) => a - b);
const mae = absErr.reduce((a, b) => a + b, 0) / Math.max(1, absErr.length);
const p90 = absErr[Math.floor(0.9 * Math.max(0, absErr.length - 1))] || 0;
console.log(`mapped=${total}/${lines.length} startMAE=${mae.toFixed(3)} P90=${p90.toFixed(3)} within0.5=${ok}/${total}`);
