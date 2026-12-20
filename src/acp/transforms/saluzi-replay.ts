import type {
  SessionUpdateTransform,
  UpdateTransformState,
} from "../update-transform.ts";

/**
 * Saluzi 0.8.x replays the full thought block before replaying the full message
 * text. This transform gates message chunks on a thought replay and drops the
 * replayed copy while passing genuinely new segments through.
 */
export class SaluziReplayTransform implements SessionUpdateTransform {
  readonly name = "saluzi-replay";

  onThoughtChunk(state: UpdateTransformState, chunk: string): void {
    if (chunk === state.thoughtText) {
      state.replayGate = true;
      state.replayBuffer = "";
      return;
    }
    if (state.replayGate) resetReplayState(state);
    state.thoughtText += chunk;
  }

  onMessageChunk(state: UpdateTransformState, chunk: string): string | null {
    if (!state.replayGate) return chunk;
    const candidate = state.replayBuffer + chunk;
    if (candidate === state.segmentText) {
      resetReplayState(state);
      return null;
    }
    if (state.segmentText.startsWith(candidate)) {
      state.replayBuffer = candidate;
      return null;
    }
    resetReplayState(state);
    return candidate;
  }
}

function resetReplayState(state: UpdateTransformState): void {
  state.segmentText = "";
  state.thoughtText = "";
  state.replayBuffer = "";
  state.replayGate = false;
}
