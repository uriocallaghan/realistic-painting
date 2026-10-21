import { forwardRef } from 'react';

/**
 * A thin ring showing the brush footprint under a mouse or a hovering pencil.
 * Positioned imperatively (see Studio) to avoid a React render per pointer event.
 */
export const BrushCursor = forwardRef<HTMLDivElement>(function BrushCursor(_props, ref) {
  return <div ref={ref} className="brush-cursor" aria-hidden="true" />;
});
