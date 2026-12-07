import React, { useCallback, useEffect, useState } from "react";
import { Button } from "@mantine/core";
import styles from "./Announce.module.css";
import config from "../../config";

const GITHUB_REPO = "howardchung/dipkri-announcements";

type Issue = {
  title: string;
  body: string;
  number: number;
  updated_at: string;
};
const Announce = () => {
  const [announcement, setAnnouncement] = useState<Issue | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const update = async () => {
      try {
        const response = await fetch(
          "https://api.github.com/search/issues?" +
            new URLSearchParams({
              q: `repo:${GITHUB_REPO} label:${
                config.NODE_ENV === "development" ? "test" : "release"
              }`,
              order: "desc",
              page: "1",
              per_page: "1",
            }),
          { signal: controller.signal },
        );
        if (!response.ok) return;
        const data: { items: Issue[] } = await response.json();
        const top = data?.items?.[0];
        if (
          top?.number > Number(localStorage.getItem("announcement-dismiss")) &&
          new Date(top.updated_at) >
            new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
        ) {
          setAnnouncement(top);
        }
      } catch {
        // Ignore offline/aborted/rate-limited announcement checks
      }
    };
    update();
    return () => controller.abort();
  }, []);

  const onDismiss = useCallback((value: number) => {
    localStorage.setItem("announcement-dismiss", value.toString());
    setAnnouncement(null);
  }, []);

  return announcement != null ? (
    <div className={styles.announce}>
      {/* <h4>{announcement.title}</h4> */}
      <pre style={{ whiteSpace: "pre-wrap" }}>{announcement.body}</pre>
      <aside>
        <Button color="blue" onClick={() => onDismiss(announcement.number)}>
          Dismiss
        </Button>
      </aside>
    </div>
  ) : null;
};

export default Announce;
