import React from "react";
import { Image } from "react-native";
import { RADIUS, Txt, useTheme } from "../ui";
import { useAuthedImage } from "../images";
import { attachmentContentPath } from "./api";

/** A sent image, loaded with the session token from the owner-scoped chat endpoint. */
export function AttachedImage({
  id,
  filename,
}: {
  id: string;
  filename: string;
}) {
  const { colors } = useTheme();
  const [failed, setFailed] = React.useState(false);
  const { uri, failed: loadFailed } = useAuthedImage(attachmentContentPath(id));
  if (failed || loadFailed)
    return (
      <Txt muted size={12}>
        Image: {filename} (deleted)
      </Txt>
    );
  if (!uri) return null;
  return (
    <Image
      accessibilityLabel={filename}
      source={{ uri }}
      onError={() => setFailed(true)}
      resizeMode="contain"
      style={{
        width: "100%",
        height: 240,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: colors.line,
      }}
    />
  );
}
