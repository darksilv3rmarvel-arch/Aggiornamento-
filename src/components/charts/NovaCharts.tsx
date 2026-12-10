import React from 'react';

export interface ChartSeriesSegment {
  key: string;
  label: string;
  color: string;
  activeColor?: string;
}

export interface StackedBarDatum {
  id: string;
  label: string;
  values: Record<string, number>;
  ariaSummary: string;
}

interface StackedVerticalBarChartProps {
  data: StackedBarDatum[];
  segments: ChartSeriesSegment[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  ariaLabel: string;
  labelStep?: number;
  minScale?: number;
}

export function formatCompactMetric(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(value));
}

export const StackedVerticalBarChart: React.FC<StackedVerticalBarChartProps> = ({
  data,
  segments,
  selectedId,
  onSelect,
  ariaLabel,
  labelStep = 2,
  minScale = 4,
}) => {
  const width = 680;
  const height = 224;
  const padLeft = 42;
  const padRight = 16;
  const padTop = 14;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const count = Math.max(data.length, 1);
  const slotW = plotW / count;
  const barW = Math.min(24, Math.max(6, slotW * 0.56));

  const maxTotal = Math.max(
    minScale,
    data.reduce((max, row) => {
      const sum = segments.reduce((acc, seg) => acc + Math.max(0, row.values[seg.key] || 0), 0);
      return Math.max(max, sum);
    }, 0)
  );

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="w-full min-w-[460px] h-auto select-none"
        onMouseLeave={() => onSelect(null)}
      >
        {[0, 0.33, 0.66, 1].map((ratio, idx) => {
          const y = padTop + plotH * (1 - ratio);
          const tickVal = Math.round(maxTotal * ratio);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="#9BAAC4"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {formatCompactMetric(tickVal)}
              </text>
            </g>
          );
        })}

        {data.map((datum, idx) => {
          const slotX = padLeft + idx * slotW;
          const centerX = slotX + slotW / 2;
          const barX = centerX - barW / 2;
          const isSelected = selectedId === datum.id;
          const showLabel = idx % labelStep === 0 || idx === data.length - 1;

          let currentBottomY = padTop + plotH;

          return (
            <g
              key={datum.id}
              tabIndex={0}
              role="button"
              aria-label={datum.ariaSummary}
              className="cursor-pointer focus:outline-none"
              onMouseEnter={() => onSelect(datum.id)}
              onFocus={() => onSelect(datum.id)}
              onClick={() => onSelect(datum.id)}
            >
              <rect
                x={slotX + 1}
                y={padTop}
                width={Math.max(slotW - 2, 4)}
                height={plotH}
                rx={4}
                fill={isSelected ? 'rgba(79,109,245,0.10)' : 'transparent'}
              />

              {segments.map((seg) => {
                const rawVal = Math.max(0, datum.values[seg.key] || 0);
                if (rawVal <= 0) return null;
                const segH = Math.max(2, (rawVal / maxTotal) * plotH);
                const y = currentBottomY - segH;
                currentBottomY = y;
                return (
                  <rect
                    key={seg.key}
                    x={barX}
                    y={y}
                    width={barW}
                    height={segH}
                    rx={2}
                    fill={isSelected ? seg.activeColor || seg.color : seg.color}
                  />
                );
              })}

              {showLabel && (
                <text
                  x={centerX}
                  y={height - 9}
                  textAnchor="middle"
                  fill={isSelected ? '#EDF1FA' : '#9BAAC4'}
                  fontSize="10"
                  fontWeight={isSelected ? 600 : 400}
                >
                  {datum.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export interface TrendPoint {
  id: string;
  label: string;
  value: number;
  secondaryValue?: number;
}

interface TrendAreaSparkChartProps {
  data: TrendPoint[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  primaryColor: string;
  primaryLabel: string;
  unit?: string;
  ariaLabel: string;
  labelStep?: number;
  minScale?: number;
}

export const TrendAreaSparkChart: React.FC<TrendAreaSparkChartProps> = ({
  data,
  selectedId,
  onSelect,
  primaryColor,
  primaryLabel,
  unit = '',
  ariaLabel,
  labelStep = 2,
  minScale = 4,
}) => {
  const width = 680;
  const height = 164;
  const padLeft = 42;
  const padRight = 18;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const gradId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const maxVal = Math.max(
    minScale,
    data.reduce((m, p) => Math.max(m, p.value), 0)
  );

  const stepX = data.length > 1 ? plotW / (data.length - 1) : 0;
  const coords = data.map((p, idx) => {
    const x = data.length === 1 ? padLeft + plotW / 2 : padLeft + idx * stepX;
    const y = padTop + plotH * (1 - Math.max(0, p.value) / maxVal);
    return { ...p, x, y, idx };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(
          1
        )} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="w-full min-w-[460px] h-auto select-none"
        onMouseLeave={() => onSelect(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={primaryColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((ratio, idx) => {
          const y = padTop + plotH * (1 - ratio);
          const tickVal = Math.round(maxVal * ratio);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="#9BAAC4"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {formatCompactMetric(tickVal)}
                {unit}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={primaryColor}
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {coords.map((pt) => {
          const isSelected = selectedId === pt.id;
          const showLabel = pt.idx % labelStep === 0 || pt.idx === coords.length - 1;
          const hitW = coords.length > 1 ? Math.max(12, plotW / coords.length) : plotW;
          return (
            <g
              key={pt.id}
              tabIndex={0}
              role="button"
              aria-label={`${pt.label}: ${pt.value}${unit} ${primaryLabel}`}
              className="cursor-pointer focus:outline-none"
              onMouseEnter={() => onSelect(pt.id)}
              onFocus={() => onSelect(pt.id)}
              onClick={() => onSelect(pt.id)}
            >
              <rect
                x={pt.x - hitW / 2}
                y={padTop}
                width={hitW}
                height={plotH}
                fill="transparent"
              />
              {isSelected && (
                <line
                  x1={pt.x}
                  y1={padTop}
                  x2={pt.x}
                  y2={padTop + plotH}
                  stroke="rgba(255,255,255,0.18)"
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isSelected ? 4.5 : pt.value > 0 ? 2.8 : 2}
                fill={isSelected ? '#FFFFFF' : primaryColor}
                stroke={primaryColor}
                strokeWidth={isSelected ? 2 : 0}
              />
              {showLabel && (
                <text
                  x={pt.x}
                  y={height - 8}
                  textAnchor="middle"
                  fill={isSelected ? '#EDF1FA' : '#9BAAC4'}
                  fontSize="10"
                  fontWeight={isSelected ? 600 : 400}
                >
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export interface QuotaGaugeItem {
  key: string;
  label: string;
  used: number;
  limit: number;
  sublabel?: string;
}

export const QuotaUtilizationBars: React.FC<{ items: QuotaGaugeItem[] }> = ({ items }) => {
  return (
    <div className="space-y-3">
      {items.map((item) => {
        const pct = item.limit > 0 ? Math.min(100, (item.used / item.limit) * 100) : 0;
        const barColor =
          pct >= 85
            ? 'bg-rose-500'
            : pct >= 65
              ? 'bg-amber-400'
              : 'bg-emerald-400';
        const textTone =
          pct >= 85
            ? 'text-rose-300'
            : pct >= 65
              ? 'text-amber-300'
              : 'text-emerald-300';

        return (
          <div key={item.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-[#EDF1FA]">{item.label}</span>
              <span className="font-mono text-[#CBD5E1] tabular-nums">
                {item.used.toLocaleString('it-IT')}{' '}
                <span className="text-[#7D8DA8]">/ {item.limit.toLocaleString('it-IT')}</span>{' '}
                <span className={`font-semibold ${textTone}`}>({pct.toFixed(1)}%)</span>
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                style={{ width: `${Math.max(item.used > 0 ? 2 : 0, pct)}%` }}
              />
            </div>
            {item.sublabel && (
              <p className="text-[11px] text-[#7D8DA8] tabular-nums">{item.sublabel}</p>
            )}
          </div>
        );
      })}
    </div>
  );
};
