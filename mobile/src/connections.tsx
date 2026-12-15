import React from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Banner, Button, Card, KeyValue, Pill, Txt, useTheme, type Tone } from "./ui";
import type { ConnectionSummary, ConnectionTone } from "../../frontend/shared/connections";

const PILL_TONE: Record<ConnectionTone, Tone> = { ok: "green", warn: "amber", error: "red", off: "neutral" };

/**
 * A connection's status at a glance, as on the web's Connections cards: the
 * title and its status, one line, the last and next check, and what to do
 * when something needs the user, with its button. On the Connections list it
 * opens the connection's own screen.
 */
export function ConnectionStatus({
  icon,
  title,
  summary,
  rows,
  onPress,
  onProblem,
  problemBusy,
  children,
}: {
  icon: any;
  title: string;
  summary: ConnectionSummary;
  rows?: Array<[string, string]>;
  onPress?: () => void;
  onProblem?: () => void;
  problemBusy?: boolean;
  children?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const problem = summary.problem;
  return (
    <Card onPress={onPress} accessibilityLabel={onPress ? `${title}: ${summary.label}` : undefined}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Ionicons name={icon} size={22} color={colors.purple} />
        <Txt bold size={18} style={{ flex: 1 }} accessibilityRole="header">
          {title}
        </Txt>
        <Pill label={summary.label} tone={PILL_TONE[summary.tone]} />
        {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
      </View>
      <Txt muted size={13}>
        {summary.line}
      </Txt>
      {summary.lastCheck ? <KeyValue label="Last check" value={summary.lastCheck} /> : null}
      {summary.nextCheck ? <KeyValue label="Next check" value={summary.nextCheck} /> : null}
      {rows?.map(([label, value]) => <KeyValue key={label} label={label} value={value} />)}
      {problem && summary.tone !== "off" ? (
        <View style={{ gap: 8, marginTop: 4 }}>
          <Banner tone={summary.tone === "error" ? "red" : "amber"} message={problem.text} />
          {problem.button && onProblem ? <Button title={problem.button} compact loading={problemBusy} onPress={onProblem} /> : null}
        </View>
      ) : null}
      {children}
    </Card>
  );
}
