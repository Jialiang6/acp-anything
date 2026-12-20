import { test } from "node:test";
import assert from "node:assert/strict";
import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { PermissionCapability } from "../../src/acp/capabilities/permission.ts";
import {
  resolveApprovalPresenter,
  APPROVAL_PRESENTER_NAMES,
} from "../../src/acp/capabilities/permission-presenter.ts";
import { MockDriver, waitFor } from "../../src/drivers/mock-driver.ts";

const request = {
  sessionId: "s1",
  toolCall: {
    toolCallId: "tool-1",
    title: "run command",
    kind: "execute",
    status: "pending",
    rawInput: { command: "ls" },
  },
  options: [
    { optionId: "allow", name: "Allow", kind: "allow_once" },
    { optionId: "deny", name: "Deny", kind: "reject_once" },
  ],
} as unknown as RequestPermissionRequest;

test("default presenter preserves Chinese numbered approval prompts", () => {
  const presenter = resolveApprovalPresenter();
  const prompt = presenter.present(request);
  assert.equal(prompt.title, "权限请求：run command");
  assert.match(prompt.detail ?? "", /类型：execute/);
  assert.match(prompt.detail ?? "", /参数：\{"command":"ls"\}/);
  assert.deepEqual(prompt.options, [
    { id: "allow", label: "1. Allow" },
    { id: "deny", label: "2. Deny" },
  ]);
});

test("english presenter and unknown presenter resolution", () => {
  const presenter = resolveApprovalPresenter("en");
  const prompt = presenter.present(request);
  assert.equal(prompt.title, "Permission request: run command");
  assert.match(prompt.detail ?? "", /Kind: execute/);
  assert.match(prompt.detail ?? "", /Arguments: \{"command":"ls"\}/);
  assert.deepEqual(APPROVAL_PRESENTER_NAMES, ["zh-CN", "en"]);
  assert.throws(() => resolveApprovalPresenter("fr"), /unknown permission presenter/);
});

test("PermissionCapability uses the injected approval presenter", async () => {
  const driver = new MockDriver([{ id: "dm", kind: "dm", title: "DM" }]);
  const capability = new PermissionCapability({
    driver,
    presenter: resolveApprovalPresenter("en"),
  });
  const pending = capability.request({ id: "dm", kind: "dm", title: "DM" }, request);
  await waitFor(
    () => (driver.pendingPrompts("dm").length > 0 ? true : undefined),
    "english approval prompt",
  );
  const prompt = driver.pendingPrompts("dm")[0];
  assert.equal(prompt?.title, "Permission request: run command");
  assert.equal(driver.replyApproval("dm", "allow"), true);
  assert.deepEqual(await pending, {
    outcome: { outcome: "selected", optionId: "allow" },
  });
});
