"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type User = { id: string; name: string; email: string; systemRole: "admin" | "user" };
type Nucleus = { id: string; name: string; city: string; state: string };
type Summary = { scope: "global" | "nucleus"; nucleusId: string | null; period: { from: string; to: string }; indicators: { nuclei: number; sectors: number; plants: number; species: number; activitiesInPeriod: number; sectorsWithIrrigationConfigured: number } };
type Plants = { scope: string; byNucleus?: { nucleusId: string; nucleusName: string; plantCount: number }[]; bySpecies?: { speciesId: string | null; commonName: string | null; total: number }[]; bySector?: { sectorId: string; sectorName: string; total: number }[]; evolution?: { month: string; total: number }[] };
type Activities = { recent: { id: string; activityType: string; title: string; description: string | null; performedAt: string; sectorName: string; plantName: string | null; recordedBy: string | null }[]; byType: { activityType: string; total: number }[] };
type Irrigation = { sectorsBySystem: { systemType: string; total: number }[]; plantsByIrrigationStatus: { status: string; total: number }[] };

async function api<T>(path: string): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { cache: "no-store" });
  if (response.status === 401) throw new Error("SESSION_EXPIRED");
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível carregar os dados.");
  return payload.data as T;
}

const activityLabels: Record<string, string> = { watering: "Rega", fertilization: "Adubação", pruning: "Poda", inspection: "Inspeção", treatment: "Tratamento", other: "Outra atividade" };
const irrigationLabels: Record<string, string> = { manual: "Manual", drip: "Gotejamento", sprinkler: "Aspersão", hose: "Mangueira", unknown: "Não informado" };
const monthLabel = (value: string) => new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
const dateLabel = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));

