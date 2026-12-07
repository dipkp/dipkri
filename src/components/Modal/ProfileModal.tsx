import React from "react";
import { Modal, Button, Avatar, HoverCard, Text } from "@mantine/core";
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import { serverPath, isNativeAndroidShell } from "../../utils/utils";
import config from "../../config";
import { MetadataContext } from "../../MetadataContext";
import {
  IconBrandDiscordFilled,
  IconBrandGravatar,
  IconCircleCheck,
  IconCircleCheckFilled,
  IconKeyFilled,
  IconLogout,
  IconTrashFilled,
} from "@tabler/icons-react";

export class ProfileModal extends React.Component<{
  close: () => void;
  userImage: string | null;
}> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  public state = {
    resetDisabled: false,
    verifyDisabled: false,
    deleteConfirmOpen: false,
    linkedDiscord: null as null | LinkAccount,
  };

  async componentDidMount() {
    try {
      const token = (await this.context.user?.getIdToken()) ?? "";
      const response = await fetch(
        serverPath +
        "/linkAccount?" +
        new URLSearchParams({
          uid: this.context.user?.uid ?? "",
          token,
        }),
      );
      if (!response.ok) return;
      const data: LinkAccount[] = await response.json();
      const linkedDiscord = Array.isArray(data)
        ? data.find((d) => d.kind === "discord")
        : undefined;
      this.setState({ linkedDiscord });
    } catch (e) {
      console.warn("ProfileModal linkAccount fetch failed:", e);
    }
  }

  onSignOut = () => {
    firebase.auth().signOut();
    window.localStorage.removeItem("dipkri-custom-name");
    window.location.reload();
  };

  resetPassword = async () => {
    try {
      if (this.context.user?.email) {
        await firebase.auth().sendPasswordResetEmail(this.context.user.email);
        this.setState({ resetDisabled: true });
      }
    } catch (e) {
      console.warn(e);
    }
  };

  verifyEmail = async () => {
    try {
      if (this.context.user) {
        await this.context.user.sendEmailVerification();
        this.setState({ verifyDisabled: true });
      }
    } catch (e) {
      console.warn(e);
    }
  };

  deleteAccountConfirm = () => {
    this.setState({ deleteConfirmOpen: true });
  };

  deleteAccount = async () => {
    try {
      const token = await this.context.user?.getIdToken();
      const resp = await fetch(serverPath + "/deleteAccount", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ uid: this.context.user?.uid, token }),
      });
      if (!resp.ok) {
        console.warn("Failed to delete account:", resp.status);
        return;
      }
      window.location.reload();
    } catch (e) {
      console.warn("Failed to delete account:", e);
    }
  };

  authDiscord = () => {
    const url = `https://discord.com/api/oauth2/authorize?client_id=1071707916719095908&redirect_uri=${encodeURIComponent(
      config.VITE_OAUTH_REDIRECT_HOSTNAME,
    )}%2Fdiscord%2Fauth&response_type=token&scope=identify`;
    if (isNativeAndroidShell) {
      window.location.href = url;
      return;
    }
    window.open(
      url,
      "_blank",
      "toolbar=0,location=0,menubar=0,width=450,height=900",
    );
  };

  deleteDiscord = async () => {
    try {
      const token = await this.context.user?.getIdToken();
      const resp = await fetch(serverPath + "/linkAccount", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          uid: this.context.user?.uid,
          token,
          kind: "discord",
        }),
      });
      if (!resp.ok) {
        console.warn("Failed to unlink Discord:", resp.status);
        return;
      }
      window.location.reload();
    } catch (e) {
      console.warn("Failed to unlink Discord:", e);
    }
  };

  render() {
    const { close, userImage } = this.props;
    return (
      <Modal opened onClose={close} centered>
        <Modal
          opened={this.state.deleteConfirmOpen}
          onClose={() => {
            this.setState({ deleteConfirmOpen: false });
          }}
          title="Delete Your Account"
        >
          <p>
            Are you sure you want to delete your account? This can't be undone.
          </p>
          <div style={{ display: "flex", gap: "4px" }}>
            <Button
              onClick={async () => {
                await this.deleteAccount();
              }}
            >
              Yes
            </Button>
            <Button
              onClick={() => {
                this.setState({ deleteConfirmOpen: false });
              }}
            >
              No
            </Button>
          </div>
        </Modal>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
          }}
        >
          <Avatar src={userImage} />
          {this.context.user?.email}
          {this.context.user?.emailVerified && (
            <IconCircleCheckFilled
              title="This email is verified"
              color="green"
            />
          )}
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            margin: "10px",
          }}
        >
          <Button
            component="a"
            leftSection={<IconBrandGravatar />}
            href="https://gravatar.com"
            target={isNativeAndroidShell ? undefined : "_blank"}
            rel={isNativeAndroidShell ? undefined : "noopener noreferrer"}
            color="gray"
          >
            Edit Gravatar
          </Button>
          <Button
            disabled={
              this.context.user?.emailVerified || this.state.verifyDisabled
            }
            leftSection={<IconCircleCheck />}
            color="purple"
            onClick={this.verifyEmail}
          >
            Verify Email
          </Button>
          {this.state.linkedDiscord ? (
            <Button
              leftSection={<IconBrandDiscordFilled />}
              color="gray"
              onClick={this.deleteDiscord}
            >
              Unlink Discord {this.state.linkedDiscord.accountname}#
              {this.state.linkedDiscord.discriminator}
            </Button>
          ) : (
            <HoverCard>
              <HoverCard.Dropdown>
                <Text>
                  Link your Discord account to automatically receive your
                  Subscriber role if you're subscribed
                </Text>
              </HoverCard.Dropdown>
              <HoverCard.Target>
                <Button
                  leftSection={<IconBrandDiscordFilled />}
                  color="orange"
                  onClick={this.authDiscord}
                >
                  Link Discord Account
                </Button>
              </HoverCard.Target>
            </HoverCard>
          )}
          <Button
            disabled={this.state.resetDisabled}
            leftSection={<IconKeyFilled />}
            color="green"
            onClick={this.resetPassword}
          >
            Reset Password
          </Button>
          <Button
            leftSection={<IconTrashFilled />}
            color="gray"
            onClick={this.deleteAccountConfirm}
          >
            Delete Account
          </Button>
          <Button leftSection={<IconLogout />} onClick={this.onSignOut}>
            Sign out
          </Button>
        </div>
      </Modal>
    );
  }
}
