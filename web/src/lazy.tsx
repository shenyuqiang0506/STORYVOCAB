import {Component, createElement, lazy, useState, type ComponentType, type ReactNode} from 'react';

function buildLazy<T extends ComponentType<any>>(loader: () => Promise<{ default: T }>) {
    return lazy(async () => {
        try {
            return await loader();
        } catch {
            window.reportPageLoad?.('script-retry');
            await new Promise(resolve => setTimeout(resolve, 800));
            try {
                const mod = await loader();
                window.reportPageLoad?.('script-recovered');
                return mod;
            } catch (error) {
                window.reportPageLoad?.('script-failed');
                throw error;
            }
        }
    });
}

const resetters = new Set<() => void>();

export function resetLazyChunks() {
    for (const reset of resetters) reset();
}

// Recreates the underlying React.lazy wrapper on reset so a rejected lazy status never locks the UI.
export function lazyWithRetry<T extends ComponentType<any>>(
    loader: () => Promise<{ default: T }>
): T {
    let Current = buildLazy(loader);
    resetters.add(() => {
        Current = buildLazy(loader);
    });
    function ReloadableLazy(props: any) {
        return createElement(Current, props);
    }
    return ReloadableLazy as unknown as T;
}

export function ChunkBoundary({fallback, onDismiss, children}: {
    fallback?: ReactNode;
    onDismiss?: () => void;
    children: ReactNode;
}) {
    const [attempt, setAttempt] = useState(0);
    return <ChunkBoundaryInner
        key={attempt}
        retried={attempt > 0}
        fallback={fallback}
        onRetry={() => {
            resetLazyChunks();
            setAttempt(n => n + 1);
        }}
        onDismiss={onDismiss}>
        {children}
    </ChunkBoundaryInner>;
}

class ChunkBoundaryInner extends Component<
    {
        retried: boolean;
        fallback?: ReactNode;
        onRetry: () => void;
        onDismiss?: () => void;
        children: ReactNode;
    },
    { failed: boolean }
> {
    state = {failed: false};

    static getDerivedStateFromError() {
        return {failed: true};
    }

    render() {
        if (!this.state.failed) return this.props.children;
        if (this.props.fallback) return this.props.fallback;
        return <div className="notice" role="alert">
            <span>模块加载未完成，请检查网络后重试。</span>{' '}
            {!this.props.retried && <>
                <button type="button" className="text-button" onClick={this.props.onRetry}>重试</button>{' '}
            </>}
            <button type="button" className="text-button" onClick={() => window.location.reload()}>刷新页面</button>
            {this.props.onDismiss && <>
                {' '}
                <button type="button" className="text-button" onClick={() => {
                    resetLazyChunks();
                    this.setState({failed: false});
                    this.props.onDismiss?.();
                }}>关闭</button>
            </>}
        </div>;
    }
}
