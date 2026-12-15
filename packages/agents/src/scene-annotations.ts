import type { AgentInputFrame } from "@mlcraft/core";

// Training labels stay outside the policy input graph, including serialized observations.
type Annotation = {
  source: "fabric-raycast-v1";
  sequence: number;
  data: string;
};
const annotations = new WeakMap<AgentInputFrame, Annotation>();
export function pairAnnotation(
  frame: AgentInputFrame,
  sequence: number,
  value: unknown,
) {
  if (value == null) return;
  const label = value as Annotation;
  if (
    label.source !== "fabric-raycast-v1" ||
    label.sequence !== sequence ||
    typeof label.data !== "string" ||
    !/^[A-Za-z0-9+/]{4096}$/.test(label.data) ||
    Buffer.from(label.data, "base64").some((v) => v > 12)
  )
    throw Error("Invalid or misaligned Fabric scene mask");
  annotations.set(frame, label);
}
export function sceneAnnotation(frame: AgentInputFrame) {
  return annotations.get(frame);
}
