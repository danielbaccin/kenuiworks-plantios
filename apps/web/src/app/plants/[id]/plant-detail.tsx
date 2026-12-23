"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useRouter } from "next/navigation";

type Plant = {
  id: string; sectorId: string; speciesId: string | null; code: string | null; name: string | null;
  description: string | null; plantedAt: string | null; latitude: number | string | null;
  longitude: number | string | null; irrigationStatus: "yes" | "no" | "unknown";
  status: "active" | "needs_attention" | "deceased" | "removed"; observations: string | null;
  createdAt: string; updatedAt: string; createdBy: string | null; sectorName: string;
  nucleusId: string; nucleusName: string; nucleusCity: string | null; nucleusState: string | null;
  speciesName: string | null; scientificName: string | null;
};
type Photo = { id: string; caption: string | null; isCover: boolean; takenAt: string | null; createdAt: string; createdBy: string | null; url: string; originalName: string; contentType: string; };
type Activity = { id: string; activityType: string; title: string; description: string | null; performedAt: string; performedBy: string | null; recordedBy: string | null; };
type Irrigation = { systemType: string; frequencyPerWeek: number | null; scheduleDescription: string | null; notes: string | null; updatedAt: string; };
type QrCode = { id: string; token: string; publicPath: string; isActive: boolean; createdAt: string; };
type Detail = { plant: Plant; photos: Photo[]; activities: { data: Activity[]; total: number; limit: number }; irrigation: Irrigation | null; qrCode: QrCode | null; };
type User = { name: string; systemRole: "admin" | "user" };

const statusLabels: Record<Plant["status"], string> = { active: "Ativa", needs_attention: "Precisa de atenção", deceased: "Falecida", removed: "Removida" };
const irrigationLabels = { yes: "Sim", no: "Não", unknown: "Não informado" };
const activityLabels: Record<string, string> = { watering: "Irrigação", fertilization: "Adubação", pruning: "Poda", inspection: "Inspeção", treatment: "Tratamento", other: "Outra atividade" };
const systemLabels: Record<string, string> = { manual: "Manual", aspersion: "Aspersão", drip: "Gotejamento", sprinkler: "Microaspersão" };
const dateLabel = (value: string | null | undefined, withTime = false) => value ? new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: "UTC" }).format(new Date(value)) : "—";

async function getDetail(id: string): Promise<Detail> {
  const response = await fetch(`/api/backend/plants/${id}/detail`, { cache: "no-store" });
  if (response.status === 401) throw new Error("SESSION_EXPIRED");
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível carregar os detalhes da planta.");
  return payload.data as Detail;
}

