import { PointerEvent, useRef, useState } from "react";
type Bounds = {
  left: number;
  top: number;
  width: number;
  height: number;
};
export function useMarquee(
  choose: (ids: string[], lead: string) => void,
  seek: (position: number) => void,
  off: number,
  scale: number,
  length: number,
) {
  const [armed, arm] = useState(false),
    [bounds, draw] = useState<Bounds | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    active: boolean;
    pointer: number;
  } | null>(null);
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!armed && target?.closest(".clip")) return;
    if (!target?.closest(".lane")) return;
    e.stopPropagation();
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      active: false,
      pointer: e.pointerId,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = drag.current;
    if (!g || g.pointer !== e.pointerId) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left)),
      y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    if (!g.active && Math.hypot(x - g.x, y - g.y) < 4) return;
    g.active = true;
    const left = Math.min(g.x, x),
      top = Math.min(g.y, y),
      right = Math.max(g.x, x),
      bottom = Math.max(g.y, y);
    draw({
      left,
      top,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top),
    });
    const hits = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>(".clip[data-id]"),
    )
      .filter((el) => {
        const c = el.getBoundingClientRect();
        return (
          c.left <= r.left + right &&
          c.right >= r.left + left &&
          c.top <= r.top + bottom &&
          c.bottom >= r.top + top
        );
      })
      .map((el) => el.dataset.id!);
    choose(hits, hits.at(-1) ?? "");
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const g = drag.current;
    if (!g || g.pointer !== e.pointerId) return;
    move(e);
    if (!g.active) {
      choose([], "");
      seek(Math.min(length, Math.max(0, Math.round(off + g.x * scale))));
    }
    drag.current = null;
    draw(null);
    arm(false);
  }
  function cancel() {
    drag.current = null;
    draw(null);
    arm(false);
  }
  return { armed, arm, bounds, begin, move, finish, cancel };
}
