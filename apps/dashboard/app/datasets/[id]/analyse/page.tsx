import { DatasetAnalytics } from "../../../../components/dataset-analytics";
export default async function DatasetAnalysisPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DatasetAnalytics key={id} id={id} />;
}
