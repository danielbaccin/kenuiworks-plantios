"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type User = { id: string; name: string; email: string; systemRole: "admin" | "user" };
type Nucleus = { id: string; name: string; city: string; state: string };
type Sector = { id: string; nucleus_id: string; name: string; description: string | null; responsible_user_id: string | null; is_active: boolean };
type Member = { id: string; name: string };
type SectorDetail = Sector & { coverUrl: string | null; totalPlants: number; totalActivities: number; collectiveActivities: number; plantCareActivities: number; responsibleName: string | null; plants: { id: string; name: string | null; code: string | null; speciesName: string | null; status: string }[] };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { ...init, cache: "no-store", headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  if (response.status === 401) throw new Error("SESSION_EXPIRED");
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível concluir a operação.");
  return payload.data as T;
}

export default function SectorsClient() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [nuclei, setNuclei] = useState<Nucleus[]>([]);
  const [nucleusId, setNucleusId] = useState("");
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<SectorDetail | null>(null);
  const [editing, setEditing] = useState<Sector | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [responsibleUserId, setResponsibleUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [coverRemoved, setCoverRemoved] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [nucleusRole, setNucleusRole] = useState<"monitor" | "collaborator" | null>(null);
  const isAdmin = user?.systemRole === "admin";
  const canManageSectors = isAdmin || nucleusRole === "monitor";

  useEffect(() => {
    const saved = localStorage.getItem("plantios_user");
    if (!saved) { router.replace("/login"); return; }
    const current = JSON.parse(saved) as User;
    setUser(current);
    if (current.systemRole === "admin") {
      api<Nucleus[]>("nuclei").then((items) => { setNuclei(items); if (items[0]) setNucleusId(items[0].id); }).catch((e: Error) => setError(e.message));
    } else {
      Promise.all([
        api<{ nucleusId: string }>("dashboard/summary"),
        api<{ role: "monitor" | "collaborator" }>("team/me"),
      ]).then(([summary, membership]) => {
        setNucleusId(summary.nucleusId ?? "");
        setNucleusRole(membership.role);
      }).catch((e: Error) => setError(e.message));
    }
  }, [router]);

  async function load() {
    if (!nucleusId) { setSectors([]); setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const [items, options] = await Promise.all([
        api<Sector[]>(`nuclei/${nucleusId}/sectors`),
        api<{ members: Member[] }>(`nuclei/${nucleusId}/sector-activities/options`),
      ]);
      setSectors(items); setMembers(options.members);
    } catch (e) { setError(e instanceof Error ? e.message : "Erro ao carregar setores."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [nucleusId]);

  async function openSector(sector: Sector) {
    try {
      const [detail, cover] = await Promise.all([
        api<SectorDetail>(`sectors/${sector.id}`),
        api<{ url: string | null }>(`sectors/${sector.id}/cover`),
      ]);
      setSelected({ ...detail, coverUrl: cover.url });
      setCoverFile(null);
      setEditing(null);
    }
    catch (e) { setError(e instanceof Error ? e.message : "Erro ao abrir setor."); }
  }
  function startCreate() { setEditing(null); setFormOpen(true); setName(""); setDescription(""); setResponsibleUserId(""); setCoverFile(null); setCoverUrl(null); setCoverRemoved(false); setSelected(null); }
  async function startEdit(sector: Sector) {
    setEditing(sector); setFormOpen(true); setName(sector.name); setDescription(sector.description ?? ""); setResponsibleUserId(sector.responsible_user_id ?? ""); setCoverFile(null); setCoverRemoved(false); setSelected(null); setCoverUrl(null); setError("");
    try { const cover = await api<{ url: string | null }>(`sectors/${sector.id}/cover`); setCoverUrl(cover.url); }
    catch (e) { setError(e instanceof Error ? e.message : "Não foi possível carregar a foto do setor."); }
  }

  async function sendCover(sectorId: string, file: File) {
    const form = new FormData(); form.append("file", file);
    const response = await fetch(`/api/backend/sectors/${sectorId}/cover`, { method: "POST", body: form });
    const payload = await response.json().catch(() => ({})) as { data?: { url?: string }; message?: string };
    if (response.status === 401) throw new Error("SESSION_EXPIRED");
    if (!response.ok) throw new Error(payload.message ?? "Não foi possível enviar a foto de capa.");
    return payload.data?.url ?? null;
  }

  async function removeCover(sectorId: string) {
    const response = await fetch(`/api/backend/sectors/${sectorId}/cover`, { method: "DELETE" });
    const payload = await response.json().catch(() => ({})) as { message?: string };
    if (response.status === 401) throw new Error("SESSION_EXPIRED");
    if (!response.ok) throw new Error(payload.message ?? "Não foi possível remover a foto de capa.");
  }

  async function save(event: FormEvent) {
    event.preventDefault(); if (!nucleusId) return;
    setSaving(true); setError("");
    try {
      const body = JSON.stringify({ name: name.trim(), description: description.trim() || null, responsibleUserId: responsibleUserId || null });
      const saved = await api<Sector>(editing ? `sectors/${editing.id}` : `nuclei/${nucleusId}/sectors`, { method: editing ? "PUT" : "POST", body });
      if (coverFile) await sendCover(saved.id, coverFile);
      else if (coverRemoved && editing) await removeCover(saved.id);
      await load(); setEditing(null); setFormOpen(false); setName(""); setDescription(""); setResponsibleUserId(""); setCoverFile(null); setCoverUrl(null); setCoverRemoved(false);
      if (editing) await openSector(saved);
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível salvar o setor."); }
    finally { setSaving(false); }
  }

  async function uploadCover(event: FormEvent) {
    event.preventDefault();
    if (!selected || !coverFile) return;
    setCoverUploading(true); setError("");
    try {
      const url = await sendCover(selected.id, coverFile);
      setSelected({ ...selected, coverUrl: url });
      setCoverFile(null);
      const input = document.getElementById("sector-cover-file") as HTMLInputElement | null;
      if (input) input.value = "";
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Erro ao enviar a foto.";
      if (message === "SESSION_EXPIRED") router.replace("/login");
      else setError(message);
    } finally { setCoverUploading(false); }
  }

  async function logout() { await fetch("/api/logout", { method: "POST" }); localStorage.removeItem("plantios_user"); router.replace("/login"); }
  const shareSector = () => {
    if (!selected) return;
    const url = `${window.location.origin}/public/sectors/${selected.id}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(`Conheça o setor ${selected.name} no KenuiWorks Plantios: ${url}`)}`, "_blank", "noopener,noreferrer");
  };

  return <main className="dashboard-shell">
    <aside className="sidebar"><div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><input className="sidebar-collapse-toggle" type="checkbox" id="sidebar-collapse"/><label className="sidebar-collapse-label" htmlFor="sidebar-collapse"><span className="collapse-wide">‹</span><span className="collapse-narrow">›</span></label><div className="side-section-label">MENU PRINCIPAL</div>
      <a className="side-link" href="/dashboard"><span>▦</span> Visão geral</a><a className="side-link" href="/plants"><span>♧</span> Plantios</a><a className="side-link active" href="/sectors"><span>▦</span> Setores</a><a className="side-link" href="/activities"><span>☷</span> Atividades</a><a className="side-link" href="/reports"><span>▥</span> Relatórios</a>{(isAdmin || nucleusRole === "monitor") && <a className="side-link" href="/team"><span>♙</span> Equipe</a>}
      <div className="sidebar-bottom"><div className="avatar">{user?.name.slice(0,1).toUpperCase()}</div><div className="user-mini"><b>{user?.name}</b><span>{isAdmin ? "Administrador geral" : "Equipe do núcleo"}</span></div><button className="icon-button logout-button" onClick={logout}>↪</button></div>
    </aside>
    <section className="dashboard-main"><header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Setores</h1></div><div className="topbar-user"><span className="online-dot"/>{user?.name}<button className="mobile-topbar-logout" onClick={logout} aria-label="Sair" title="Sair">↪ Sair</button></div></header>
      <div className="content-area">
        <div className="welcome-row"><div><h2>Gestão de setores</h2><p>Cadastre, organize e acompanhe os setores do núcleo.</p></div>{canManageSectors && <button className="plant-create-button" onClick={startCreate}>+ Novo setor</button>}</div>
        {isAdmin && <label className="nucleus-picker">Núcleo <select value={nucleusId} onChange={e=>{setNucleusId(e.target.value);setSelected(null);}}>{nuclei.map(n=><option key={n.id} value={n.id}>{n.name} · {n.city}/{n.state}</option>)}</select></label>}
        {error && <div className="notice-error" role="alert">{error}</div>}
        {formOpen ? <section className="panel sector-form-panel"><div className="panel-heading"><div><h3>{editing ? "Editar setor" : "Cadastrar setor"}</h3><p>Informe os dados principais do setor.</p></div><button className="clear-filters" onClick={()=>{setEditing(null);setFormOpen(false);setName("");setDescription("");}}>Cancelar</button></div><form className="sector-form" onSubmit={save}><div className="sector-cover-editor"><label>Foto de capa do setor<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{setCoverFile(e.target.files?.[0] ?? null);setCoverRemoved(false);}} /></label>{coverUrl && <img className="sector-cover-preview" src={coverUrl} alt="Foto atual do setor" />}{coverFile && <small>Nova imagem: {coverFile.name}</small>}{coverUrl && <button type="button" className="clear-filters" onClick={()=>{setCoverUrl(null);setCoverFile(null);setCoverRemoved(true);}}>Remover foto atual</button>}<small>JPEG, PNG ou WebP · máximo de 8 MB. A imagem será otimizada.</small></div><label>Nome do setor<input required minLength={2} maxLength={160} value={name} onChange={e=>setName(e.target.value)} placeholder="Ex.: Casa das Crianças"/></label><label>Descrição<textarea rows={3} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Informações sobre o setor"/></label><label>Responsável<select value={responsibleUserId} onChange={e=>setResponsibleUserId(e.target.value)}><option value="">Não definido</option>{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label><button className="primary-button" disabled={saving}>{saving ? "Salvando..." : "Salvar setor"}</button></form></section> : null}
        {selected && <section className="panel sector-detail-panel"><div className="panel-heading"><div><h3>{selected.name}</h3><p>{selected.description || "Detalhes e indicadores do setor."}</p></div><div className="sector-actions"><button onClick={()=>startEdit(selected)}>Editar</button><button onClick={shareSector}>Compartilhar no WhatsApp</button><a href={`/public/sectors/${selected.id}`} target="_blank" rel="noreferrer">Ver página pública</a><button onClick={()=>setSelected(null)}>Fechar</button></div></div><form className="sector-cover-form" onSubmit={uploadCover}><div>{selected.coverUrl ? <img src={selected.coverUrl} alt={`Capa do setor ${selected.name}`} /> : <span className="sector-cover-placeholder">Sem foto de capa</span>}</div><label>Foto de capa do setor<input id="sector-cover-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>setCoverFile(e.target.files?.[0] ?? null)} /></label><button className="primary-button" disabled={!coverFile || coverUploading}>{coverUploading ? "Enviando..." : "Enviar foto"}</button><small>JPEG, PNG ou WebP · máximo de 8 MB. A imagem será otimizada.</small></form><div className="metric-grid sector-metrics"><article className="metric-card"><div className="metric-top">Total de plantas</div><strong>{selected.totalPlants}</strong></article><article className="metric-card"><div className="metric-top">Atividades realizadas</div><strong>{selected.totalActivities}</strong></article><article className="metric-card"><div className="metric-top">Atividades coletivas</div><strong>{selected.collectiveActivities}</strong></article><article className="metric-card"><div className="metric-top">Cuidados individuais</div><strong>{selected.plantCareActivities}</strong></article></div><p className="sector-responsible"><b>Responsável:</b> {selected.responsibleName || "Não definido"}</p><h4>Plantas do setor</h4><div className="sector-plant-list">{selected.plants.map(p=><a key={p.id} href={`/plants/${p.id}`}><span><b>{p.name || p.code || "Planta sem identificação"}</b><small>{p.speciesName || "Espécie não informada"}</small></span><span>Ver planta →</span></a>)}{!selected.plants.length && <p>Nenhuma planta cadastrada neste setor.</p>}</div></section>}
        <section className="panel sector-list-panel"><div className="panel-heading"><div><h3>Setores cadastrados</h3><p>{sectors.length} setores ativos neste núcleo.</p></div></div>{loading ? <div className="dashboard-loading">Carregando setores...</div> : <div className="sector-cards">{sectors.map(s=><article key={s.id} className="sector-card"><a className="sector-card-open" href={`/public/sectors/${s.id}`} target="_blank" rel="noopener noreferrer"><span className="sector-card-icon">▦</span><span><b>{s.name}</b><small>{s.description || "Sem descrição"}</small></span><strong>→</strong></a>{canManageSectors && <button className="sector-card-edit" onClick={()=>startEdit(s)}>Editar</button>}</article>)}{!sectors.length && <div className="plants-empty"><h3>Nenhum setor cadastrado</h3><p>Crie o primeiro setor para organizar os plantios.</p></div>}</div>}</section>
      </div>
    </section>
  </main>;
}
