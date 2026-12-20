export const BRIDGE_PROTOCOL_VERSION = 1;

export type BridgeApprovalCapability = "text" | "none";

export interface BridgeCapabilities {
  approvals: BridgeApprovalCapability;
  media: boolean;
  stableConversationIds: boolean;
}

export const DEFAULT_BRIDGE_CAPABILITIES: BridgeCapabilities = {
  approvals: "text",
  media: false,
  stableConversationIds: false,
};

export interface BridgeBackendInfo {
  id: string;
  manifestVersion: number;
  capabilities: BridgeCapabilities;
}

export interface BridgeDescription {
  protocolVersion: number;
  backend: { id: string; manifestVersion: number };
  capabilities: BridgeCapabilities;
}

export interface BridgeHealth extends BridgeDescription {
  ok: boolean;
  service: string;
}
