// src/types/lucideIconNode.d.ts
//
// lucide-react 的图标组件只导出 React 组件，路径数据藏在每个图标模块的 __iconData 里。
// 圆盘要把 lucide 的形状「挖」进实心圆当孔，就必须拿到那份节点数据（而不是再手抄一遍 path，
// 抄了就会和图标库各自漂移）。这里给深导入补一个最小声明，只声明我们用到的那一个字段。
//
// 注意：只允许从 'lucide-react/dist/esm/icons/<name>.mjs' 这种深路径取 __iconData，
// 不要用它渲染，渲染仍然走 <Heart /> 这些组件（同一份数据，两种用法）。
declare module 'lucide-react/dist/esm/icons/*.mjs' {
    export type LucideIconNode = readonly [string, Readonly<Record<string, string | number>>];

    export const __iconData: {
        readonly name: string;
        readonly size: number;
        readonly node: readonly LucideIconNode[];
        readonly aliases?: readonly string[];
    };
}
