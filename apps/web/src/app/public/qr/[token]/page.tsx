import PublicQrPage from "./public-qr";

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PublicQrPage token={token} />;
}
