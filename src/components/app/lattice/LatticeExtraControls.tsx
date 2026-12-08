import { useTranslation } from 'react-i18next';
import { usePlayerChromeSettingsStore } from '../../../stores/usePlayerChromeSettingsStore';
import { resolvePlayerControlSlot, type PlayerControlSlotActionId } from '../../floating-player/playerControlSlotActions';
import { useLatticePlaybackActions } from './LatticePlaybackProvider';
import { RatingHeart } from '../../ui/RatingHeart';

// src/components/app/lattice/LatticeExtraControls.tsx
// Transport and the main bar's configured slots share their handlers, icons and availability.
export default function LatticeExtraControls({ disabled }: { disabled: boolean }) {
    const { t } = useTranslation();
    const context = useLatticePlaybackActions();
    // 这个窄条只放得下四颗：上一首、用户配的前两颗、下一首。顺序与胶囊一致，不多做一套规则。
    const slots = usePlayerChromeSettingsStore(state => state.playerControlSlots);
    const actions: PlayerControlSlotActionId[] = ['prev', slots[0], slots[1], 'next'];
    return <div className="lattice-chrome-actions">
        {actions.map((action, index) => {
            const slot = resolvePlayerControlSlot(action, context);
            const Icon = slot.icon;
            return <button key={index} type="button" data-action={action} className={slot.active ? 'is-active' : ''}
                disabled={disabled || slot.disabled} onClick={() => slot.onActivate()}
                aria-label={t(slot.labelKey)} title={t(slot.labelKey)}
                aria-pressed={action === 'loop' || action === 'like' ? slot.active : undefined}>
                {action === 'like' ? <RatingHeart rating={context.songRating} size={20} /> : <Icon size={20} fill={slot.filled ? 'currentColor' : 'none'} />}
            </button>;
        })}

    </div>;
}
