import { describe, expect, it } from 'vitest';
import {
    collectLocalLibraryChangePaths,
    isObserverErrorRecord,
    isRelevantLocalLibraryChange,
    summarizeLocalLibraryChanges,
} from '../../../src/utils/localLibraryWatchRecords';

// FileSystemObserver reports every write under a watched root. These cases pin which of them are
// worth an incremental rescan - the filter is what keeps one added song from rescanning twice.

const record = (type: string, ...relativePathComponents: string[]) => ({ type, relativePathComponents });

describe('isRelevantLocalLibraryChange', () => {
    it('keeps audio, lyric and cover files', () => {
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', 'track.mp3'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', 'track.dsf'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', 'track.dff'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('modified', 'Album', 'track.lrc'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('disappeared', 'Album', 'cover.jpg'))).toBe(true);
    });

    it('keeps extension-less entries, which are usually directories', () => {
        expect(isRelevantLocalLibraryChange(record('appeared', 'New Album'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('moved', 'Album', 'Disc 2'))).toBe(true);
    });

    it('keeps a folder whose name looks like an extension', () => {
        // `Vol.1` is a folder, not a `.1` file: appearing and disappearing are decided by the
        // temp-file denylist, not by the audio whitelist.
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', 'Vol.1'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('disappeared', 'Album', 'Vol.1'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('appeared', 'OST.2024'))).toBe(true);
        // A write to the same name is still judged as a file, and `.1` is not one we read.
        expect(isRelevantLocalLibraryChange(record('modified', 'Album', 'Vol.1'))).toBe(false);
    });

    it('keeps an ignore file appearing, but not a write to it', () => {
        expect(isRelevantLocalLibraryChange(record('appeared', '.foliaignore'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('disappeared', '.foliaignore'))).toBe(true);
        expect(isRelevantLocalLibraryChange(record('modified', '.foliaignore'))).toBe(false);
        // OS metadata folders are the exception: they never mean the library changed.
        expect(isRelevantLocalLibraryChange(record('appeared', '.DS_Store'))).toBe(false);
        expect(isRelevantLocalLibraryChange(record('appeared', '.fseventsd'))).toBe(false);
    });

    it('still drops temp files that appear and disappear', () => {
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', 'track.mp3.part'))).toBe(false);
        expect(isRelevantLocalLibraryChange(record('disappeared', 'Album', 'x.crdownload'))).toBe(false);
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', 'x.tmp'))).toBe(false);
    });

    it('keeps records the observer could not describe', () => {
        // `unknown` means the observer lost track; dropping it would lose a real change.
        expect(isRelevantLocalLibraryChange({ type: 'unknown' })).toBe(true);
        expect(isRelevantLocalLibraryChange({ type: 'appeared' })).toBe(true);
        expect(isRelevantLocalLibraryChange(record('appeared'))).toBe(true);
    });

    it('drops editor leftovers and OS metadata, and keeps other writes out of scope', () => {
        expect(isRelevantLocalLibraryChange(record('appeared', '.DS_Store'))).toBe(false);
        expect(isRelevantLocalLibraryChange(record('appeared', 'Album', '~$notes.doc'))).toBe(false);
        expect(isRelevantLocalLibraryChange(record('modified', 'Album', 'track.mp3.part'))).toBe(false);
        // A write to a text file is not a change we read. (One *appearing* still counts: the record
        // cannot say whether `readme.txt` is a file or a folder holding songs.)
        expect(isRelevantLocalLibraryChange(record('modified', 'readme.txt'))).toBe(false);
    });

    it('treats an errored record as a watch failure rather than a change', () => {
        expect(isObserverErrorRecord({ type: 'errored' })).toBe(true);
        expect(isRelevantLocalLibraryChange({ type: 'errored' })).toBe(false);
    });
});

describe('summarizeLocalLibraryChanges', () => {
    it('counts only the records that ask for a rescan', () => {
        expect(summarizeLocalLibraryChanges([
            record('appeared', 'Album', 'a.mp3'),
            record('appeared', 'Album', 'a.mp3.crdownload'),
            record('modified', 'Album', 'a.lrc'),
            record('appeared', '.DS_Store'),
        ])).toEqual({ relevantCount: 2, errored: false });
    });

    it('reports the observation stopping even alongside real changes', () => {
        expect(summarizeLocalLibraryChanges([
            record('appeared', 'Album', 'a.mp3'),
            { type: 'errored' },
        ])).toEqual({ relevantCount: 1, errored: true });
    });

    it('summarises an empty batch as nothing to do', () => {
        expect(summarizeLocalLibraryChanges([])).toEqual({ relevantCount: 0, errored: false });
    });
});

describe('collectLocalLibraryChangePaths', () => {
    it('lists changed paths for appeared and modified records, deduplicated', () => {
        expect(collectLocalLibraryChangePaths([
            record('appeared', 'Disc 1', 'New Track.mp3'),
            record('modified', 'Disc 1', 'Track 01.mp3'),
            record('modified', 'Disc 1', 'Track 01.mp3'),
            record('modified', 'Album', 'Track 01.lrc'),
            record('appeared', '.DS_Store'),
        ])).toEqual({
            relevantCount: 4,
            changedPaths: ['Disc 1/New Track.mp3', 'Disc 1/Track 01.mp3', 'Album/Track 01.lrc'],
            needsFullScan: false,
        });
    });

    it('asks for a full scan when something disappeared or moved', () => {
        expect(collectLocalLibraryChangePaths([
            record('modified', 'Album', 'track.mp3'),
            record('disappeared', 'Album', 'gone.mp3'),
        ])).toMatchObject({ relevantCount: 2, needsFullScan: true });
        expect(collectLocalLibraryChangePaths([
            { type: 'moved', relativePathComponents: ['Album', 'track.mp3'] },
        ])).toMatchObject({ relevantCount: 1, needsFullScan: true });
    });

    it('asks for a full scan when the record cannot name a safe path', () => {
        expect(collectLocalLibraryChangePaths([{ type: 'unknown' }])).toMatchObject({ needsFullScan: true });
        expect(collectLocalLibraryChangePaths([{ type: 'appeared' }])).toMatchObject({ needsFullScan: true });
        expect(collectLocalLibraryChangePaths([
            record('appeared', 'Album', '..', 'escape.mp3'),
        ])).toMatchObject({ needsFullScan: true });
    });

    it('asks for a full scan when an ignore file appears, since it changes rules for a whole subtree', () => {
        expect(collectLocalLibraryChangePaths([
            record('appeared', 'Album', '.foliaignore'),
        ])).toMatchObject({ relevantCount: 1, needsFullScan: true });
    });

    it('reports nothing to do for an empty or irrelevant batch', () => {
        expect(collectLocalLibraryChangePaths([
            record('modified', 'Album', 'notes.txt'),
            record('appeared', 'Album', 'track.part'),
        ])).toEqual({ relevantCount: 0, changedPaths: [], needsFullScan: false });
    });
});
