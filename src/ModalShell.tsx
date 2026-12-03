import { ReactNode, useEffect, useRef } from "react";
import { X } from "lucide-react";

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

let menuReturnFocus: HTMLElement | null = null;
export function setMenuReturnFocus(el: HTMLElement | null) {
  menuReturnFocus = el;
}
export function consumeMenuReturnFocus(): HTMLElement | null {
  const target = menuReturnFocus;
  menuReturnFocus = null;
  return target;
}

type Props = {
  title: string;
  close: () => void;
  short?: boolean;
  wide?: boolean;
  children: ReactNode;
};

export function ModalShell({
  title,
  close,
  short = false,
  wide = false,
  children,
}: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const rawPrevious = document.activeElement as HTMLElement | null;
    const fromMenu =
      !rawPrevious ||
      rawPrevious === document.body ||
      !!rawPrevious.closest(".ctx-menu");
    const savedMenuFocus = consumeMenuReturnFocus();
    const previous =
      fromMenu && savedMenuFocus ? savedMenuFocus : rawPrevious;
    const el = dialogRef.current;
    if (el) {
      const explicit = el.querySelector<HTMLElement>("[data-autofocus], [autofocus]");
      const inBody = el
        .querySelector(".dialog-body")
        ?.querySelector<HTMLElement>(FOCUSABLE);
      const first = explicit ?? inBody ?? el.querySelector<HTMLElement>(FOCUSABLE);
      if (first) first.focus();
      else el.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const items = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.offsetParent !== null);
      if (!items.length) {
        e.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !dialogRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (previous && previous.isConnected && typeof previous.focus === "function") {
        previous.focus();
      }
    };
  }, []);

  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onContextMenu={(e) => {
        if (
          !(e.target as HTMLElement).closest(
            "input,textarea,[contenteditable]",
          )
        ) {
          e.preventDefault();
        }
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={
          "dialog" + (short ? " short" : "") + (wide ? " wide" : "")
        }
      >
        <header>
          <h2>{title}</h2>
          <button type="button" aria-label="关闭" onClick={close}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
