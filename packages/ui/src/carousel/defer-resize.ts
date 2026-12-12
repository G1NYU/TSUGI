import type { UseEmblaCarouselType } from 'embla-carousel-react';

type Carousel = NonNullable<UseEmblaCarouselType[1]>;

/** Re-measure horizontal shelves once a resized viewport has had a chance to paint. */
export function createDeferredCarouselResize() {
  let cancelPending: (() => void) | undefined;

  function watchResize(carousel: Carousel): boolean {
    const root = carousel.rootNode();
    const view = root.ownerDocument.defaultView;
    if (!view || cancelPending) return false;
    const engine = carousel.internalEngine();
    let task: number | undefined;
    const frame = view.requestAnimationFrame(() => {
      // Rebuilding inside ResizeObserver stalls the paint of every shelf on
      // the same frame. A task after the next frame leaves that paint available.
      task = view.setTimeout(() => {
        cancelPending = undefined;
        if (!root.isConnected || carousel.internalEngine() !== engine) return;
        const containerChanged =
          carousel.containerNode().offsetWidth !== engine.containerRect.width;
        const slideChanged = () =>
          carousel.slideNodes().some((slide, i) =>
            slide.offsetWidth !== engine.slideRects[i]?.width
          );
        if (!containerChanged && !slideChanged()) return;
        carousel.reInit();
        carousel.emit('resize');
      }, 0);
    });
    cancelPending = () => {
      view.cancelAnimationFrame(frame);
      if (task !== undefined) view.clearTimeout(task);
      cancelPending = undefined;
    };
    // Keep Embla from also doing a synchronous rebuild for the same delivery.
    return false;
  }

  return {
    watchResize,
    cancel: () => cancelPending?.(),
  };
}
