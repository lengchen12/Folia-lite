// src/library/suites/bravais/middleBar/GreetingHero.tsx
//
// 问候区：一张专辑封面 + 一张「往下彻底透明」的遮罩。
//
// 三条硬规则（都是返工换来的）：
// 1) **不许压黑**。图片自己淡到 opacity 0，透出的是面板原有的底（光斑 / 星点都在）；
//    垫一层不透明「同色 veil」会在接缝处留一条硬边，实测能差出 1 个色阶以上。
// 2) 遮罩的最后几档必须落到透明，而不是落到某个写死的 #0c0a16——浅色主题会立刻露缝。
// 3) 文字只压在图片已经压暗的那一段，不压脸。
//
// 竖版/横板共用，靠 `variant` 换类名，几何全在 middleBar.css 里。

import { SparkleGlyph } from './art';
import { useClock } from './useClock';
import type { HeroChrome } from './middleBarTypes';

type GreetingHeroProps = {
    hero: HeroChrome;
    variant: 'panel' | 'bar';
};

export function GreetingHero({ hero, variant }: GreetingHeroProps) {
    // 横竖都要：12:34 | 晚上好。
    const clock = useClock();
    return (
        <div className={`mb-hero mb-hero--${variant}`}>
            {hero.coverUrl ? (
                <img className="mb-hero__cover" src={hero.coverUrl} alt="" draggable={false} />
            ) : null}
            <span className="mb-hero__scrim" aria-hidden="true" />
            <span className="mb-hero__spark" aria-hidden="true">
                <SparkleGlyph size={16} />
            </span>

            <div className="mb-hero__inner">
                <p className="mb-hero__greet">
                    {clock ? (
                        <>
                            <time className="mb-hero__clock" dateTime={clock}>{clock}</time>
                            <span className="mb-hero__clock-sep" aria-hidden="true">|</span>
                        </>
                    ) : null}
                    {hero.greeting}
                </p>
                <span className="mb-hero__arc" aria-hidden="true">
                    <ArcGlyph />
                </span>
                <blockquote className="mb-hero__quote">
                    <span className="mb-hero__mark mb-hero__mark--open" aria-hidden="true">
                        “
                    </span>
                    <span className="mb-hero__text">{hero.quote}</span>
                    <span className="mb-hero__mark mb-hero__mark--close" aria-hidden="true">
                        ”
                    </span>
                </blockquote>
            </div>
        </div>
    );
}

/** 问候语下面那道弧（对应素材 greeting-underline.svg）。描边走 currentColor，颜色由 CSS 给。 */
function ArcGlyph() {
    return (
        <svg viewBox="0 0 220 28" width="220" height="28" fill="none" aria-hidden="true">
            <path
                d="M6 19.5C46 15.4 104 10.8 214 7.4"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                opacity="0.85"
            />
            <path
                d="M18 25C58 21.4 112 17.4 206 13.4"
                stroke="currentColor"
                strokeWidth="1"
                strokeLinecap="round"
                opacity="0.32"
            />
        </svg>
    );
}
