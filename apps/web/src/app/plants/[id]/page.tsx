import PlantDetail from "./plant-detail";

export default async function PlantDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PlantDetail plantId={id} />;
}
