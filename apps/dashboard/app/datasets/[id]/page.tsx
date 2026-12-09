import { DatasetInspector } from "../../../components/dataset-inspector";
import type { DatasetSplit } from "@mlcraft/core";

export default async function DatasetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ split?: string; offset?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const split = ["train", "validation", "test", "ood_test"].includes(
    query.split ?? "",
  )
    ? (query.split as DatasetSplit)
    : "train";
  const offset = Number(query.offset ?? 0);
  const initialOffset =
    Number.isInteger(offset) && offset >= 0 && offset <= 100000000 ? offset : 0;
  return (
    <DatasetInspector
      key={`${id}-${split}-${initialOffset}`}
      id={id}
      initialSplit={split}
      initialOffset={initialOffset}
    />
  );
}
