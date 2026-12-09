import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    bufferVerified, bundledModels, fileVerified, modelFiles, modelPresent, selectModels, sha256,
} from './modelFiles.mjs';

// build/fetchModels.mjs
// Puts the model weights in data/components/models - the one place both a dev checkout and the
// portable build read them from - and refuses to hand over a copy it cannot vouch for. Run by hand
// (`node build/fetchModels.mjs`) and by `npm run models` (the packaging build).
//
// WHICH files, WHERE from, and what they should hash to all live in shared/modelManifest.json. There
// is one description of a model in this project, because two would eventually disagree and the way
// they'd tell us is a beat grid that is confidently wrong.
//
// The weights are NOT in git. A copy already in data/components/models whose files match the manifest is used as it
// is, so a build machine that has them needs no network.
//
// Two shapes, see build/modelFiles.mjs:
// - single file: the two models the installer carries, downloaded file by file from the manifests
//   mirrors; `npm run models` fetches exactly these.
// - directory: the forced-alignment models (a Kaldi model directory of six files, upstream as one
//   .tar.bz2 per language). They are NOT packaged - the user brings them - so a plain `npm run models`
//   never downloads them; `npm run models:align` does, into data/components/models/align-en and
//   data/components/models/align-zh,
//   which is how a checkout runs the aligner.
//
// The hash is the point of this script, not the download; the manifest's own comment says why.

const HERE = dirname(fileURLToPath(import.meta.url));
const MODELS = join(HERE, '..', 'data', 'components', 'models');
const manifest = JSON.parse(readFileSync(join(HERE, '..', 'shared', 'modelManifest.json'), 'utf8'));

/** Every model, both shapes, in manifest order. */
const ALL = manifest.models;

/**
 * How long a mirror gets to START answering. Deliberately NOT a budget for the whole download.
 *
 * It was one total budget of 120s, and that judged a working mirror dead. The first fetch of
 * beat_this landed seconds after it was uploaded, so hf-mirror had to cold-pull 83MB from the
 * origin before it could serve a byte - and the clock was running on the transfer as well as on
 * the wait. It fell through to GitHub, the one route our mainland users cannot use, and said
 * nothing about having done so.
 *
 * "Not answering" and "slow" are different failures, and only the first is worth abandoning a
 * mirror over. So this deadline covers the headers and the transfer gets its own.
 */
const RESPOND_TIMEOUT_MS = 45_000;

/** Backstop for the transfer, sized for 190MB on a bad connection rather than a good one. */
const TRANSFER_TIMEOUT_MS = 15 * 60_000;

const reason = (error) => error?.cause?.message || error?.message || String(error);

/** The URLs a model's bytes come from: the mirrors for a shipped file, the manifest's own list for a directory. */
const urlsFor = (model) => (model.kind === 'directory'
    ? model.urls
    : manifest.mirrors.map(template => template.replace('{file}', model.file)));

/** The size a progress line shows for a model of either shape. */
const bytesOf = (model) => (model.kind === 'directory'
    ? modelFiles(model).reduce((sum, spec) => sum + spec.bytes, 0)
    : model.bytes);

/**
 * The first of `urls` that answers with bytes `accept` approves. Every failure is reported even when
 * a later route worked: these used to be printed only if EVERY route failed, so a successful run
 * looked identical whether the first choice was healthy or dead, and the route that matters most for
 * our mainland users could rot while every build went on saying it was fine.
 *
 * `accept` answers a string describing what is wrong with a response, or null to accept it. Nothing
 * is written until a response is accepted, so an interrupted or substituted download never leaves a
 * half-file behind for the next run to package.
 */
const fetchAccepted = async (urls, accept, what) => {
    const skipped = [];
    for (const url of urls) {
        const host = new URL(url).host;
        // Two deadlines on one controller: the first covers the headers, and the moment they arrive
        // it is replaced by the transfer's. `fetch` resolves as soon as the response starts, so
        // clearing it there is what stops a slow-but-working mirror being abandoned.
        const controller = new AbortController();
        let deadline = setTimeout(() => controller.abort(new Error('no response')), RESPOND_TIMEOUT_MS);
        try {
            const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
            clearTimeout(deadline);
            deadline = setTimeout(() => controller.abort(new Error('transfer stalled')), TRANSFER_TIMEOUT_MS);

            if (!response.ok) {
                skipped.push(`${host}: ${response.status} ${response.statusText}`);
                continue;
            }
            const buffer = Buffer.from(await response.arrayBuffer());
            const problem = accept(buffer);
            if (problem) {
                skipped.push(`${host}: ${problem}`);
                continue;
            }
            return { buffer, host, skipped };
        } catch (error) {
            skipped.push(`${host}: ${reason(error)}`);
        } finally {
            clearTimeout(deadline);
        }
    }
    throw Object.assign(new Error(`[models] no route had a good copy of ${what}`), { skipped, what });
};

