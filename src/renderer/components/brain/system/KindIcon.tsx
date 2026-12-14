/** A resource kind's icon: `kindOf(type).icon` is the path of a 24 × 24 stroked drawing. */
export function KindIcon({
  path,
  size,
  className,
}: {
  path: string;
  size: number;
  className: string;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
    >
      <path d={path} />
    </svg>
  );
}
