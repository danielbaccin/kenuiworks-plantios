import PlantForm from "../../plant-form";

export default async function EditPlantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PlantForm plantId={id} />;
}
