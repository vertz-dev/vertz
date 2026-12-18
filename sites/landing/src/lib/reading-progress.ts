export interface ReadingProgressInput {
  /** `body.getBoundingClientRect().top`: negative once scrolled past. */
  bodyTop: number;
  bodyHeight: number;
  viewportHeight: number;
}

/** 0..1 reading progress of the post body relative to the viewport. */
export function computeProgress({
  bodyTop,
  bodyHeight,
  viewportHeight,
}: ReadingProgressInput): number {
  if (!Number.isFinite(bodyTop) || !Number.isFinite(bodyHeight) || !Number.isFinite(viewportHeight))
    return 0;
  // Nothing to scroll: the reader sees everything.
  if (bodyHeight <= viewportHeight) return 1;
  // Not yet scrolled into the body.
  if (bodyTop >= 0) return 0;
  const progress = -bodyTop / (bodyHeight - viewportHeight);
  return Math.max(0, Math.min(1, progress));
}
