import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// build/modelFiles.mjs
// The shapes a model in shared/modelManifest.json can have, read one way for the build and its tests.
//
// Two shapes now, because weights arrive two ways:
// - one file (`kind` absent or 'file'): the two models the installer carries, one .bin each whose
//   length and sha256 the manifest pins;
// - a directory (`kind: 'directory'`): the forced-alignment models, which are a Kaldi model directory
//   of six files (meta.json, final.alimdl, tree, lda.mat, phones.txt, lexicon.txt). They are NOT
//   packaged - the user brings them - so the build only needs to know how to check a copy.
//
// The check is per file either way. "The archive downloaded" and "the model is usable" are different
// claims; the manifest's own comment says why that distinction has cost this project before.

export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

/** Whether `buffer` is exactly the file the manifest describes. */
export const bufferVerified = (buffer, spec) => buffer.length === spec.bytes && sha256(buffer) === spec.sha256;

/** One file of a model, whether the model is one file or a directory of them. */
export const modelFiles = (model) => (model.kind === 'directory'
    ? model.files
    : [{ name: model.file, bytes: model.bytes, sha256: model.sha256 }]);

/** The file `path` holds exactly the bytes `spec` names, and is a file rather than a directory. */
export const fileVerified = (path, spec) => {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false;
    return bufferVerified(readFileSync(path), spec);
};

/** Whether `dir` holds every file of a directory-shaped model, each one intact. */
export const modelDirectoryVerified = (dir, model) => modelFiles(model).every((spec) => fileVerified(join(dir, spec.name), spec));

/**
 * What a `--only` argument may name: the manifest's `name` for both shapes, plus the single-file
 * model's `file`, plus a directory model's `dir` (the folder a reader sees on disk).
 */
export const knownModels = (models) => new Map(models.flatMap((model) => {
    const names = [model.name];
    if (model.file) names.push(model.file);
    if (model.dir) names.push(model.dir);
    return names.map((name) => [name, model]);
}));

/** `beat_this` for `data/components/models/beat_this-wgsl.bin`, `align_en` for `data/components/models/align-en`. */
export const modelKey = (model) => (model.kind === 'directory' ? model.name : model.file.replace(/-wgsl\.bin$/, ''));

/** The models `only` names, in manifest order, refused when a name is unknown or repeated. */
export const selectModels = (models, only) => {
    if (!only) return models;
    const asked = new Set(only);
    const known = knownModels(models);
    for (const name of asked) {
        if (!known.has(name)) {
            throw new Error(`[models] unknown model "${name}"; known: ${[...new Set([...known.values()].map(modelKey))].join(', ')}`);
        }
    }
    const wanted = [...new Set([...asked].map((name) => known.get(name)))];
    if (wanted.length !== asked.size) throw new Error('[models] --only named the same model twice');
    return wanted;
};

/**
 * The models a plain `npm run models` fetches: the ones the installer ships. The directory-shaped
 * alignment models are left to the user and must not add 107MB to every packaging build; ask for
 * them by name (`npm run models:align`) when a checkout wants to run the aligner.
 */
export const bundledModels = (models) => models.filter((model) => model.kind !== 'directory');

/** Whether the model already sits in `outputDir` as the manifest describes it. */
export const modelPresent = (outputDir, model) => {
    if (model.kind === 'directory') return modelDirectoryVerified(join(outputDir, model.dir), model);
    return existsSync(join(outputDir, model.file)) && fileVerified(join(outputDir, model.file), { name: model.file, bytes: model.bytes, sha256: model.sha256 });
};
