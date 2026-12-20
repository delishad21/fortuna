import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Image,
  Pressable,
  FlatList,
  Platform,
  View,
} from "react-native";
import { useFocusEffect, useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import {
  RADIUS,
  Button,
  IconButton,
  Input,
  KeyboardAvoid,
  Txt,
  useKeyboardShown,
  useTheme,
  confirm,
  toast,
} from "../ui";
import {
  useChatApi,
  Conversation,
  Block,
  Stream,
  emptyStream,
  applyRunEvents,
  QUEUED_TEXT,
  QUEUE_HINT,
  SendResult,
  queuedCount,
  changedWhileQueued,
  workingOn,
  generatingRun,
  PendingAttachment,
  IMAGE_UPLOAD_TYPES,
  IMAGE_UPLOAD_BYTES,
  stepLabel,
  proposalState,
  waitingForUser,
  cancelReview,
  REPAYMENTS_KIND,
  type Proposal,
  type RepaymentChoice,
} from "./api";
import { RepaymentsConfirm, RepaymentsRecorded } from "./RepaymentCards";
import { appendFile } from "../upload";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ChatReviewCards } from "./ReviewCards";
import { ChatHistory } from "./History";
import { Details, Expandable } from "./Details";
import { ChatComponent } from "./Components";
import { ActionCard } from "./ActionCard";
import { AttachedImage } from "./AttachedImage";
import { QueuedMessages } from "./QueuedMessages";
import { ApprovalsBar } from "./ApprovalsBar";
import { Markdown } from "./Markdown";
export function ChatConversationScreen({ route, navigation }: any) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [id, setId] = useState<string | undefined>(route.params?.id);
  const api = useChatApi(),
    { colors } = useTheme(),
    insets = useSafeAreaInsets(),
    keyboard = useKeyboardShown(),
    focused = useIsFocused();
  const [conversation, setConversation] = useState<Conversation | null>(null),
    [text, setText] = useState(""),
    [files, setFiles] = useState<PendingAttachment[]>([]),
    [stream, setStream] = useState<Stream>(emptyStream),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [stopping, setStopping] = useState(false);
  const cursor = useRef(stream),
    inFlight = useRef(false),
    sendKey = useRef<string | null>(null),
    list = useRef<FlatList>(null),
    /** Scroll position and height of the list, to keep its bottom in view when it shrinks. */
    listScroll = useRef({ y: 0, height: 0 }),
    /** Where each approval card or review sits inside its message, by block id. */
    blockOffsets = useRef<Record<string, number>>({});
  const selected = useRef(id);
  selected.current = id;
  cursor.current = stream;
  const refresh = useCallback(async () => {
    if (id) {
      const value = await api<Conversation>(`/conversations/${id}`);
      if (selected.current === id) setConversation(value);
    }
  }, [api, id]);
  useFocusEffect(
    useCallback(() => {
      void refresh().catch((e) => setError(e.message));
    }, [refresh]),
  );
  useEffect(() => {
    setConversation(null);
    setStream(emptyStream());
    setText("");
    setFiles([]);
    sendKey.current = null;
  }, [route.params?.id, api]);
  useEffect(() => {
    setId(route.params?.id);
  }, [route.params?.id]);
  const run = conversation?.runs[0];
  // Proposals no reply links to (e.g. from a run that stopped early) stay reachable.
  const linked = new Set(
    [
      ...(conversation?.messages.flatMap((m) => m.blocks) || []),
      ...stream.blocks,
    ]
      .filter((b) => b.type === "link" && b.kind === "proposal")
      .map((b) => (b as { id: string }).id),
  );
  const unlinked = (conversation?.runs || [])
    .flatMap((r) => r.proposals)
    .filter((p) => proposalState(p).pending && !linked.has(p.id));
  const waiting = waitingForUser(conversation);
  function reject(proposalId: string) {
    void action(async () => {
      await api(`/proposals/${proposalId}/reject`, {
        method: "POST",
        body: {},
      });
      await refresh();
    });
  }
  /** A screenshot's repayments with doubts: confirmed on the card itself, with the user's matches. */
  const repaymentsCard = (proposal?: Proposal) =>
    !!proposal && proposal.kind === REPAYMENTS_KIND && proposalState(proposal).pending;
  function confirmRepayments(proposalId: string, choices: RepaymentChoice[]) {
    void action(async () => {
      const result = await api<{ status: string }>(`/proposals/${proposalId}/approve`, {
        method: "POST",
        body: { edits: { choices } },
      });
      await refresh();
      if (result.status === "applied") toast("Repayments recorded");
      else if (result.status === "stale") setError("Your shares changed since. Ask Fortuna again; nothing was recorded.");
      else if (result.status === "expired") setError("This card expired; nothing was recorded.");
    });
  }
  function undoRepayments(batchId: string) {
    void action(async () => {
      const result = await api<{ removed: number; alreadyUndone: boolean }>(`/repayments/${batchId}/undo`, {
        method: "POST",
        body: {},
      });
      await refresh();
      toast(result.alreadyUndone ? "Already undone" : `Removed ${result.removed} ${result.removed === 1 ? "entry" : "entries"}`);
    });
  }
  /** Scroll to the first approval card or review still waiting for the user. */
  function showWaiting() {
    const ids = new Set([
      ...waiting.proposals.map((p) => p.id),
      ...waiting.reviews.map((r) => r.id),
    ]);
    const messages = conversation?.messages || [];
    for (let index = 0; index < messages.length; index++) {
      const block = messages[index].blocks.find(
        (b) =>
          (b.type === "review" ||
            (b.type === "link" && b.kind === "proposal")) &&
          ids.has((b as { id: string }).id),
      ) as { id: string } | undefined;
      if (!block) continue;
      list.current?.scrollToIndex({
        index,
        viewPosition: 0,
        viewOffset: 12 - (blockOffsets.current[block.id] || 0),
      });
      return;
    }
    list.current?.scrollToEnd();
  }
  useEffect(() => {
    cursor.current = emptyStream();
    setStream(emptyStream());
  }, [run?.id]);
  useEffect(() => {
    if (!focused || !id) return;
    let dead = false,
      polling = false;
    const poll = async () => {
      if (
        (AppState.currentState !== "active" && Platform.OS !== "web") ||
        polling
      )
        return;
      polling = true;
      try {
        if (run && ["queued", "running"].includes(run.status)) {
          const result = await api(
            `/runs/${run.id}/events?after=${cursor.current.cursor}`,
          );
          if (dead) return;
          setStream((prev) => applyRunEvents(prev, result));
          if (!["queued", "running"].includes(result.status)) await refresh();
        } else await refresh();
      } catch (e) {
        if (!dead) setError((e as Error).message);
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(() => void poll(), 1500),
      subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void poll();
      });
    void poll();
    return () => {
      dead = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [api, run?.id, run?.status, refresh, focused]);
  async function action(fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function send() {
    if (!text.trim() && !files.length) return;
    await action(async () => {
      sendKey.current ||= `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const target =
        id || (await api("/conversations", { method: "POST", body: {} })).id;
      if (!id) setId(target);
      // While a reply runs, the server queues the message and sends it after the reply.
      await api<SendResult>(`/conversations/${target}/messages`, {
        method: "POST",
        body: {
          text,
          attachmentIds: files.map((f) => f.attachmentId),
          idempotencyKey: sendKey.current,
        },
      });

      setText("");
      setFiles([]);
      sendKey.current = null;
      if (!generatingRun(run)) setStream(emptyStream());
      await refresh();
    });
  }
  /** Stops the current reply; queued messages are kept (the next one starts) or cleared. */
  function stop(queue: "keep" | "clear") {
    setStopping(false);
    void action(async () => {
      await api(`/runs/${run!.id}/cancel`, {
        method: "POST",
        body: { queue },
      });
      await refresh();
    });
  }
  const generating = generatingRun(run),
    waitingInQueue = queuedCount(conversation);
  useEffect(() => {
    if (!generating) setStopping(false);
  }, [generating]);
  type PickedAsset = {
    uri: string;
    name: string;
    mimeType?: string | null;
    size?: number | null;
  };
  async function uploadAssets(pick: () => Promise<PickedAsset[] | null>) {
    await action(async () => {
      const assets = await pick();
      if (!assets?.length) return;
      if (assets.length > 5 - files.length)
        throw new Error(`You can attach ${5 - files.length} more files.`);
      for (const asset of assets) {
        const image = asset.mimeType?.startsWith("image/");
        if (image && !IMAGE_UPLOAD_TYPES.includes(asset.mimeType!))
          throw new Error(
            `${asset.name}: use a PNG, JPEG, WebP or GIF image. HEIC photos aren't supported yet.`,
          );
        if ((asset.size || 0) > (image ? IMAGE_UPLOAD_BYTES : 25 * 1024 * 1024))
          throw new Error(
            `${asset.name}: choose ${image ? "an image smaller than 10" : "a statement smaller than 25"} MB.`,
          );
      }
      const target =
        id || (await api("/conversations", { method: "POST", body: {} })).id;
      if (!id) setId(target);
      for (const asset of assets) {
        const form = new FormData();
        form.append("conversationId", target);
        await appendFile(form, "file", {
          uri: asset.uri,
          name: asset.name,
          mimeType: asset.mimeType,
        });
        const result = await api("/files", { method: "POST", body: form });
        setFiles((prev) => [
          ...prev.filter((f) => f.attachmentId !== result.attachmentId),
          {
            ...result,
            preview: result.kind === "image" ? asset.uri : undefined,
          },
        ]);
        sendKey.current = null;
      }
    });
  }
  const attachFile = () =>
    uploadAssets(async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          "application/pdf",
          "text/csv",
          "text/plain",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel",
          ...IMAGE_UPLOAD_TYPES,
        ],
        copyToCacheDirectory: true,
        multiple: true,
      });
      return picked.canceled ? null : picked.assets;
    });
  const attachPhotos = () =>
    uploadAssets(async () => {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: Math.max(5 - files.length, 1),
        quality: 1,
      });
      if (picked.canceled) return null;
      return picked.assets.map((a, i) => ({
        uri: a.uri,
        name:
          a.fileName || `photo-${i + 1}.${a.mimeType?.split("/")[1] || "jpg"}`,
        mimeType: a.mimeType,
        size: a.fileSize,
      }));
    });
  function renderBlock(block: Block, index: number, role?: string) {
    if (block.type === "review")
      return (
        <View
          key={block.id}
          onLayout={(e) => {
            blockOffsets.current[block.id] = e.nativeEvent.layout.y;
          }}
        >
          <ChatReviewCards id={block.id} onSubmitted={refresh} />
        </View>
      );
    if (block.type === "text")
      return role === "assistant" ? (
        <Markdown key={index} text={block.text} />
      ) : (
        <Txt key={index} selectable>
          {block.text}
        </Txt>
      );
    if (block.type === "attachment")
      return block.mediaType === "image" ? (
        <AttachedImage key={index} id={block.id} filename={block.filename} />
      ) : (
        <Txt key={index} muted size={12}>
          Statement: {block.filename}
        </Txt>
      );
    if (block.type === "activity")
      return (
        <Txt key={index} muted size={12}>
          {block.steps.length} {block.steps.length === 1 ? "step" : "steps"}:{" "}
          {block.steps.map((s) => stepLabel(s.name)).join(" · ")}
        </Txt>
      );
    if (block.type === "repayments")
      return <RepaymentsRecorded key={index} block={block} busy={busy} onUndo={() => undoRepayments(block.batchId)} />;
    if (block.type === "memory")
      return (
        <View
          key={index}
          style={{
            flexDirection: "row",
            gap: 6,
            alignItems: "center",
            backgroundColor: colors.tint,
            borderRadius: RADIUS.control,
            padding: 10,
          }}
        >
          <Ionicons name="bookmark-outline" size={14} color={colors.purple} />
          <Txt size={13} style={{ flex: 1 }}>
            {block.action === "saved" ? "Saved instruction" : "Disabled instruction"}:{" "}
            {block.content}
          </Txt>
        </View>
      );
    if (block.type === "component")
      return (
        <ChatComponent
          key={index}
          block={block}
          onOpenTransaction={(transactionId) =>
            navigation.navigate("ChatTransaction", { id: transactionId })
          }
        />
      );
    if (block.type === "data") {
      if (block.title !== "Submitted transaction review") return null;
      const changed = changedWhileQueued(block.data);
      return (
        <View key={index} style={{ gap: 6 }}>
          <Txt muted size={12}>
            Submitted review: {block.data?.title || "Transactions"}
            {Array.isArray(block.data?.rows)
              ? ` · ${block.data.rows.length} rows`
              : ""}
          </Txt>
          {changed.length > 0 && (
            <View
              style={{
                gap: 4,
                padding: 10,
                borderRadius: RADIUS.control,
                borderWidth: 1,
                borderColor: colors.line,
                backgroundColor: colors.card,
              }}
            >
              <Txt size={13} bold>
                {changed.length === 1
                  ? "1 row changed while this review waited. Your edit to it may no longer apply:"
                  : `${changed.length} rows changed while this review waited. Your edits to them may no longer apply:`}
              </Txt>
              {changed.map((c) => (
                <Txt key={c.rowId} muted size={13}>
                  • {c.description}: {c.reason}
                </Txt>
              ))}
            </View>
          )}
        </View>
      );
    }
    const found =
      block.kind === "proposal"
        ? conversation?.runs.flatMap((r) => r.proposals).find((p) => p.id === block.id)
        : undefined;
    if (found && repaymentsCard(found))
      return (
        <View
          key={index}
          onLayout={(e) => {
            blockOffsets.current[block.id] = e.nativeEvent.layout.y;
          }}
        >
          <RepaymentsConfirm
            proposal={found}
            busy={busy}
            onConfirm={(choices) => confirmRepayments(found.id, choices)}
            onReject={() => reject(found.id)}
          />
        </View>
      );
    return (
      <View
        key={index}
        onLayout={(e) => {
          if (block.kind === "proposal")
            blockOffsets.current[block.id] = e.nativeEvent.layout.y;
        }}
      >
      <ActionCard
        label={block.label}
        kind={block.kind}
        busy={busy}
        onReject={
          block.kind === "proposal" ? () => reject(block.id) : undefined
        }
        proposal={
          block.kind === "proposal"
            ? conversation?.runs
                .flatMap((r) => r.proposals)
                .find((p) => p.id === block.id)
            : undefined
        }
        onPress={() =>
          navigation.navigate(
            block.kind === "proposal"
              ? "ChatApproval"
              : block.kind === "draft"
                ? "Draft"
                : "ChatTransaction",
            block.kind === "proposal"
              ? { conversationId: id, id: block.id }
              : block.kind === "draft"
                ? { id: block.id, fromChat: true }
                : { id: block.id },
          )
        }
      />
      </View>
    );
  }
  return (
    <KeyboardAvoid>
      <View
        style={{
          paddingHorizontal: 20,
          paddingVertical: 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle chat history"
          onPress={() => setHistoryOpen(true)}
          style={{ padding: 10 }}
        >
          <Ionicons name="menu-outline" size={24} color={colors.text} />
        </Pressable>
        <Txt bold style={{ flex: 1 }} numberOfLines={1}>
          {conversation?.title || "Fortuna"}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New chat"
          onPress={() => {
            if (text || files.length)
              confirm("New chat?", "Discard your unsent message?", async () => {
                setId(undefined);
                setText("");
                setFiles([]);
                setConversation(null);
              });
            else {
              setId(undefined);
              setConversation(null);
            }
          }}
          style={{ padding: 10 }}
        >
          <Ionicons name="add-outline" size={24} color={colors.text} />
        </Pressable>
        <ChatHistory
          visible={historyOpen}
          selected={id}
          onClose={() => setHistoryOpen(false)}
          onSelect={(value) => {
            setHistoryOpen(false);
            setId(value);
            setConversation(null);
            setText("");
            setFiles([]);
          }}
          onSettings={() => {
            setHistoryOpen(false);
            navigation.navigate("AIConnection");
          }}
        />
      </View>
      <FlatList
        ref={list}
        data={conversation?.messages || []}
        keyExtractor={(m) => m.id}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={(e) => {
          listScroll.current.y = e.nativeEvent.contentOffset.y;
        }}
        onLayout={(e) => {
          // The keyboard opening shrinks the list from the bottom: scroll by as
          // much so the latest messages stay in view instead of going under it.
          const height = e.nativeEvent.layout.height;
          const shrunk = listScroll.current.height - height;
          listScroll.current.height = height;
          if (shrunk > 0)
            list.current?.scrollToOffset({
              offset: listScroll.current.y + shrunk,
              animated: false,
            });
        }}
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          // Rows not measured yet: jump near the row, then aim again once it renders.
          list.current?.scrollToOffset({ offset: index * averageItemLength });
          setTimeout(() => showWaiting(), 250);
        }}
        contentContainerStyle={{ padding: 20, gap: 24, flexGrow: 1 }}
        renderItem={({ item }) => (
          <View
            style={{
              gap: 12,
              padding: item.role === "user" ? 14 : 0,
              backgroundColor: item.role === "user" ? colors.tint : undefined,
              borderRadius: RADIUS.control,
            }}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              {item.role === "user" ? (
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: RADIUS.control,
                    backgroundColor: colors.bg,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons
                    name="person-outline"
                    size={18}
                    color={colors.text}
                  />
                </View>
              ) : (
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: RADIUS.control,
                    overflow: "hidden",
                    backgroundColor: "#080808",
                  }}
                >
                  <Image
                    source={require("../../assets/icon.png")}
                    style={{
                      width: 54,
                      height: 54,
                      position: "absolute",
                      left: -11,
                      top: -11,
                    }}
                  />
                </View>
              )}
              <Txt bold size={13}>
                {item.role === "user" ? "You" : "Fortuna"}
              </Txt>
            </View>
            {item.blocks.map((block: Block, index: number) =>
              renderBlock(block, index, item.role),
            )}
          </View>
        )}
        ListEmptyComponent={
          <Txt muted>
            Ask about your spending, or attach a statement to begin.
          </Txt>
        }
        ListFooterComponent={
          <View style={{ gap: 12 }}>
            {run && ["queued", "running"].includes(run.status) && (
              <>
                <Txt muted accessibilityLiveRegion="polite">
                  {stream.queued
                    ? QUEUED_TEXT
                    : `Fortuna is working · ${workingOn(stream)}…`}
                </Txt>
                {!!stream.text && <Markdown text={stream.text} />}
                {stream.blocks
                  .filter(
                    (b) =>
                      b.type === "link" ||
                      b.type === "component" ||
                      b.type === "memory" ||
                      b.type === "repayments",
                  )
                  .map((block, index) => renderBlock(block, index))}
              </>
            )}
            {conversation && (
              <QueuedMessages conversation={conversation} onChanged={refresh} />
            )}
            {unlinked.length > 0 && (
              <View style={{ gap: 8 }}>
                <Txt bold>Waiting for your approval</Txt>
                {unlinked.map((p) => repaymentsCard(p) ? (
                  <RepaymentsConfirm
                    key={p.id}
                    proposal={p}
                    busy={busy}
                    onConfirm={(choices) => confirmRepayments(p.id, choices)}
                    onReject={() => reject(p.id)}
                  />
                ) : (
                  <ActionCard
                    key={p.id}
                    kind={p.kind}
                    proposal={p}
                    label={`Review: ${p.preview?.title || "proposed change"}`}
                    busy={busy}
                    onReject={() => reject(p.id)}
                    onPress={() =>
                      navigation.navigate("ChatApproval", {
                        conversationId: id,
                        id: p.id,
                      })
                    }
                  />
                ))}
              </View>
            )}
            {run?.status === "failed" && (
              <Txt>
                {run.error || "The assistant could not finish. Try again."}
              </Txt>
            )}
          </View>
        }
      />
      {!!id && conversation?.id === id && (
        <ApprovalsBar
          conversationId={id}
          waiting={waiting}
          busy={busy}
          onReview={showWaiting}
          onReject={(p) => reject(p.id)}
          onCancelReview={async (r) => {
            await cancelReview(api, { id: r.id, version: r.version ?? 1 });
            await refresh();
          }}
        />
      )}
      <View
        style={{
          padding: 16,
          // The keyboard covers the home indicator, so skip its inset then.
          paddingBottom: keyboard ? 16 : Math.max(16, insets.bottom),
          gap: 10,
          borderTopWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.card,
        }}
      >
        {!!error && (
          <Txt accessibilityRole="alert" style={{ color: colors.red }}>
            {error}
          </Txt>
        )}
        {generating && stopping ? (
          <View style={{ gap: 8 }} accessibilityLabel="Stop the current reply">
            <Txt size={13}>
              Stop the current reply?{" "}
              {waitingInQueue === 1
                ? "1 queued message is waiting."
                : `${waitingInQueue} queued messages are waiting.`}
            </Txt>
            <Button
              title="Stop and keep the queue"
              disabled={busy}
              onPress={() => stop("keep")}
            />
            <Button
              title="Stop and clear the queue"
              secondary
              disabled={busy}
              onPress={() => stop("clear")}
            />
            <Button
              title="Keep replying"
              ghost
              onPress={() => setStopping(false)}
            />
          </View>
        ) : (
          <Txt muted size={12} accessibilityLiveRegion="polite">
            {generating
              ? QUEUE_HINT
              : waitingInQueue
                ? QUEUED_TEXT
                : "Attach statements, or screenshots for Fortuna to read."}
          </Txt>
        )}
        {files.some((f) => f.preview) && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {files
              .filter((f) => f.preview)
              .map((file) => (
                <View key={file.attachmentId}>
                  <Image
                    accessibilityLabel={file.filename}
                    source={{ uri: file.preview }}
                    style={{ width: 64, height: 64, borderRadius: RADIUS.control }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${file.filename}`}
                    onPress={() => {
                      setFiles((prev) =>
                        prev.filter(
                          (f) => f.attachmentId !== file.attachmentId,
                        ),
                      );
                      sendKey.current = null;
                    }}
                    style={{
                      position: "absolute",
                      top: -6,
                      right: -6,
                      backgroundColor: colors.card,
                      borderRadius: RADIUS.card,
                    }}
                  >
                    <Ionicons
                      name="close-circle"
                      size={22}
                      color={colors.text}
                    />
                  </Pressable>
                </View>
              ))}
          </View>
        )}
        {files
          .filter((f) => !f.preview)
          .map((file) => (
            <View key={file.attachmentId} style={{ gap: 4 }}>
              <Txt numberOfLines={1}>{file.filename}</Txt>
              <Button
                title="Remove attachment"
                secondary
                onPress={() => {
                  setFiles((prev) =>
                    prev.filter((f) => f.attachmentId !== file.attachmentId),
                  );
                  sendKey.current = null;
                }}
              />
            </View>
          ))}
        <Input
          accessibilityLabel="Message"
          editable={!busy}
          multiline
          maxLength={16000}
          value={text}
          onChangeText={(v: string) => {
            setText(v);
            sendKey.current = null;
          }}
          placeholder={
            generating
              ? "Write your next message…"
              : "Ask Fortuna…"
          }
          style={{ maxHeight: 130, minHeight: 55 }}
        />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <IconButton
            icon="image-outline"
            label="Photos"
            tone="purple"
            size={50}
            disabled={busy || files.length >= 5}
            onPress={() => void attachPhotos()}
          />
          <IconButton
            icon="attach-outline"
            label="Files"
            tone="purple"
            size={50}
            disabled={busy || files.length >= 5}
            onPress={() => void attachFile()}
          />
          {generating && (
            <IconButton
              icon="stop-circle-outline"
              label="Stop"
              size={50}
              disabled={busy}
              onPress={() =>
                waitingInQueue ? setStopping(true) : stop("keep")
              }
            />
          )}
          <View style={{ flex: 1 }}>
            <Button
              title={generating ? "Queue message" : "Send message"}
              icon="send"
              disabled={busy || (!text.trim() && !files.length)}
              onPress={() => void send()}
            />
          </View>
        </View>
      </View>
    </KeyboardAvoid>
  );
}
