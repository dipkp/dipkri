import { useContext, useEffect, useState } from "react";
import firebase from "firebase/compat/app";
import { serverPath } from "../../utils/utils";
import { MetadataContext } from "../../MetadataContext";

export const Discord = () => {
  const [errorMsg, setErrorMsg] = useState("");
  const { user } = useContext(MetadataContext);
  useEffect(() => {
    async function auth() {
      try {
        const fragment = new URLSearchParams(window.location.hash.slice(1));
        const [accessToken, tokenType] = [
          fragment.get("access_token"),
          fragment.get("token_type"),
        ];
        const token = await user?.getIdToken();
        const authResponse = await fetch(serverPath + "/linkAccount", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            uid: user?.uid,
            kind: "discord",
            token: token,
            tokenType,
            accessToken,
          }),
        });
        if (!authResponse.ok) {
          const body = await authResponse.json().catch(() => ({}));
          setErrorMsg(body.error || "Failed to link Discord account.");
        } else {
          if (window.opener && !window.opener.closed) {
            window.opener.location.reload();
            window.close();
          } else {
            window.location.replace("/");
          }
        }
      } catch (e: any) {
        setErrorMsg(e?.message || "Failed to link Discord account.");
      }
    }
    if (user) {
      auth();
    }
  }, [user]);

  if (errorMsg) {
    return <div style={{ color: "gray", fontSize: 20 }}>{errorMsg}</div>;
  }
  return null;
};
