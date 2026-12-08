import type { BravaisListUnresolved } from './bravaisSeamModels';

// src/library/suites/bravais/BravaisUnresolvedRows.tsx
// 歌单里认不出来的条目（M3-09）：列表末尾的灰行。不是曲目，不进墙、不进列表的 items——
// 因此不可播放、不可选中；每行只有「选择文件」（还没有系统文件选择器接口，先禁用占位）与「删除」。

const BravaisUnresolvedRows: React.FC<{ model: BravaisListUnresolved }> = ({ model }) => (
    <div className="bravais-unresolved" data-playlist-unresolved={model.rows.length}>
        {model.rows.map(row => (
            <div
                key={row.path}
                className="bravais-unresolved__row"
                data-playlist-unresolved-row={row.path}
            >
                <span className="bravais-unresolved__label" title={row.path}>
                    {`— · ${model.notFoundLabel} · ${row.label}`}
                    {row.hint ? <span className="bravais-unresolved__hint">{` · ${row.hint}`}</span> : null}
                </span>
                <span className="bravais-unresolved__actions">
                    <button
                        type="button"
                        className="bravais-unresolved__action"
                        disabled
                        title={model.selectFileUnavailableLabel}
                    >
                        {model.selectFileLabel}
                    </button>
                    <button
                        type="button"
                        className="bravais-unresolved__action is-danger"
                        onClick={() => model.onRemove(row.path)}
                    >
                        {model.removeLabel}
                    </button>
                </span>
            </div>
        ))}
    </div>
);

export default BravaisUnresolvedRows;
