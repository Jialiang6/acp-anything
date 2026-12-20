export interface UpdateTransformState {
  text: string;
  segmentText: string;
  thoughtText: string;
  replayBuffer: string;
  replayGate: boolean;
}

export interface SessionUpdateTransform {
  readonly name: string;
  onThoughtChunk?(state: UpdateTransformState, chunk: string): void;
  /** Returns text to append/emit, or null when the chunk is buffered or dropped. */
  onMessageChunk(state: UpdateTransformState, chunk: string): string | null;
}
