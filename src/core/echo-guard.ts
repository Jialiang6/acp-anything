import { createHash } from "node:crypto";
import type { Message } from "./types.ts";

interface ExpectedHash {
  hash: string;
}

/**
 * Prevents messages sent by the adapter from being fed back into the agent
 * when the target software echoes them back into the observable stream.
 */
export class EchoGuard {
  private readonly ids = new Set<string>();
  private readonly expected: ExpectedHash[] = [];
  private readonly maxIds: number;
  private readonly hashWindow: number;

  constructor(options: { maxIds?: number; hashWindow?: number } = {}) {
    this.maxIds = options.maxIds ?? 200;
    this.hashWindow = options.hashWindow ?? 10;
  }

  /**
   * Records the text of a message about to be sent and returns a cancel
   * function for callers whose send fails.
   */
  expect(text: string): () => void {
    const entry: ExpectedHash = { hash: hashText(text) };
    this.expected.push(entry);
    while (this.expected.length > this.hashWindow) {
      this.expected.shift();
    }
    return () => {
      const index = this.expected.indexOf(entry);
      if (index >= 0) this.expected.splice(index, 1);
    };
  }

  /** Records the platform id of a message that was sent. */
  recordId(id: string): void {
    this.ids.add(id);
    if (this.ids.size > this.maxIds) {
      const oldest = this.ids.values().next().value;
      if (oldest !== undefined) this.ids.delete(oldest);
    }
  }

  recordSent(id: string, text: string): void {
    this.expect(text);
    this.recordId(id);
  }

  isEcho(message: Message): boolean {
    if (this.ids.has(message.id)) return true;
    const hash = hashText(message.text);
    return this.expected.some((entry) => entry.hash === hash);
  }
}

function hashText(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}
