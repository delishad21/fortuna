import { REVIEW, STATEMENT } from "../../frontend/shared/glossary";
import { entryTitle } from "../../frontend/shared/reimbursables";
import { formatDay } from "../../frontend/shared/dates";
import { formatDateTimeIn, formatDayIn, shiftDay } from "../../frontend/shared/timezone";
import { currentTimeZone, userToday } from "./timezone";
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import type { StatementStatus } from "../../frontend/shared/entrySource";
import { formatOriginal } from "../../frontend/shared/foreignAmounts";
import { inkOn, solidFill, tintHex, UNCATEGORIZED_COLOR } from "../../frontend/shared/tint";
import { categoryIonicon } from "../../frontend/shared/categoryIcons";
import { cardDisplay, cardTile } from "../../frontend/shared/accountTypes";

const light = {
  bg: "#F3F4F6",
  card: "#FFFFFF",
  sunken: "#F9FAFB",
  text: "#111928",
  muted: "#6B7280",
  faint: "#9CA3AF",
  line: "#E6EBF1",
  /** Inset areas: tab tracks, bar tracks. */
  inset: "#E5E7EB",
  /** Top edge of a card (dark mode's 1px highlight; the line colour in light). */
  highlight: "#E6EBF1",
  purple: "#5750F1",
  tint: "#EEEDFF",
  green: "#22AD5C",
  greenTint: "#E7F7EE",
  red: "#F23030",
  redTint: "#FEECEC",
  amber: "#B45309",
  amberTint: "#FEF3C7",
  blue: "#2563EB",
  blueTint: "#E8F0FE",
  backdrop: "rgba(17,25,40,0.45)",
};
const dark: typeof light = {
  bg: "#040A14",
  card: "#0C1624",
  sunken: "#08111D",
  text: "#F9FAFB",
  muted: "#A9B4C4",
  faint: "#6B7686",
  line: "#1A2432",
  inset: "#1C2A3C",
  highlight: "rgba(255,255,255,0.07)",
  purple: "#9A91FF",
  tint: "#201C43",
  green: "#34D399",
  greenTint: "#0E2A20",
  red: "#F87171",
  redTint: "#3A1414",
  amber: "#FBBF24",
  amberTint: "#33270B",
  blue: "#60A5FA",
  blueTint: "#0F213D",
  backdrop: "rgba(0,0,0,0.6)",
};
export type Colors = typeof light;
export type Tone = "neutral" | "purple" | "green" | "red" | "amber" | "blue";
/**
 * Corner radii, the same steps as the web's (globals.css): cards and sheets,
 * inputs, buttons and tiles, chips and badges, and small marks (checkboxes,
 * chart bars). Round things (avatars, dots, count pills, progress bars) stay
 * round with their own half-height radius.
 */
