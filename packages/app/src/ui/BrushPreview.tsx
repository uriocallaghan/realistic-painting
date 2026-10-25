/** A real mark made by the tool (rendered by the engine's CPU twin, see `npm run previews`). */
export function BrushPreview({ id, className }: { id: string; className?: string }) {
  return (
    <img
      className={className ?? 'preview'}
      src={`${import.meta.env.BASE_URL}brushes/${id}.png`}
      alt=""
      draggable={false}
      decoding="async"
    />
  );
}
