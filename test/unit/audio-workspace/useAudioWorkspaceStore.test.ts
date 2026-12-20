import { beforeEach, describe, expect, it } from 'vitest';
import {
    AUDIO_WORKSPACE_SECTIONS,
    closeAudioWorkspace,
    openAudioWorkspace,
    setAudioWorkspaceSection,
    useAudioWorkspaceStore,
} from '../../../src/stores/useAudioWorkspaceStore';

const reset = () => {
    useAudioWorkspaceStore.setState({ open: false, section: 'listening' });
};

describe('the audio workspace', () => {
    beforeEach(reset);

    it('starts closed on the first section', () => {
        reset();
        expect(useAudioWorkspaceStore.getState().open).toBe(false);
        expect(useAudioWorkspaceStore.getState().section).toBe('listening');
    });

    it('opens on the requested section and remembers it', () => {
        openAudioWorkspace('inspect');
        expect(useAudioWorkspaceStore.getState().open).toBe(true);
        expect(useAudioWorkspaceStore.getState().section).toBe('inspect');
    });

    it('opens on listening when no section is asked for, keeping a deep link intact', () => {
        openAudioWorkspace();
        expect(useAudioWorkspaceStore.getState().section).toBe('listening');
        expect(useAudioWorkspaceStore.getState().open).toBe(true);
    });

    it('switches sections without closing the window', () => {
        openAudioWorkspace('listening');
        setAudioWorkspaceSection('flow');
        expect(useAudioWorkspaceStore.getState().open).toBe(true);
        expect(useAudioWorkspaceStore.getState().section).toBe('flow');
    });

    it('closes without losing the section it was left on', () => {
        openAudioWorkspace('output');
        closeAudioWorkspace();
        expect(useAudioWorkspaceStore.getState().open).toBe(false);
        expect(useAudioWorkspaceStore.getState().section).toBe('output');
    });

    it('names the seven sections in the order the rail draws them', () => {
        expect(AUDIO_WORKSPACE_SECTIONS).toEqual(['listening', 'loudness', 'remix', 'flow', 'inspect', 'output', 'batch']);
    });
});
