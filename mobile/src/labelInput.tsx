import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Keyboard, TextInput } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { labelFailureMessage, LabelDrafts, type LabelDraftOptions } from "./labelDrafts";
import { notice, RADIUS, useTheme } from "./ui";

/**
 * A screen's typed labels (LabelDrafts). They save when their box is left, and
 * also when the keyboard is hidden (Android's back button leaves the box
 * focused), when the app goes to the background and when the screen is left.
 */
export function useLabelDrafts(options: Omit<LabelDraftOptions, "onError">) {
  const latest = useRef(options);
  latest.current = options;
  const [drafts] = useState(
    () => new LabelDrafts(() => ({ ...latest.current, onError: (failures) => notice(new Error(labelFailureMessage(failures))) })),
  );
  useFocusEffect(
    useCallback(() => {
      const saveAll = () => drafts.commitAll();
      const keyboard = Keyboard.addListener("keyboardDidHide", saveAll);
      const app = AppState.addEventListener("change", (state) => state !== "active" && saveAll());
      return () => {
        keyboard.remove();
        app.remove();
        saveAll();
      };
    }, [drafts]),
  );
  return drafts;
}

/** The label edited in place on a card. What is typed is kept in `drafts` until it is saved. */
export function LabelInput({
  drafts,
  id,
  label,
  description,
  display,
}: {
  drafts: LabelDrafts;
  id: string;
  /** The label as saved. */
  label: string | null | undefined;
  description: string;
  /** Shown instead of the saved label while it isn't being edited (display only, never saved). */
  display?: string;
}) {
  const { colors } = useTheme();
  const saved = label || "";
  const [text, setText] = useState(() => drafts.get(id) ?? saved);
  const [focused, setFocused] = useState(false);
  // A label arriving from the server doesn't replace what is being typed.
  useEffect(() => {
    if (drafts.get(id) === undefined) setText(saved);
  }, [drafts, id, saved]);
  // A card that goes away (filtered out, scrolled far off) saves its label too.
  useEffect(() => () => void drafts.commit(id), [drafts, id]);
  return (
    <TextInput
      accessibilityLabel={`Label for ${description}`}
      value={!focused && display !== undefined && text === saved ? display : text}
      placeholder="Label"
      placeholderTextColor={colors.faint}
      onChangeText={(next) => {
        setText(next);
        drafts.set(id, next, saved);
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        void drafts.commit(id);
      }}
      onSubmitEditing={() => void drafts.commit(id)}
      returnKeyType="done"
      style={{
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: RADIUS.control,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 14,
        fontFamily: "DMSans_400Regular",
        color: colors.text,
        backgroundColor: colors.card,
      }}
    />
  );
}