/** Downloads a shipped single file, verifies it, and writes it into `outputDir`. */
const installFileModel = async (model, outputDir) => {
    const accept = (buffer) => (bufferVerified(buffer, model)
        ? null
        : `${buffer.length} bytes, sha256 ${sha256(buffer).slice(0, 12)} (wanted ${model.bytes}, ${model.sha256.slice(0, 12)})`);
    const { buffer, host } = await fetchAccepted(urlsFor(model), accept, model.file);
    writeFileSync(join(outputDir, model.file), buffer);
    console.log(`[models] ${model.file} verified and written, from ${host}`);
};

/**
 * Downloads one language's aligner archive, unpacks it, checks every file the manifest lists, and
 * puts the directory in data/components/models under the name the app reads (`align-en`, `align-zh`).
 *
 * Upstream ships a `.tar.bz2` per language and no per-file route, so the archive is the unit of
 * download and the files are the unit of verification. `tar` with bzip2 support comes with Windows
 * 10+, macOS and Linux; a machine without it is told so rather than left with half a model.
 */
const installDirectoryModel = async (model, outputDir) => {
    const target = join(outputDir, model.dir);
    // rm -rf below is only ever allowed on exactly data/components/models/<dir> - a manifest typo must not reach the
    // checkout's data/components/models itself or a path outside it.
    if (!model.dir || target === outputDir || !target.startsWith(outputDir + sep)) {
        throw new Error(`[models] refusing to replace "${target}": not a directory inside ${outputDir}`);
    }
    const { buffer, host } = await fetchAccepted(
        urlsFor(model),
        (bytes) => (bytes.length === 0 ? 'empty response' : null),
        model.archive,
    );

    const staging = mkdtempSync(join(tmpdir(), 'folia-model-'));
    try {
        const archive = join(staging, model.archive);
        writeFileSync(archive, buffer);
        try {
            execFileSync('tar', ['-xjf', archive, '-C', staging], { stdio: 'pipe' });
        } catch (error) {
            throw new Error(`[models] could not unpack ${model.archive} (tar with bzip2 support is required): ${reason(error)}`, { cause: error });
        }

        const dirs = readdirSync(staging, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
        const unpacked = model.extract && dirs.includes(model.extract) ? model.extract : dirs.length === 1 ? dirs[0] : null;
        if (!unpacked) {
            throw new Error(`[models] ${model.archive} did not unpack to one model directory (found: ${dirs.join(', ') || 'none'})`);
        }
        const source = join(staging, unpacked);
        const wrong = model.files.filter(spec => !fileVerified(join(source, spec.name), spec)).map(spec => spec.name);
        if (wrong.length > 0) {
            throw new Error(`[models] ${model.archive} does not hold the ${model.dir} model intact (bad: ${wrong.join(', ')})`);
        }

        rmSync(target, { recursive: true, force: true });
        cpSync(source, target, { recursive: true });
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
    console.log(`[models] ${model.dir} (${modelFiles(model).length} files) verified and written, from ${host}`);
};

/**
 * Puts every model of the manifest in `outputDir`; downloads only what is not there already.
 *
 * Without `only`: the models the installer ships (the directory-shaped aligners are the user's, and
 * 107MB of them on every packaging build is not what "models" means). With `only`: exactly the named
 * models, either shape. An unknown name is an error rather than a silent no-op: a release that asked
 * for one model and packaged none must not look like a success.
 */
export async function prepareBundledModels({ outputDir = MODELS, only = null } = {}) {
    mkdirSync(outputDir, { recursive: true });

    const wanted = only ? selectModels(ALL, only) : bundledModels(ALL);

    for (const model of wanted) {
        if (modelPresent(outputDir, model)) {
            console.log(`[models] ${model.kind === 'directory' ? model.dir : model.file} already present and verified`);
            continue;
        }

        console.log(`[models] fetching ${model.kind === 'directory' ? model.archive : model.file} (${(bytesOf(model) / 1e6).toFixed(0)}MB)`);
        try {
            if (model.kind === 'directory') await installDirectoryModel(model, outputDir);
            else await installFileModel(model, outputDir);
        } catch (failure) {
            if (Array.isArray(failure?.skipped)) {
                for (const skipped of failure.skipped) console.warn(`[models]   skipped ${skipped}`);
                throw new Error(`[models] could not get a good copy of ${failure.what}`, { cause: failure });
            }
            throw failure;
        }
    }
}

/**
 * `--only <name>[,<name>]`: default is every model the installer ships. Packaging passes
 * `--only beat_this` so the 92MB htdemucs never lands in a release that intentionally leaves it to
 * the user; `npm run models:align` passes the two aligner directories.
 */
const onlyFromArgv = (argv) => {
    const names = [];
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] !== '--only') continue;
        const value = argv[i + 1];
        if (!value) throw new Error('[models] --only needs a model name');
        names.push(...value.split(',').map(name => name.trim()).filter(Boolean));
        i += 1;
    }
    return names.length > 0 ? names : null;
};

// Run directly (`node build/fetchModels.mjs [--only <name>]`): into data/components/models.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    await prepareBundledModels({ only: onlyFromArgv(process.argv.slice(2)) });
}
