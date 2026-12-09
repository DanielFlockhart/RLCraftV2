"use client";

import { useEffect, useState } from "react";
import type { GoalSelectionExample } from "@mlcraft/core";
import { itemIcon, itemName, PixelText } from "./player-inventory";
import fontData from "../public/minecraft/inventory/font.json";
import { inventoryDisplaySlots } from "../lib/inventory-layout";

type StorageInventory = NonNullable<
  GoalSelectionExample["storage_inventories"]
>[number];
const glyphs = fontData as Record<string, { advance: number }>;

function StorageChest({
  store,
  organized,
}: {
  store: StorageInventory;
  organized: boolean;
}) {
  const [hovered, setHovered] = useState<number>();
  const [selected, setSelected] = useState<number>();
  useEffect(() => {
    setHovered(undefined);
    setSelected(undefined);
  }, [store, organized]);
  const rows = Math.ceil(store.size / 9);
  const height = 24 + rows * 18;
  const stacks = inventoryDisplaySlots(store.slots, organized);
  const hoveredStack = hovered === undefined ? undefined : stacks.get(hovered);
  const selectedStack =
    selected === undefined ? undefined : stacks.get(selected);
  return (
    <article className="storage-chest-card">
      <div className="dataset-card-heading">
        <h4>{store.id}</h4>
        <span className={`badge ${store.accessible ? "completed" : "paused"}`}>
          {store.accessible ? "Accessible" : "Inaccessible"}
        </span>
      </div>
      <p className="world-help">
        {store.accessible
          ? "Items can be retrieved from this storage."
          : "The agent knows these items are here, but cannot currently reach this storage."}
      </p>
      <div
        className="storage-chest-stage"
        style={{ aspectRatio: `176 / ${height}` }}
      >
        <svg
          className="player-inventory storage-chest"
          viewBox={`0 0 176 ${height}`}
          role="group"
          aria-label={`Known storage ${store.id}, ${store.size} slots, ${store.accessible ? "accessible" : "inaccessible"}`}
          onMouseLeave={() => setHovered(undefined)}
        >
          <svg width="176" height="17" viewBox="0 0 176 17">
            <image
              href="/minecraft/inventory/chest.png"
              width="256"
              height="256"
            />
          </svg>
          {Array.from({ length: rows }, (_, row) => (
            <svg
              key={row}
              y={17 + row * 18}
              width="176"
              height="18"
              viewBox="0 17 176 18"
            >
              <image
                href="/minecraft/inventory/chest.png"
                width="256"
                height="256"
              />
            </svg>
          ))}
          <svg y={17 + rows * 18} width="176" height="7" viewBox="0 215 176 7">
            <image
              href="/minecraft/inventory/chest.png"
              width="256"
              height="256"
            />
          </svg>
          <PixelText
            text={store.size === 54 ? "Large Chest" : "Chest"}
            x={8}
            y={6}
            dark
          />
          {Array.from({ length: rows * 9 }, (_, slot) => {
            const x = 8 + (slot % 9) * 18;
            const y = 18 + Math.floor(slot / 9) * 18;
            if (slot >= store.size)
              return (
                <rect
                  key={slot}
                  x={x - 1}
                  y={y - 1}
                  width="18"
                  height="18"
                  fill="#c6c6c6"
                />
              );
            const stack = stacks.get(slot);
            const icon = stack && itemIcon(stack.item);
            const count = String(stack?.count ?? "");
            const countWidth = [...count].reduce(
              (sum, digit) => sum + glyphs[digit].advance,
              0,
            );
            const label = `${organized ? "Display" : "Dataset"} slot ${slot}: ${stack ? `${itemName(stack.item)} × ${stack.count}${organized ? ` · original dataset slot ${stack.slot}` : ""}` : "empty"}`;
            return (
              <g
                key={slot}
                role="button"
                tabIndex={0}
                aria-label={label}
                onMouseEnter={() => setHovered(slot)}
                onFocus={() => setHovered(slot)}
                onBlur={() => setHovered(undefined)}
                onClick={() => setSelected(slot)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelected(slot);
                  }
                }}
              >
                {icon && (
                  <image href={icon} x={x} y={y} width="16" height="16" />
                )}
                {stack && !icon && <PixelText text="?" x={x + 5} y={y + 4} />}
                {stack && stack.count > 1 && (
                  <>
                    <PixelText
                      text={count}
                      x={x + 18 - countWidth}
                      y={y + 10}
                      shadow
                    />
                    <PixelText text={count} x={x + 17 - countWidth} y={y + 9} />
                  </>
                )}
                <rect
                  x={x}
                  y={y}
                  width="16"
                  height="16"
                  fill="white"
                  fillOpacity={hovered === slot || selected === slot ? 0.4 : 0}
                />
                <title>{label}</title>
              </g>
            );
          })}
        </svg>
        {hoveredStack && hovered !== undefined && (
          <div
            className="inventory-tooltip"
            style={{
              left: `${(Math.min(8 + (hovered % 9) * 18, 90) / 176) * 100}%`,
              top: `${((18 + Math.floor(hovered / 9) * 18) / height) * 100}%`,
            }}
          >
            <strong>{itemName(hoveredStack.item)}</strong>
            <span>{hoveredStack.item}</span>
            <span>
              {hoveredStack.count} items · {organized ? "original dataset" : ""}{" "}
              slot {hoveredStack.slot}
            </span>
          </div>
        )}
      </div>
      <p className="world-help">
        {store.slots.length} occupied / {store.size} slots. Hover for details;
        click a slot to inspect.
      </p>
      {selected !== undefined && (
        <div className="inventory-slot-detail" aria-live="polite">
          <strong>
            {store.id} ·{" "}
            {organized
              ? selectedStack
                ? `original dataset slot ${selectedStack.slot}`
                : `empty display slot ${selected}`
              : `slot ${selected}`}
          </strong>
          <span>
            {selectedStack
              ? `${itemName(selectedStack.item)} × ${selectedStack.count}`
              : "Empty"}
          </span>
          <code>
            {JSON.stringify(
              selectedStack ?? {
                slot: organized ? null : selected,
                item: null,
                count: 0,
              },
            )}
          </code>
        </div>
      )}
    </article>
  );
}

export function KnownStorageInventories({
  inventories,
  organized = false,
}: {
  inventories?: GoalSelectionExample["storage_inventories"];
  organized?: boolean;
}) {
  return (
    <section
      className="known-storage-inventories"
      aria-label="Known stored items"
    >
      <h3>
        Known stored items{" "}
        <span className="badge">{inventories?.length ?? 0} inventories</span>
      </h3>
      <p className="world-help">
        Items remembered in storage elsewhere. They must be retrieved before the
        agent can use them.
      </p>
      {inventories?.length ? (
        <div className="storage-chest-list">
          {inventories.map((store) => (
            <StorageChest key={store.id} store={store} organized={organized} />
          ))}
        </div>
      ) : (
        <p className="storage-empty">
          No known storage inventories in this example.
        </p>
      )}
    </section>
  );
}
