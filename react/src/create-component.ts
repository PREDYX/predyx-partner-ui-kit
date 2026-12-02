import { createElement, forwardRef, useCallback, useEffect, useLayoutEffect, useRef, type ForwardRefExoticComponent, type HTMLAttributes, type ReactNode, type Ref, type RefAttributes } from 'react';
import type { ThemeInput } from '@predyxcom/partner-ui-kit';
import { loadKit } from './kit.js';

// useLayoutEffect warns during server rendering; it never runs there anyway.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** Props every wrapped element takes (the kit's shared ones plus ordinary DOM props). */
export interface CommonProps extends Omit<HTMLAttributes<HTMLElement>, 'onChange' | 'onError' | 'onSelect'> {
  /** BCP 47 locale for this element (default: the kit's). */
  locale?: string;
  /** This element's own backend route instead of the kit-wide `baseUrl`. */
  baseUrl?: string;
  /** "light" | "dark" | "auto" or a theme object (CSS variables). */
  theme?: ThemeInput | null;
  children?: ReactNode;
}

export interface ElementSpec {
  tag: string;
  /** prop name -> attribute name (null: property only, e.g. objects). */
  props: Record<string, string | null>;
  /** React callback name -> DOM event name. */
  events: Record<string, string>;
  /** prop name -> the element's property name, where they differ. */
  rename?: Record<string, string>;
}

const COMMON: Record<string, string | null> = { locale: 'locale', baseUrl: 'base-url', theme: null };

/**
 * Wraps a custom element for React 18 and 19:
 * - props listed in the spec are set as element properties (objects, arrays and booleans keep
 *   their type) and, when they are plain values, also rendered as attributes so server HTML
 *   carries them;
 * - kit events (`predyx-*`) are exposed as `onX` callbacks;
 * - the ref is forwarded to the element itself.
 */
export function createComponent<E extends HTMLElement, P extends object>(spec: ElementSpec): ForwardRefExoticComponent<P & CommonProps & RefAttributes<E>> {
  const propMap = { ...COMMON, ...spec.props };
  const Component = forwardRef<E, P & CommonProps>((props, ref) => {
    const node = useRef<E | null>(null);
    const attrs: Record<string, unknown> = {};
    const values: Record<string, unknown> = {};
    const handlers: Record<string, ((e: Event) => void) | undefined> = {};
    let children: ReactNode = null;
    for (const [k, v] of Object.entries(props as Record<string, unknown>)) {
      if (k === 'children') children = v as ReactNode;
      else if (k in spec.events) handlers[k] = v as (e: Event) => void;
      else if (k in propMap) {
        values[k] = v;
        const attr = propMap[k];
        if (attr && v !== undefined && v !== null && v !== false && (typeof v === 'string' || typeof v === 'number' || v === true)) attrs[attr] = v === true ? '' : String(v);
      } else attrs[k] = v;
    }

    // Registers the elements (browser only); they upgrade in place once defined.
    useEffect(() => {
      loadKit().catch(() => undefined);
    }, []);

    // Properties on every render; the element ignores values that did not change.
    useIsoLayoutEffect(() => {
      const el = node.current as unknown as Record<string, unknown> | null;
      if (!el) return;
      for (const [k, v] of Object.entries(values)) {
        const name = spec.rename?.[k] ?? k;
        if (el[name] !== v) el[name] = v;
      }
    });

    const latest = useRef(handlers);
    latest.current = handlers;
    useIsoLayoutEffect(() => {
      const el = node.current;
      if (!el) return;
      const offs = Object.entries(spec.events).map(([prop, name]) => {
        const fn = (e: Event) => latest.current[prop]?.(e);
        el.addEventListener(name, fn);
        return () => el.removeEventListener(name, fn);
      });
      return () => offs.forEach((off) => off());
    }, []);

    const setRef = useCallback(
      (el: E | null) => {
        node.current = el;
        assignRef(ref, el);
      },
      [ref],
    );

    return createElement(spec.tag, { ...attrs, ref: setRef }, children);
  });
  Component.displayName = spec.tag
    .split('-')
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('');
  return Component as unknown as ForwardRefExoticComponent<P & CommonProps & RefAttributes<E>>;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as { current: T | null }).current = value;
}