export default function PlantDetail({ plantId }: { plantId: string }) {
  const router = useRouter();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoCaption, setPhotoCaption] = useState("");
  const [photoIsCover, setPhotoIsCover] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const qrSvgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let active = true;
    setOrigin(window.location.origin);
    try {
      const saved = localStorage.getItem("plantios_user");
      if (!saved) throw new Error("SESSION_EXPIRED");
      if (active) setUser(JSON.parse(saved) as User);
    } catch { router.replace("/login"); return; }
    getDetail(plantId).then((data) => { if (active) setDetail(data); })
      .catch((reason: unknown) => {
        const message = reason instanceof Error ? reason.message : "Erro ao carregar os detalhes.";
        if (message === "SESSION_EXPIRED") router.replace("/login");
        else if (active) setError(message);
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [plantId, router]);

  function downloadQrCode() {
    const svg = qrSvgRef.current;
    if (!svg) return;
    const serialized = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `kenuiworks-plantios-qr-${plantId.slice(0, 8)}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }

  async function uploadPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!photoFile || !detail) return;
    setUploadingPhoto(true); setPhotoError("");
    const form = new FormData();
    form.append("file", photoFile);
    if (photoCaption.trim()) form.append("caption", photoCaption.trim());
    form.append("isCover", String(photoIsCover || detail.photos.length === 0));
    try {
      const response = await fetch(`/api/backend/plants/${plantId}/photos`, { method: "POST", body: form });
      const payload = await response.json().catch(() => ({})) as { message?: string };
      if (response.status === 401) throw new Error("SESSION_EXPIRED");
      if (!response.ok) throw new Error(payload.message ?? "Não foi possível enviar a imagem.");
      const refreshed = await getDetail(plantId);
      setDetail(refreshed);
      setPhotoFile(null); setPhotoCaption(""); setPhotoIsCover(false);
      const input = document.getElementById("plant-photo-file") as HTMLInputElement | null;
      if (input) input.value = "";
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Erro ao enviar a imagem.";
      if (message === "SESSION_EXPIRED") router.replace("/login");
      else setPhotoError(message);
    } finally { setUploadingPhoto(false); }
  }

  function sharePublicLink() {
    if (!qrCode || !origin) return;
    const url = new URL(qrCode.publicPath, origin).toString();
    const message = `Conheça esta planta no KenuiWorks Plantios: ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    localStorage.removeItem("plantios_user");
    router.replace("/login");
  }

  if (loading) return <main className="detail-loading"><span className="spinner" />Carregando detalhes da planta...</main>;
  if (error || !detail) return (
    <main className="dashboard-shell">
      <aside className="sidebar"><div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><input className="sidebar-collapse-toggle" type="checkbox" id="sidebar-collapse" /><label className="sidebar-collapse-label" htmlFor="sidebar-collapse" title="Recolher ou expandir menu"><span className="collapse-wide">‹</span><span className="collapse-narrow">›</span></label><div className="sidebar-bottom"><div className="user-mini"><b>{user?.name}</b><span>{user?.systemRole === "admin" ? "Administrador geral" : "Equipe do núcleo"}</span></div><button className="icon-button logout-button" onClick={logout} aria-label="Sair">↪</button></div></aside>
      <section className="dashboard-main"><header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Detalhes da planta</h1></div></header><div className="content-area"><div className="notice-error" role="alert">{error || "Planta não encontrada."}<button onClick={() => router.push("/plants")}>Voltar para plantas</button></div></div></section>
    </main>
  );

  const { plant, photos, activities, irrigation, qrCode } = detail;
  const location = [plant.nucleusCity, plant.nucleusState].filter(Boolean).join("/");
  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div>
        <div className="side-section-label">MENU PRINCIPAL</div>
        <a className="side-link" href="/dashboard"><span>▦</span> Visão geral</a>
        <a className="side-link active" href="/plants"><span>♧</span> Plantios</a><a className="side-link" href="/sectors"><span>▦</span> Setores</a>
        {user?.systemRole === "admin" && <a className="side-link" href="/team"><span>♙</span> Equipe</a>}
        <a className="side-link" href="/reports"><span>▥</span> Relatórios</a>
        <a className="side-link" href="/activities"><span>☷</span> Atividades</a>
        <div className="sidebar-bottom"><div className="avatar">{user?.name?.slice(0,1).toUpperCase() ?? "U"}</div><div className="user-mini"><b>{user?.name}</b><span>{user?.systemRole === "admin" ? "Administrador geral" : "Equipe do núcleo"}</span></div><button className="icon-button" onClick={logout} title="Sair" aria-label="Sair">↪</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Detalhes da planta</h1></div><div className="topbar-user"><span className="online-dot" />{user?.name}</div></header>
        <div className="content-area plant-detail-content">
          <button className="detail-back" onClick={() => router.push("/plants")}>← Voltar para plantios</button>
          <div className="detail-heading">
            <div><span className="eyebrow">FICHA DO PLANTIO</span><h2>{plant.name || plant.code || "Planta sem identificação"}</h2><p>{plant.speciesName ?? "Espécie não informada"}{plant.scientificName ? ` · ${plant.scientificName}` : ""}</p></div>
            <div className="detail-heading-actions"><button className="plant-create-button" type="button" onClick={() => router.push(`/plants/${plant.id}/edit`)}>Editar planta</button><span className={`status-pill status-${plant.status}`}>{statusLabels[plant.status]}</span></div>
          </div>
          {photos.find((photo) => photo.isCover) && <figure className="plant-cover-hero">
            <img src={photos.find((photo) => photo.isCover)!.url} alt={photos.find((photo) => photo.isCover)!.caption || plant.name || "Foto de capa da planta"} />
            {photos.find((photo) => photo.isCover)!.caption && <figcaption>{photos.find((photo) => photo.isCover)!.caption}</figcaption>}
          </figure>}
          <section className="detail-location"><span>⌖</span><div><b>{plant.nucleusName}</b><small>{location || "Localização não informada"} · {plant.sectorName}</small>{plant.latitude != null && plant.longitude != null && <a className="plant-map-link" href={`https://www.google.com/maps?q=${plant.latitude},${plant.longitude}`} target="_blank" rel="noreferrer">Abrir localização no Google Maps ↗</a>}</div><span className="detail-code">{plant.code ? `Código: ${plant.code}` : `ID ${plant.id.slice(0,8)}`}</span></section>
          <div className="detail-grid">
            <section className="detail-card detail-main-card">
              <div className="detail-card-heading"><div><h3>Informações da planta</h3><p>Identificação e acompanhamento</p></div><span>♧</span></div>
              <div className="detail-fields">
                <div><small>Espécie</small><b>{plant.speciesName ?? "—"}</b></div>
                <div><small>Nome científico</small><b>{plant.scientificName ?? "—"}</b></div>
                <div><small>Data do plantio</small><b>{dateLabel(plant.plantedAt)}</b></div>
                <div><small>Irrigação da planta</small><b>{irrigationLabels[plant.irrigationStatus]}</b></div>
                <div><small>Latitude</small><b>{plant.latitude ?? "—"}</b></div>
                <div><small>Longitude</small><b>{plant.longitude ?? "—"}</b></div>
                <div><small>Cadastrada por</small><b>{plant.createdBy ?? "—"}</b></div>
                <div><small>Última atualização</small><b>{dateLabel(plant.updatedAt, true)}</b></div>
              </div>
              {plant.description && <div className="detail-note"><small>Descrição</small><p>{plant.description}</p></div>}
              {plant.observations && <div className="detail-note"><small>Observações</small><p>{plant.observations}</p></div>}
            </section>
            <section className="detail-card">
              <div className="detail-card-heading"><div><h3>Irrigação do setor</h3><p>Configuração atual</p></div><span>💧</span></div>
              {irrigation ? <div className="irrigation-detail"><div><small>Sistema</small><b>{systemLabels[irrigation.systemType] ?? irrigation.systemType}</b></div><div><small>Frequência</small><b>{irrigation.frequencyPerWeek == null ? "Não informada" : `${irrigation.frequencyPerWeek} vez(es) por semana`}</b></div>{irrigation.scheduleDescription && <div><small>Programação</small><b>{irrigation.scheduleDescription}</b></div>}{irrigation.notes && <p>{irrigation.notes}</p>}</div> : <p className="detail-empty">Nenhuma configuração de irrigação cadastrada para este setor.</p>}
            </section>
            <section className="detail-card detail-wide">
              <div className="detail-card-heading"><div><h3>Fotos</h3><p>{photos.length} {photos.length === 1 ? "imagem cadastrada" : "imagens cadastradas"}</p></div><span>▧</span></div>
              <form className="plant-photo-upload" onSubmit={uploadPhoto}>
                <label>Adicionar imagem<input id="plant-photo-file" type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setPhotoFile(event.target.files?.[0] ?? null)} /></label>
                <label>Legenda (opcional)<input value={photoCaption} maxLength={500} onChange={(event) => setPhotoCaption(event.target.value)} placeholder="Ex.: Mariri após adubação" /></label>
                <label className="plant-photo-cover-option"><input type="checkbox" checked={photoIsCover || photos.length === 0} onChange={(event) => setPhotoIsCover(event.target.checked)} disabled={photos.length === 0} /> Definir como foto de capa</label>
                <p>JPEG, PNG ou WebP · máximo de 8 MB.</p>
                {photoError && <div className="notice-error" role="alert">{photoError}</div>}
                <button type="submit" disabled={!photoFile || uploadingPhoto}>{uploadingPhoto ? "Enviando imagem..." : "Enviar imagem"}</button>
              </form>
              {photos.length ? <div className="detail-photos">{photos.map((photo) => <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer" className="detail-photo"><img src={photo.url} alt={photo.caption || plant.name || "Foto da planta"} /><div><b>{photo.caption || photo.originalName || "Foto da planta"}</b><small>{photo.createdBy || "Usuário"} · {dateLabel(photo.takenAt || photo.createdAt)}</small></div>{photo.isCover && <span className="photo-cover">Capa</span>}</a>)}</div> : <p className="detail-empty">Nenhuma foto cadastrada para esta planta.</p>}
            </section>
            <section className="detail-card detail-wide">
              <div className="detail-card-heading"><div><h3>Histórico de atividades</h3><p>{activities.total} {activities.total === 1 ? "atividade registrada" : "atividades registradas"}</p></div><span>▤</span></div>
              {activities.data.length ? <div className="detail-activities">{activities.data.map((activity) => <article key={activity.id}><span className="activity-dot" /><div><div><b>{activity.title || activityLabels[activity.activityType] || activity.activityType}</b><time>{dateLabel(activity.performedAt, true)}</time></div><small>{activityLabels[activity.activityType] || activity.activityType} · Registrada por {activity.recordedBy || "—"}</small>{activity.description && <p>{activity.description}</p>}</div></article>)}</div> : <p className="detail-empty">Nenhuma atividade registrada para esta planta.</p>}
            </section>
            <section className="detail-card">
              <div className="detail-card-heading"><div><h3>QR Code</h3><p>Acesso rápido à ficha</p></div><span>▦</span></div>
              {qrCode ? <div className="qr-detail"><span className={qrCode.isActive ? "qr-active" : "qr-inactive"}>{qrCode.isActive ? "Ativo" : "Inativo"}</span>{qrCode.isActive ? <><div className="qr-preview">{origin ? <QRCodeSVG ref={qrSvgRef} value={new URL(qrCode.publicPath, origin).toString()} size={220} level="H" includeMargin bgColor="#ffffff" fgColor="#185638" title="QR Code público da planta" /> : <span className="qr-placeholder">Preparando QR Code...</span>}</div><p className="qr-public-url">{origin ? new URL(qrCode.publicPath, origin).toString() : qrCode.publicPath}</p><div className="qr-actions"><button type="button" onClick={sharePublicLink} disabled={!origin} className="qr-share-whatsapp"><span>◉</span> Compartilhar no WhatsApp</button><button className="qr-download" onClick={downloadQrCode} disabled={!origin}>Baixar QR Code <span aria-hidden="true">↓</span></button></div></> : <p className="detail-empty">Este QR Code está inativo e não pode ser utilizado.</p>}</div> : <p className="detail-empty">Esta planta ainda não possui QR Code.</p>}
            </section>
          </div>
          <p className="detail-updated">Ficha consultada em {dateLabel(new Date().toISOString(), true)}</p>
        </div>
      </section>
    </main>
  );
}
