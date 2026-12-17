import React, { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from "react-native-svg";
import {
  BRAND,
  RADIUS,
  Dot,
  fmtDate,
  fmtMonth,
  IconBubble,
  money,
  PALETTE,
  plural,
  Progress,
  shortMoney,
  styles,
  tap,
  Txt,
  useTheme,
} from "./ui";
import { categoryIonicon } from "../../frontend/shared/categoryIcons";
import { niceTicks, type FlowPoint, type PaceRow } from "../../frontend/shared/analyticsReport";
import { percentText, type ChangeRow, type PaceBar } from "../../frontend/shared/monthInsights";

export type Datum = {
  key?: string;
  label: string;
  value: number;
  color?: string;
  secondary?: number;
  /** Small line under the label in legends, e.g. a change vs last month. */
  note?: string;
  noteTone?: "red" | "green";
  /** A period still running (the month so far): drawn lighter. */
  partial?: boolean;
};
const useWidth = () => {
  const [width, setWidth] = useState(0);
  return {
    width,
    onLayout: (e: any) => setWidth(Math.round(e.nativeEvent.layout.width)),
  };
};
/** Vertical columns; tap a column to read its value. */
export function ColumnChart({
  data,
  height = 160,
  currency = "SGD",
  color,
  secondaryColor,
  secondaryLabel,
  primaryLabel,
  onSelect,
  selectedKey,
  showLatest = true,
}: {
  data: Datum[];
  height?: number;
  currency?: string;
  color?: string;
  secondaryColor?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  onSelect?: (d: Datum) => void;
  /** Column highlighted until one is tapped (defaults to the last). */
  selectedKey?: string;
  /** false: no column is highlighted (or dimmed) until one is tapped. */
  showLatest?: boolean;
}) {
  const { colors } = useTheme();
  const { width, onLayout } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const dataKey = data.map((d) => d.key ?? d.label).join("|");
  useEffect(() => setActive(null), [selectedKey, dataKey]);
  const paired = data.some((d) => d.secondary != null);
  const max = Math.max(
    1,
    ...data.map((d) => Math.max(Math.abs(d.value), Math.abs(d.secondary || 0))),
  );
  const n = Math.max(1, data.length);
  const slot = width / n;
  // Few columns get wide bars; many get thin ones.
  const barW = Math.max(3, Math.min(paired ? 20 : 36, slot * (paired ? 0.32 : 0.6)));
  const selectedIndex = selectedKey ? data.findIndex((d) => d.key === selectedKey) : -1;
  const shown =
    active ?? (selectedIndex >= 0 ? selectedIndex : showLatest && data.length ? data.length - 1 : null);
  const current = shown != null ? data[shown] : null;
  const labelEvery = Math.ceil(n / 6);
  const main = color || colors.purple;
  const second = secondaryColor || colors.green;
  return (
    <View style={{ gap: 10 }}>
      {current && (
        <View style={styles.between}>
          <Txt muted size={13}>
            {current.label}
          </Txt>
          <View style={[styles.row, { gap: 12 }]}>
            {paired && (
              <Txt mono size={13} style={{ color: second }}>
                {secondaryLabel ? `${secondaryLabel} ` : ""}
                {money(current.secondary, currency)}
              </Txt>
            )}
            <Txt mono size={13} style={{ color: paired ? main : colors.text }}>
              {primaryLabel ? `${primaryLabel} ` : ""}
              {money(current.value, currency)}
              {current.partial ? " so far" : ""}
            </Txt>
          </View>
        </View>
      )}
      <View onLayout={onLayout} style={{ height }}>
        {width > 0 && (
          <Svg width={width} height={height}>
            {[0.25, 0.5, 0.75].map((f) => (
              <Line
                key={f}
                x1={0}
                x2={width}
                y1={height * f}
                y2={height * f}
                stroke={colors.line}
                strokeWidth={1}
              />
            ))}
            {data.map((d, i) => {
              const h = Math.max(2, (Math.abs(d.value) / max) * (height - 6));
              const h2 = Math.max(2, (Math.abs(d.secondary || 0) / max) * (height - 6));
              const cx = slot * i + slot / 2;
              const dim = shown != null && shown !== i ? 0.35 : 1;
              return (
                <G key={d.key || i} opacity={dim}>
                  {paired && (
                    <Rect
                      x={cx - barW - 1}
                      y={height - h2}
                      width={barW}
                      height={h2}
                      rx={Math.min(RADIUS.mark, barW / 2)}
                      fill={second}
                    />
                  )}
                  <Rect
                    x={paired ? cx + 1 : cx - barW / 2}
                    y={height - h}
                    width={barW}
                    height={h}
                    rx={Math.min(RADIUS.mark, barW / 2)}
                    fill={d.color || main}
                    fillOpacity={d.partial ? 0.55 : 1}
                  />
                </G>
              );
            })}
          </Svg>
        )}
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, flexDirection: "row" } as any}>
          {data.map((d, i) => (
            <Pressable
              key={d.key || i}
              accessibilityRole="button"
              accessibilityLabel={`${d.label}: ${money(d.value, currency)}`}
              style={{ flex: 1 }}
              onPress={() => {
                tap();
                setActive(i);
                onSelect?.(d);
              }}
            />
          ))}
        </View>
      </View>
      <View style={{ height: 14 }}>
        {width > 0 &&
          data.map((d, i) =>
            i % labelEvery === 0 ? (
              <Txt
                key={d.key || i}
                muted
                size={10}
                numberOfLines={1}
                style={{
                  position: "absolute",
                  left: Math.min(Math.max(slot * i + slot / 2 - 24, 0), width - 48),
                  width: 48,
                  textAlign: "center",
                }}
              >
                {slot * labelEvery < 48 || d.label.length > 6 ? d.label.split(" ")[0] : d.label}
              </Txt>
            ) : null,
          )}
      </View>
    </View>
  );
}
/** Smooth area line for a running series. */
export function AreaChart({
  data,
  height = 120,
  color,
  currency = "SGD",
}: {
  data: Datum[];
  height?: number;
  color?: string;
  currency?: string;
}) {
  const { colors } = useTheme();
  const { width, onLayout } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const stroke = color || colors.purple;
  const values = data.map((d) => d.value);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const pts = data.map((d, i) => [
    data.length === 1 ? width / 2 : (i / (data.length - 1)) * width,
    height - 4 - ((d.value - min) / span) * (height - 12),
  ]);
  const line = pts
    .map(([x, y], i) => {
      if (!i) return `M${x},${y}`;
      const [px, py] = pts[i - 1];
      const mx = (px + x) / 2;
      return `C${mx},${py} ${mx},${y} ${x},${y}`;
    })
    .join(" ");
  const shown = active ?? (data.length ? data.length - 1 : null);
  return (
    <View style={{ gap: 8 }}>
      {shown != null && data[shown] && (
        <View style={styles.between}>
          <Txt muted size={13}>
            {data[shown].label}
          </Txt>
          <Txt mono size={13}>
            {money(data[shown].value, currency)}
          </Txt>
        </View>
      )}
      <View onLayout={onLayout} style={{ height }}>
        {width > 0 && data.length > 0 && (
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id="area" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={stroke} stopOpacity={0.28} />
                <Stop offset="1" stopColor={stroke} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path d={`${line} L${width},${height} L0,${height} Z`} fill="url(#area)" />
            <Path d={line} stroke={stroke} strokeWidth={2.5} fill="none" />
            {shown != null && pts[shown] && (
              <>
                <Line
                  x1={pts[shown][0]}
                  x2={pts[shown][0]}
                  y1={0}
                  y2={height}
                  stroke={colors.line}
                />
                <Circle
                  cx={pts[shown][0]}
                  cy={pts[shown][1]}
                  r={5}
                  fill={colors.card}
                  stroke={stroke}
                  strokeWidth={2.5}
                />
              </>
            )}
          </Svg>
        )}
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, flexDirection: "row" } as any}>
          {data.map((d, i) => (
            <Pressable
              key={d.key || i}
              accessibilityLabel={`${d.label}: ${money(d.value, currency)}`}
              style={{ flex: 1 }}
              onPress={() => {
                tap();
                setActive(i);
              }}
            />
          ))}
        </View>
      </View>
    </View>
  );
}
const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M${x0},${y0} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1}`;
};
/** Donut with a legend; tap a slice or legend row to focus it. */
export function Donut({
  data,
  currency = "SGD",
  size = 168,
  centerLabel = "Total",
  onSelect,
  limit = 6,
}: {
  data: Datum[];
  currency?: string;
  size?: number;
  centerLabel?: string;
  onSelect?: (d: Datum) => void;
  limit?: number;
}) {
  const { colors } = useTheme();
  const [active, setActive] = useState<number | null>(null);
  const sorted = data
    .filter((d) => Math.abs(d.value) > 0)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const top = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  const slices: Datum[] = [
    ...top.map((d, i) => ({ ...d, color: d.color || PALETTE[i % PALETTE.length] })),
    ...(rest.length
      ? [
          {
            key: "__other",
            label: `${rest.length} more`,
            value: rest.reduce((s, d) => s + Math.abs(d.value), 0),
            color: colors.faint,
          },
        ]
      : []),
  ];
  const total = slices.reduce((s, d) => s + Math.abs(d.value), 0) || 1;
  const stroke = 22;
  const r = (size - stroke) / 2;
  let angle = -Math.PI / 2;
  const focus = active != null ? slices[active] : null;
  return (
    <View style={{ gap: 18 }}>
      <View style={{ alignItems: "center" }}>
        <View style={{ width: size, height: size }}>
          <Svg width={size} height={size}>
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={colors.line}
              strokeWidth={stroke}
              fill="none"
            />
            {slices.map((d, i) => {
              const sweep = (Math.abs(d.value) / total) * Math.PI * 2;
              const gap = slices.length > 1 ? 0.03 : 0;
              const path =
                sweep >= Math.PI * 2 - 0.001
                  ? null
                  : arc(size / 2, size / 2, r, angle + gap / 2, angle + sweep - gap / 2);
              angle += sweep;
              return path ? (
                <Path
                  key={d.key || i}
                  d={path}
                  stroke={d.color}
                  strokeWidth={active === i ? stroke + 6 : stroke}
                  strokeLinecap="butt"
                  fill="none"
                  opacity={active == null || active === i ? 1 : 0.35}
                />
              ) : (
                <Circle
                  key={d.key || i}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={d.color}
                  strokeWidth={stroke}
                  fill="none"
                />
              );
            })}
          </Svg>
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0, left: 0, right: 0, bottom: 0,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: stroke + 8,
            } as any}
          >
            <Txt muted size={12} numberOfLines={1}>
              {focus ? focus.label : centerLabel}
            </Txt>
            <Txt mono size={17} numberOfLines={1} adjustsFontSizeToFit>
              {shortMoney(focus ? focus.value : total, currency)}
            </Txt>
            {focus && (
              <Txt muted size={12}>
                {Math.round((Math.abs(focus.value) / total) * 100)}%
              </Txt>
            )}
          </View>
        </View>
      </View>
      <View style={{ gap: 4 }}>
        {slices.map((d, i) => (
          <Pressable
            key={d.key || i}
            accessibilityRole="button"
            accessibilityLabel={`${d.label}: ${money(d.value, currency)}`}
            onPress={() => {
              tap();
              setActive(active === i ? null : i);
              if (d.key !== "__other") onSelect?.(d);
            }}
            style={({ pressed }) => [
              styles.between,
              {
                paddingVertical: 8,
                paddingHorizontal: 8,
                borderRadius: RADIUS.control,
                backgroundColor:
                  active === i ? colors.sunken : pressed ? colors.sunken : "transparent",
              },
            ]}
          >
            <View style={[styles.row, { flex: 1, gap: 10 }]}>
              <Dot color={d.color!} size={10} />
              <View style={{ flex: 1 }}>
                <Txt numberOfLines={1}>{d.label}</Txt>
                {!!d.note && (
                  <Txt size={11} tone={d.noteTone} muted={!d.noteTone} numberOfLines={1}>
                    {d.note}
                  </Txt>
                )}
              </View>
            </View>
            <Txt muted size={12} style={{ width: 40, textAlign: "right" }}>
              {Math.round((Math.abs(d.value) / total) * 100)}%
            </Txt>
            <Txt mono size={13} style={{ minWidth: 84, textAlign: "right" }}>
              {money(d.value, currency)}
            </Txt>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
/** Ranked horizontal bars, e.g. top merchants. */
export function RankBars({
  data,
  currency = "SGD",
  onSelect,
  limit = 8,
}: {
  data: Datum[];
  currency?: string;
  onSelect?: (d: Datum) => void;
  limit?: number;
}) {
  const { colors } = useTheme();
  const rows = data.slice(0, limit);
  const max = Math.max(1, ...rows.map((d) => Math.abs(d.value)));
  return (
    <View style={{ gap: 14 }}>
      {rows.map((d, i) => (
        <Pressable
          key={d.key || i}
          accessibilityRole={onSelect ? "button" : undefined}
          accessibilityLabel={`${d.label}: ${money(d.value, currency)}`}
          disabled={!onSelect}
          onPress={() => onSelect?.(d)}
          style={{ gap: 6 }}
        >
          <View style={styles.between}>
            <Txt numberOfLines={1} style={{ flex: 1 }}>
              {d.label}
            </Txt>
            <Txt mono size={13}>
              {money(d.value, currency)}
            </Txt>
          </View>
          <Progress
            value={Math.abs(d.value) / max}
            color={d.color || colors.purple}
            height={7}
          />
        </Pressable>
      ))}
    </View>
  );
}

/* ---------------------------------------------------------------------------
 * The Analytics report's charts, as on the web: a pace line, bars with an
 * average, a category donut and a ranked list. Marks in the brand purple.
 * ------------------------------------------------------------------------- */

/** "4k", "250", "−1.5k": an axis tick without the currency. */
const axisMoney = (value: number) => {
  const abs = Math.abs(value);
  const text = abs >= 1000 ? `${Math.round((abs / 1000) * 10) / 10}k` : String(Math.round(abs));
  return value < 0 ? `−${text}` : text;
};
/** "12 Dec" for a day key, "Dec 26" for a month key. */
const pointLabel = (key: string) => (key.length > 7 ? fmtDate(key, false) : fmtMonth(key, true));
const GUTTER = 34;

/** Round ticks over the values, and the y of a value in a plot `height` tall. */
const useScale = (values: number[], height: number) => {
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values)) ?? [0, 1];
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const top = 6;
  const y = (value: number) => top + ((high - value) / (high - low || 1)) * (height - top);
  return { ticks, y };
};

/** Gridlines with their values in the left gutter. */
function YGrid({ ticks, y, width, height }: { ticks: number[]; y: (v: number) => number; width: number; height: number }) {
  const { colors } = useTheme();
  return (
    <>
      {ticks.map((tick) => (
        <Txt
          key={tick}
          muted
          size={10}
          numberOfLines={1}
          style={{ position: "absolute", left: 0, width: GUTTER - 6, textAlign: "right", top: Math.min(Math.max(y(tick) - 7, 0), height - 14) }}
        >
          {axisMoney(tick)}
        </Txt>
      ))}
      <View pointerEvents="none" style={{ position: "absolute", left: GUTTER, top: 0 }}>
        <Svg width={width} height={height}>
          {ticks.map((tick) => (
            <Line key={tick} x1={0} x2={width} y1={y(tick)} y2={y(tick)} stroke={colors.line} strokeWidth={1} />
          ))}
        </Svg>
      </View>
    </>
  );
}

/** Day (or month) names under a plot, about `count` of them. */
function XLabels({ keys, x, width, count }: { keys: string[]; x: (i: number) => number; width: number; count: number }) {
  const every = Math.max(1, Math.ceil(keys.length / count));
  return (
    <View style={{ height: 14, marginLeft: GUTTER }}>
      {keys.map((key, i) =>
        i % every === 0 ? (
          <Txt
            key={key}
            muted
            size={10}
            numberOfLines={1}
            style={{ position: "absolute", width: 48, textAlign: "center", left: Math.min(Math.max(x(i) - 24, -4), width - 44) }}
          >
            {pointLabel(key)}
          </Txt>
        ) : null,
      )}
    </View>
  );
}

/** Taps across a plot: the nearest column of `count` reads out. */
function TapStrips({ count, labels, onPress }: { count: number; labels: (i: number) => string; onPress: (i: number) => void }) {
  return (
    <View style={{ position: "absolute", top: 0, bottom: 0, left: GUTTER, right: 0, flexDirection: "row" } as any}>
      {Array.from({ length: count }, (_, i) => (
        <Pressable
          key={i}
          accessibilityRole="button"
          accessibilityLabel={labels(i)}
          style={{ flex: 1 }}
          onPress={() => {
            tap();
            onPress(i);
          }}
        />
      ))}
    </View>
  );
}

/**
 * Running total of this period against the previous period's, day by day (or
 * month by month). The current line stops at today; tap to read a day.
 */
export function PaceChart({
  rows,
  currentName,
  previousName,
  currency = "SGD",
  height = 170,
}: {
  rows: PaceRow[];
  currentName: string;
  previousName: string;
  currency?: string;
  height?: number;
}) {
  const { colors } = useTheme();
  const { width: full, onLayout } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const dataKey = rows.map((r) => `${r.key}:${r.current}`).join("|");
  useEffect(() => setActive(null), [dataKey]);
  const width = Math.max(full - GUTTER, 0);
  const lastCurrent = rows.reduce((last, row, i) => (row.current !== null ? i : last), -1);
  const shown = active ?? (lastCurrent >= 0 ? lastCurrent : rows.length - 1);
  const { ticks, y } = useScale(rows.flatMap((r) => [r.current ?? 0, r.previous ?? 0]), height);
  const x = (i: number) => (rows.length > 1 ? (i / (rows.length - 1)) * width : width / 2);
  const path = (pick: (row: PaceRow) => number | null) =>
    rows
      .map((row, i) => [i, pick(row)] as const)
      .filter(([, v]) => v !== null)
      .map(([i, v], n) => `${n ? "L" : "M"}${x(i)},${y(v as number)}`)
      .join(" ");
  const row = rows[shown];
  const ring = (cx: number, cy: number, fill: string) => <Circle cx={cx} cy={cy} r={4} fill={fill} stroke={colors.card} strokeWidth={2} />;
  return (
    <View style={{ gap: 8 }}>
      {row && (
        <View style={{ gap: 2 }}>
          <Txt muted size={12}>
            To {pointLabel(row.current !== null ? row.key : row.previousKey ?? row.key)}
          </Txt>
          <View style={[styles.row, { gap: 16, flexWrap: "wrap" }]}>
            {[
              { name: currentName, color: BRAND, value: row.current },
              { name: previousName, color: colors.faint, value: row.previous },
            ].map((item) => (
              <View key={item.name} style={[styles.row, { gap: 6 }]}>
                <View style={{ width: 14, height: 2, borderRadius: 1, backgroundColor: item.color }} />
                <Txt muted size={12}>
                  {item.name}
                </Txt>
                <Txt mono size={13}>
                  {item.value === null ? "—" : money(item.value, currency)}
                </Txt>
              </View>
            ))}
          </View>
        </View>
      )}
      <View onLayout={onLayout} style={{ height }}>
        {width > 0 && (
          <>
            <YGrid ticks={ticks} y={y} width={width} height={height} />
            <View pointerEvents="none" style={{ position: "absolute", left: GUTTER, top: 0 }}>
              <Svg width={width} height={height}>
                {active !== null && <Line x1={x(shown)} x2={x(shown)} y1={0} y2={height} stroke={colors.faint} strokeWidth={1} />}
                <Path d={path((r) => r.previous)} stroke={colors.faint} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
                <Path d={path((r) => r.current)} stroke={BRAND} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
                {active !== null && row?.previous != null && ring(x(shown), y(row.previous), colors.faint)}
                {row?.current != null && ring(x(shown), y(row.current), BRAND)}
                {active !== null && shown !== lastCurrent && lastCurrent >= 0 && ring(x(lastCurrent), y(rows[lastCurrent].current as number), BRAND)}
              </Svg>
            </View>
            <TapStrips
              count={rows.length}
              labels={(i) => `To ${pointLabel(rows[i].key)}: ${money(rows[i].current ?? rows[i].previous ?? 0, currency)}`}
              onPress={setActive}
            />
          </>
        )}
      </View>
      {width > 0 && <XLabels keys={rows.map((r) => r.key)} x={x} width={width} count={5} />}
    </View>
  );
}

/**
 * Bars per day (or month) in the brand purple with a dashed line at the
 * average. Net flow is green above zero and red below; income and spending
 * pairs income (green) with spending. Tap a bar to read it.
 */
export function FlowBars({
  data,
  mode,
  currency = "SGD",
  height = 170,
  average,
  averageLabel,
  onSelect,
}: {
  data: FlowPoint[];
  mode: "spending" | "income" | "inOut" | "net";
  currency?: string;
  height?: number;
  /** Drawn as a dashed line (single modes only). */
  average?: number;
  /** Read out until a bar is tapped, e.g. "Average $70.11 a day". */
  averageLabel?: string;
  onSelect?: (key: string) => void;
}) {
  const { colors } = useTheme();
  const { width: full, onLayout } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const dataKey = data.map((d) => d.key).join("|");
  useEffect(() => setActive(null), [dataKey, mode]);
  const width = Math.max(full - GUTTER, 0);
  const single = mode === "spending" || mode === "income";
  const one = (d: FlowPoint) => (mode === "income" ? d.totalIn : mode === "net" ? d.net : d.totalOut);
  const { ticks, y } = useScale(
    data.flatMap((d) => (mode === "inOut" ? [d.totalIn, d.totalOut] : [one(d)])).concat(single && average ? [average] : []),
    height,
  );
  const n = Math.max(1, data.length);
  const slot = width / n;
  const barW = Math.max(2, Math.min(mode === "inOut" ? 12 : 24, slot * (mode === "inOut" ? 0.36 : 0.7)));
  const x = (i: number) => slot * i + slot / 2;
  const base = y(0);
  const bar = (key: string, cx: number, value: number, fill: string) => {
    const top = Math.min(y(value), base);
    const h = Math.max(Math.abs(y(value) - base), value ? 2 : 0);
    // Rounded at the data end only: a rounded rect with the base end squared off by a plain one.
    const r = Math.min(RADIUS.mark * 2, barW / 2, h / 2);
    const up = value >= 0;
    return (
      <G key={key}>
        <Rect x={cx - barW / 2} y={top} width={barW} height={h} rx={r} fill={fill} />
        {h > r && <Rect x={cx - barW / 2} y={up ? top + h - r : top} width={barW} height={r} fill={fill} />}
      </G>
    );
  };
  const point = active !== null ? data[active] : null;
  const readout = point
    ? mode === "inOut"
      ? `${pointLabel(point.key)} · in ${money(point.totalIn, currency)} · out ${money(point.totalOut, currency)}`
      : `${pointLabel(point.key)} · ${mode === "net" && point.net > 0 ? "+" : ""}${money(one(point), currency)}`
    : averageLabel;
  return (
    <View style={{ gap: 8 }}>
      {!!readout && (
        <Txt muted={!point} mono={!!point} size={12} numberOfLines={1}>
          {readout}
        </Txt>
      )}
      <View onLayout={onLayout} style={{ height }}>
        {width > 0 && (
          <>
            <YGrid ticks={ticks} y={y} width={width} height={height} />
            <View pointerEvents="none" style={{ position: "absolute", left: GUTTER, top: 0 }}>
              <Svg width={width} height={height}>
                {data.map((d, i) => (
                  <G key={d.key} opacity={active !== null && active !== i ? 0.35 : 1}>
                    {mode === "inOut" ? (
                      <>
                        {bar("in", x(i) - barW / 2 - 1, d.totalIn, colors.green)}
                        {bar("out", x(i) + barW / 2 + 1, d.totalOut, BRAND)}
                      </>
                    ) : (
                      bar("one", x(i), one(d), mode === "net" ? (d.net >= 0 ? colors.green : colors.red) : BRAND)
                    )}
                  </G>
                ))}
                {single && !!average && (
                  <Line x1={0} x2={width} y1={y(average)} y2={y(average)} stroke={colors.muted} strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="6 4" />
                )}
              </Svg>
            </View>
            {single && !!average && (
              <Txt muted size={10} style={{ position: "absolute", right: 0, top: Math.max(y(average) - 16, 0) }}>
                avg
              </Txt>
            )}
            <TapStrips
              count={data.length}
              labels={(i) => `${pointLabel(data[i].key)}: ${money(one(data[i]), currency)}`}
              onPress={(i) => {
                setActive(i);
                onSelect?.(data[i].key);
              }}
            />
          </>
        )}
      </View>
      {width > 0 && <XLabels keys={data.map((d) => d.key)} x={x} width={width} count={6} />}
    </View>
  );
}

export type DonutSlice = {
  key: string;
  name: string;
  color: string;
  icon?: string | null;
  value: number;
  transactionCount: number;
  /** The grouped tail: not a filter. */
  other?: boolean;
};

/**
 * Donut of a period's categories with the total in the middle, and a legend
 * underneath: tap a row to filter by it. With one selected the rest dim.
 */
export function CategoryDonut({
  rows,
  selectedKey,
  onSelect,
  currency = "SGD",
  size = 200,
}: {
  rows: DonutSlice[];
  selectedKey?: string | null;
  onSelect: (key: string) => void;
  currency?: string;
  size?: number;
}) {
  const { colors } = useTheme();
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const selected = rows.find((row) => row.key === selectedKey);
  const dimmed = (row: DonutSlice) => !!selected && row.key !== selected.key;
  const share = (value: number) => (total ? Math.round((value / total) * 100) : 0);
  const stroke = 30;
  const r = (size - stroke) / 2;
  // A 2px gap of card between slices.
  const gap = rows.length > 1 ? 2 / r : 0;
  let angle = -Math.PI / 2;
  return (
    <View style={{ gap: 16 }}>
      <View style={{ alignItems: "center" }}>
        <View style={{ width: size, height: size }}>
          <Svg width={size} height={size}>
            {rows.map((row) => {
              const sweep = total ? (row.value / total) * Math.PI * 2 : 0;
              const start = angle;
              angle += sweep;
              const opacity = dimmed(row) ? 0.25 : 1;
              if (sweep >= Math.PI * 2 - 0.001)
                return <Circle key={row.key} cx={size / 2} cy={size / 2} r={r} stroke={row.color} strokeWidth={stroke} fill="none" opacity={opacity} />;
              if (sweep <= gap) return null;
              return (
                <Path
                  key={row.key}
                  d={arc(size / 2, size / 2, r, start + gap / 2, start + sweep - gap / 2)}
                  stroke={row.color}
                  strokeWidth={stroke}
                  fill="none"
                  opacity={opacity}
                />
              );
            })}
          </Svg>
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", paddingHorizontal: stroke + 10 } as any}
          >
            <Txt muted size={12} numberOfLines={1}>
              {selected ? selected.name : "Total"}
            </Txt>
            <Txt figure size={20} numberOfLines={1} adjustsFontSizeToFit>
              {money(selected ? selected.value : total, currency)}
            </Txt>
          </View>
        </View>
      </View>
      <View style={{ gap: 2 }}>
        {rows.map((row) => {
          const on = row.key === selectedKey;
          return (
            <Pressable
              key={row.key}
              accessibilityRole={row.other ? undefined : "button"}
              accessibilityState={row.other ? undefined : { selected: on }}
              accessibilityLabel={`${row.name}: ${money(row.value, currency)}, ${share(row.value)}%`}
              disabled={row.other}
              onPress={() => {
                tap();
                onSelect(row.key);
              }}
              style={({ pressed }) => [
                styles.row,
                {
                  gap: 12,
                  minHeight: 52,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: RADIUS.control,
                  borderWidth: 1,
                  borderColor: on ? colors.purple : "transparent",
                  backgroundColor: on ? colors.tint : pressed ? colors.sunken : "transparent",
                  opacity: dimmed(row) ? 0.5 : 1,
                },
              ]}
            >
              {row.other ? (
                <View style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
                  <Dot color={row.color} size={10} />
                </View>
              ) : (
                <IconBubble solid icon={categoryIonicon({ name: row.name, icon: row.icon })} color={row.color} size={32} />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt bold size={14} numberOfLines={1}>
                  {row.name}
                </Txt>
                <Txt muted size={12}>
                  {plural(row.transactionCount, "transaction")}
                </Txt>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Txt mono size={14}>
                  {money(row.value, currency)}
                </Txt>
                <Txt muted size={12}>
                  {share(row.value)}%
                </Txt>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export type RankedRow = { key: string; name: string; value: number; transactionCount: number; avatar: React.ReactNode };

/** A ranked list with a thin bar per row; the first `limit` rows until "Show all". */
export function RankedList({
  rows,
  limit = 8,
  selectedKey,
  onSelect,
  currency = "SGD",
}: {
  rows: RankedRow[];
  limit?: number;
  selectedKey?: string | null;
  onSelect: (key: string) => void;
  currency?: string;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, limit);
  const max = Math.max(...rows.map((row) => row.value), 0);
  return (
    <View style={{ gap: 2 }}>
      {shown.map((row) => {
        const on = row.key === selectedKey;
        return (
          <Pressable
            key={row.key}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${row.name}: ${money(row.value, currency)}`}
            onPress={() => {
              tap();
              onSelect(row.key);
            }}
            style={({ pressed }) => [
              styles.row,
              {
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: RADIUS.control,
                borderWidth: 1,
                borderColor: on ? colors.purple : "transparent",
                backgroundColor: on ? colors.tint : pressed ? colors.sunken : "transparent",
              },
            ]}
          >
            {row.avatar}
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <View style={[styles.row, { gap: 10 }]}>
                <Txt bold size={14} numberOfLines={1} style={{ flex: 1 }}>
                  {row.name}
                </Txt>
                <Txt mono size={14}>
                  {money(row.value, currency)}
                </Txt>
              </View>
              <View style={[styles.row, { gap: 10 }]}>
                <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.inset }}>
                  <View style={{ height: 4, borderRadius: 2, backgroundColor: BRAND, width: `${max ? Math.max((row.value / max) * 100, 1) : 0}%` }} />
                </View>
                <Txt muted size={12}>
                  {plural(row.transactionCount, "transaction")}
                </Txt>
              </View>
            </View>
          </Pressable>
        );
      })}
      {rows.length > limit && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tap();
            setExpanded(!expanded);
          }}
          style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
        >
          <Txt bold size={14} style={{ color: colors.purple }}>
            {expanded ? "Show fewer" : `Show all ${rows.length}`}
          </Txt>
        </Pressable>
      )}
    </View>
  );
}

