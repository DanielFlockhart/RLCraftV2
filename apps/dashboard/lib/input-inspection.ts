import {
  defaultInputs,
  inputCatalog,
  type AgentInputConfig,
  type AgentInputFrame,
  type InputSample,
  type InputValue,
} from "@mlcraft/core";

const categories: Record<string, string> = {
  self: "Player",
  vision: "Vision & audio",
  audio: "Vision & audio",
  entities: "Entities & players",
  players: "Entities & players",
  world: "World",
  ui: "Interface",
  events: "Events",
  knowledge: "Knowledge",
  protocol: "Protocol",
};

const defaults: AgentInputConfig = defaultInputs;
export const channelGroups = [...new Set(Object.values(categories)), "Other"];

export function featureGroup(name: string) {
  if (/^second_opponent_/.test(name)) return "Second opponent";
  if (/^(opponent_|creeper_|crosshair_|target_within_|last_seen_)/.test(name))
    return "Opponent";
  if (/^(depth_|cover_|in_water|collided_)/.test(name))
    return "Terrain & depth";
  if (/^(target_|velocity_|yaw|pitch|on_ground|jump_ticks)/.test(name))
    return "Movement & target";
  if (/^(self_|effect_|health|food|saturation|absorption)/.test(name))
    return "Vitals & effects";
  if (
    /^(hotbar_|selected_|offhand_|weapon_|has_|armor_|shield_|item_|arrow_|interaction_)/.test(
      name,
    )
  )
    return "Inventory & tools";
  if (name.startsWith("projectile_")) return "Projectiles";
  return "Actions & objectives";
}

export function inspectChannels(
  frame?: AgentInputFrame,
  config?: AgentInputConfig,
) {
  return inputCatalog.channels.map((descriptor) => {
    const { id } = descriptor;
    const sample = frame?.channels[id];
    const setting = config?.channels[id];
    const status =
      sample?.status ??
      (config && !setting?.enabled
        ? "disabled"
        : frame
          ? "missing"
          : config
            ? "waiting"
            : "catalog");
    const group = categories[id.split(".")[0]] ?? "Other";
    return {
      ...descriptor,
      group,
      status,
      sample,
      setting,
      defaultOn: defaults.channels[id]?.enabled,
      search: [
        group,
        id,
        descriptor.label,
        ...descriptor.fields,
        descriptor.source,
        sample?.source,
        sample?.reason,
        status,
      ]
        .join(" ")
        .toLowerCase(),
    };
  });
}

export type ChannelInfo = ReturnType<typeof inspectChannels>[number];

export function isObject(
  value?: InputValue,
): value is Record<string, InputValue> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function itemName(slot: InputValue): string | undefined {
  if (!isObject(slot)) return;
  const item = isObject(slot.item) ? slot.item : slot;
  const name = typeof item.name === "string" ? item.name : item.item;
  if (
    typeof name !== "string" ||
    name === "air" ||
    name === "minecraft:air" ||
    item.count === 0
  )
    return;
  return (
    name.replace(/^minecraft:/, "").replaceAll("_", " ") +
    (typeof item.count === "number" && item.count > 1 ? " ×" + item.count : "")
  );
}

export function formatField(field: string, value: InputValue): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(Number(value.toFixed(3)));
  if (typeof value === "string")
    return value.length > 80 ? value.slice(0, 80) + "…" : value;
  if (Array.isArray(value)) {
    if (field === "slots" || field === "equipment") {
      const items = value.map(itemName).filter(Boolean);
      return items.length
        ? items.slice(0, 4).join(", ") +
            (items.length > 4 ? ` +${items.length - 4} more` : "")
        : "Empty";
    }
    if (field === "entities" || field === "players") {
      const names = value
        .slice(0, 4)
        .map(
          (entry) =>
            isObject(entry) && (entry.username ?? entry.name ?? entry.type),
        )
        .filter((name) => typeof name === "string");
      return [value.length, ...names].join(" · ");
    }
    return value.length.toLocaleString() + " entries";
  }
  if (field === "heldItem") return itemName(value) ?? "Empty";
  if (
    typeof value.x === "number" &&
    typeof value.y === "number" &&
    typeof value.z === "number"
  )
    return [value.x, value.y, value.z]
      .map((n) => Number(n.toFixed(3)))
      .join(", ");
  if (typeof value.width === "number" && typeof value.height === "number")
    return `${value.width} × ${value.height}`;
  return Object.keys(value).length + " fields";
}

export function sampleSummary(id: string, sample: InputSample) {
  const data = sample.data;
  if (sample.reason) return sample.reason;
  if (sample.status !== "ready" || !isObject(data)) return sample.source;
  if (id === "self.controls") {
    const keys = Object.keys(data);
    const pressed = keys.filter((key) => data[key] === true);
    return pressed.length
      ? pressed.join(" · ")
      : keys.length
        ? "No sampled controls pressed"
        : "No controls sampled";
  }
  if (id === "vision.geometry" && data.width && data.height)
    return `${data.width} × ${data.height} depth samples`;
  if (id === "self.inventory" && Array.isArray(data.slots))
    return formatField("slots", data.slots);
  if (id === "entities.visible" && Array.isArray(data.entities))
    return formatField("entities", data.entities);
  return (
    Object.entries(data)
      .slice(0, 3)
      .map(([key, value]) => `${key} ${formatField(key, value)}`)
      .join(" · ") || "No fields returned"
  );
}
