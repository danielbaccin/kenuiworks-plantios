import PublicSectorPage from "./public-sector";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PublicSectorPage sectorId={id} />;
}
