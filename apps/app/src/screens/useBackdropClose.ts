import { type MouseEvent, type PointerEvent, type RefObject, useRef } from 'react';

/**
 * Closes a modal dialog on a touch on its backdrop, which lands on the dialog itself, its content filling it; a press begun inside, such as a text
 * selection released over the backdrop, does not count. Spread on the dialog.
 */
export function useBackdropClose(dialog: RefObject<HTMLDialogElement | null>): {
  readonly onPointerDown: (event: PointerEvent<HTMLDialogElement>) => void;
  readonly onClick: (event: MouseEvent<HTMLDialogElement>) => void;
} {
  const pressed = useRef(false);
  return {
    onPointerDown: (event) => {
      pressed.current = event.target === dialog.current;
    },
    onClick: (event) => {
      if (pressed.current && event.target === dialog.current) {
        dialog.current.close();
      }
    },
  };
}
