import React, { useEffect, useState } from "react";
import { Image, Platform, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useApi } from "./api";
import { RADIUS, IconBubble } from "./ui";
import { categoryIonicon } from "../../frontend/shared/categoryIcons";

const TYPES = ["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

type AuthedSource = { uri: string; headers?: Record<string, string> }[];

/** Blob URLs of images already fetched on web, by URL and token, so a list doesn't refetch each row. */
const webBlobs = new Map<string, Promise<string>>();

/**
 * An `<Image>` source for a server path such as /api/images/…, sent with the session's token, or
 * null while there is none (no path, no session, or still loading on web).
 *
 * The source is an array on purpose: on Android, React Native only passes `headers` to the native
 * image view when the source is an array (Image.android.js copies `source[0].headers`); an object
 * source loads without the Authorization header and the server answers 401. Web's <img> can't send
 * a header at all, so there the image is fetched with the token into a blob URL.
 */
export function useAuthedImageSource(path?: string | null): { source: AuthedSource | null; failed: boolean } {
  const { session } = useApi();
  const url = path && session ? `${session.server}${path}` : null;
  const token = session?.token;
  const [web, setWeb] = useState<{ url: string; uri?: string; failed?: boolean } | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web" || !url) return;
    const key = `${token}\n${url}`;
    let blob = webBlobs.get(key);
    if (!blob) {
      blob = fetch(url, { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((b) => URL.createObjectURL(b));
      blob.catch(() => webBlobs.delete(key));
      webBlobs.set(key, blob);
    }
    let cancelled = false;
    blob.then(
      (uri) => !cancelled && setWeb({ url, uri }),
      () => !cancelled && setWeb({ url, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [url, token]);
  if (!url) return { source: null, failed: false };
  if (Platform.OS === "web") {
    const current = web?.url === url ? web : null;
    return { source: current?.uri ? [{ uri: current.uri }] : null, failed: !!current?.failed };
  }
  return { source: [{ uri: url, headers: { Authorization: `Bearer ${token}` } }], failed: false };
}

/**
 * Pick a photo and return it as base64 for the set*Image operations, or null
 * when cancelled. `square` crops it, for account and card pictures.
 */
export async function pickImage({ square = false } = {}) {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: square,
    aspect: square ? [1, 1] : undefined,
    quality: 0.7,
    base64: true,
  });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  const mime = asset.mimeType?.toLowerCase();
  if (mime && !TYPES.includes(mime)) throw new Error("Use a PNG, JPEG, GIF or WebP image");
  const base64 = asset.base64 || (Platform.OS === "web" && asset.uri.startsWith("data:") ? asset.uri : null);
  if (!base64) throw new Error("Couldn’t read that photo");
  if (base64.length * 0.75 > MAX_BYTES) throw new Error("Choose an image under 5 MB");
  return base64;
}

/** A server image on a white tile (so transparent logos stay visible in dark mode), or `fallback` when there is none or it fails to load. */
export function RemoteImage({
  path,
  size = 40,
  fallback,
}: {
  path?: string | null;
  size?: number;
  fallback: React.ReactNode;
}) {
  const { source, failed: fetchFailed } = useAuthedImageSource(path);
  const [failed, setFailed] = useState<string | null>(null);
  if (!source || fetchFailed || failed === path) return <>{fallback}</>;
  return (
    <View style={{ width: size, height: size, borderRadius: RADIUS.control, overflow: "hidden", backgroundColor: "#FFFFFF" }}>
      <Image
        source={source}
        style={{ width: size, height: size }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        onError={() => setFailed(path ?? null)}
      />
    </View>
  );
}

/** The tile colour for an uncategorised entry: deepened, it becomes a neutral grey. */
const UNCATEGORIZED_COLOR = "#9CA3AF";

/** A saved transaction's image, else its category's icon in white on a solid tile in the category's colour. */
export function TransactionThumb({ item, size = 36 }: { item: any; size?: number }) {
  const category = item.category || { name: "Uncategorized" };
  return (
    <RemoteImage
      path={item.imageId ? `/api/images/${item.imageId}` : null}
      size={size}
      fallback={<IconBubble solid icon={categoryIonicon(category)} color={item.category?.color || UNCATEGORIZED_COLOR} size={size} />}
    />
  );
}
