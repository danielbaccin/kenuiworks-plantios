"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type User = { id: string; name: string; email: string; systemRole: "admin" | "user" };
type Nucleus = { id: string; name: string; city: string; state: string };
type Sector = { id: string; name: string };
type Species = { id: string; common_name: string };
type Plant = {
  id: string; sectorId: string; sectorName: string; nucleusId: string; nucleusName: string;
  speciesId: string | null; speciesName: string | null; code: string | null; name: string | null;
  description: string | null; plantedAt: string | null; irrigationStatus: "yes" | "no" | "unknown";
  status: "active" | "needs_attention" | "deceased" | "removed"; observations: string | null;
  createdAt: string; updatedAt: string; coverImageUrl?: string | null;
};
type ListResponse = { data: Plant[]; pagination: { page: number; limit: number; total: number; totalPages: number } };
type Summary = { scope: "global" | "nucleus"; nucleusId: string | null };

async function api<T>(path: string): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { cache: "no-store" });
  if (response.status === 401) throw new Error("SESSION_EXPIRED");
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível carregar os dados.");
  return payload.data as T;
}

const statusLabels: Record<Plant["status"], string> = {
  active: "Ativa", needs_attention: "Atenção", deceased: "Falecida", removed: "Removida",
};
const irrigationLabels = { yes: "Sim", no: "Não", unknown: "Não informado" };
const dateLabel = (value: string | null) => value
  ? new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value.length === 10 ? `${value}T00:00:00Z` : value))
  : "—";

