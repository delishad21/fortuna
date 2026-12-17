import React from "react";
import { Linking, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { RADIUS, Sheet, Txt, useTheme } from "./ui";
import {
  GMAIL_PRIVACY,
  GMAIL_SETUP_INTRO,
  GMAIL_SETUP_STEPS,
  GMAIL_SETUP_TITLE,
  GMAIL_TROUBLESHOOTING,
  type GmailSetupItem,
  type GmailSetupLink,
} from "../../frontend/shared/gmailSetup";

/**
 * "How to set this up" for Gmail, as a bottom sheet. The same words as the
 * web's side panel (frontend/shared/gmailSetup.ts); links open in the
 * system browser.
 */
export function GmailSetupSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={GMAIL_SETUP_TITLE}>
      <Txt muted size={14}>{GMAIL_SETUP_INTRO}</Txt>

      <Heading>Set up</Heading>
      {GMAIL_SETUP_STEPS.map((step, index) => (
        <View key={step.title} style={{ flexDirection: "row", gap: 12 }}>
          <StepNumber n={index + 1} />
          <View style={{ flex: 1 }}>
            <Item item={step} />
          </View>
        </View>
      ))}

      <Heading divider>Troubleshooting</Heading>
      {GMAIL_TROUBLESHOOTING.map((item) => (
        <Item key={item.title} item={item} />
      ))}

      <Heading divider>Privacy</Heading>
      {GMAIL_PRIVACY.map((item) => (
        <Item key={item.title} item={item} />
      ))}
    </Sheet>
  );
}

function Heading({ children, divider = false }: { children: string; divider?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={divider ? { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 16 } : undefined}>
      <Txt accessibilityRole="header" bold size={16}>
        {children}
      </Txt>
    </View>
  );
}

function StepNumber({ n }: { n: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: 12,
        backgroundColor: colors.tint,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Txt bold size={12} style={{ color: colors.purple, lineHeight: 16 }}>
        {n}
      </Txt>
    </View>
  );
}

function Item({ item }: { item: GmailSetupItem }) {
  return (
    <View style={{ gap: 6 }}>
      <Txt bold size={14}>
        {item.title}
      </Txt>
      {item.body.map((line) => (
        <Txt key={line} muted size={14}>
          {line}
        </Txt>
      ))}
      {item.links?.map((link) => <LinkRow key={link.href} link={link} />)}
    </View>
  );
}

function LinkRow({ link }: { link: GmailSetupLink }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${link.label}`}
      onPress={() => void Linking.openURL(link.href)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: RADIUS.card,
        backgroundColor: pressed ? colors.tint : colors.card,
      })}
    >
      <Txt bold size={14} numberOfLines={1} style={{ flex: 1, color: colors.purple }}>
        {link.label}
      </Txt>
      <Ionicons name="open-outline" size={16} color={colors.purple} />
    </Pressable>
  );
}
