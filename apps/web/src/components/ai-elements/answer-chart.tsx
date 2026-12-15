'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from 'recharts';
import { CHART_TYPES, type ChartSpec } from '@groundly/shared';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';

/** Fixed order, checked for colour blindness on the light and dark cards. */
const SERIES_COLORS = [
  { light: '#257de0', dark: '#338ced' },
  { light: '#f47230', dark: '#e76624' },
  { light: '#00b894', dark: '#00a888' },
  { light: '#f2a600', dark: '#d28e05' },
] as const;

const COLUMN_CHART_HEIGHT = 240;
const MAX_COLUMN_LABEL_LENGTH = 9;
const MAX_COLUMNS = 8;
const MAX_LABEL_LENGTH = 22;

function formatValue(value: number, spec: ChartSpec, isCompact: boolean): string {
  const number = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
    ...(isCompact && Math.abs(value) >= 10_000
      ? { notation: 'compact', maximumFractionDigits: 1 }
      : {}),
  }).format(Math.abs(value));
  const suffix =
    spec.suffix === '%' || spec.suffix === '' ? spec.suffix : ` ${spec.suffix}`;
  return `${value < 0 ? '−' : ''}${spec.prefix}${number}${suffix}`;
}

function shortenLabel(label: string): string {
  return label.length > MAX_LABEL_LENGTH
    ? `${label.slice(0, MAX_LABEL_LENGTH - 1)}…`
    : label;
}

interface AnswerChartProps {
  spec: ChartSpec;
  title: string;
}

export function AnswerChart({ spec, title }: AnswerChartProps) {
  const config: ChartConfig = Object.fromEntries(
    spec.series.map((series, index) => [
      series.key,
      { label: series.label, theme: SERIES_COLORS[index] ?? SERIES_COLORS[0] },
    ])
  );
  const data = spec.rows.map((row) => ({ label: row.label, ...row.values }));
  const isSingle = spec.series.length === 1;
  const isStacked = spec.type === CHART_TYPES.STACKED;
  const longestLabel = Math.max(...spec.rows.map((row) => row.label.length));
  // Long names read better beside a bar than slanted underneath it.
  const isHorizontal =
    spec.type !== CHART_TYPES.LINE &&
    (longestLabel > MAX_COLUMN_LABEL_LENGTH || spec.rows.length > MAX_COLUMNS);
  const barsPerRow = isStacked ? 1 : spec.series.length;
  const height = isHorizontal
    ? spec.rows.length * (barsPerRow * 20 + 18) + (isSingle ? 8 : 32)
    : COLUMN_CHART_HEIGHT;

  const formatCompact = (value: number): string => formatValue(value, spec, true);
  const tooltip = (
    <ChartTooltip
      cursor={spec.type === CHART_TYPES.LINE ? { strokeWidth: 1 } : undefined}
      isAnimationActive={false}
      content={
        <ChartTooltipContent
          formatter={(value, name) => (
            <div className="flex w-full items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-[2px]"
                style={{ background: `var(--color-${String(name)})` }}
              />
              <span className="text-muted-foreground">
                {config[String(name)]?.label}
              </span>
              <span className="ml-auto pl-3 font-medium tabular-nums text-foreground">
                {formatValue(Number(value), spec, false)}
              </span>
            </div>
          )}
        />
      }
    />
  );
  const valueAxis = {
    type: 'number' as const,
    tickLine: false,
    axisLine: false,
    tick: { fill: 'var(--muted-foreground)' },
    tickFormatter: formatCompact,
  };
  const labelAxis = {
    type: 'category' as const,
    dataKey: 'label',
    tickLine: false,
    axisLine: false,
    tick: { fill: 'var(--muted-foreground)' },
    tickFormatter: shortenLabel,
  };

  return (
    <figure className="font-prose">
      <figcaption className="mb-3 text-[13px] font-medium text-foreground">
        {title}
      </figcaption>
      {!isSingle && (
        <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {spec.series.map((series, index) => (
            <li key={series.key} className="flex items-center gap-1.5">
              <LegendSwatch index={index} />
              {series.label}
            </li>
          ))}
        </ul>
      )}
      <ChartContainer
        config={config}
        role="img"
        aria-label={`${title}. Switch to the table for exact values.`}
        className="aspect-auto w-full font-prose"
        style={{ height }}
      >
        {spec.type === CHART_TYPES.LINE ? (
          <LineChart data={data} margin={{ top: 16, right: 4, left: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              {...labelAxis}
              tickMargin={8}
              minTickGap={16}
              interval="preserveStartEnd"
              padding={{ left: 36, right: 36 }}
            />
            <YAxis {...valueAxis} width="auto" />
            {tooltip}
            {spec.series.map((series) => (
              <Line
                key={series.key}
                dataKey={series.key}
                stroke={`var(--color-${series.key})`}
                strokeWidth={2}
                strokeLinecap="round"
                dot={data.length <= 12 ? { r: 3 } : false}
                activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        ) : (
          <BarChart
            data={data}
            layout={isHorizontal ? 'vertical' : 'horizontal'}
            barGap={2}
            margin={
              isHorizontal
                ? { left: 4, right: isSingle ? 64 : 16 }
                : { top: 24, left: 4, right: 4 }
            }
          >
            {!isSingle && (
              <CartesianGrid vertical={isHorizontal} horizontal={!isHorizontal} />
            )}
            {isHorizontal ? (
              <>
                <XAxis {...valueAxis} hide={isSingle} />
                <YAxis {...labelAxis} width="auto" interval={0} />
              </>
            ) : (
              <>
                <XAxis {...labelAxis} tickMargin={8} interval={0} />
                <YAxis {...valueAxis} hide={isSingle} width="auto" />
              </>
            )}
            {tooltip}
            {spec.series.map((series, index) => (
              <Bar
                key={series.key}
                dataKey={series.key}
                fill={`var(--color-${series.key})`}
                maxBarSize={isHorizontal ? 18 : 24}
                isAnimationActive={false}
                {...(isStacked
                  ? { stackId: 'total', stroke: 'var(--card)', strokeWidth: 2 }
                  : {})}
                radius={
                  isStacked && index < spec.series.length - 1
                    ? 0
                    : isHorizontal
                      ? [0, 4, 4, 0]
                      : [4, 4, 0, 0]
                }
              >
                {isSingle && (
                  <LabelList
                    dataKey={series.key}
                    position={isHorizontal ? 'right' : 'top'}
                    className="fill-foreground tabular-nums"
                    formatter={(value) =>
                      typeof value === 'number' ? formatCompact(value) : ''
                    }
                  />
                )}
              </Bar>
            ))}
          </BarChart>
        )}
      </ChartContainer>
    </figure>
  );
}

function LegendSwatch({ index }: { index: number }) {
  const color = SERIES_COLORS[index] ?? SERIES_COLORS[0];
  return (
    <span aria-hidden="true" className="size-2 shrink-0 overflow-hidden rounded-[2px]">
      <span className="block size-full dark:hidden" style={{ background: color.light }} />
      <span className="hidden size-full dark:block" style={{ background: color.dark }} />
    </span>
  );
}
