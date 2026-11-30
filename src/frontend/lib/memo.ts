// Shallow-compare memo for function components (preact/compat is avoided: it rewires onChange to onInput).
import { Component, h, type ComponentType, type FunctionComponent } from 'preact';

export function memo<P extends object>(Inner: FunctionComponent<P>): ComponentType<P> {
    class Memo extends Component<P> {
        shouldComponentUpdate(next: P): boolean {
            const a = this.props as Record<string, unknown>;
            const b = next as Record<string, unknown>;
            const keys = Object.keys(b);
            if (keys.length !== Object.keys(a).length) return true;
            return keys.some((key) => !Object.is(a[key], b[key]));
        }
        render() {
            return h(Inner as FunctionComponent<any>, this.props);
        }
    }
    return Memo as unknown as ComponentType<P>;
}
