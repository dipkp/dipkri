import React from "react";
import { Modal, Button } from "@mantine/core";
import { WPIconScreenshare } from "../Icons/CustomIcons";
import styles from "./SourceModal.module.css";

export const ScreenShareModal = ({
  closeModal,
  startScreenShare,
}: {
  closeModal: () => void;
  startScreenShare: (useMediaSoup: boolean) => void;
}) => {
  return (
    <Modal
      opened={true}
      onClose={closeModal}
      centered
      size="md"
      title={
        <div className={styles.modalHeader}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: "rgba(255, 255, 255, 0.09)",
              color: "#e4e4e7",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <WPIconScreenshare size={18} />
          </div>
          <span className={styles.modalHeaderTitle}>Share Your Screen</span>
        </div>
      }
    >
      <div className={styles.modalWrapper}>
        <div style={{ textAlign: "center", padding: "12px 6px" }}>
          <p style={{ color: "#A1A5AE", fontSize: "14px", lineHeight: "1.6", margin: "0 0 20px 0" }}>
            Share your entire screen, application window, or browser tab with full audio synchronization for everyone in the room.
          </p>
          <Button
            size="md"
            fullWidth
            variant="filled"
            color="gray"
            onClick={() => {
              startScreenShare(false);
              closeModal();
            }}
          >
            Start Screen Share
          </Button>
        </div>
      </div>
    </Modal>
  );
};
