import type { Dispatch, InputAdapter } from "../InputEngine";

export const FOCUS_ID_ATTRIBUTE = "data-focus-id";

export interface MouseAdapterOptions {
  /** Hover is a state, not a command; the focus system tracks it separately. */
  onHover: (targetId: string | null) => void;
}

function targetIdAt(node: EventTarget | null): string | null {
  if (!(node instanceof Element)) return null;
  return node.closest(`[${FOCUS_ID_ATTRIBUTE}]`)?.getAttribute(FOCUS_ID_ATTRIBUTE) ?? null;
}

/**
 * Pointer input, delegated from the document so focus targets need no
 * handlers of their own: moving onto a target focuses it, clicking selects it,
 * right-click goes back.
 */
export class MouseAdapter implements InputAdapter {
  readonly id = "mouse";
  private dispatch: Dispatch | null = null;
  private hovered: string | null = null;

  constructor(private options: MouseAdapterOptions) {}

  start(dispatch: Dispatch): void {
    this.dispatch = dispatch;
    document.addEventListener("pointermove", this.onPointerMove);
    document.addEventListener("click", this.onClick);
    document.addEventListener("contextmenu", this.onContextMenu);
    document.addEventListener("pointerleave", this.onPointerLeave);
  }

  stop(): void {
    document.removeEventListener("pointermove", this.onPointerMove);
    document.removeEventListener("click", this.onClick);
    document.removeEventListener("contextmenu", this.onContextMenu);
    document.removeEventListener("pointerleave", this.onPointerLeave);
    this.setHovered(null);
    this.dispatch = null;
  }

  private setHovered(id: string | null): boolean {
    if (id === this.hovered) return false;
    this.hovered = id;
    this.options.onHover(id);
    return true;
  }

  // Only real pointer movement moves focus, so a tile animating underneath a
  // resting cursor cannot steal it from the keyboard or the BCI.
  private onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
    const id = targetIdAt(event.target);
    if (this.setHovered(id) && id) this.dispatch?.({ type: "FOCUS", target: id }, "mouse");
  };

  private onPointerLeave = (): void => {
    this.setHovered(null);
  };

  private onClick = (event: MouseEvent): void => {
    const id = targetIdAt(event.target);
    if (!id) return;
    this.dispatch?.({ type: "FOCUS", target: id }, "mouse");
    this.dispatch?.({ type: "SELECT" }, "mouse");
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    this.dispatch?.({ type: "BACK" }, "mouse");
  };
}
