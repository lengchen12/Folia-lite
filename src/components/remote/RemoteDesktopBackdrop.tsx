import React, { useEffect, useRef, useState } from 'react';

// src/components/remote/RemoteDesktopBackdrop.tsx
// The mini player's fourth background shows what is really behind it: the display is captured, the
// part of it that this window covers is cropped out, and that is painted inside the card. The glass
// over it bends those pixels for real — other applications included — which a painted light field
// can never do. The window keeps itself out of its own capture (setContentProtection), or the card
// would film itself and the picture would fold into itself.

/** How often the captured frame is copied onto the canvas. */
const FRAME_MS = 70;
/** How often the crop is re-read, since the window can be dragged anywhere. */
const CROP_MS = 600;

type ScreenFrame = {
    window: { x: number; y: number; width: number; height: number };
    display: { x: number; y: number; width: number; height: number };
    scaleFactor: number;
};

const RemoteDesktopBackdrop: React.FC = () => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let disposed = false;
        let frameTimer = 0;
        let cropTimer = 0;
        let stream: MediaStream | null = null;
        let crop: ScreenFrame | null = null;

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;

        const readCrop = () => {
            const bridge = window.electron;
            if (!bridge?.getRemoteControlScreenFrame) {
                return;
            }
            void bridge.getRemoteControlScreenFrame().then((next) => {
                if (!disposed && next) {
                    crop = next;
                }
            }).catch(() => undefined);
        };

        const paint = () => {
            const canvas = canvasRef.current;
            if (!canvas || !crop || video.videoWidth <= 0) {
                return;
            }
            const context = canvas.getContext('2d');
            if (!context) {
                return;
            }
            const box = canvas.getBoundingClientRect();
            if (box.width < 2 || box.height < 2) {
                return;
            }
            // The frame is in the display's physical pixels; the page is in its own.
            const ratio = video.videoWidth / crop.display.width;
            const scale = Math.min(2, window.devicePixelRatio || 1);
            const width = Math.max(1, Math.round(box.width * scale));
            const height = Math.max(1, Math.round(box.height * scale));
            if (canvas.width !== width) {
                canvas.width = width;
            }
            if (canvas.height !== height) {
                canvas.height = height;
            }
            let sx = (crop.window.x + box.left - crop.display.x) * ratio;
            let sy = (crop.window.y + box.top - crop.display.y) * ratio;
            let sw = box.width * ratio;
            let sh = box.height * ratio;
            // A window at the edge of its display asks for pixels that are not in the frame.
            if (sx < 0) {
                sw += sx;
                sx = 0;
            }
            if (sy < 0) {
                sh += sy;
                sy = 0;
            }
            sw = Math.min(sw, video.videoWidth - sx);
            sh = Math.min(sh, video.videoHeight - sy);
            if (sw <= 1 || sh <= 1) {
                return;
            }
            context.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
        };

        const start = async () => {
            const bridge = window.electron;
            if (!bridge?.getRemoteControlScreenFrame) {
                setFailed(true);
                return;
            }
            try {
                await bridge.setRemoteControlExcludedFromCapture(true);
                const constraints = {
                    audio: false,
                    video: { mandatory: { chromeMediaSource: 'desktop' } },
                } as unknown as MediaStreamConstraints;
                stream = await navigator.mediaDevices.getUserMedia(constraints);
                if (disposed) {
                    stream.getTracks().forEach(track => track.stop());
                    return;
                }
                video.srcObject = stream;
                await video.play();
                readCrop();
                frameTimer = window.setInterval(paint, FRAME_MS);
                cropTimer = window.setInterval(readCrop, CROP_MS);
            } catch {
                if (!disposed) {
                    setFailed(true);
                }
            }
        };

        void start();

        return () => {
            disposed = true;
            window.clearInterval(frameTimer);
            window.clearInterval(cropTimer);
            stream?.getTracks().forEach(track => track.stop());
            video.srcObject = null;
            void window.electron?.setRemoteControlExcludedFromCapture(false);
        };
    }, []);

    return <canvas ref={canvasRef} className="remote-desktop" data-failed={failed} aria-hidden />;
};

export default RemoteDesktopBackdrop;
