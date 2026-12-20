import type { SessionUpdateTransform } from "../update-transform.ts";
import { SaluziReplayTransform } from "./saluzi-replay.ts";

export const UPDATE_TRANSFORM_NAMES = ["saluzi-replay"] as const;
export type UpdateTransformName = (typeof UPDATE_TRANSFORM_NAMES)[number];

export function createUpdateTransform(name: string): SessionUpdateTransform {
  switch (name) {
    case "saluzi-replay":
      return new SaluziReplayTransform();
    default:
      throw new Error(
        `unknown update transform "${name}"; available: ${UPDATE_TRANSFORM_NAMES.join(", ")}`,
      );
  }
}

export { SaluziReplayTransform };