export default function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [nucleusRole, setNucleusRole] = useState<"monitor" | "collaborator" | null>(null);
  const [currentNucleus, setCurrentNucleus] = useState<Nucleus | null>(null);
  const [nuclei, setNuclei] = useState<Nucleus[]>([]);
  const [selectedNucleus, setSelectedNucleus] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [plants, setPlants] = useState<Plants | null>(null);
  const [activities, setActivities] = useState<Activities | null>(null);
  const [irrigation, setIrrigation] = useState<Irrigation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const isAdmin = user?.systemRole === "admin";

  useEffect(() => {
    let active = true;
    fetch("/api/backend/auth/me", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("SESSION_EXPIRED");
      const saved = localStorage.getItem("plantios_user");
      if (!saved) throw new Error("SESSION_EXPIRED");
      const parsed = JSON.parse(saved) as User;
      if (active) setUser(parsed);
    }).catch(() => {
      if (active) router.replace("/login");
    });
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    if (!user || isAdmin) return;
    let active = true;
    api<{ role: "monitor" | "collaborator"; nucleusId: string; nucleusName: string; city: string; state: string }>("team/me").then((membership) => {
      if (active) {
        setNucleusRole(membership.role);
        setCurrentNucleus({ id: membership.nucleusId, name: membership.nucleusName, city: membership.city, state: membership.state });
      }
    }).catch(() => { if (active) setNucleusRole(null); });
    return () => { active = false; };
  }, [user, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    api<Nucleus[]>("nuclei").then((result) => {
      if (active) setNuclei(result);
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [isAdmin]);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      const query = isAdmin && selectedNucleus ? `?nucleusId=${encodeURIComponent(selectedNucleus)}` : "";
      const [s, p, a, i] = await Promise.all([
        api<Summary>(`dashboard/summary${query}`),
        api<Plants>(`dashboard/plants${query}`),
        api<Activities>(`dashboard/activities${query}`),
        api<Irrigation>(`dashboard/irrigation${query}`),
      ]);
      setSummary(s); setPlants(p); setActivities(a); setIrrigation(i);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Erro ao carregar o dashboard.";
      if (message === "SESSION_EXPIRED") router.replace("/login");
      else setError(message);
    } finally { setLoading(false); }
  }, [user, isAdmin, selectedNucleus, router]);

  useEffect(() => { if (user) void loadDashboard(); }, [user, loadDashboard]);

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    localStorage.removeItem("plantios_user");
    router.replace("/login");
  }

  const totalPlants = summary?.indicators.plants ?? 0;
  const maxSpecies = useMemo(() => Math.max(1, ...(plants?.bySpecies ?? []).map((item) => item.total)), [plants]);
  const maxSector = useMemo(() => Math.max(1, ...(plants?.bySector ?? []).map((item) => item.total)), [plants]);

  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><input className="sidebar-collapse-toggle" type="checkbox" id="sidebar-collapse" /><label className="sidebar-collapse-label" htmlFor="sidebar-collapse" title="Recolher ou expandir menu"><span className="collapse-wide">‹</span><span className="collapse-narrow">›</span></label>
        <div className="side-section-label">MENU PRINCIPAL</div>
        <div className="side-link active"><span>▦</span> Visão geral</div>
        <a className="side-link" href="/plants"><span>♧</span> Plantios</a><a className="side-link" href="/sectors"><span>▦</span> Setores</a>
        {(isAdmin || nucleusRole === "monitor") && <a className="side-link" href="/team"><span>♙</span> Equipe</a>}
        <a className="side-link" href="/reports"><span>▥</span> Relatórios</a>
        <a className="side-link" href="/activities"><span>☷</span> Atividades</a>
        <div className="sidebar-bottom"><div className="avatar">{user?.name?.slice(0, 1).toUpperCase() ?? "U"}</div><div className="user-mini"><b>{user?.name ?? "Usuário"}</b><span>{isAdmin ? "Administrador geral" : "Equipe do núcleo"}</span></div><button className="icon-button logout-button" onClick={logout} title="Sair" aria-label="Sair">↪</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Visão geral</h1></div><div className="topbar-user"><span className="online-dot" />{user?.name}</div></header>
        <div className="content-area">
          <section className="current-nucleus" aria-label="Núcleo atual">
            <span className="current-nucleus-label">{isAdmin && !selectedNucleus ? "ABRANGÊNCIA" : "NÚCLEO"}</span>
            <strong>{isAdmin ? (selectedNucleus ? nuclei.find((item) => item.id === selectedNucleus)?.name ?? "Núcleo selecionado" : "Todos os núcleos") : currentNucleus?.name ?? "Carregando núcleo..."}</strong>
            {!(isAdmin && !selectedNucleus) && <small>{isAdmin ? nuclei.find((item) => item.id === selectedNucleus)?.city + "/" + nuclei.find((item) => item.id === selectedNucleus)?.state : currentNucleus ? `${currentNucleus.city}/${currentNucleus.state}` : ""}</small>}
          </section>
          <div className="welcome-row"><div><h2>Olá, {user?.name?.split(" ")[0] ?? "bem-vindo"}! <span>🌱</span></h2><p>Aqui está o resumo dos seus plantios.</p></div>{isAdmin && <label className="nucleus-picker">Núcleo<select value={selectedNucleus} onChange={(event) => setSelectedNucleus(event.target.value)}><option value="">Todos os núcleos</option>{nuclei.map((nucleus) => <option key={nucleus.id} value={nucleus.id}>{nucleus.name} · {nucleus.city}/{nucleus.state}</option>)}</select></label>}</div>
          {error && <div className="notice-error" role="alert">{error}<button onClick={() => void loadDashboard()}>Tentar novamente</button></div>}
          {loading ? <div className="dashboard-loading"><span className="spinner" />Carregando indicadores...</div> : summary && <>
            <div className="period-line">Dados atualizados ao entrar nesta página <span>•</span> {summary.period.from.split("-").reverse().join("/")} a {summary.period.to.split("-").reverse().join("/")}</div>
            <section className="metric-grid">
              {(isAdmin && !selectedNucleus ? [
                ["Núcleos", summary.indicators.nuclei, "Núcleos ativos", "♧"],
                ["Setores", summary.indicators.sectors, "Setores cadastrados", "▦"],
                ["Plantas", totalPlants, "Plantas acompanhadas", "♣"],
                ["Espécies", summary.indicators.species, "Espécies cultivadas", "✿"],
              ] : [
                ["Setores", summary.indicators.sectors, "Neste núcleo", "▦"],
                ["Plantas", totalPlants, "Plantas acompanhadas", "♣"],
                ["Espécies", summary.indicators.species, "Espécies cultivadas", "✿"],
                ["Atividades", summary.indicators.activitiesInPeriod, "No período", "↗"],
              ]).map(([label, value, hint, symbol]) => <article className="metric-card" key={String(label)}><div className="metric-top"><span>{label}</span><span className="metric-icon">{symbol}</span></div><strong>{value}</strong><small>{hint}</small></article>)}
            </section>
            <section className="dashboard-grid">
              <article className="panel"><div className="panel-heading"><div><h3>{summary.scope === "global" ? "Plantas por núcleo" : "Plantas por espécie"}</h3><p>Distribuição do plantio</p></div><span className="panel-kicker">PLANTIOS</span></div>
                {summary.scope === "global" ? <div className="bar-list">{(plants?.byNucleus ?? []).map((item) => <div className="bar-item" key={item.nucleusId}><div><span>{item.nucleusName}</span><b>{item.plantCount}</b></div><div className="bar-track"><i style={{ width: `${Math.max(2, item.plantCount / Math.max(1, ...(plants?.byNucleus ?? []).map((x) => x.plantCount)) * 100)}%` }} /></div></div>)}</div> : <div className="bar-list">{(plants?.bySpecies ?? []).map((item) => <div className="bar-item" key={item.speciesId ?? item.commonName}><div><span>{item.commonName ?? "Espécie não identificada"}</span><b>{item.total}</b></div><div className="bar-track"><i style={{ width: `${item.total / maxSpecies * 100}%` }} /></div></div>)}{!plants?.bySpecies?.length && <p className="empty-state">Nenhuma planta cadastrada ainda.</p>}</div>}
              </article>
              <article className="panel"><div className="panel-heading"><div><h3>Plantas por setor</h3><p>Distribuição dentro do núcleo</p></div><span className="panel-kicker">SETORES</span></div><div className="bar-list">{(plants?.bySector ?? []).map((item) => <div className="bar-item" key={item.sectorId}><div><span>{item.sectorName}</span><b>{item.total}</b></div><div className="bar-track"><i style={{ width: `${item.total / maxSector * 100}%` }} /></div></div>)}{!plants?.bySector?.length && <p className="empty-state">Sem dados de setores.</p>}</div></article>
            </section>
            <section className="dashboard-grid lower-grid">
              <article className="panel"><div className="panel-heading"><div><h3>Atividades recentes</h3><p>Últimos registros de cuidado</p></div><span className="panel-kicker">HISTÓRICO</span></div><div className="activity-list">{(activities?.recent ?? []).map((item) => <div className="activity-item" key={item.id}><span className="activity-dot" /><div className="activity-content"><div><b>{item.title || activityLabels[item.activityType] || item.activityType}</b><time>{dateLabel(item.performedAt)}</time></div><p>{item.plantName ?? item.sectorName} · {activityLabels[item.activityType] ?? item.activityType}</p><small>Registrado por {item.recordedBy ?? "Equipe"}</small></div></div>)}{!activities?.recent?.length && <p className="empty-state">Nenhuma atividade neste período.</p>}</div></article>
              <article className="panel"><div className="panel-heading"><div><h3>Irrigação</h3><p>Configuração dos setores</p></div><span className="panel-kicker">CUIDADO</span></div><div className="irrigation-list">{(irrigation?.sectorsBySystem ?? []).map((item) => <div className="irrigation-item" key={item.systemType}><span className="irrigation-icon">≈</span><div><b>{irrigationLabels[item.systemType] ?? item.systemType}</b><small>Sistema configurado</small></div><strong>{item.total}</strong></div>)}{!irrigation?.sectorsBySystem?.length && <p className="empty-state">Nenhum sistema configurado.</p>}</div><div className="irrigation-footnote">Status individual das plantas: {(irrigation?.plantsByIrrigationStatus ?? []).map((item) => `${item.total} ${item.status === "unknown" ? "sem informação" : item.status}`).join(" · ") || "sem dados"}.</div></article>
            </section>
          </>}
        </div>
      </section>
    </main>
  );
}
