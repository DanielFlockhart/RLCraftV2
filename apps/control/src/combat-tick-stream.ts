import { createSocket } from "node:dgram";
import { randomBytes } from "node:crypto";
import type { CombatArenaSnapshot } from "@mlcraft/core";
import { parseCombatArenaSnapshot } from "./combat-timing.js";

type Frame = { status: CombatArenaSnapshot & { serverTick: number }; receivedAt: number };

export class CombatTickStream {
  private socket = createSocket("udp4");
  private token = "";
  private latest?: Frame;
  private error?: Error;
  private wake?: () => void;

  constructor() {
    this.socket.on("error", (error) => {
      this.error = error;
      this.wake?.();
    });
    this.socket.on("message", (bytes, remote) => {
      if (remote.address !== "127.0.0.1" || !this.token || bytes.length > 8192) return;
      const packet = bytes.toString("utf8");
      if (!packet.startsWith(`${this.token} `)) return;
      try {
        const status = parseCombatArenaSnapshot(packet.slice(this.token.length + 1));
        if (status.serverTick === undefined ||
          (this.latest && this.latest.status.serverTick >= status.serverTick)) return;
        this.latest = { status: { ...status, serverTick: status.serverTick }, receivedAt: performance.now() };
        this.wake?.();
      } catch {
        // A malformed datagram cannot advance the scoring clock.
      }
    });
  }

  async bind() {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      this.socket.once("error", onError);
      this.socket.bind(0, "127.0.0.1", () => {
        this.socket.removeListener("error", onError);
        resolve();
      });
    });
  }

  newTrial() {
    this.token = randomBytes(16).toString("hex");
    this.latest = undefined;
    return { port: this.socket.address().port, token: this.token };
  }

  waitFor(target: number, dispatchedAt: number, timeout = 3000): Promise<Frame["status"]> {
    if (this.wake) throw new Error("Only one combat tick can be awaited at a time");
    return new Promise((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        this.wake = undefined;
      };
      const timer = setTimeout(() => {
        stop();
        reject(new Error("Minecraft tick stream timed out"));
      }, timeout);
      this.wake = () => {
        if (this.error) {
          stop();
          reject(this.error);
        } else if (this.latest && this.latest.status.serverTick >= target && this.latest.receivedAt >= dispatchedAt) {
          const { status } = this.latest;
          stop();
          resolve(status);
        }
      };
      this.wake();
    });
  }

  close() {
    this.error = new Error("Minecraft tick stream closed");
    this.wake?.();
    try {
      this.socket.close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ERR_SOCKET_DGRAM_NOT_RUNNING") throw error;
    }
  }
}
