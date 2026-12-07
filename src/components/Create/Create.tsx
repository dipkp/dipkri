import React, { useContext, useEffect, useRef, useState, useCallback } from "react";
import { createRoom } from "../TopBar/TopBar";
import { Button, Loader } from "@mantine/core";
import { MetadataContext } from "../../MetadataContext";

export const Create = () => {
  const { user, authResolved } = useContext(MetadataContext);
  const didStartRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const launchCreate = useCallback(async () => {
    setErrorMsg(null);
    try {
      const video =
        new URLSearchParams(window.location.search).get("video") ?? undefined;
      await createRoom(user, false, video);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to create room. Please try again.");
      didStartRef.current = false;
    }
  }, [user]);

  useEffect(() => {
    if (!authResolved || didStartRef.current) return;
    didStartRef.current = true;
    void launchCreate();
  }, [authResolved, launchCreate]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        gap: 12,
        width: "100vw",
        height: "100vh",
      }}
    >
      {errorMsg ? (
        <>
          <div style={{ color: "#e4e4e7", fontWeight: 600 }}>{errorMsg}</div>
          <Button
            onClick={() => {
              didStartRef.current = true;
              void launchCreate();
            }}
          >
            Retry
          </Button>
        </>
      ) : (
        <>
          <Loader />
          <div>Creating room. . .</div>
        </>
      )}
    </div>
  );
};