export const RADIUS = { card: 8, control: 6, chip: 4, mark: 2 } as const;
export const BRAND = "#5750F1";
export const PALETTE = [
  "#5750F1",
  "#8136DA",
  "#E0457B",
  "#F2994A",
  "#F2C94C",
  "#22AD5C",
  "#14B8A6",
  "#0EA5E9",
  "#3B82F6",
  "#64748B",
];
const ThemeContext = createContext({
  colors: light,
  mode: "system",
  setMode: (_: string) => {},
  isDark: false,
});
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [mode, updateMode] = useState("system");
  useEffect(() => {
    void AsyncStorage.getItem("fortuna.theme").then((value) => {
      if (value && ["system", "light", "dark"].includes(value))
        updateMode(value);
    });
  }, []);
  const setMode = (value: string) => {
    updateMode(value);
    void AsyncStorage.setItem("fortuna.theme", value);
  };
  const isDark = mode === "dark" || (mode === "system" && system === "dark");
  return (
    <ThemeContext.Provider
      value={{ colors: isDark ? dark : light, mode, setMode, isDark }}
    >
      {children}
      <ToastHost />
    </ThemeContext.Provider>
  );
}
export const useTheme = () => useContext(ThemeContext);
export function toneColors(colors: Colors, tone: Tone = "neutral") {
  return {
    neutral: { fg: colors.muted, bg: colors.sunken },
    purple: { fg: colors.purple, bg: colors.tint },
    green: { fg: colors.green, bg: colors.greenTint },
    red: { fg: colors.red, bg: colors.redTint },
    amber: { fg: colors.amber, bg: colors.amberTint },
    blue: { fg: colors.blue, bg: colors.blueTint },
  }[tone];
}
export const tap = () => {
  if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
};
export const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  between: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  stack: { gap: 16 },
  content: { padding: 16, gap: 16, paddingBottom: 48 },
  card: {
    borderRadius: RADIUS.card,
    padding: 16,
    gap: 12,
    borderWidth: 1,
  },
  title: {
    fontFamily: "DMSans_600SemiBold",
    fontSize: 20,
    lineHeight: 26,
  },
  body: { fontFamily: "DMSans_400Regular", fontSize: 15, lineHeight: 22 },
  label: { fontFamily: "DMSans_600SemiBold", fontSize: 13 },
  money: { fontFamily: "DMMono_400Regular", fontSize: 16 },
  input: {
    borderRadius: RADIUS.control,
    borderWidth: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
  },
});
export function Txt({
  children,
  muted = false,
  size = 15,
  bold = false,
  mono = false,
  figure = false,
  caps = false,
  tone,
  style,
  ...props
}: any) {
  const { colors } = useTheme();
  // figure: Montserrat 600 with tabular digits, for the big numbers.
  // caps: the 11px uppercase label over a figure.
  const font = figure ? "Montserrat_600SemiBold" : mono || bold || caps ? "DMSans_600SemiBold" : "DMSans_400Regular";
  return (
    <Text
      {...props}
      style={[
        styles.body,
        {
          color: tone
            ? toneColors(colors, tone).fg
            : muted
              ? colors.muted
              : colors.text,
          fontSize: caps ? 11 : size,
          lineHeight: figure ? Math.round(size * 1.15) : caps ? 16 : Math.round(size * 1.4),
          fontFamily: font,
          ...(mono || figure ? { fontVariant: ["tabular-nums" as const] } : {}),
          ...(caps ? { textTransform: "uppercase" as const, letterSpacing: 0.88 } : {}),
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
/**
 * Card depth: a soft two-layer shadow in light mode (approximated by one, as
 * native shadows have one layer), a 1px top highlight and a deeper shadow in
 * dark mode.
 */
export const cardDepth = (colors: Colors, isDark: boolean) => ({
  borderColor: colors.line,
  borderTopColor: colors.highlight,
  shadowColor: isDark ? "#000" : "#111928",
  shadowOpacity: isDark ? 0.35 : 0.07,
  shadowRadius: isDark ? 24 : 12,
  shadowOffset: { width: 0, height: isDark ? 8 : 4 },
  elevation: isDark ? 4 : 2,
});
export function Card({ children, style, onPress, accessibilityLabel }: any) {
  const { colors, isDark } = useTheme();
  const base = [
    styles.card,
    { backgroundColor: colors.card, ...cardDepth(colors, isDark) },
    style,
  ];
  if (onPress)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        style={({ pressed }) => [...base, { opacity: pressed ? 0.85 : 1 }]}
      >
        {children}
      </Pressable>
    );
  return <View style={base}>{children}</View>;
}
/**
 * A card filled solid in a deeper shade of an account's colour, deep enough
 * for white text to meet WCAG AA: the dashboard's account cards and the
 * payment-card tiles. Its text goes in solidFill(color).ink (white).
 */
export function SolidCard({ color, style, children }: { color: string; style?: any; children: React.ReactNode }) {
  const { fill } = solidFill(color);
  return <Card style={[{ backgroundColor: fill, borderColor: fill, borderTopColor: fill }, style]}>{children}</Card>;
}
/**
 * A payment card as a tile in its account's colour: its kind (the nickname)
 * at top left, the network at top right, and the last 4 digits large at the
 * bottom. `children` sit at bottom right (actions, a status).
 */
export function PaymentCardTile({
  color,
  card,
  children,
}: {
  color: string;
  card: { last4: string; network: string | null; nickname: string | null };
  children?: React.ReactNode;
}) {
  const { ink } = solidFill(color);
  const { kind, network, last4 } = cardTile(card);
  return (
    <SolidCard color={color} style={{ minHeight: 132, justifyContent: "space-between", gap: 20 }}>
      <View style={styles.between}>
        <Txt bold size={14} numberOfLines={1} style={{ color: ink, flexShrink: 1 }}>
          {kind}
        </Txt>
        {!!network && (
          <Txt bold size={14} style={{ color: ink, letterSpacing: 1 }}>
            {network}
          </Txt>
        )}
      </View>
      <View style={[styles.between, { alignItems: "flex-end" }]}>
        <Txt figure size={22} numberOfLines={1} accessibilityLabel={`Card ending ${card.last4}`} style={{ color: ink, letterSpacing: 4 }}>
          •••• {last4}
        </Txt>
        {children}
      </View>
    </SolidCard>
  );
}
/** An icon button on a solid card, in the card's text colour. */
export function InkIconButton({ icon, label, color, onPress }: { icon: any; label: string; color: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => ({
        width: 36,
        height: 36,
        borderRadius: RADIUS.control,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? tintHex(color, 0.15) : "transparent",
      })}
    >
      <Ionicons name={icon} size={18} color={color} />
    </Pressable>
  );
}
export function Button({
  title,
  onPress,
  secondary = false,
  danger = false,
  ghost = false,
  disabled = false,
  loading = false,
  compact = false,
  icon,
  style,
  label,
}: {
  title: string;
  /** Accessible name when it should differ from the visible title. */
  label?: string;
  onPress: () => void;
  secondary?: boolean;
  danger?: boolean;
  ghost?: boolean;
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
  icon?: any;
  style?: any;
}) {
  const { colors } = useTheme();
  const fg = ghost
    ? danger
      ? colors.red
      : colors.purple
    : secondary
      ? danger
        ? colors.red
        : colors.text
      : "#FFFFFF";
  // One button system: primary filled, secondary outlined, ghost.
  const bg = ghost || secondary ? "transparent" : danger ? colors.red : BRAND;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label || title}
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [
        {
          minHeight: compact ? 36 : 44,
          borderRadius: RADIUS.control,
          borderWidth: secondary && !ghost ? 1 : 0,
          borderColor: danger ? colors.red : colors.line,
          paddingVertical: compact ? 7 : 11,
          paddingHorizontal: compact ? 12 : 16,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: 8,
          backgroundColor: bg,
          opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} size="small" />
      ) : (
        icon && <Ionicons name={icon} color={fg} size={compact ? 16 : 19} />
      )}
      <Txt
        bold
        size={compact ? 13 : 14}
        style={{ color: fg, textAlign: "center", flexShrink: 1 }}
        numberOfLines={compact ? 1 : 2}
      >
        {title}
      </Txt>
    </Pressable>
  );
}
export function IconButton({
  icon,
  onPress,
  label,
  tone = "neutral",
  size = 40,
  filled = true,
  disabled = false,
}: {
  icon: any;
  onPress: () => void;
  label: string;
  tone?: Tone;
  size?: number;
  filled?: boolean;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const t = toneColors(colors, tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={6}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: RADIUS.control,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: filled
          ? tone === "neutral"
            ? colors.card
            : t.bg
          : "transparent",
        borderWidth: filled && tone === "neutral" ? 1 : 0,
        borderColor: colors.line,
        opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
      })}
    >
      <Ionicons
        name={icon}
        size={Math.round(size * 0.48)}
        color={tone === "neutral" ? colors.text : t.fg}
      />
    </Pressable>
  );
}
export function Input({
  label,
  value,
  onChangeText,
  hint,
  icon,
  error,
  style,
  ...props
}: any) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      {!!label && (
        <Txt muted size={13} bold>
          {label}
        </Txt>
      )}
      <View
        style={[
          styles.input,
          {
            flexDirection: "row",
            alignItems: props.multiline ? "flex-start" : "center",
            gap: 10,
            paddingVertical: 0,
            borderColor: error
              ? colors.red
              : focused
                ? colors.purple
                : colors.line,
            backgroundColor: colors.card,
          },
        ]}
      >
        {icon && <Ionicons name={icon} size={18} color={colors.muted} />}
        <TextInput
          accessibilityLabel={label || props.placeholder}
          value={value ?? ""}
          onChangeText={onChangeText}
          placeholderTextColor={colors.faint}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...props}
          // Merge last so a caller's style adds to the base (text colour, font) instead of replacing it.
          style={[
            {
              flex: 1,
              color: colors.text,
              fontSize: 16,
              fontFamily: "DMSans_400Regular",
              paddingVertical: 10,
              minHeight: props.multiline ? 88 : undefined,
              textAlignVertical: props.multiline ? "top" : "center",
              ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as any) : {}),
            },
            style,
          ]}
        />
      </View>
      {!!hint && (
        <Txt muted size={12}>
          {hint}
        </Txt>
      )}
    </View>
  );
}
export function SearchBar({
  value,
  onChangeText,
  placeholder = "Search",
  label,
  autoFocus,
  onSubmitEditing,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  label?: string;
  autoFocus?: boolean;
  onSubmitEditing?: () => void;
}) {
  const { colors } = useTheme();
  const inputRef = useRef<TextInput>(null);
  // Focus once a sheet has finished opening; autoFocus loses to the modal's own focus.
  useEffect(() => {
    if (!autoFocus) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 350);
    return () => clearTimeout(timer);
  }, [autoFocus]);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: RADIUS.control,
        paddingHorizontal: 12,
        backgroundColor: colors.card,
        borderWidth: 1,
        borderColor: colors.line,
        minHeight: 44,
      }}
    >
      <Ionicons name="search" size={18} color={colors.muted} />
      <TextInput
        accessibilityLabel={label || placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        ref={inputRef}
        autoCorrect={false}
        onSubmitEditing={onSubmitEditing}
        returnKeyType={onSubmitEditing ? "done" : undefined}
        style={{
          flex: 1,
          color: colors.text,
          fontSize: 15,
          fontFamily: "DMSans_400Regular",
          paddingVertical: 10,
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as any) : {}),
        }}
      />
      {!!value && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChangeText("")}
          hitSlop={10}
        >
          <Ionicons name="close-circle" size={18} color={colors.faint} />
        </Pressable>
      )}
    </View>
  );
}
/**
 * Keeps its children above the on-screen keyboard by padding its bottom by
 * however much the keyboard covers. Android draws edge-to-edge (Expo SDK 57)
 * and no longer shrinks the window for the keyboard, so both platforms pad.
 * The offset is this view's own top in the window (status bar and header),
 * measured rather than guessed, so it holds under a tab or stack header.
 */