/** The reference bars (last month, the average): the pace chart's muted grey. */
const REFERENCE = "#94A3B8";

/** This month, last month and the average as bars on one scale, the current month in the brand colour. */
export function CompareBars({ bars, currency = "SGD" }: { bars: PaceBar[]; currency?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      {bars.map((bar) => {
        const current = bar.key === "current";
        return (
          <View key={bar.key} style={[styles.row, { gap: 10 }]} accessibilityLabel={`${bar.name}: ${money(bar.value, currency)}`}>
            <Txt size={13} bold={current} muted={!current} numberOfLines={1} style={{ width: 120 }}>
              {bar.name}
            </Txt>
            <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.inset }}>
              <View
                style={{
                  height: 8,
                  borderRadius: 4,
                  width: `${Math.max(bar.share * 100, bar.value > 0 ? 1 : 0)}%`,
                  backgroundColor: current ? BRAND : REFERENCE,
                }}
              />
            </View>
            <Txt mono size={13} muted={!current} style={{ minWidth: 76, textAlign: "right" }}>
              {money(bar.value, currency)}
            </Txt>
          </View>
        );
      })}
    </View>
  );
}

/**
 * Category changes as diverging bars from a centre line: less spending to
 * the left in green, more to the right in red. The change sits beside the
 * name; the first `limit` rows until "Show all".
 */
