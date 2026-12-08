import { Component, type ErrorInfo, type ReactNode } from 'react';

// src/components/system/ErrorBoundary.tsx
// 兜底：一处渲染抛错不要连带整棵树。
//
// 为什么需要它：这棵树里没有别的 error boundary，所以任何一个组件在渲染期抛错（哪怕只是一张卡的
// 词云算法撞了个空值），React 会把整个根卸掉 —— 用户看到的是整片黑、连悬浮播放器都没了。排查时
// 那种画面还会被误当成「渲染卡死」。有了这层，出问题的那一块画占位，其它照常。
//
// 用法：包住「一个自成一体的块」（一张卡、一个面），而不是包住整个应用；根上再包一层做最后一道
// 保险（fallback 给一句人话 + 重新加载）。

export type ErrorBoundaryProps = {
    children: ReactNode;
    /** 出错时画什么。给函数可以拿到错误本身（排查时有用）。 */
    fallback?: ReactNode | ((error: Error) => ReactNode);
    /** 变了就清掉错误、重新渲染一次子树（比如数据源换了）。 */
    resetKey?: unknown;
    /** 日志里的名字：能一眼看出是哪一块炸了。 */
    label?: string;
};

type ErrorBoundaryState = {
    error: Error | null;
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo): void {
        // 行首要一个静态的 [模块名]，所以模块名写死在开头，具体 label 放在括号里。
        console.error(`[ErrorBoundary] a subtree failed to render (${this.props.label ?? 'no label'}):`, error, info.componentStack);
    }

    componentDidUpdate(previous: ErrorBoundaryProps): void {
        if (this.state.error && previous.resetKey !== this.props.resetKey) {
            this.setState({ error: null });
        }
    }

    render(): ReactNode {
        const { error } = this.state;
        if (!error) return this.props.children;
        const { fallback } = this.props;
        if (typeof fallback === 'function') return fallback(error);
        if (fallback !== undefined) return fallback;
        return null;
    }
}

export default ErrorBoundary;
