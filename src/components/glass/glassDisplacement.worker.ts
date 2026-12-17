// 位移图的生成 + PNG 编码挪到 Worker：一张 500×500 的图在窗口线程上要 ~80 ms，
// 开设置的第一帧就被它拖成几十毫秒的长任务。这里只算纯数据（SDF + 噪声 + 像素）
// 并用 OffscreenCanvas 编码回 data URL，主线程只负责把结果塞进缓存。

import { buildDisplacementField, buildDisplacementImageData } from './glassDisplacement';

interface DisplacementWorkerRequest {
    id: number;
    options: {
        width: number;
        height: number;
        radius: number;
        bevel: number;
        warp: number;
        scale: number;
    };
}

interface DisplacementWorkerResponse {
    id: number;
    dataUrl?: string;
    error?: string;
}

/** 分块拼 base64，避免 String.fromCharCode(...大数组) 的调用栈上限。 */
const toBase64 = (bytes: Uint8Array): string => {
    const chunk = 0x8000;
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunk) as unknown as number[]);
    }
    return btoa(binary);
};

self.onmessage = async (event: MessageEvent<DisplacementWorkerRequest>) => {
    const { id, options } = event.data;
    try {
        const field = buildDisplacementField(options);
        const pixels = buildDisplacementImageData(field, options.scale);
        const canvas = new OffscreenCanvas(pixels.width, pixels.height);
        const context = canvas.getContext('2d');
        if (!context) {
            throw new Error('glassDisplacement: 2d context unavailable');
        }
        const image = context.createImageData(pixels.width, pixels.height);
        image.data.set(pixels.data);
        context.putImageData(image, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const response: DisplacementWorkerResponse = {
            id,
            dataUrl: `data:image/png;base64,${toBase64(bytes)}`,
        };
        self.postMessage(response);
    } catch (error) {
        const response: DisplacementWorkerResponse = {
            id,
            error: error instanceof Error ? error.message : String(error),
        };
        self.postMessage(response);
    }
};
