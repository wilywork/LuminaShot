import { useLayoutEffect, useRef } from "react";

const TOOLBAR_EDGE_MARGIN_PX = 12;

/**
 * The floating toolbars are anchored by a percentage `left` with
 * `translateX(-50%)`, which ignores the toolbar's real width — anchors near a
 * monitor edge push part of it off screen. This hook measures the rendered
 * toolbar and shifts it back so it is always fully visible.
 *
 * `anchorKey` must change whenever the anchor style changes (e.g. the
 * serialized toolbar style) so the shift is re-measured from the natural
 * position.
 */
export function useToolbarClamp<T extends HTMLElement>(anchorKey: string) {
  const toolbarRef = useRef<T | null>(null);

  useLayoutEffect(() => {
    const element = toolbarRef.current;

    if (!element) {
      return;
    }

    element.style.transform = "translateX(-50%)";
    const bounds = element.getBoundingClientRect();
    let shiftX = 0;
    let shiftY = 0;

    if (bounds.left < TOOLBAR_EDGE_MARGIN_PX) {
      shiftX = TOOLBAR_EDGE_MARGIN_PX - bounds.left;
    } else if (bounds.right > window.innerWidth - TOOLBAR_EDGE_MARGIN_PX) {
      shiftX = window.innerWidth - TOOLBAR_EDGE_MARGIN_PX - bounds.right;
    }

    if (bounds.top < TOOLBAR_EDGE_MARGIN_PX) {
      shiftY = TOOLBAR_EDGE_MARGIN_PX - bounds.top;
    } else if (bounds.bottom > window.innerHeight - TOOLBAR_EDGE_MARGIN_PX) {
      shiftY = window.innerHeight - TOOLBAR_EDGE_MARGIN_PX - bounds.bottom;
    }

    element.style.transform = `translate(calc(-50% + ${shiftX}px), ${shiftY}px)`;
  }, [anchorKey]);

  return toolbarRef;
}

/**
 * Keeps a vertically anchored toolbar inside the current monitor. The toolbar
 * is normally centered on the selection's right edge; near any screen edge it
 * is shifted just enough to remain fully usable.
 */
export function useVerticalToolbarClamp<T extends HTMLElement>(
  anchorKey: string,
  avoidRef?: { readonly current: HTMLElement | null },
) {
  const toolbarRef = useRef<T | null>(null);

  useLayoutEffect(() => {
    const element = toolbarRef.current;

    if (!element) {
      return;
    }

    element.style.transform = "translateY(-50%)";
    const bounds = element.getBoundingClientRect();
    let shiftX = 0;
    let shiftY = 0;

    if (bounds.left < TOOLBAR_EDGE_MARGIN_PX) {
      shiftX = TOOLBAR_EDGE_MARGIN_PX - bounds.left;
    } else if (bounds.right > window.innerWidth - TOOLBAR_EDGE_MARGIN_PX) {
      shiftX = window.innerWidth - TOOLBAR_EDGE_MARGIN_PX - bounds.right;
    }

    if (bounds.top < TOOLBAR_EDGE_MARGIN_PX) {
      shiftY = TOOLBAR_EDGE_MARGIN_PX - bounds.top;
    } else if (bounds.bottom > window.innerHeight - TOOLBAR_EDGE_MARGIN_PX) {
      shiftY = window.innerHeight - TOOLBAR_EDGE_MARGIN_PX - bounds.bottom;
    }

    const applyTransform = () => {
      element.style.transform = `translate(${shiftX}px, calc(-50% + ${shiftY}px))`;
    };

    applyTransform();

    const obstacle = avoidRef?.current;

    if (obstacle) {
      const adjusted = element.getBoundingClientRect();
      const obstacleBounds = obstacle.getBoundingClientRect();
      const collisionMargin = 6;
      const overlaps =
        adjusted.left < obstacleBounds.right + collisionMargin &&
        adjusted.right > obstacleBounds.left - collisionMargin &&
        adjusted.top < obstacleBounds.bottom + collisionMargin &&
        adjusted.bottom > obstacleBounds.top - collisionMargin;

      if (overlaps) {
        const roomAbove = obstacleBounds.top - collisionMargin - TOOLBAR_EDGE_MARGIN_PX;
        const roomBelow =
          window.innerHeight -
          TOOLBAR_EDGE_MARGIN_PX -
          obstacleBounds.bottom -
          collisionMargin;

        if (adjusted.height <= roomAbove || roomAbove >= roomBelow) {
          shiftY += obstacleBounds.top - collisionMargin - adjusted.bottom;
        } else {
          shiftY += obstacleBounds.bottom + collisionMargin - adjusted.top;
        }

        applyTransform();

        // The collision shift can put the toolbar against a screen edge.
        const collisionAdjusted = element.getBoundingClientRect();
        if (collisionAdjusted.top < TOOLBAR_EDGE_MARGIN_PX) {
          shiftY += TOOLBAR_EDGE_MARGIN_PX - collisionAdjusted.top;
        } else if (
          collisionAdjusted.bottom >
          window.innerHeight - TOOLBAR_EDGE_MARGIN_PX
        ) {
          shiftY +=
            window.innerHeight - TOOLBAR_EDGE_MARGIN_PX - collisionAdjusted.bottom;
        }
        applyTransform();
      }
    }
  }, [anchorKey, avoidRef]);

  return toolbarRef;
}
