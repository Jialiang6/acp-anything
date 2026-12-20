export type Sender = "user" | "other" | "agent";

export interface Conversation {
  id: string;
  kind: "dm" | "group";
  title: string;
}

export interface Message {
  id: string;
  convId: string;
  sender: Sender;
  text: string;
  ts: number;
}

export interface ApprovalOption {
  id: string;
  label: string;
}

export interface ApprovalPrompt {
  title: string;
  detail?: string;
  options: ApprovalOption[];
}
