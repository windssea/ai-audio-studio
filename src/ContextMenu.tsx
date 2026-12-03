import {
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ChevronRight, Check } from "lucide-react";

export type ContextMenuEntry =
  | { type: "separator"; id?: string }
  | {
      type?: "item";
      id: string;
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      disabled?: boolean;
      disabledReason?: string;
      danger?: boolean;
      checked?: boolean;
      accent?: string;
      action?: () => void;
      children?: ContextMenuEntry[];
    };

export type ContextMenuState = {
  x: number;
  y: number;
  zone: string;
  items: ContextMenuEntry[];
};

const MARGIN = 8;

function enabledIndices(items: ContextMenuEntry[]) {
  const out: number[] = [];
  items.forEach((item, index) => {
    if (item.type !== "separator" && !item.disabled) out.push(index);
  });
  return out;
}

export function ContextMenu({
  menu,
  close,
}: {
  menu: ContextMenuState;
  close: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const [active, setActive] = useState<number>(() => {
    const enabled = enabledIndices(menu.items);
    return enabled[0] ?? -1;
  });
  const [openSub, setOpenSub] = useState<number | null>(null);
  const [subActive, setSubActive] = useState<number>(-1);
  const [subPos, setSubPos] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });
  const closeSubTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSubTimer = () => {
    if (closeSubTimer.current !== null) {
      clearTimeout(closeSubTimer.current);
      closeSubTimer.current = null;
    }
  };

  useEffect(() => {
    clearSubTimer();
    const enabled = enabledIndices(menu.items);
    setActive(enabled[0] ?? -1);
    setOpenSub(null);
    setSubActive(-1);
    return () => clearSubTimer();
  }, [menu]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(MARGIN, window.innerWidth - rect.width - MARGIN);
    const maxY = Math.max(MARGIN, window.innerHeight - rect.height - MARGIN);
    const left = Math.max(MARGIN, Math.min(menu.x, maxX));
    const top = Math.max(MARGIN, Math.min(menu.y, maxY));
    setPos({ left, top });
  }, [menu]);

  useLayoutEffect(() => {
    if (openSub === null || !rootRef.current || !subRef.current) return;
    const parentRow = rootRef.current.querySelector<HTMLElement>(
      `[data-row-index="${openSub}"]`,
    );
    if (!parentRow) return;
    const pRect = parentRow.getBoundingClientRect();
    const sRect = subRef.current.getBoundingClientRect();
    let left = pRect.right - 2;
    if (left + sRect.width + MARGIN > window.innerWidth) {
      left = Math.max(MARGIN, pRect.left - sRect.width + 2);
    }
    let top = pRect.top - 4;
    if (top + sRect.height + MARGIN > window.innerHeight) {
      top = Math.max(MARGIN, window.innerHeight - sRect.height - MARGIN);
    }
    setSubPos({ left, top });
  }, [openSub, pos]);

  useEffect(() => {
    const onPointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (
        (rootRef.current && target && rootRef.current.contains(target)) ||
        (subRef.current && target && subRef.current.contains(target))
      ) {
        return;
      }
      close();
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (
        (rootRef.current && target && rootRef.current.contains(target)) ||
        (subRef.current && target && subRef.current.contains(target))
      ) {
        return;
      }
      close();
    };
    const onResize = () => close();
    const onBlur = () => close();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (openSub !== null) {
          setOpenSub(null);
          setSubActive(-1);
        } else {
          close();
        }
        return;
      }
      const subItem = openSub !== null ? menu.items[openSub] : null;
      const subItems =
        subItem && subItem.type !== "separator" ? subItem.children : undefined;

      if (subItems && subActive >= 0) {
        const enabled = enabledIndices(subItems);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          if (!enabled.length) return;
          const cur = enabled.indexOf(subActive);
          const next =
            e.key === "ArrowDown"
              ? enabled[(cur + 1) % enabled.length]
              : enabled[(cur - 1 + enabled.length) % enabled.length];
          setSubActive(next);
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          e.stopPropagation();
          setOpenSub(null);
          setSubActive(-1);
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          const chosen = subItems[subActive];
          if (chosen && chosen.type !== "separator" && !chosen.disabled) {
            close();
            chosen.action?.();
          }
          return;
        }
      }

      const enabled = enabledIndices(menu.items);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (!enabled.length) return;
        const cur = enabled.indexOf(active);
        const next =
          cur < 0
            ? enabled[0]
            : e.key === "ArrowDown"
              ? enabled[(cur + 1) % enabled.length]
              : enabled[(cur - 1 + enabled.length) % enabled.length];
        setActive(next);
        setOpenSub(null);
        setSubActive(-1);
        return;
      }
      if (e.key === "ArrowRight") {
        const entry = menu.items[active];
        if (entry && entry.type !== "separator" && !entry.disabled && entry.children?.length) {
          e.preventDefault();
          e.stopPropagation();
          setOpenSub(active);
          const subEnabled = enabledIndices(entry.children);
          setSubActive(subEnabled[0] ?? -1);
        }
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        const entry = menu.items[active];
        if (!entry || entry.type === "separator" || entry.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        if (entry.children?.length) {
          setOpenSub(active);
          const subEnabled = enabledIndices(entry.children);
          setSubActive(subEnabled[0] ?? -1);
          return;
        }
        close();
        entry.action?.();
      }
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menu, active, openSub, subActive, close]);

  const activeSubEntry = openSub !== null ? menu.items[openSub] : null;
  const subItems =
    activeSubEntry && activeSubEntry.type !== "separator"
      ? activeSubEntry.children
      : undefined;

  return (
    <>
      <div
        ref={rootRef}
        role="menu"
        data-context-zone={menu.zone}
        className="ctx-menu"
        style={{ left: pos.left, top: pos.top }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {menu.items.map((item, idx) => {
          if (item.type === "separator") {
            return <div key={item.id ?? `sep-${idx}`} role="separator" className="ctx-sep" />;
          }
          const hasSub = !!item.children?.length;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              data-menu-id={item.id}
              data-row-index={idx}
              aria-disabled={item.disabled || undefined}
              disabled={item.disabled}
              title={item.disabled && item.disabledReason ? item.disabledReason : undefined}
              className={
                "ctx-item" +
                (active === idx ? " active" : "") +
                (item.danger ? " danger" : "") +
                (item.disabled ? " disabled" : "")
              }
              onMouseEnter={() => {
                if (!item.disabled) setActive(idx);
                if (hasSub && !item.disabled) {
                  clearSubTimer();
                  setOpenSub(idx);
                  setSubActive(-1);
                } else if (openSub !== null) {
                  clearSubTimer();
                  closeSubTimer.current = setTimeout(() => {
                    closeSubTimer.current = null;
                    setOpenSub(null);
                    setSubActive(-1);
                  }, 160);
                }
              }}
              onClick={() => {
                if (item.disabled) return;
                if (hasSub) {
                  setOpenSub(idx);
                  const subEnabled = enabledIndices(item.children!);
                  setSubActive(subEnabled[0] ?? -1);
                  return;
                }
                close();
                item.action?.();
              }}
            >
              <span className="ctx-icon" aria-hidden="true">
                {item.checked ? (
                  <Check size={13} />
                ) : item.accent ? (
                  <i className="ctx-dot" style={{ background: item.accent }} />
                ) : (
                  item.icon ?? null
                )}
              </span>
              <span className="ctx-label">{item.label}</span>
              {item.disabled && item.disabledReason ? (
                <span className="ctx-reason">{item.disabledReason}</span>
              ) : item.shortcut ? (
                <kbd className="ctx-key">{item.shortcut}</kbd>
              ) : null}
              {hasSub && (
                <ChevronRight size={13} className="ctx-arrow" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {subItems && (
        <div
          ref={subRef}
          role="menu"
          className="ctx-menu ctx-submenu"
          style={{ left: subPos.left, top: subPos.top }}
          onMouseEnter={() => clearSubTimer()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {subItems.map((sub, sIdx) => {
            if (sub.type === "separator") {
              return <div key={sub.id ?? `subsep-${sIdx}`} role="separator" className="ctx-sep" />;
            }
            return (
              <button
                key={sub.id}
                type="button"
                role="menuitem"
                data-menu-id={sub.id}
                aria-disabled={sub.disabled || undefined}
                disabled={sub.disabled}
                className={
                  "ctx-item" +
                  (subActive === sIdx ? " active" : "") +
                  (sub.disabled ? " disabled" : "")
                }
                onMouseEnter={() => {
                  if (!sub.disabled) setSubActive(sIdx);
                }}
                onClick={() => {
                  if (sub.disabled) return;
                  close();
                  sub.action?.();
                }}
              >
                <span className="ctx-icon" aria-hidden="true">
                  {sub.accent ? (
                    <i className="ctx-dot" style={{ background: sub.accent }} />
                  ) : (
                    sub.icon ?? null
                  )}
                </span>
                <span className="ctx-label">{sub.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
