"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type User = { id: string; name: string; systemRole: "admin" | "user" };
type Nucleus = { id: string; name: string; city: string; state: string };
type Sector = { id: string; name: string };
type Species = { id: string; common_name: string; scientific_name?: string | null };
type PlantStatus = "active" | "needs_attention" | "deceased" | "removed";
type IrrigationStatus = "yes" | "no" | "unknown";
type PlantFormValues = {
  sectorId: string; speciesId: string; code: string; name: string; description: string;
  plantedAt: string; latitude: string; longitude: string; irrigationStatus: IrrigationStatus; status: PlantStatus; observations: string;
};
type PlantDetailResponse = { data: { plant: { sectorId: string; speciesId: string | null; code: string | null; name: string | null; description: string | null; plantedAt: string | null; latitude: number | string | null; longitude: number | string | null; irrigationStatus: IrrigationStatus; status: PlantStatus; observations: string | null; nucleusId: string } } };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init?.headers } });
  if (response.status === 401) throw new Error("SESSION_EXPIRED");
  const payload = await response.json().catch(() => ({})) as { data?: T; message?: string };
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível concluir a operação.");
  return payload as T;
}

const emptyValues: PlantFormValues = {
  sectorId: "", speciesId: "", code: "", name: "", description: "", plantedAt: "", latitude: "", longitude: "",
  irrigationStatus: "unknown", status: "active", observations: "",
};

