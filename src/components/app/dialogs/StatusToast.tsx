import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Sparkles, X } from 'lucide-react';
import { motion, useIsPresent } from 'framer-motion';
import { useReducedMotionFor } from '../../../hooks/useReducedMotionFor';
import { usePlayerOverlayObstacle } from '../../../hooks/usePlayerOverlayLayout';
import { holdStatusMessage, setStatusMessage } from '../../../stores/useStatusMessageStore';
import type { AppStatusToast } from './buildAppDialogsModel';
import { LoadingBars } from '../../shared/LoadingBars';
import { useGlassSurface } from '../../glass/useGlassSurface';
import './statusToast.css';

// src/components/app/dialogs/StatusToast.tsx
// The app's toast, one line inside a themed card: a rounded mark holding the type's icon (or the
// platform's mark), what happened, what to do, the platform's code, the buttons, and — unless the
// message stays until something else replaces it — a close button. While the pointer or the focus
// rests on it, a second line opens with the platform's whole words and the time left, and its display
// time stands still (runStatusMessageTime). In a count down the action button fills over the whole
// time; when it is full the action happens on its own. Each keyed toast retains its own
// player-overlay obstacle until AnimatePresence finishes its exit.

// How long the pointer rests before the second line opens, and is away before it closes.
const OPEN_AFTER_MS = 120;
const CLOSE_AFTER_MS = 300;
const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
const EASE_IN = [0.4, 0, 1, 1] as const;

type ToastTone = 'error' | 'success' | 'info';

export const StatusToast: React.FC<{ toast: AppStatusToast }> = ({ toast }) => {
    const { t } = useTranslation();
    const calm = useReducedMotionFor('uiMicroMotion');
    const isPresent = useIsPresent();
    const { ref: toastLayoutRef, invalidate: invalidateLayout } = usePlayerOverlayObstacle('status-toast', 'notification');
    const { quote, countdown, isDaylight } = toast;

    // A quote without a code of its own is all in the chip, unless the chip had to cut it short.
    const chipRef = useRef<HTMLSpanElement>(null);
    // toast 自己就是一块小玻璃；它排在胶囊和浮层面板之后（priority 2），
    // 所以两者同时在时它会先让出预算、退回 CSS 里的模糊。
    const glassRef = useRef<HTMLElement | null>(null);
    const glass = useGlassSurface({
        preset: 'toast',
        targetRef: glassRef,
        daylight: isDaylight,
    });
    const [chipCut, setChipCut] = useState(false);
    useLayoutEffect(() => {
        const chip = chipRef.current;
        setChipCut(Boolean(chip && chip.scrollWidth > chip.clientWidth + 1));
    }, [quote?.text, quote?.code]);
    const quoteHasMore = Boolean(quote && (quote.code ? quote.text !== quote.code : chipCut));
    const opens = quoteHasMore || Boolean(countdown);

    const [open, setOpen] = useState(false);
    const openTimer = useRef<number | null>(null);
    useEffect(() => () => {
        if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    }, []);
    const rest = (on: boolean) => {
        if (!isPresent) return;
        holdStatusMessage(on);
        if (openTimer.current !== null) window.clearTimeout(openTimer.current);
        openTimer.current = opens ? window.setTimeout(() => setOpen(on), on ? OPEN_AFTER_MS : CLOSE_AFTER_MS) : null;
    };

    const cancel = toast.onCancel && toast.cancelLabel ? toast.onCancel : undefined;
    const action = toast.onAction && toast.actionLabel ? toast.onAction : undefined;
    // A loader ends on its own and a message that stays waits for the next one; those two do not need a way out.
    const closeable = !toast.persistent && toast.activity !== 'loading';
    // 图标砖的色调跟着这一条的结果走；加载中与普通提示用主题色。
    const tone: ToastTone = toast.activity === 'error' || toast.type === 'error'
        ? 'error'
        : toast.activity === 'success' || toast.type === 'success'
            ? 'success'
            : 'info';
    const close = () => setStatusMessage(null);

    return (
        <motion.div
            ref={(element) => {
                toastLayoutRef(element);
                glassRef.current = element;
            }}
            data-glass={glass.on ? 'on' : 'off'}
            data-tone={tone}
            style={glass.on ? glass.style : undefined}
            onUpdate={invalidateLayout}
            initial={calm ? { opacity: 0 } : { opacity: 0, y: -18 }}
            animate={calm ? { opacity: 1, transition: { duration: 0.15 } } : { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE_OUT } }}
            exit={calm ? { opacity: 0, transition: { duration: 0.15 } } : { opacity: 0, y: -10, transition: { duration: 0.22, ease: EASE_IN } }}
            className={`status-toast${toast.activity ? ' has-activity' : ''}${isDaylight ? ' is-daylight' : ''}${cancel || action ? ' has-buttons' : ''}${open ? ' is-open' : ''}${calm ? ' is-calm' : ''}${isPresent ? '' : ' is-leaving'}`}
            role={toast.activity ? 'status' : undefined}
            aria-live={toast.activity ? 'polite' : undefined}
            onPointerEnter={() => rest(true)}
            onPointerLeave={() => rest(false)}
            onFocus={() => rest(true)}
            onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) rest(false);
            }}
        >
            <div className="status-toast-line">
                {/* The mark is a rounded square in the tone's tint; the icon inside carries the tone's colour. */}
                <span className="status-toast-mark" aria-hidden>
                    {toast.activity ? <LoadingBars size={22} status={toast.activity} />
                        : toast.type === 'error'
                            ? <AlertCircle size={18} className="status-toast-icon" />
                            : toast.type === 'success'
                                ? <CheckCircle2 size={18} className="status-toast-icon" />
                                : <Sparkles size={18} className="status-toast-icon" />}
                </span>
                <span className="status-toast-title">{toast.text}</span>
                {toast.note && (
                    <>
                        <span aria-hidden className="status-toast-sep" />
                        <span className="status-toast-note">{toast.note}</span>
                    </>
                )}
                {quote && <span ref={chipRef} className="status-toast-chip">{quote.code ?? quote.text}</span>}
                {(cancel || action) && (
                    <span className="status-toast-buttons">
                        {cancel && (
                            <button type="button" onClick={cancel} className="status-toast-button is-ghost">
                                {toast.cancelLabel}
                            </button>
                        )}
                        {action && (countdown ? (
                            <button type="button" onClick={action} aria-label={`${toast.actionLabel} ${countdown.text}`} className="status-toast-button is-skip">
                                <span>
                                    {toast.actionLabel}
                                    <span className="status-toast-seconds">{countdown.seconds}</span>
                                </span>
                                <span aria-hidden className="status-toast-fill" style={{ animationDuration: `${countdown.totalMs}ms` }}>
                                    {toast.actionLabel}
                                </span>
                            </button>
                        ) : (
                            <button type="button" onClick={action} className="status-toast-button is-primary">
                                {toast.actionIcon && <toast.actionIcon size={14} className="status-toast-action-icon" />}
                                {toast.actionLabel}
                            </button>
                        ))}
                    </span>
                )}
                {closeable && (
                    <button type="button" onClick={close} className="status-toast-close" aria-label={t('common.close')} title={t('common.close')}>
                        <X size={13} />
                    </button>
                )}
            </div>
            {opens && (
                <div className="status-toast-more">
                    <div className="status-toast-more-in">
                        <div className="status-toast-more-row">
                            {quoteHasMore && <span className="status-toast-quote">“{quote?.text}”</span>}
                            {countdown && <span className="status-toast-countdown">{countdown.text}</span>}
                        </div>
                    </div>
                </div>
            )}
        </motion.div>
    );
};
