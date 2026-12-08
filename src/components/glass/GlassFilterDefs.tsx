// 0×0 的 SVG，只装一条滤镜。放进玻璃容器内部，不占布局。
// 链路：位移图 → 抹软（否则最近邻采样会出阶梯）→ 沿梯度弯折 → 再柔化一点。

const PREFIX = 'glass';

export interface GlassFilterDefsProps {
    id: string;
    mapUrl: string;
    width: number;
    height: number;
    strength: number;
    soften: number;
}

// stdDeviation 必须是正数：0 会让整条滤镜被判非法，backdrop-filter 直接失效。
const safeSigma = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0.01);

export function GlassFilterDefs({ id, mapUrl, width, height, strength, soften }: GlassFilterDefsProps) {
    return (
        <svg
            aria-hidden
            data-glass-defs
            width={0}
            height={0}
            style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, pointerEvents: 'none' }}
        >
            <filter
                id={id}
                filterUnits="userSpaceOnUse"
                primitiveUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={width}
                height={height}
                colorInterpolationFilters="sRGB"
            >
                <feImage
                    href={mapUrl}
                    x={0}
                    y={0}
                    width={width}
                    height={height}
                    preserveAspectRatio="none"
                    result={`${PREFIX}-map`}
                />
                <feGaussianBlur in={`${PREFIX}-map`} stdDeviation={1.6} edgeMode="duplicate" result={`${PREFIX}-softmap`} />
                <feDisplacementMap
                    in="SourceGraphic"
                    in2={`${PREFIX}-softmap`}
                    scale={strength * 2}
                    xChannelSelector="R"
                    yChannelSelector="G"
                    result={`${PREFIX}-bent`}
                />
                <feGaussianBlur in={`${PREFIX}-bent`} stdDeviation={safeSigma(soften)} edgeMode="duplicate" />
            </filter>
        </svg>
    );
}