export default function PlantForm({ plantId }: { plantId?: string }) {
  const router = useRouter();
  const editing = Boolean(plantId);
  const [user, setUser] = useState<User | null>(null);
  const [nuclei, setNuclei] = useState<Nucleus[]>([]);
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [species, setSpecies] = useState<Species[]>([]);
  const [nucleusId, setNucleusId] = useState("");
  const [values, setValues] = useState<PlantFormValues>(emptyValues);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [createdPlantId, setCreatedPlantId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const saved = localStorage.getItem("plantios_user");
        if (!saved) throw new Error("SESSION_EXPIRED");
        const currentUser = JSON.parse(saved) as User;
        if (active) setUser(currentUser);
        const [speciesPayload, nucleiPayload] = await Promise.all([
          request<{ data: Species[] }>("plant-species"),
          currentUser.systemRole === "admin"
            ? request<{ data: Nucleus[] }>("nuclei")
            : Promise.resolve(null),
        ]);
        if (!active) return;
        setSpecies(speciesPayload.data);
        if (nucleiPayload) setNuclei(nucleiPayload.data);

        if (editing && plantId) {
          const detail = await request<PlantDetailResponse>(`plants/${plantId}/detail`);
          if (!active) return;
          const plant = detail.data.plant;
          setNucleusId(plant.nucleusId);
          setValues({
            sectorId: plant.sectorId, speciesId: plant.speciesId ?? "", code: plant.code ?? "",
            name: plant.name ?? "", description: plant.description ?? "",
            plantedAt: plant.plantedAt?.slice(0, 10) ?? "", latitude: plant.latitude == null ? "" : String(plant.latitude), longitude: plant.longitude == null ? "" : String(plant.longitude), irrigationStatus: plant.irrigationStatus,
            status: plant.status, observations: plant.observations ?? "",
          });
        } else if (currentUser.systemRole === "admin") {
          // Administradores escolhem o núcleo antes de selecionar o setor.
        } else {
          const summary = await request<{ data: { nucleusId: string | null } }>("dashboard/summary");
          if (!summary.data.nucleusId) throw new Error("Não foi possível identificar seu núcleo.");
          setNucleusId(summary.data.nucleusId);
        }
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "Erro ao preparar o formulário.";
        if (message === "SESSION_EXPIRED") router.replace("/login");
        else if (active) setError(message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [editing, plantId, router]);

  useEffect(() => {
    let active = true;
    if (!nucleusId) { setSectors([]); return; }
    request<{ data: Sector[] }>(`nuclei/${nucleusId}/sectors`)
      .then((payload) => { if (active) setSectors(payload.data); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Não foi possível carregar os setores."); });
    return () => { active = false; };
  }, [nucleusId]);

  useEffect(() => {
    if (editing || !values.sectorId || values.code.trim()) return;
    let active = true;
    request<{ data: { code: string } }>(`sectors/${values.sectorId}/plants/next-code`)
      .then((payload) => {
        if (active) setValues((current) => current.code.trim() ? current : { ...current, code: payload.data.code });
      })
      .catch(() => { /* A sugestão é opcional; o código pode ser informado manualmente. */ });
    return () => { active = false; };
  }, [editing, values.sectorId, values.code]);

  function update<K extends keyof PlantFormValues>(key: K, value: PlantFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function captureLocation() {
    if (!navigator.geolocation) {
      setError("Este dispositivo ou navegador não oferece geolocalização.");
      return;
    }
    setLocating(true); setError("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        update("latitude", position.coords.latitude.toFixed(7));
        update("longitude", position.coords.longitude.toFixed(7));
        setLocating(false);
      },
      (reason) => {
        setError(reason.code === reason.PERMISSION_DENIED
          ? "Permita o acesso à localização no navegador para capturar as coordenadas."
          : reason.code === reason.TIMEOUT
            ? "A captura demorou demais. Tente novamente em um local com melhor sinal."
            : "Não foi possível obter a localização deste dispositivo.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!nucleusId) { setError("Selecione um núcleo."); return; }
    if (!values.sectorId) { setError("Selecione um setor."); return; }
    const hasLatitude = values.latitude.trim() !== "";
    const hasLongitude = values.longitude.trim() !== "";
    if (hasLatitude !== hasLongitude) { setError("Informe latitude e longitude juntas."); return; }
    const latitude = hasLatitude ? Number(values.latitude) : null;
    const longitude = hasLongitude ? Number(values.longitude) : null;
    if (hasLatitude && (!Number.isFinite(latitude) || latitude! < -90 || latitude! > 90 || !Number.isFinite(longitude) || longitude! < -180 || longitude! > 180)) {
      setError("Informe coordenadas válidas (latitude entre -90 e 90; longitude entre -180 e 180)."); return;
    }
    setSaving(true); setError("");
    const body = {
      sectorId: values.sectorId,
      speciesId: values.speciesId || null,
      code: values.code.trim() || null,
      name: values.name.trim() || null,
      description: values.description.trim() || null,
      plantedAt: values.plantedAt || null,
      latitude, longitude,
      irrigationStatus: values.irrigationStatus,
      status: values.status,
      observations: values.observations.trim() || null,
    };
    try {
      if (editing && plantId) {
        await request(`plants/${plantId}`, { method: "PUT", body: JSON.stringify(body) });
        router.push(`/plants/${plantId}`);
      } else {
        const result = await request<{ data: { id: string }; qrCode: { publicPath: string } }>(`nuclei/${nucleusId}/plants`, { method: "POST", body: JSON.stringify(body) });
        if (coverFile) {
          setCreatedPlantId(result.data.id);
          const form = new FormData();
          form.append("file", coverFile);
          form.append("isCover", "true");
          form.append("isPublic", "true");
          const upload = await fetch(`/api/backend/plants/${result.data.id}/photos`, { method: "POST", body: form });
          const uploadPayload = await upload.json().catch(() => ({})) as { message?: string };
          if (!upload.ok) throw new Error(uploadPayload.message ?? "Planta criada, mas não foi possível enviar a foto. Você pode enviá-la pela ficha da planta.");
        }
        router.push(`/plants/${result.data.id}`);
      }
      router.refresh();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Não foi possível salvar a planta.";
      if (message === "SESSION_EXPIRED") router.replace("/login");
      else setError(message);
    } finally { setSaving(false); }
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    localStorage.removeItem("plantios_user");
    router.replace("/login");
  }

  if (loading) return <main className="detail-loading"><span className="spinner" />Carregando formulário...</main>;

  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div>
        <div className="side-section-label">MENU PRINCIPAL</div>
        <a className="side-link" href="/dashboard"><span>▦</span> Visão geral</a>
        <a className="side-link active" href="/plants"><span>♧</span> Plantios</a>
        <div className="side-link muted-link"><span>▤</span> Atividades <small>em breve</small></div>
        <div className="sidebar-bottom"><div className="avatar">{user?.name?.slice(0, 1).toUpperCase() ?? "U"}</div><div className="user-mini"><b>{user?.name ?? "Usuário"}</b><span>{user?.systemRole === "admin" ? "Administrador geral" : "Equipe do núcleo"}</span></div><button className="icon-button logout-button" onClick={logout} aria-label="Sair">↪</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>{editing ? "Editar planta" : "Cadastrar planta"}</h1></div><div className="topbar-user"><span className="online-dot" />{user?.name}</div></header>
        <div className="content-area plant-form-content">
          <button className="detail-back" type="button" onClick={() => router.push(editing && plantId ? `/plants/${plantId}` : "/plants")}>← Voltar</button>
          <div className="plants-heading"><div><h2>{editing ? "Atualizar informações" : "Nova planta"}</h2><p>Preencha os dados para registrar o plantio.</p></div></div>
          {error && <div className="notice-error" role="alert">{error}</div>}
          <form className="plant-form" onSubmit={submit}>
            <section className="plant-form-section">
              <div className="plant-form-section-title"><span>01</span><div><h3>Localização e identificação</h3><p>Defina onde a planta está localizada.</p></div></div>
              {user?.systemRole === "admin" && <label>Núcleo<select required value={nucleusId} onChange={(event) => { setNucleusId(event.target.value); update("sectorId", ""); }}><option value="">Selecione o núcleo</option>{nuclei.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.city}/{item.state}</option>)}</select></label>}
              <div className="plant-form-grid">
                <label>Setor <span>*</span><select required value={values.sectorId} onChange={(event) => { update("sectorId", event.target.value); if (!editing) update("code", ""); }} disabled={!nucleusId}><option value="">Selecione o setor</option>{sectors.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label>Espécie<select value={values.speciesId} onChange={(event) => update("speciesId", event.target.value)}><option value="">Não informada</option>{species.map((item) => <option key={item.id} value={item.id}>{item.common_name}{item.scientific_name ? ` · ${item.scientific_name}` : ""}</option>)}</select></label>
                <label>Nome de identificação<input maxLength={160} value={values.name} onChange={(event) => update("name", event.target.value)} placeholder="Ex.: Mariri próximo à entrada" /></label>
                <label>Código<input maxLength={50} value={values.code} onChange={(event) => update("code", event.target.value)} placeholder="Ex.: CP-001" /><small className="plant-code-hint">Ao selecionar um setor, o próximo código é sugerido automaticamente. Você pode editá-lo.</small></label>
                <label>Data do plantio<input type="date" value={values.plantedAt} onChange={(event) => update("plantedAt", event.target.value)} /></label>
              </div>
              <label>Descrição<textarea rows={3} maxLength={2000} value={values.description} onChange={(event) => update("description", event.target.value)} placeholder="Características ou informações sobre a planta..." /></label>
            </section>
            <section className="plant-form-section">
              <div className="plant-form-section-title"><span>02</span><div><h3>Geolocalização</h3><p>Registre o ponto onde a planta está localizada.</p></div></div>
              <div className="plant-form-info"><b>Captura pelo dispositivo</b><p>Use o GPS do celular ou informe as coordenadas manualmente. O navegador solicitará sua autorização.</p></div>
              <div className="plant-form-grid">
                <label>Latitude<input inputMode="decimal" value={values.latitude} onChange={(event) => update("latitude", event.target.value)} placeholder="-3.7319" /></label>
                <label>Longitude<input inputMode="decimal" value={values.longitude} onChange={(event) => update("longitude", event.target.value)} placeholder="-38.5267" /></label>
              </div>
              <div className="plant-location-actions"><button type="button" onClick={captureLocation} disabled={locating || saving}>{locating ? "Obtendo localização..." : "⌖ Capturar minha localização"}</button>{values.latitude && values.longitude && <span>Coordenadas preenchidas</span>}</div>
            </section>
            <section className="plant-form-section">
              <div className="plant-form-section-title"><span>03</span><div><h3>Acompanhamento</h3><p>Situação atual da planta e informações de cuidado.</p></div></div>
              <div className="plant-form-grid">
                <label>Status<select value={values.status} onChange={(event) => update("status", event.target.value as PlantStatus)}><option value="active">Ativa</option><option value="needs_attention">Precisa de atenção</option><option value="deceased">Falecida</option></select></label>
                <label>Recebe irrigação?<select value={values.irrigationStatus} onChange={(event) => update("irrigationStatus", event.target.value as IrrigationStatus)}><option value="unknown">Não informado</option><option value="yes">Sim</option><option value="no">Não</option></select></label>
              </div>
              <label>Observações<textarea rows={4} maxLength={5000} value={values.observations} onChange={(event) => update("observations", event.target.value)} placeholder="Registre observações relevantes..." /></label>
            </section>
            {!editing && <section className="plant-form-section">
              <div className="plant-form-section-title"><span>04</span><div><h3>Foto de capa</h3><p>Adicione uma imagem para identificar esta planta.</p></div></div>
              <label>Selecionar imagem<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setCoverFile(event.target.files?.[0] ?? null)} /></label>
              <div className="plant-form-info"><b>Imagem pública</b><p>A foto será exibida na ficha e na página pública do QR Code. JPEG, PNG ou WebP · máximo de 8 MB.</p></div>
            </section>}
            {!editing && <div className="plant-form-info"><b>QR Code automático</b><p>Ao salvar a planta, o sistema também criará seu QR Code de acesso à ficha.</p></div>}
            {createdPlantId && <div className="notice-error" role="alert">A planta foi criada, mas a foto não foi enviada. <a href={`/plants/${createdPlantId}`}>Abrir ficha para enviar a imagem</a></div>}
            <div className="plant-form-actions"><button type="button" className="plant-form-cancel" onClick={() => router.push(editing && plantId ? `/plants/${plantId}` : "/plants")} disabled={saving}>Cancelar</button><button type="submit" disabled={saving || !nucleusId || !values.sectorId}>{saving ? "Salvando..." : editing ? "Salvar alterações" : "Cadastrar planta"}</button></div>
          </form>
        </div>
      </section>
    </main>
  );
}