export default function PlantsList() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isMonitor, setIsMonitor] = useState(false);
  const [nuclei, setNuclei] = useState<Nucleus[]>([]);
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [species, setSpecies] = useState<Species[]>([]);
  const [selectedNucleus, setSelectedNucleus] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [sectorId, setSectorId] = useState("");
  const [speciesId, setSpeciesId] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const saved = localStorage.getItem("plantios_user");
        if (!saved) throw new Error("SESSION_EXPIRED");
        const currentUser = JSON.parse(saved) as User;
        const admin = currentUser.systemRole === "admin";
        if (active) { setUser(currentUser); setIsAdmin(admin); }
        if (!admin) {
          const membership = await api<{ role: "monitor" | "collaborator" }>("team/me");
          if (active) setIsMonitor(membership.role === "monitor");
        }

        const [speciesResponse, summaryResponse] = await Promise.all([
          api<Species[]>("plant-species"),
          api<Summary>("dashboard/summary"),
        ]);
        if (!active) return;
        setSpecies(speciesResponse);
        if (admin) {
          const allNuclei = await api<Nucleus[]>("nuclei");
          if (active) setNuclei(allNuclei);
        } else if (summaryResponse.nucleusId) {
          const sectorResponse = await api<Sector[]>(`nuclei/${summaryResponse.nucleusId}/sectors`);
          if (active) setSectors(sectorResponse);
        }
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "Erro ao preparar a listagem.";
        if (message === "SESSION_EXPIRED") router.replace("/login");
        else if (active) setError(message);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    let active = true;
    async function loadSectors() {
      if (!isAdmin || !selectedNucleus) { if (isAdmin) setSectors([]); return; }
      try {
        const items = await api<Sector[]>(`nuclei/${selectedNucleus}/sectors`);
        if (active) setSectors(items);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Não foi possível carregar os setores.");
      }
    }
    void loadSectors();
    return () => { active = false; };
  }, [isAdmin, selectedNucleus]);

  const loadPlants = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: "20" });
      if (isAdmin && selectedNucleus) params.set("nucleusId", selectedNucleus);
      if (sectorId) params.set("sectorId", sectorId);
      if (speciesId) params.set("speciesId", speciesId);
      if (status) params.set("status", status);
      if (search) params.set("search", search);
      const response = await fetch(`/api/backend/plants?${params.toString()}`, { cache: "no-store" });
      if (response.status === 401) throw new Error("SESSION_EXPIRED");
      const payload = await response.json() as ListResponse & { message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Não foi possível carregar as plantas.");
      setResult(payload);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Erro ao carregar as plantas.";
      if (message === "SESSION_EXPIRED") router.replace("/login");
      else setError(message);
    } finally { setLoading(false); }
  }, [isAdmin, selectedNucleus, sectorId, speciesId, status, search, page, router]);

  useEffect(() => { if (user) void loadPlants(); }, [user, loadPlants]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPage(1); setSearch(searchInput.trim());
  }

  function resetFilters() {
    setSearchInput(""); setSearch(""); setSectorId(""); setSpeciesId(""); setStatus(""); setPage(1);
    if (isAdmin) setSelectedNucleus("");
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    localStorage.removeItem("plantios_user");
    router.replace("/login");
  }

  const total = result?.pagination.total ?? 0;
  const activeCount = useMemo(() => result?.data.filter((plant) => plant.status === "active").length ?? 0, [result]);
  const attentionCount = useMemo(() => result?.data.filter((plant) => plant.status === "needs_attention").length ?? 0, [result]);

  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><input className="sidebar-collapse-toggle" type="checkbox" id="sidebar-collapse" /><label className="sidebar-collapse-label" htmlFor="sidebar-collapse" title="Recolher ou expandir menu"><span className="collapse-wide">‹</span><span className="collapse-narrow">›</span></label>
        <div className="side-section-label">MENU PRINCIPAL</div>
        <a className="side-link" href="/dashboard"><span>▦</span> Visão geral</a>
        <a className="side-link active" href="/plants"><span>♧</span> Plantios</a><a className="side-link" href="/sectors"><span>▦</span> Setores</a>
        {(isAdmin || isMonitor) && <a className="side-link" href="/team"><span>♙</span> Equipe</a>}
        <a className="side-link" href="/reports"><span>▥</span> Relatórios</a>
        <a className="side-link" href="/activities"><span>☷</span> Atividades</a>
        <div className="sidebar-bottom"><div className="avatar">{user?.name?.slice(0, 1).toUpperCase() ?? "U"}</div><div className="user-mini"><b>{user?.name ?? "Usuário"}</b><span>{isAdmin ? "Administrador geral" : "Equipe do núcleo"}</span></div><button className="icon-button logout-button" onClick={logout} title="Sair" aria-label="Sair">↪</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Plantios</h1></div><div className="topbar-user"><span className="online-dot" />{user?.name}</div></header>
        <div className="content-area plants-content">
          <div className="plants-heading"><div><h2>Plantas cadastradas</h2><p>Acompanhe as plantas dos núcleos e setores sob sua responsabilidade.</p></div><div className="plants-heading-actions"><span className="plants-count">{total} {total === 1 ? "planta" : "plantas"}</span><button className="plant-create-button" type="button" onClick={() => router.push("/plants/new")}>+ Cadastrar planta</button></div></div>
          <section className="plants-stats">
            <article><span>Total encontrado</span><strong>{total}</strong></article>
            <article><span>Ativas nesta página</span><strong>{activeCount}</strong></article>
            <article><span>Atenção nesta página</span><strong>{attentionCount}</strong></article>
          </section>
          <section className="plants-toolbar">
            {isAdmin && <label>Núcleo<select value={selectedNucleus} onChange={(event) => { setSelectedNucleus(event.target.value); setSectorId(""); setPage(1); }}><option value="">Todos os núcleos</option>{nuclei.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.city}/{item.state}</option>)}</select></label>}
            <form className="plants-search" onSubmit={submitSearch}><label htmlFor="plant-search">Buscar plantas</label><div><input id="plant-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Nome, código ou espécie..." /><button type="submit">Buscar</button></div></form>
            <label>Setor<select disabled={isAdmin && !selectedNucleus} value={sectorId} onChange={(event) => { setSectorId(event.target.value); setPage(1); }}><option value="">Todos os setores</option>{sectors.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Espécie<select value={speciesId} onChange={(event) => { setSpeciesId(event.target.value); setPage(1); }}><option value="">Todas as espécies</option>{species.map((item) => <option key={item.id} value={item.id}>{item.common_name}</option>)}</select></label>
            <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Todos os status</option><option value="active">Ativa</option><option value="needs_attention">Precisa de atenção</option><option value="deceased">Falecida</option><option value="removed">Removida</option></select></label>
            <button className="clear-filters" type="button" onClick={resetFilters}>Limpar filtros</button>
          </section>
          {error && <div className="notice-error" role="alert">{error}<button onClick={() => void loadPlants()}>Tentar novamente</button></div>}
          <section className="plants-panel">
            <div className="plants-panel-heading"><div><h3>Lista de plantas</h3><p>Resultados atualizados conforme os filtros selecionados.</p></div><span>{loading ? "Atualizando..." : `${total} registros`}</span></div>
            {loading ? <div className="dashboard-loading"><span className="spinner" />Carregando plantas...</div> : !result?.data.length ? <div className="plants-empty"><span>♧</span><h3>Nenhuma planta encontrada</h3><p>Tente ajustar os filtros ou a busca para encontrar um plantio.</p><button onClick={resetFilters}>Limpar filtros</button></div> : <>
              <div className="plants-table-wrap"><table className="plants-table"><thead><tr><th>Planta</th><th>Espécie</th><th>Setor</th>{isAdmin && !selectedNucleus && <th>Núcleo</th>}<th>Status</th><th>Irrigação</th><th>Plantada em</th><th /></tr></thead><tbody>{result.data.map((plant) => <tr key={plant.id}><td><div className="plant-row-identity">{plant.coverImageUrl ? <img className="plant-list-thumb" src={plant.coverImageUrl} alt="" loading="lazy" /> : <span className="plant-list-thumb plant-list-thumb-empty">♧</span>}<div><div className="plant-name">{plant.name || plant.code || "Planta sem identificação"}</div><small>{plant.code ? `Código: ${plant.code}` : `ID: ${plant.id.slice(0, 8)}`}</small></div></div></td><td>{plant.speciesName ?? "—"}</td><td>{plant.sectorName}</td>{isAdmin && !selectedNucleus && <td>{plant.nucleusName}</td>}<td><span className={`status-pill status-${plant.status}`}>{statusLabels[plant.status]}</span></td><td>{irrigationLabels[plant.irrigationStatus]}</td><td>{dateLabel(plant.plantedAt)}</td><td><button className="plant-detail-button" type="button" onClick={() => router.push(`/plants/${plant.id}`)} aria-label={`Ver detalhes de ${plant.name ?? "planta"}`}>Ver detalhes <span>→</span></button></td></tr>)}</tbody></table></div>
              <div className="plants-mobile-list">{result.data.map((plant) => <article className="plant-mobile-card" key={plant.id}><div className="plant-mobile-top"><div className="plant-mobile-identity">{plant.coverImageUrl ? <img className="plant-list-thumb" src={plant.coverImageUrl} alt="" loading="lazy" /> : <span className="plant-list-thumb plant-list-thumb-empty">♧</span>}<div><b>{plant.name || plant.code || "Planta sem identificação"}</b><small>{plant.speciesName ?? "Espécie não informada"}</small></div></div><span className={`status-pill status-${plant.status}`}>{statusLabels[plant.status]}</span></div><div className="plant-mobile-meta"><span>Setor <b>{plant.sectorName}</b></span>{isAdmin && <span>Núcleo <b>{plant.nucleusName}</b></span>}<span>Irrigação <b>{irrigationLabels[plant.irrigationStatus]}</b></span><span>Plantada em <b>{dateLabel(plant.plantedAt)}</b></span></div><button className="plant-detail-button" type="button" onClick={() => router.push(`/plants/${plant.id}`)}>Ver detalhes <span>→</span></button></article>)}</div>
            </>}
            {result && result.pagination.totalPages > 1 && <div className="plants-pagination"><span>Página {result.pagination.page} de {result.pagination.totalPages}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Anterior</button><button disabled={page >= result.pagination.totalPages || loading} onClick={() => setPage((value) => value + 1)}>Próxima</button></div></div>}
          </section>
        </div>
      </section>
    </main>
  );
}
