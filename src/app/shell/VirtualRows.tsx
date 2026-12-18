import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';

/** Lists with at most this many rows are drawn whole (small projects look and behave exactly as before). */
export const VIRTUAL_FROM = 200;

interface Props extends Omit<HTMLAttributes<HTMLUListElement>, 'children'> {
  count: number;
  /** Every row is exactly this tall, in pixels. */
  rowHeight: number;
  /** Renders row `i`; it should be an <li> (or role="row" element) of exactly `rowHeight`. */
  row: (i: number) => ReactNode;
  /** Rows drawn beyond each edge of the visible area. */
  overscan?: number;
}

/**
 * A list that only puts the rows in view (plus a margin) in the page once it is long. Thousands of rows in the DOM
 * make every click that re-renders them, and every style and layout pass, take hundreds of milliseconds. The list
 * scrolls inside its nearest scrollable ancestor (e.g. a ScrollArea), so it fits in where a plain <ul> was.
 */
export function VirtualRows({ count, rowHeight, row, overscan = 16, style, ...rest }: Props) {
  const ref = useRef<HTMLUListElement>(null);
  const virtual = count > VIRTUAL_FROM;
  const [range, setRange] = useState<[number, number]>([0, Math.min(count, 60)]);

  useLayoutEffect(() => {
    if (!virtual) return;
    const list = ref.current;
    const scroller = list && scrollParent(list);
    if (!list || !scroller) return;
    const update = () => {
      const top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const first = Math.max(0, Math.floor(-top / rowHeight) - overscan);
      const last = Math.min(count, Math.ceil((-top + scroller.clientHeight) / rowHeight) + overscan);
      setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [virtual, count, rowHeight, overscan]);

  // Keep the range valid when the list shrinks.
  useEffect(() => {
    if (virtual && range[1] > count) setRange(([a]) => [Math.min(a, count), count]);
  }, [virtual, count, range]);

  if (!virtual) {
    return (
      <ul ref={ref} style={style} {...rest}>
        {Array.from({ length: count }, (_, i) => row(i))}
      </ul>
    );
  }
  const [first, last] = [Math.min(range[0], count), Math.min(range[1], count)];
  return (
    <ul ref={ref} style={{ ...style, boxSizing: 'border-box', height: count * rowHeight, paddingTop: first * rowHeight }} {...rest}>
      {Array.from({ length: last - first }, (_, k) => row(first + k))}
    </ul>
  );
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}
