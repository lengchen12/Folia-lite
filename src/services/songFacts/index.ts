// src/services/songFacts
//
// One feature directory: what a song says about itself (labels, cover, duration), whether it can
// play, and the keys its derived files are cached under. Everything here reads the library record
// only — no provider, no network — so the app's display code no longer depends on the online layer.

export * from './labels';
export * from './availability';
export * from './resourceKeys';
export * from './pageUrl';