export function DivergingBars({ rows, currency = "SGD", limit = 8 }: { rows: ChangeRow[]; currency?: string; limit?: number }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, limit);
  return (
    <View style={{ gap: 4 }}>
      <View style={[styles.row, { paddingLeft: 44 }]}>
        <Txt muted size={11} style={{ flex: 1, textAlign: "right", paddingRight: 8 }}>
          Spent less
        </Txt>
        <Txt muted size={11} style={{ flex: 1, paddingLeft: 8 }}>
          Spent more
        </Txt>
      </View>
      {shown.map((row) => {
        const less = row.delta < 0;
        const percent = percentText(row);
        const bar = (
          <View
            style={{
              height: 8,
              minWidth: 3,
              width: `${row.share * 100}%`,
              backgroundColor: less ? colors.green : colors.red,
              borderTopLeftRadius: less ? 4 : 0,
              borderBottomLeftRadius: less ? 4 : 0,
              borderTopRightRadius: less ? 0 : 4,
              borderBottomRightRadius: less ? 0 : 4,
            }}
          />
        );
        return (
          <View
            key={row.key}
            accessible
            accessibilityLabel={`${row.name}: ${money(row.previousTotalOut, currency)} to ${money(row.totalOut, currency)}`}
            style={{ flexDirection: "row", gap: 12, paddingVertical: 8 }}
          >
            <IconBubble solid icon={categoryIonicon({ name: row.name, icon: row.icon })} color={row.color || "#9ca3af"} size={32} />
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <View style={[styles.row, { gap: 8 }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={[styles.row, { gap: 6 }]}>
                    <Txt bold size={14} numberOfLines={1} style={{ flexShrink: 1 }}>
                      {row.name}
                    </Txt>
                    {row.isNew && <SmallTag label="New" />}
                  </View>
                  <Txt muted size={12}>
                    {money(row.previousTotalOut, currency)} → {money(row.totalOut, currency)}
                  </Txt>
                </View>
                <Txt size={12} mono style={{ color: less ? colors.green : colors.red }}>
                  {`${less ? "−" : "+"}${money(Math.abs(row.delta), currency)}`}
                  {percent ? <Txt muted size={12}>{` ${percent}`}</Txt> : null}
                </Txt>
              </View>
              <View style={{ flexDirection: "row", height: 10, alignItems: "center" }}>
                <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", borderRightWidth: 1, borderColor: colors.line, height: 10, alignItems: "center" }}>
                  {less && bar}
                </View>
                <View style={{ flex: 1, flexDirection: "row", height: 10, alignItems: "center" }}>{!less && bar}</View>
              </View>
            </View>
          </View>
        );
      })}
      {rows.length > limit && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tap();
            setExpanded(!expanded);
          }}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Txt bold size={14} style={{ color: colors.purple }}>
            {expanded ? "Show fewer" : `Show all ${rows.length}`}
          </Txt>
        </Pressable>
      )}
    </View>
  );
}

/** A small neutral label: "New", "New merchant", "Unusually large". */
export function SmallTag({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: colors.sunken, borderRadius: RADIUS.chip, paddingHorizontal: 5, paddingVertical: 1 }}>
      <Txt bold size={11} style={{ color: colors.muted }}>
        {label}
      </Txt>
    </View>
  );
}
