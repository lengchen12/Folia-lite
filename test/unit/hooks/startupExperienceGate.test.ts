import { describe, expect, it } from 'vitest';
import { resolveStartupExperienceStep } from '../../../src/hooks/useStartupExperienceGate';

// test/unit/hooks/startupExperienceGate.test.ts

const readyState = {
    isCurrentRelease: true,
    hasSeenPonder: false,
    hasFinishedThisRelease: false,
    hasChosenPlaybackEntryView: false,
    needsLibrarySuitePrompt: false,
    isPlaybackEntryViewPromptOpen: false,
    isPonderOnboardingOpen: false,
};

describe('startup experience gate', () => {
    it('orders the playback entry choice, then Ponder onboarding', () => {
        expect(resolveStartupExperienceStep(readyState)).toBe('playback-entry-view');

        expect(resolveStartupExperienceStep({
            ...readyState,
            hasChosenPlaybackEntryView: true,
        })).toBe('ponder');
    });

    it('waits for each blocking surface to close before advancing', () => {
        expect(resolveStartupExperienceStep({
            ...readyState,
            isPlaybackEntryViewPromptOpen: true,
        })).toBeNull();

        expect(resolveStartupExperienceStep({
            ...readyState,
            hasChosenPlaybackEntryView: true,
            isPonderOnboardingOpen: true,
        })).toBeNull();
    });

    it('does nothing once the sequence has finished for this release', () => {
        expect(resolveStartupExperienceStep({
            ...readyState,
            hasSeenPonder: true,
            hasFinishedThisRelease: true,
        })).toBeNull();
    });

    it('shows Ponder only once per install', () => {
        const upgraded = { ...readyState, hasChosenPlaybackEntryView: true, hasSeenPonder: true };
        expect(resolveStartupExperienceStep(upgraded)).toBeNull();
    });

    it('stays quiet on builds that do not auto-open the sequence', () => {
        expect(resolveStartupExperienceStep({ ...readyState, isCurrentRelease: false })).toBeNull();
    });

    // 2026-10-10：「资料库界面」那一页每个安装都问一次，不看版本。
    it('asks for the library interface once on every install, whatever the release', () => {
        const owed = { ...readyState, needsLibrarySuitePrompt: true };
        expect(resolveStartupExperienceStep(owed)).toBe('playback-entry-view');
        // 答过旧版单页提问、这一版的流程也走完了的老安装：仍然问一次。
        const answered = { ...owed, hasChosenPlaybackEntryView: true, hasSeenPonder: true, hasFinishedThisRelease: true };
        expect(resolveStartupExperienceStep(answered)).toBe('playback-entry-view');
        // 不是自动弹发版说明的那一版也问。
        expect(resolveStartupExperienceStep({ ...owed, isCurrentRelease: false, hasChosenPlaybackEntryView: true })).toBe('playback-entry-view');
        // 问过就不再问；开着时等它关。
        expect(resolveStartupExperienceStep({ ...answered, needsLibrarySuitePrompt: false })).toBeNull();
        expect(resolveStartupExperienceStep({ ...answered, isPlaybackEntryViewPromptOpen: true })).toBeNull();
    });
});
