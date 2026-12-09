"use client";

export function InventoryLayoutControl({
  organized,
  onChange,
}: {
  organized: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="inventory-layout-control">
      Inventory view
      <select
        value={organized ? "organized" : "original"}
        onChange={(event) => onChange(event.target.value === "organized")}
      >
        <option value="organized">
          Organised — tools in hotbar, items grouped
        </option>
        <option value="original">Original dataset slots</option>
      </select>
    </label>
  );
}
