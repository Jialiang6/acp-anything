import * as acp from "@agentclientprotocol/sdk";
import { pathToFileURL } from "node:url";
import { Readable, Writable } from "node:stream";

interface MockSessionState {
  turns: number;
  prompts: string[];
}

export interface MockAgentOptions {
  name?: string;
}

export function createMockAgent(options: MockAgentOptions = {}): acp.AgentApp {
  const sessions = new Map<string, MockSessionState>();
  let sessionSeq = 0;
  let toolSeq = 0;

  const update = async (
    client: acp.AgentContext,
    sessionId: string,
    text: string,
  ): Promise<void> => {
    await client.notify(acp.methods.client.session.update, {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text },
      },
    });
  };

  return acp
    .agent({ name: options.name ?? "mock-agent" })
    .onRequest(acp.methods.agent.initialize, () => ({
      protocolVersion: acp.PROTOCOL_VERSION,
      agentCapabilities: { loadSession: true },
      agentInfo: { name: "mock-agent", version: "0.1.0" },
    }))
    .onRequest(acp.methods.agent.session.new, () => {
      const sessionId = `mock-session-${++sessionSeq}`;
      sessions.set(sessionId, { turns: 0, prompts: [] });
      return { sessionId };
    })
    .onRequest(acp.methods.agent.session.load, ({ params }) => {
      if (!sessions.has(params.sessionId)) {
        throw new Error(`unknown session: ${params.sessionId}`);
      }
      return {};
    })
    .onRequest(acp.methods.agent.session.prompt, async (ctx) => {
      const { params, client } = ctx;
      const session = sessions.get(params.sessionId);
      if (!session) {
        throw new Error(`unknown session: ${params.sessionId}`);
      }
      const text = extractText(params.prompt);
      session.turns += 1;
      session.prompts.push(text);
      const reply = await handlePrompt(text, session.turns, client, params.sessionId, () => ++toolSeq);
      await sendChunks(client, params.sessionId, reply, update);
      return { stopReason: "end_turn" };
    });
}

async function handlePrompt(
  text: string,
  turn: number,
  client: acp.AgentContext,
  sessionId: string,
  nextId: () => number,
): Promise<string> {
  if (text.startsWith("!read ")) {
    const path = text.slice("!read ".length).trim();
    try {
      const response = await client.request(acp.methods.client.fs.readTextFile, {
        sessionId,
        path,
      });
      return response.content;
    } catch (error) {
      return `read-error: ${errorMessage(error)}`;
    }
  }

  if (text.startsWith("!write ")) {
    const rest = text.slice("!write ".length);
    const separator = rest.indexOf(" :: ");
    if (separator < 0) return "write-error: expected '<path> :: <content>'";
    const path = rest.slice(0, separator).trim();
    const content = rest.slice(separator + " :: ".length);
    try {
      await client.request(acp.methods.client.fs.writeTextFile, {
        sessionId,
        path,
        content,
      });
      return "written";
    } catch (error) {
      return `write-error: ${errorMessage(error)}`;
    }
  }

  if (text.startsWith("!term ")) {
    const parts = text.slice("!term ".length).trim().split(/\s+/).filter(Boolean);
    const command = parts[0];
    if (!command) return "term-error: missing command";
    try {
      const created = await client.request(acp.methods.client.terminal.create, {
        sessionId,
        command,
        args: parts.slice(1),
      });
      const exited = await client.request(acp.methods.client.terminal.waitForExit, {
        sessionId,
        terminalId: created.terminalId,
      });
      const output = await client.request(acp.methods.client.terminal.output, {
        sessionId,
        terminalId: created.terminalId,
      });
      await client.request(acp.methods.client.terminal.release, {
        sessionId,
        terminalId: created.terminalId,
      });
      return `${output.output.trim()}\nexit=${exited.exitCode ?? "signal"}`;
    } catch (error) {
      return `term-error: ${errorMessage(error)}`;
    }
  }

  if (text.startsWith("!perm ")) {
    const title = text.slice("!perm ".length).trim() || "dangerous action";
    try {
      const response = await client.request(acp.methods.client.session.requestPermission, {
        sessionId,
        toolCall: {
          toolCallId: `tool-${nextId()}`,
          title,
          kind: "execute",
          status: "pending",
          rawInput: { title },
        },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      });
      const outcome = response.outcome;
      if (outcome.outcome === "selected") {
        return `permission:selected:${outcome.optionId}`;
      }
      return `permission:${outcome.outcome}`;
    } catch (error) {
      return `perm-error: ${errorMessage(error)}`;
    }
  }

  return `echo(turn ${turn}): ${text}`;
}

async function sendChunks(
  client: acp.AgentContext,
  sessionId: string,
  text: string,
  update: (client: acp.AgentContext, sessionId: string, text: string) => Promise<void>,
): Promise<void> {
  if (text.length > 1) {
    const middle = Math.ceil(text.length / 2);
    await update(client, sessionId, text.slice(0, middle));
    await update(client, sessionId, text.slice(middle));
  } else {
    await update(client, sessionId, text);
  }
}

function extractText(blocks: acp.ContentBlock[]): string {
  return blocks
    .filter((block): block is acp.TextContent & { type: "text" } => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function runStdio(): Promise<void> {
  const app = createMockAgent();
  const output = Writable.toWeb(process.stdout) as WritableStream<Uint8Array>;
  const input = Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;
  app.connect(acp.ndJsonStream(output, input));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStdio().catch((error) => {
    process.stderr.write(`mock agent failed: ${error instanceof Error ? error.stack : String(error)}\n`);
    process.exit(1);
  });
}