export function KeyboardAvoid({
  style,
  children,
}: {
  style?: any;
  children: React.ReactNode;
}) {
  const ref = useRef<View>(null);
  const [offset, setOffset] = useState(0);
  return (
    <View
      ref={ref}
      style={{ flex: 1 }}
      onLayout={() =>
        ref.current?.measureInWindow((_x, y) => setOffset(Math.max(0, y)))
      }
    >
      <KeyboardAvoidingView
        style={[{ flex: 1 }, style]}
        behavior={Platform.OS === "web" ? undefined : "padding"}
        keyboardVerticalOffset={offset}
      >
        {children}
      </KeyboardAvoidingView>
    </View>
  );
}
/** Whether the on-screen keyboard is open, for dropping bottom insets it covers. */
export function useKeyboardShown() {
  const [shown, setShown] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const subs = [
      Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () =>
        setShown(true),
      ),
      Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
        setShown(false),
      ),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  return shown;
}
/** Bottom sheet presented over the current screen. */
export function Sheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  scroll = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  scroll?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // The keyboard covers the home indicator, so its inset would only leave a gap.
  const bottomInset = useKeyboardShown() ? 0 : insets.bottom;
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (visible) {
      slide.setValue(0);
      Animated.spring(slide, {
        toValue: 1,
        useNativeDriver: Platform.OS !== "web",
        damping: 22,
        stiffness: 220,
        mass: 0.9,
      }).start();
    }
  }, [visible, slide]);
  const Body: any = scroll ? ScrollView : View;
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoid style={{ justifyContent: "flex-end" }}>
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.backdrop }]}
        />
        <Animated.View
          style={{
            maxHeight: "92%",
            backgroundColor: colors.bg,
            borderTopLeftRadius: RADIUS.card,
            borderTopRightRadius: RADIUS.card,
            paddingBottom: footer ? 0 : Math.max(bottomInset, 12),
            overflow: "hidden",
            transform: [
              {
                translateY: slide.interpolate({
                  inputRange: [0, 1],
                  outputRange: [500, 0],
                }),
              },
            ],
          }}
        >
          <View style={{ alignItems: "center", paddingTop: 10 }}>
            <View
              style={{
                width: 40,
                height: 5,
                borderRadius: 3,
                backgroundColor: colors.line,
              }}
            />
          </View>
          {(title || subtitle) && (
            <View
              style={[
                styles.between,
                { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                {!!title && (
                  <Txt
                    style={{ fontFamily: "DMSans_600SemiBold", fontSize: 18 }}
                  >
                    {title}
                  </Txt>
                )}
                {!!subtitle && <Txt muted size={13}>{subtitle}</Txt>}
              </View>
              <IconButton icon="close" label="Close" onPress={onClose} size={34} />
            </View>
          )}
          <Body
            keyboardShouldPersistTaps="handled"
            {...(scroll
              ? { contentContainerStyle: { padding: 20, gap: 16 } }
              : { style: { padding: 20, gap: 16, flexShrink: 1 } })}
          >
            {children}
          </Body>
          {footer && (
            <View
              style={{
                padding: 16,
                paddingBottom: Math.max(bottomInset, 16),
                gap: 10,
                borderTopWidth: 1,
                borderTopColor: colors.line,
                backgroundColor: colors.card,
              }}
            >
              {footer}
            </View>
          )}
        </Animated.View>
      </KeyboardAvoid>
    </Modal>
  );
}
export type Action = {
  label: string;
  icon?: any;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
};
/** "More" button that opens a sheet of actions. */
export function ActionMenu({
  actions,
  title = "Actions",
  icon = "ellipsis-horizontal",
  label = "More actions",
  trigger,
}: {
  actions: (Action | false | null | undefined)[];
  title?: string;
  icon?: any;
  label?: string;
  trigger?: (open: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const list = actions.filter(Boolean) as Action[];
  return (
    <>
      {trigger ? (
        trigger(() => setOpen(true))
      ) : (
        <IconButton icon={icon} label={label} onPress={() => setOpen(true)} />
      )}
      <Sheet visible={open} onClose={() => setOpen(false)} title={title}>
        <Group>
          {list.map((a) => (
            <ListItem
              key={a.label}
              icon={a.icon || "ellipse-outline"}
              tone={a.danger ? "red" : "purple"}
              title={a.label}
              subtitle={a.hint}
              titleTone={a.danger ? "red" : undefined}
              disabled={a.disabled}
              onPress={() => {
                setOpen(false);
                setTimeout(a.onPress, Platform.OS === "ios" ? 350 : 0);
              }}
            />
          ))}
        </Group>
      </Sheet>
    </>
  );
}
export function Choice({
  label,
  value,
  options,
  onChange,
  placeholder = "Choose…",
  compact = false,
  onAdd,
  addLabel = "New",
}: {
  label: string;
  value: any;
  /**
   * An option with an `icon` key (a category's icon, null for the default) is a
   * category: it shows as a solid tile in its colour, and the chosen one as a
   * dot + plain text (grey for uncategorised). Other options with a colour get a dot.
   */
  options: { label: string; value: any; hint?: string; color?: string; icon?: string | null }[];
  onChange: (value: any) => void;
  placeholder?: string;
  compact?: boolean;
  /** Adds a last row that closes the list and calls this, e.g. to create a category. */
  onAdd?: () => void;
  addLabel?: string;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Treat null, undefined and "" as the same "nothing chosen" value.
  const same = (a: any, b: any) => a === b || ((a == null || a === "") && (b == null || b === ""));
  const current = options.find((o) => same(o.value, value));
  const searchable = options.length > 6;
  const needle = search.trim().toLowerCase();
  // Names starting with what was typed come first, then any other match.
  const matches = needle
    ? [
        ...options.filter((o) => o.label.toLowerCase().startsWith(needle)),
        ...options.filter(
          (o) => !o.label.toLowerCase().startsWith(needle) && o.label.toLowerCase().includes(needle),
        ),
      ]
    : options;
  return (
    <View style={{ gap: 7 }}>
      {!compact && (
        <Txt muted size={13} bold>
          {label}
        </Txt>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.input,
          styles.between,
          {
            borderColor: colors.line,
            backgroundColor: pressed ? colors.sunken : colors.card,
            ...(compact ? { minHeight: 38, paddingVertical: 7 } : {}),
          },
        ]}
      >
        <View style={[styles.row, { flex: 1, gap: 8 }]}>
          {current && "icon" in current ? (
            <>
              <Dot color={current.color || UNCATEGORIZED_COLOR} size={8} />
              <Txt bold numberOfLines={1} size={compact ? 13 : 14} style={{ flex: 1 }}>
                {current.label}
              </Txt>
            </>
          ) : (
            <>
              {current?.color && <Dot color={current.color} />}
              <Txt
                numberOfLines={1}
                style={{ flex: 1 }}
                muted={!current}
                size={compact ? 14 : 15}
              >
                {current?.label || (compact ? label : placeholder)}
              </Txt>
            </>
          )}
        </View>
        <Ionicons name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      <Sheet
        visible={open}
        onClose={() => {
          setOpen(false);
          setSearch("");
        }}
        title={label}
      >
        {searchable && (
          <SearchBar
            value={search}
            onChangeText={setSearch}
            placeholder={`Search ${label.toLowerCase()}`}
            autoFocus
            onSubmitEditing={() => {
              if (!matches[0]) return;
              onChange(matches[0].value);
              setOpen(false);
              setSearch("");
            }}
          />
        )}
        <Group>
          {matches.map((o, i) => (
              <Pressable
                key={i}
                accessibilityRole="button"
                accessibilityLabel={o.label}
                accessibilityState={{ selected: same(o.value, value) }}
                onPress={() => {
                  tap();
                  onChange(o.value);
                  setOpen(false);
                  setSearch("");
                }}
                style={({ pressed }) => [
                  styles.between,
                  {
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                    borderTopWidth: i ? StyleSheet.hairlineWidth : 0,
                    borderColor: colors.line,
                    opacity: pressed ? 0.6 : 1,
                  },
                ]}
              >
                <View style={[styles.row, { flex: 1, gap: 10 }]}>
                  {o.color && "icon" in o ? (
                    <IconBubble solid color={o.color} icon={categoryIonicon({ icon: o.icon, name: o.label })} size={30} />
                  ) : (
                    o.color && <Dot color={o.color} size={12} />
                  )}
                  <View style={{ flex: 1 }}>
                    <Txt>{o.label}</Txt>
                    {!!o.hint && (
                      <Txt muted size={12}>
                        {o.hint}
                      </Txt>
                    )}
                  </View>
                </View>
                {same(o.value, value) && (
                  <Ionicons name="checkmark" size={20} color={colors.purple} />
                )}
              </Pressable>
            ))}
        </Group>
        {onAdd && (
          <Button
            title={addLabel}
            icon="add"
            secondary
            onPress={() => {
              setOpen(false);
              setSearch("");
              // Let this sheet close before the next one opens.
              setTimeout(onAdd, 350);
            }}
          />
        )}
      </Sheet>
    </View>
  );
}
/** Multi-select list of checkable rows. */
export function MultiSelect({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: string; hint?: string; color?: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const { colors } = useTheme();
  return (
    <Group>
      {options.map((o, i) => {
        const on = value.includes(o.value);
        return (
          <Pressable
            key={o.value}
            accessibilityRole="checkbox"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: on }}
            onPress={() => {
              tap();
              onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value]);
            }}
            style={[
              styles.row,
              {
                paddingHorizontal: 16,
                paddingVertical: 13,
                borderTopWidth: i ? StyleSheet.hairlineWidth : 0,
                borderColor: colors.line,
              },
            ]}
          >
            <Checkbox checked={on} />
            {o.color && <Dot color={o.color} />}
            <View style={{ flex: 1 }}>
              <Txt>{o.label}</Txt>
              {!!o.hint && (
                <Txt muted size={12}>
                  {o.hint}
                </Txt>
              )}
            </View>
          </Pressable>
        );
      })}
    </Group>
  );
}
export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  label?: string;
}) {
  const { colors } = useTheme();
  const box = (
    <View
      style={{
        width: 20,
        height: 20,
        borderRadius: RADIUS.mark,
        borderWidth: 1.5,
        borderColor: checked ? colors.purple : colors.faint,
        backgroundColor: checked ? colors.purple : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
    </View>
  );
  if (!onChange) return box;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      hitSlop={8}
      onPress={() => {
        tap();
        onChange(!checked);
      }}
      style={{ padding: 4 }}
    >
      {box}
    </Pressable>
  );
}
export function Chips({
  values,
  value,
  onChange,
  labels,
  counts,
}: {
  values: string[];
  value: string;
  onChange: (value: string) => void;
  labels?: Record<string, string>;
  counts?: Record<string, number | undefined>;
}) {
  const { colors } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingRight: 8 }}
    >
      {values.map((v) => {
        const on = value === v;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels?.[v] || v}
            accessibilityState={{ selected: on }}
            key={v}
            onPress={() => {
              tap();
              onChange(v);
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderRadius: RADIUS.control,
              paddingHorizontal: 14,
              paddingVertical: 7,
              backgroundColor: on ? colors.tint : colors.card,
              borderWidth: 1,
              borderColor: on ? colors.purple : colors.line,
            }}
          >
            <Txt bold size={13} style={{ color: on ? colors.purple : colors.muted }}>
              {labels?.[v] || v}
            </Txt>
            {counts?.[v] != null && (
              <View
                style={{
                  minWidth: 20,
                  paddingHorizontal: 6,
                  borderRadius: 10,
                  backgroundColor: on ? colors.purple : colors.sunken,
                  alignItems: "center",
                }}
              >
                <Txt bold size={11} style={{ color: on ? "#FFFFFF" : colors.muted }}>
                  {counts[v]}
                </Txt>
              </View>
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
/** iOS-style segmented control for switching views within a screen. */
export function Segmented({
  values,
  value,
  onChange,
  labels,
}: {
  values: string[];
  value: string;
  onChange: (value: string) => void;
  labels?: Record<string, string>;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={segmentedTrack(colors)}
    >
      {values.map((v) => (
        <SegmentedItem
          key={v}
          label={labels?.[v] || v}
          on={v === value}
          onPress={() => onChange(v)}
          style={{ flex: 1 }}
        />
      ))}
    </View>
  );
}
/** The segmented style (Segmented): an inset track, the active item filled in primary. */
const segmentedTrack = (colors: Colors) => ({
  flexDirection: "row" as const,
  backgroundColor: colors.inset,
  borderRadius: RADIUS.control,
  padding: 3,
  gap: 3,
});
function SegmentedItem({ label, on, onPress, style }: { label: string; on: boolean; onPress: () => void; style?: any }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={() => {
        tap();
        onPress();
      }}
      style={[
        {
          paddingVertical: 7,
          paddingHorizontal: 12,
          borderRadius: RADIUS.chip,
          alignItems: "center",
          backgroundColor: on ? BRAND : "transparent",
        },
        style,
      ]}
    >
      <Txt bold size={13} numberOfLines={1} style={{ color: on ? "#FFFFFF" : colors.muted }}>
        {label}
      </Txt>
    </Pressable>
  );
}
export function Screen({
  children,
  refreshControl,
  footer,
  padded = true,
  stickyHeaderIndices,
}: any) {
  const { colors } = useTheme();
  return (
    <KeyboardAvoid style={{ backgroundColor: colors.bg }}>
      <ScrollView
        refreshControl={refreshControl}
        // Children at these positions stick to the top while their section scrolls (give them a background).
        stickyHeaderIndices={stickyHeaderIndices}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={padded ? styles.content : { paddingBottom: 48 }}
      >
        {children}
      </ScrollView>
      {footer && <Footer>{footer}</Footer>}
    </KeyboardAvoid>
  );
}
/** Sticky bottom bar for a screen's primary action. */
export function Footer({ children, inTab = false }: any) {
  const { colors } = useTheme();
  const keyboard = useKeyboardShown();
  return (
    <SafeAreaView
      // Above a tab bar, the tab bar already covers the home indicator;
      // with the keyboard open, the footer sits on the keyboard instead.
      edges={inTab || keyboard ? [] : ["bottom"]}
      style={{
        backgroundColor: colors.card,
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: Platform.OS === "web" || inTab ? 12 : 4,
        gap: 10,
        borderTopWidth: 1,
        borderTopColor: colors.line,
      }}
    >
      {children}
    </SafeAreaView>
  );
}
/**
 * A screen's heading row. The header above already names the screen, so a
 * screen gives a title only when it says something the header doesn't (a
 * count, the thing shown); otherwise just its subtitle and actions.
 */
export function Heading({ title, subtitle, right }: any) {
  return (
    <View style={[styles.between, { alignItems: "center" }]}>
      <View style={{ flex: 1, gap: 2 }}>
        {!!title && <Txt style={styles.title}>{title}</Txt>}
        {!!subtitle && (
          <Txt muted size={13}>
            {subtitle}
          </Txt>
        )}
      </View>
      {right}
    </View>
  );
}
/** Underline tabs, as on the web's page headers. */
export function Tabs({
  values,
  value,
  onChange,
  labels,
}: {
  values: string[];
  value: string;
  onChange: (value: string) => void;
  labels?: Record<string, string>;
}) {
  const { colors } = useTheme();
  // Page tabs keep the underline style from before the visual refresh; Segmented is the filled one.
  return (
    <View style={{ flexDirection: "row", borderBottomWidth: 1, borderColor: colors.line, gap: 20 }}>
      {values.map((v) => {
        const on = v === value;
        return (
          <Pressable
            key={v}
            accessibilityRole="button"
            accessibilityLabel={labels?.[v] || v}
            accessibilityState={{ selected: on }}
            onPress={() => {
              tap();
              onChange(v);
            }}
            style={{
              paddingVertical: 10,
              marginBottom: -1,
              borderBottomWidth: 2,
              borderColor: on ? colors.purple : "transparent",
            }}
          >
            <Txt bold size={14} style={{ color: on ? colors.purple : colors.muted }}>
              {labels?.[v] || v}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
/** "23 Oct 2026" divider used to group transactions by day. */
export function DateHeader({ date, right }: { date: string; right?: React.ReactNode }) {
  const { colors } = useTheme();
  const label = formatDay(String(date).slice(0, 10));
  return (
    <View style={[styles.row, { gap: 10, paddingTop: 16, paddingBottom: 8 }]}>
      <Txt bold size={12}>
        {label}
      </Txt>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
      {right}
    </View>
  );
}
export function Section({
  title,
  action,
  onAction,
  children,
  hint,
}: {
  title?: string;
  action?: string;
  onAction?: () => void;
  children: React.ReactNode;
  hint?: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      {(title || action) && (
        <View style={[styles.between, { paddingHorizontal: 4 }]}>
          <Txt bold size={16}>
            {title}
          </Txt>
          {action && onAction && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={action}
              onPress={onAction}
              hitSlop={10}
            >
              <Txt bold size={14} style={{ color: colors.purple }}>
                {action}
              </Txt>
            </Pressable>
          )}
        </View>
      )}
      {children}
      {!!hint && (
        <Txt muted size={12} style={{ paddingHorizontal: 4 }}>
          {hint}
        </Txt>
      )}
    </View>
  );
}
/** Card holding stacked rows separated by hairlines. */
export function Group({ children, style }: any) {
  const { colors, isDark } = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return (
    <View
      style={[
        {
          borderRadius: RADIUS.card,
          borderWidth: 1,
          ...cardDepth(colors, isDark),
          backgroundColor: colors.card,
          overflow: "hidden",
        },
        style,
      ]}
    >
      {items.map((child, i) => (
        <View
          key={i}
          style={
            i
              ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line }
              : undefined
          }
        >
          {child}
        </View>
      ))}
    </View>
  );
}
export function IconBubble({
  icon,
  tone = "purple",
  color,
  size = 40,
  text,
  solid,
}: {
  icon?: any;
  tone?: Tone;
  color?: string;
  size?: number;
  text?: string;
  /** A solid circle in a deeper shade of `color` with a white icon (category icons). */
  solid?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const t = toneColors(colors, tone);
  // A colour tile: solid (deepened until white passes 4.5:1, white icon), or the
  // colour at 16% with the icon deeper in light mode for light colours.
  const fill = color && solid ? solidFill(color) : null;
  const fg = fill ? fill.ink : color ? inkOn(color, isDark) : t.fg;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: fill ? fill.fill : color ? tintHex(color) : t.bg,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {text ? (
        <Txt bold size={size * 0.4} style={{ color: fg }}>
          {text}
        </Txt>
      ) : (
        <Ionicons name={icon} size={size * 0.5} color={fg} />
      )}
    </View>
  );
}
export function ListItem({
  icon,
  tone = "purple",
  color,
  title,
  subtitle,
  value,
  valueTone,
  detail,
  onPress,
  chevron,
  right,
  left,
  titleTone,
  disabled,
  accessibilityLabel,
}: {
  icon?: any;
  tone?: Tone;
  color?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  value?: React.ReactNode;
  valueTone?: Tone;
  detail?: React.ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  right?: React.ReactNode;
  left?: React.ReactNode;
  titleTone?: Tone;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const body = (
    <>
      {left ??
        (icon ? (
          <Ionicons
            name={icon}
            size={20}
            color={color || (tone === "neutral" ? colors.muted : toneColors(colors, tone).fg)}
          />
        ) : color ? (
          <Dot color={color} />
        ) : null)}
      <View style={{ flex: 1, gap: 2 }}>
        {typeof title === "string" ? (
          <Txt bold numberOfLines={2} tone={titleTone}>
            {title}
          </Txt>
        ) : (
          title
        )}
        {!!subtitle &&
          (typeof subtitle === "string" ? (
            <Txt muted size={13} numberOfLines={2}>
              {subtitle}
            </Txt>
          ) : (
            subtitle
          ))}
      </View>
      {(value != null || detail != null) && (
        <View style={{ alignItems: "flex-end", gap: 2, maxWidth: "48%" }}>
          {value != null &&
            (typeof value === "string" ? (
              <Txt mono size={14} tone={valueTone} numberOfLines={1}>
                {value}
              </Txt>
            ) : (
              value
            ))}
          {detail != null &&
            (typeof detail === "string" ? (
              <Txt muted size={12} numberOfLines={1}>
                {detail}
              </Txt>
            ) : (
              detail
            ))}
        </View>
      )}
      {right}
      {(chevron ?? !!onPress) && onPress && (
        <Ionicons name="chevron-forward" size={18} color={colors.faint} />
      )}
    </>
  );
  const style = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 52,
    opacity: disabled ? 0.45 : 1,
  };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        accessibilityLabel || (typeof title === "string" ? title : undefined)
      }
      disabled={disabled}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [
        style,
        { backgroundColor: pressed ? colors.sunken : "transparent" },
      ]}
    >
      {body}
    </Pressable>
  );
}
/**
 * A transaction's entry source, with a tick when a statement has reconciled
 * it, or a clock while it waits for a statement not issued yet.
 */
/** "Waiting for statement" or "Not on its statement"; nothing once reconciled or when there's no statement to wait for. */
export function statementNote(item: { entrySource?: string | null; reconciled?: boolean | null; statementStatus?: StatementStatus | null }) {
  if (!item.entrySource || item.reconciled) return null;
  if (item.statementStatus?.state === "waiting") return "waiting" as const;
  if (item.statementStatus?.state === "missing") return "missing" as const;
  return null;
}

export function StatementPill({ statement }: { statement: "waiting" | "missing" }) {
  return statement === "waiting" ? (
    <Pill label={STATEMENT.waiting} icon="time-outline" />
  ) : (
    <Pill label={STATEMENT.missing} tone="amber" />
  );
}

export function Pill({
  label,
  tone = "neutral",
  icon,
}: {
  label: string;
  tone?: Tone;
  icon?: any;
}) {
  const { colors } = useTheme();
  const t = toneColors(colors, tone);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        alignSelf: "flex-start",
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 3,
        backgroundColor: t.bg,
      }}
    >
      {icon && <Ionicons name={icon} size={12} color={t.fg} />}
      <Txt bold size={11} style={{ color: t.fg }}>
        {label}
      </Txt>
    </View>
  );
}
export function Dot({ color, size = 10 }: { color: string; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
      }}
    />
  );
}
export function Stat({
  label,
  value,
  tone,
  detail,
  onPress,
  empty,
  size = 20,
  style,
}: {
  label: string;
  value: string;
  tone?: Tone;
  detail?: string;
  onPress?: () => void;
  /** Shown instead of the figure when there's nothing yet ("Nothing yet today"). */
  empty?: string | null;
  size?: number;
  style?: any;
}) {
  const { colors } = useTheme();
  return (
    <Card onPress={onPress} accessibilityLabel={label} style={[{ flex: 1, minWidth: "45%", gap: 6 }, style]}>
      <Txt caps muted numberOfLines={1}>
        {label}
      </Txt>
      {empty ? (
        <Txt muted bold size={13} style={{ minHeight: Math.round(size * 1.15) }}>
          {empty}
        </Txt>
      ) : (
        <Txt
          figure
          size={size}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ color: tone && tone !== "purple" ? toneColors(colors, tone).fg : colors.text }}
        >
          {value}
        </Txt>
      )}
      {!!detail && (
        <Txt muted size={12} numberOfLines={2}>
          {detail}
        </Txt>
      )}
    </Card>
  );
}
export function StatGrid({ children }: any) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {children}
    </View>
  );
}
export function KeyValue({
  label,
  value,
  mono = false,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  tone?: Tone;
}) {
  return (
    <View style={[styles.between, { alignItems: "flex-start" }]}>
      <Txt muted size={14}>
        {label}
      </Txt>
      {typeof value === "string" || typeof value === "number" ? (
        <Txt
          mono={mono}
          size={14}
          tone={tone}
          style={{ flexShrink: 1, textAlign: "right" }}
        >
          {value}
        </Txt>
      ) : (
        value
      )}
    </View>
  );
}
export function Progress({
  value,
  color,
  track,
  height = 8,
}: {
  value: number;
  color?: string;
  /** The track's colour; the theme's line colour by default. */
  track?: string;
  height?: number;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        height,
        borderRadius: height,
        backgroundColor: track || colors.line,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height,
          borderRadius: height,
          width: `${Math.max(0, Math.min(1, value)) * 100}%`,
          backgroundColor: color || colors.purple,
        }}
      />
    </View>
  );
}
/** One bar split by share (a month's categories in their colours), with a legend of the largest few. */
export function CompositionBar({
  data,
  legend = 4,
  onPressItem,
}: {
  data: Array<{ key: string; label: string; value: number; color?: string | null }>;
  legend?: number;
  /** Makes each legend item a link (e.g. to the category's transactions). */
  onPressItem?: (key: string) => void;
}) {
  const { colors } = useTheme();
  const [showAll, setShowAll] = useState(false);
  const shown = data.filter((d) => d.value > 0);
  const total = shown.reduce((sum, d) => sum + d.value, 0);
  if (!total) return null;
  const share = (value: number) => Math.round((value / total) * 100);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", height: 10, gap: 2, borderRadius: 5, overflow: "hidden", backgroundColor: colors.inset }}>
        {shown.map((d) => (
          <View key={d.key} style={{ flexGrow: d.value, flexBasis: 0, minWidth: 3, backgroundColor: d.color || colors.faint }} />
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 4 }}>
        {(showAll ? shown : shown.slice(0, legend)).map((d) => {
          const item = (
            <View style={[styles.row, { gap: 5 }]}>
              <Dot color={d.color || colors.faint} size={7} />
              <Txt muted size={12}>
                {d.label} {share(d.value)}%
              </Txt>
            </View>
          );
          return onPressItem ? (
            <Pressable
              key={d.key}
              accessibilityRole="link"
              accessibilityLabel={`${d.label}, ${share(d.value)}%. Show its transactions`}
              hitSlop={6}
              onPress={() => onPressItem(d.key)}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              {item}
            </Pressable>
          ) : (
            <View key={d.key}>{item}</View>
          );
        })}
        {shown.length > legend && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showAll }}
            hitSlop={6}
            onPress={() => setShowAll((open) => !open)}
          >
            <Txt bold size={12} tone="purple">
              {showAll ? "Show less" : `${shown.length - legend} more`}
            </Txt>
          </Pressable>
        )}
      </View>
    </View>
  );
}
export function Banner({
  tone = "purple",
  icon = "information-circle-outline",
  title,
  message,
  action,
  onAction,
}: {
  tone?: Tone;
  icon?: any;
  title?: string;
  message?: string;
  action?: string;
  onAction?: () => void;
}) {
  const { colors } = useTheme();
  const t = toneColors(colors, tone);
  return (
    <View
      accessibilityRole={tone === "red" ? "alert" : undefined}
      style={{
        flexDirection: "row",
        gap: 12,
        padding: 12,
        borderRadius: RADIUS.control,
        backgroundColor: t.bg,
      }}
    >
      <Ionicons name={icon} size={20} color={t.fg} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 4 }}>
        {!!title && (
          <Txt bold style={{ color: t.fg }}>
            {title}
          </Txt>
        )}
        {!!message && (
          <Txt size={14} style={{ color: colors.text }}>
            {message}
          </Txt>
        )}
        {action && onAction && (
          <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}>
            <Txt bold size={14} style={{ color: t.fg, marginTop: 4 }}>
              {action}
            </Txt>
          </Pressable>
        )}
      </View>
    </View>
  );
}
export function Empty({
  icon = "sparkles-outline",
  title = "Nothing here yet",
  message,
  action,
  onAction,
}: {
  icon?: any;
  title?: string;
  message?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={{ alignItems: "center", gap: 10, paddingVertical: 32, paddingHorizontal: 20 }}>
      <Ionicons name={icon} size={32} color={BRAND} />
      <Txt bold size={16} style={{ textAlign: "center" }}>
        {title}
      </Txt>
      {!!message && (
        <Txt muted style={{ textAlign: "center" }}>
          {message}
        </Txt>
      )}
      {action && onAction && (
        <Button title={action} onPress={onAction} compact secondary />
      )}
    </View>
  );
}
export function State({ loading, error, reload, empty, data }: any) {
  if (loading && !data)
    return (
      <ActivityIndicator size="large" style={{ padding: 30 }} color={BRAND} />
    );
  if (error)
    return (
      <Banner
        tone="red"
        icon="cloud-offline-outline"
        title="Couldn’t load this"
        message={error}
        action={reload ? "Try again" : undefined}
        onAction={reload}
      />
    );
  if (empty)
    return (
      <Card>
        <Empty title={empty} />
      </Card>
    );
  return null;
}
export const money = (amount: any, currency = "SGD") => {
  try {
    return new Intl.NumberFormat("en-SG", {
      style: "currency",
      currency: currency || "SGD",
    }).format(Number(amount || 0));
  } catch {
    return `${currency} ${Number(amount || 0).toFixed(2)}`;
  }
};
/** Compact money for chart axes and tight tiles, e.g. $1.2k. */
export const shortMoney = (amount: any, currency = "SGD") => {
  const n = Number(amount || 0);
  const abs = Math.abs(n);
  if (abs < 1000) return money(n, currency).replace(/\.00$/, "");
  try {
    return new Intl.NumberFormat("en-SG", {
      style: "currency",
      currency: currency || "SGD",
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  } catch {
    return `${(n / 1000).toFixed(1)}k`;
  }
};
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");
/** Today in the user's time zone (Settings › Account › Time zone), as YYYY-MM-DD. */
export const today = () => userToday();
/**
 * A moment (staged, uploaded, used, expires) as its day in the user's time
 * zone: "17 Dec 2026", or "17 Dec" without the year. fmtDate is for calendar
 * days such as a transaction's date.
 */
export const fmtWhen = (value: any, withYear = true) => (value ? formatDayIn(value, currentTimeZone(), withYear) : "");
/** A moment's day and time in the user's time zone: "17 Dec, 07:30". */
export const fmtWhenTime = (value: any) => (value ? formatDateTimeIn(value, currentTimeZone(), false) : "");
/** "2026-09-20" → "20 Sep 2026" (or "20 Sep"), as on the web. */
export const fmtDate = (value: any, withYear = true) => formatDay(String(value || "").slice(0, 10), withYear);
/** "2026-09" → "September 2026" (short: "Sep 2026") */
export const fmtMonth = (value: any, short = false) => {
  const m = /^(\d{4})-(\d{2})/.exec(String(value || ""));
  if (!m) return String(value || "");
  const name = MONTHS[Number(m[2]) - 1];
  const long = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ][Number(m[2]) - 1];
  return `${short ? name : long} ${m[1]}`;
};
/** Section header for a day: Today, Yesterday or "Wed, 8 Oct". */
export const dayLabel = (value: any) => {
  const s = String(value || "").slice(0, 10);
  const now = today();
  if (s === now) return "Today";
  if (s === shiftDay(now, -1)) return "Yesterday";
  const d = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return s;
  return `${DAYS[d.getUTCDay()]}, ${fmtDate(s, s.slice(0, 4) !== now.slice(0, 4))}`;
};
/** Group rows into SectionList sections by calendar day. */
export function groupByDay<T extends { date?: any }>(rows: T[]) {
  const sections: { title: string; key: string; data: T[] }[] = [];
  for (const row of rows) {
    const key = String(row.date || "").slice(0, 10);
    const last = sections[sections.length - 1];
    if (last?.key === key) last.data.push(row);
    else sections.push({ key, title: dayLabel(key), data: [row] });
  }
  return sections;
}
export const plural = (n: number, word: string, many = `${word}s`) =>
  `${n} ${n === 1 ? word : many}`;
export const humanize = (value: any) =>
  String(value || "")
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());
export const notice = (error: any) => {
  const message = error?.message || String(error);
  // Alert is a no-op in react-native-web.
  if (Platform.OS === "web") window.alert(`Couldn’t complete action\n\n${message}`);
  else Alert.alert("Couldn’t complete action", message);
};
export const confirm = (
  title: string,
  message: string,
  action: () => Promise<any>,
  confirmLabel = "Confirm",
) => {
  if (Platform.OS === "web") {
    if (window.confirm(`${title}\n\n${message}`)) void action().catch(notice);
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    {
      text: confirmLabel,
      style: "destructive",
      onPress: () => {
        void action().catch(notice);
      },
    },
  ]);
};
export type ToastAction = { label: string; onPress: () => void };
type ToastMessage = { id: number; text: string; tone: Tone; action?: ToastAction };
let pushToast: (m: ToastMessage) => void = () => {};
/** Short confirmation shown at the bottom of the screen; with an action (a link), it stays a little longer and takes a tap. */
export const toast = (text: string, tone: Tone = "green", action?: ToastAction) => {
  if (Platform.OS !== "web")
    void Haptics.notificationAsync(
      tone === "red"
        ? Haptics.NotificationFeedbackType.Error
        : Haptics.NotificationFeedbackType.Success,
    ).catch(() => {});
  pushToast({ id: Date.now(), text, tone, action });
};
function ToastHost() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    pushToast = setMessage;
    return () => {
      pushToast = () => {};
    };
  }, []);
  useEffect(() => {
    if (!message) return;
    Animated.timing(fade, {
      toValue: 1,
      duration: 180,
      useNativeDriver: Platform.OS !== "web",
    }).start();
    const timer = setTimeout(
      () =>
        Animated.timing(fade, {
          toValue: 0,
          duration: 220,
          useNativeDriver: Platform.OS !== "web",
        }).start(() => setMessage(null)),
      message.action ? 5000 : 2600,
    );
    return () => clearTimeout(timer);
  }, [message, fade]);
  if (!message) return null;
  const t = toneColors(colors, message.tone);
  const action = message.action;
  return (
    <Animated.View
      pointerEvents={action ? "box-none" : "none"}
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        left: 16,
        right: 16,
        bottom: insets.bottom + 90,
        opacity: fade,
        transform: [
          {
            translateY: fade.interpolate({
              inputRange: [0, 1],
              outputRange: [16, 0],
            }),
          },
        ],
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          alignSelf: "center",
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderRadius: RADIUS.control,
          backgroundColor: colors.text,
          shadowColor: "#000",
          shadowOpacity: 0.2,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        }}
      >
        <Ionicons
          name={message.tone === "red" ? "alert-circle" : "checkmark-circle"}
          size={18}
          color={t.fg}
        />
        <Txt bold size={14} style={{ color: colors.bg, flexShrink: 1 }}>
          {message.text}
        </Txt>
        {action ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={10}
            onPress={() => {
              setMessage(null);
              action.onPress();
            }}
          >
            <Txt bold size={14} style={{ color: colors.bg, textDecorationLine: "underline" }}>
              {action.label}
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}
export type Field = {
  key: string;
  label: string;
  type?:
    | "number"
    | "password"
    | "boolean"
    | "date"
    | "multiline"
    | "color"
    | "currency";
  options?: { label: string; value: any; hint?: string; color?: string }[];
  required?: boolean;
  hint?: string;
  placeholder?: string;
  hidden?: boolean;
};
export function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Txt muted size={13} bold>
        {label}
      </Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {PALETTE.map((c) => (
          <Pressable
            key={c}
            accessibilityRole="button"
            accessibilityLabel={`Color ${c}`}
            accessibilityState={{ selected: value?.toLowerCase() === c.toLowerCase() }}
            onPress={() => {
              tap();
              onChange(c);
            }}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: c,
              borderWidth: 3,
              borderColor:
                value?.toLowerCase() === c.toLowerCase() ? colors.text : "transparent",
            }}
          />
        ))}
      </View>
      <Input
        value={value}
        onChangeText={onChange}
        placeholder="#5750F1"
        autoCapitalize="none"
        accessibilityLabel={`${label} hex`}
      />
    </View>
  );
}
export function Form({
  fields,
  initial = {},
  onSave,
  submit = "Save changes",
  submitIcon,
  children,
  onChange,
}: {
  fields: Field[];
  initial?: any;
  onSave: (value: any) => Promise<any>;
  submit?: string;
  submitIcon?: any;
  children?: React.ReactNode;
  onChange?: (value: any) => void;
}) {
  const [value, setValue] = useState<any>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key: string, v: any) =>
    setValue((old: any) => {
      const next = { ...old, [key]: v };
      onChange?.(next);
      return next;
    });
  return (
    <View style={styles.stack}>
      {fields
        .filter((f) => !f.hidden)
        .map((field) =>
          field.type === "boolean" ? (
            <View key={field.key} style={styles.between}>
              <View style={{ flex: 1 }}>
                <Txt>{field.label}</Txt>
                {!!field.hint && (
                  <Txt muted size={12}>
                    {field.hint}
                  </Txt>
                )}
              </View>
              <Switch
                accessibilityLabel={field.label}
                value={!!value[field.key]}
                onValueChange={(v) => set(field.key, v)}
              />
            </View>
          ) : field.options ? (
            <Choice
              key={field.key}
              label={field.label}
              value={value[field.key]}
              options={field.options}
              onChange={(v) => set(field.key, v)}
            />
          ) : field.type === "date" ? (
            <DateField
              key={field.key}
              label={field.label}
              value={value[field.key] || ""}
              onChange={(v: string) => set(field.key, v)}
            />
          ) : field.type === "color" ? (
            <ColorField
              key={field.key}
              label={field.label}
              value={value[field.key] || ""}
              onChange={(v) => set(field.key, v)}
            />
          ) : (
            <Input
              key={field.key}
              label={field.label}
              hint={field.hint}
              placeholder={field.placeholder}
              value={String(value[field.key] ?? "")}
              onChangeText={(v: string) =>
                set(field.key, field.type === "currency" ? v.toUpperCase() : v)
              }
              autoCapitalize={
                field.type === "password"
                  ? "none"
                  : field.type === "currency"
                    ? "characters"
                    : "sentences"
              }
              maxLength={field.type === "currency" ? 3 : undefined}
              multiline={field.type === "multiline"}
              secureTextEntry={field.type === "password"}
              keyboardType={field.type === "number" ? "decimal-pad" : "default"}
            />
          ),
        )}
      {children}
      {!!error && <Banner tone="red" icon="alert-circle-outline" message={error} />}
      <Button
        title={busy ? "Saving…" : submit}
        icon={submitIcon}
        loading={busy}
        disabled={busy}
        onPress={async () => {
          setError("");
          setBusy(true);
          try {
            const result = { ...value };
            for (const f of fields) {
              if (f.hidden) continue;
              if (f.required && (result[f.key] === "" || result[f.key] == null))
                throw new Error(`${f.label} is required`);
              if (
                f.type === "number" &&
                result[f.key] !== "" &&
                result[f.key] != null
              ) {
                result[f.key] = Number(result[f.key]);
                if (!Number.isFinite(result[f.key]))
                  throw new Error(`${f.label} must be a number`);
              }
              if (
                f.type === "currency" &&
                result[f.key] &&
                !/^[A-Z]{3}$/.test(String(result[f.key]).trim().toUpperCase())
              )
                throw new Error(`${f.label} must be a three-letter code, such as SGD`);
              if (f.type === "currency" && result[f.key])
                result[f.key] = String(result[f.key]).trim().toUpperCase();
              if (
                f.type === "date" &&
                result[f.key] &&
                (!/^\d{4}-\d{2}-\d{2}$/.test(result[f.key]) ||
                  !Number.isFinite(new Date(result[f.key]).getTime()))
              )
                throw new Error(`${f.label} must be YYYY-MM-DD`);
            }
            await onSave(result);
          } catch (err: any) {
            setError(err.message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </View>
  );
}
/** Amount with its currency code, as the web lists show it: "SGD 59.88". */
export const moneyCode = (amount: any, currency = "SGD") => {
  const n = Math.abs(Number(amount || 0));
  try {
    const digits = new Intl.NumberFormat("en-SG", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits;
    return `${currency} ${n.toLocaleString("en-SG", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
};
/**
 * One transaction, styled like the web's transaction card: a left edge in the
 * account (or wallet) colour, label, description, a category dot and the amount.
 * `leading` goes before the text (saved transactions pass TransactionThumb).
 */
export function TransactionRow({
  item,
  onPress,
  onLongPress,
  selected,
  selectable,
  baseCurrency,
  showDate = false,
  right,
  leading,
}: any) {
  const { colors } = useTheme();
  const tripEntry = item.type && item.localAmount != null;
  const income = tripEntry
    ? ["reimbursement", "funding_in"].includes(item.type)
    : Number(item.amountIn || 0) > 0 || item.type === "reimbursement";
  const internal = item.linkage?.type === "internal";
  const walletColor =
    item.wallet?.id !== "__external__" && !/^#f{3}(f{3})?$/i.test(item.wallet?.color || "")
      ? item.wallet?.color
      : undefined;
  // The row's colour is this edge (the account's, or the trip wallet's); the
  // type pills beside it stay neutral.
  const edge = item.accountColor || walletColor;
  const category = item.category?.name || (tripEntry ? null : "Uncategorized");
  const badges: { label: string; tone: Tone }[] = [];
  if (internal) badges.push({ label: "Internal", tone: "neutral" });
  if (item.linkage?.type === "reimbursement" && !tripEntry) badges.push({ label: "Reimbursement", tone: "neutral" });
  if (item.linkage?.reimbursedByAllocations?.length) badges.push({ label: "Reimbursed", tone: "neutral" });
  if (item.metadata?.sourceDetached) badges.push({ label: "Bank row removed", tone: "red" });
  if (!tripEntry && item.reimbursable) badges.push({ label: "Reimbursable", tone: "neutral" });
  if (!tripEntry && item.reimbursementResolvedAt) badges.push({ label: "Resolved manually", tone: "neutral" });
  if (!tripEntry && item.reviewStatus === "to_review") badges.unshift({ label: REVIEW.toReview, tone: "amber" });
  // A foreign purchase whose SGD amount is Fortuna's estimate, or not known yet.
  const foreign = !tripEntry && item.originalCurrency && item.originalAmount != null;
  const missingAmount = foreign && item.sgdAmountStatus === "missing";
  if (foreign && item.sgdAmountStatus === "estimated") badges.push({ label: "Estimated", tone: "amber" });
  // Where it stands against its statement, when that's worth saying.
  const statement = tripEntry ? null : statementNote(item);
  const amount = tripEntry ? item.localAmount : income ? item.amountIn : item.amountOut;
  const currency = item.localCurrency || item.currency || "SGD";
  // The stripe names the account; without one the row says it. The card stays.
  const accountPart = tripEntry
    ? item.wallet?.name && item.wallet.id !== "__external__" ? item.wallet.name : "No wallet"
    : [edge ? null : item.accountLabel, item.card?.last4 ? cardDisplay(item.card) : null].filter(Boolean).join(" · ") || null;
  const meta = [showDate ? fmtDate(item.date, false) : null, accountPart].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entryTitle(item)}
      accessibilityState={selectable || selected ? { selected: !!selected } : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!onPress && !onLongPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        paddingVertical: 12,
        paddingLeft: 12,
        paddingRight: 4,
        borderLeftWidth: 3,
        borderLeftColor: edge || "transparent",
        backgroundColor: selected ? colors.tint : pressed ? colors.sunken : "transparent",
      })}
    >
      {(selectable || selected) && (
        <View style={{ paddingTop: 2 }}>
          <Checkbox checked={!!selected} />
        </View>
      )}
      {leading}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt bold numberOfLines={1}>
          {entryTitle(item)}
        </Txt>
        {!!item.label && item.label !== item.description && (
          <Txt muted size={12} numberOfLines={1}>
            {item.description}
          </Txt>
        )}
        {!!(category || meta) && (
          <View style={[styles.row, { gap: 5 }]}>
            {!!category && <Dot color={item.category?.color || UNCATEGORIZED_COLOR} size={8} />}
            <Txt size={12} muted numberOfLines={1} style={{ flexShrink: 1 }}>
              {category}
              {category && meta ? " · " : ""}
              {meta}
            </Txt>
          </View>
        )}
        {(badges.length > 0 || !!statement) && (
          <View style={{ flexDirection: "row", gap: 4, marginTop: 2, flexWrap: "wrap" }}>
            {badges.slice(0, 2).map((b) => (
              <Pill key={b.label} label={b.label} tone={b.tone} />
            ))}
            {!!statement && <StatementPill statement={statement} />}
          </View>
        )}
      </View>
      <View style={{ alignItems: "flex-end", gap: 2 }}>
        <Txt
          figure
          size={15}
          style={{ color: internal ? colors.muted : income ? colors.green : colors.red }}
        >
          {missingAmount ? "SGD ?" : `${income ? "+" : "-"}${moneyCode(amount, currency)}`}
        </Txt>
        {foreign && (
          <Txt muted size={11}>
            {formatOriginal(item.originalCurrency, item.originalAmount)}
          </Txt>
        )}
        {tripEntry && baseCurrency && item.baseAmount != null && item.localCurrency !== baseCurrency && (
          <Txt muted size={11}>
            {moneyCode(item.baseAmount, baseCurrency)}
          </Txt>
        )}
      </View>
      {right}
    </Pressable>
  );
}
export function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const parsed = new Date((value || today()) + "T12:00:00");
  const date = Number.isFinite(parsed.getTime()) ? parsed : new Date();
  if (Platform.OS === "web")
    return (
      <Input
        label={label}
        value={value}
        onChangeText={onChange}
        placeholder="YYYY-MM-DD"
        icon="calendar-outline"
      />
    );
  return (
    <View style={{ gap: 7 }}>
      <Txt muted size={13} bold>
        {label}
      </Txt>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(!open)}
        style={[
          styles.input,
          styles.between,
          { borderColor: open ? colors.purple : colors.line, backgroundColor: colors.sunken },
        ]}
      >
        <View style={[styles.row, { gap: 10 }]}>
          <Ionicons name="calendar-outline" size={18} color={colors.muted} />
          <Txt muted={!value}>{value ? fmtDate(value) : "Choose date"}</Txt>
        </View>
        {!!value && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
            hitSlop={10}
            onPress={() => onChange("")}
          >
            <Ionicons name="close-circle" size={18} color={colors.faint} />
          </Pressable>
        )}
      </Pressable>
      {open && (
        <>
          <DateTimePicker
            value={date}
            mode="date"
            display={Platform.OS === "ios" ? "inline" : "default"}
            accentColor={colors.purple}
            themeVariant={colors === dark ? "dark" : "light"}
            onChange={(event, selected) => {
              if (Platform.OS !== "ios") setOpen(false);
              if (event.type === "set" && selected)
                onChange(
                  `${selected.getFullYear()}-${pad(selected.getMonth() + 1)}-${pad(selected.getDate())}`,
                );
            }}
          />
          {Platform.OS === "ios" && (
            <Button title="Done" secondary compact onPress={() => setOpen(false)} />
          )}
        </>
      )}
    </View>
  );
}
