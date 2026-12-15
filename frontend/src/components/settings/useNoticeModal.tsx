"use client";

import { useState } from "react";
import { Modal, type ModalType } from "@/components/ui/Modal";

/** The success, error and confirm pop-up every Settings section uses. Render `modal` once. */
export function useNoticeModal() {
  const [state, setState] = useState<{
    isOpen: boolean;
    type: ModalType;
    title: string;
    message: string;
    onConfirm?: () => void;
  }>({ isOpen: false, type: "info", title: "", message: "" });

  const showModal = (type: ModalType, title: string, message: string, onConfirm?: () => void) =>
    setState({ isOpen: true, type, title, message, onConfirm });

  const modal = (
    <Modal
      isOpen={state.isOpen}
      onClose={() => setState((prev) => ({ ...prev, isOpen: false }))}
      type={state.type}
      title={state.title}
      message={state.message}
      onConfirm={state.onConfirm}
    />
  );

  return { showModal, modal };
}
