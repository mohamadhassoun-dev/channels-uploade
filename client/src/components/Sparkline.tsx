import { cn } from "@/lib/utils";

interface SparklineProps {
  values: number[];
  /** Fixed top of the scale. When omitted the peak of the window is used. */
  max?: number;
  className?: string;
}

/**
 * Minimal rolling line chart. Renders in the colour of the parent (`currentColor`)
 * so it follows the dashboard theme; nothing is drawn until there are two
 * samples to join.
 */
export function Sparkline({ values, max, className }: SparklineProps) {
  const width = 300;
  const height = 60;
  const scale = max ?? Math.max(...values, 1);
  const stepX = values.length > 1 ? width / (values.length - 1) : width;

  const points = values.map((value, index) => {
    const clamped = Math.min(1, Math.max(0, value / (scale || 1)));
    return `${(index * stepX).toFixed(1)},${(height - clamped * height).toFixed(1)}`;
  });

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("w-full h-14 block", className)}
      role="img"
      aria-hidden="true"
    >
      {values.length > 1 && (
        <>
          <polygon
            points={`0,${height} ${points.join(" ")} ${width},${height}`}
            fill="currentColor"
            opacity={0.12}
          />
          <polyline
            points={points.join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
      <line
        x1={0}
        y1={height - 0.5}
        x2={width}
        y2={height - 0.5}
        stroke="currentColor"
        strokeWidth={0.5}
        opacity={0.25}
      />
    </svg>
  );
}
