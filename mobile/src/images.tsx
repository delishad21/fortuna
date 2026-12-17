import React, { useEffect, useState } from "react";
import { Image, Platform, View } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useApi } from "./api";
import { RADIUS, IconBubble } from "./ui";
import { categoryIonicon } from "../../frontend/shared/categoryIcons";

const TYPES = ["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Server images by URL: a cached file on the phone, a blob URL on web. Each image is fetched once
 * per app run however many rows show it; image ids are immutable on the server, so a cached file
 * stays valid.
 */
const loading = new Map<string, Promise<string>>();
const CACHE_DIR = "server-images";

function cacheFile(url: string) {
  return new File(Paths.cache, CACHE_DIR, url.replace(/^https?:\/\//, "").replace(/[^\w.-]+/g, "_"));
}

/** The local URI of an image already on the phone, else null. */
function cachedUri(url: string | null) {
  if (!url || Platform.OS === "web") return null;
  try {
    const file = cacheFile(url);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

function loadImage(url: string, token: string) {
  let pending = loading.get(url);
  if (pending) return pending;
  const headers = { Authorization: `Bearer ${token}` };
  pending =
    Platform.OS === "web"
      ? fetch(url, { headers })
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((blob) => URL.createObjectURL(blob))
      : (async () => {
          const dir = new Directory(Paths.cache, CACHE_DIR);
          dir.create({ idempotent: true, intermediates: true });
          // Into a .part file first, so an interrupted download never looks like a cached image.
          const file = cacheFile(url);
          const part = new File(`${file.uri}.part`);
          try {
            await File.downloadFileAsync(url, part, { headers, idempotent: true });
            await part.move(file, { overwrite: true });
            return file.uri;
          } catch (error) {
            if (part.exists) part.delete();
            throw error;
          }
        })();
  pending.catch(() => loading.delete(url));
  loading.set(url, pending);
  return pending;
}

/**
 * A local URI for a server path such as /api/images/…, loaded with the session's token, or null
 * while there is none (no path or session, still loading, or `failed`).
 *
 * The image is downloaded rather than handed to <Image> with headers: React Native's
 * Image.android.js only passes `source.headers` on to the native view for an array source, so an
 * object source { uri, headers } went without the token and got a 401. Downloading doesn't depend on
 * that, and keeps each image on the phone. Web's <img> can't send a header at all.
 */
export function useAuthedImage(path?: string | null): { uri: string | null; failed: boolean } {
  const { session } = useApi();
  const url = path && session ? `${session.server}${path}` : null;
  const token = session?.token;
  const [state, setState] = useState<{ url: string | null; uri: string | null; failed: boolean }>(() => ({
    url,
    uri: cachedUri(url),
    failed: false,
  }));
  const current = state.url === url ? state : { url, uri: cachedUri(url), failed: false };
  const ready = !!current.uri;
  useEffect(() => {
    if (!url || !token || ready) return;
    let cancelled = false;
    loadImage(url, token).then(
      (uri) => !cancelled && setState({ url, uri, failed: false }),
      () => !cancelled && setState({ url, uri: null, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [url, token, ready]);
  return { uri: current.uri, failed: current.failed };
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

/** A server image in a white circle (so transparent logos stay visible in dark mode), or `fallback` when there is none or it fails to load. */
export function RemoteImage({
  path,
  size = 40,
  fallback,
  round = true,
}: {
  path?: string | null;
  size?: number;
  fallback: React.ReactNode;
  /** False for a rounded square: a large preview of the image rather than an icon. */
  round?: boolean;
}) {
  const { uri, failed: loadFailed } = useAuthedImage(path);
  const [failed, setFailed] = useState<string | null>(null);
  if (!uri || loadFailed || failed === path) return <>{fallback}</>;
  const radius = round ? size / 2 : RADIUS.control;
  // The white stops 1px short of the edge: under the image's antialiased rim it would show as a
  // light fringe on a dark screen.
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: "absolute", top: 1, right: 1, bottom: 1, left: 1, borderRadius: Math.max(radius - 1, 0), backgroundColor: "#FFFFFF" }} />
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        onError={() => setFailed(path ?? null)}
      />
    </View>
  );
}

/** The tile colour for an uncategorised entry: deepened, it becomes a neutral grey. */
const UNCATEGORIZED_COLOR = "#9CA3AF";

/** A saved transaction's image, else its category's icon in white on a solid circle in the category's colour. */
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
