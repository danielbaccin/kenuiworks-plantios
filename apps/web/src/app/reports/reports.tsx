"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type User = { id: string; name: string; email: string; systemRole: "admin" | "user" };
type Nucleus = { id: string; name: string; city: string; state: string };
type ReportType = "plants" | "activities" | "irrigation";
type Analytics = { period: { from: string; to: string }; summary: { totalPlants: number; plantedInPeriod: number; careActivities: number; collectiveActivities: number; totalSectors: number }; plantStatus: { status: string; total: number }[]; evolution: { month: string; total: number }[]; bySector: { sectorId: string; sectorName: string; total: number }[]; careActivities: { activityType: string; total: number }[]; sectorActivities: { activityType: string; total: number }[]; irrigation: { status: string; total: number }[] };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init?.headers } });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível concluir a operação.");
  return payload.data as T;
}

const reportOptions: { id: ReportType; title: string; description: string; filename: string }[] = [
  { id: "plants", title: "Relatório de plantios", description: "Plantas, espécies, setores, situação e datas de plantio.", filename: "relatorio-plantios.csv" },
  { id: "activities", title: "Relatório de atividades", description: "Histórico de cuidados, datas, responsáveis e plantas relacionadas.", filename: "relatorio-atividades.csv" },
  { id: "irrigation", title: "Relatório de irrigação", description: "Configuração de irrigação dos setores e situação individual das plantas.", filename: "relatorio-irrigacao.csv" },
];

function currentMonthRange() {
  const now = new Date();
  const to = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return { from: to.slice(0, 8) + "01", to };
}

export default function Reports() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isMonitor, setIsMonitor] = useState(false);
  const [nuclei, setNuclei] = useState<Nucleus[]>([]);
  const [nucleusId, setNucleusId] = useState("");
  const [from, setFrom] = useState(currentMonthRange().from);
  const [to, setTo] = useState(currentMonthRange().to);
  const [selected, setSelected] = useState<ReportType>("plants");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");

  const isAdmin = user?.systemRole === "admin";

  useEffect(() => {
    let active = true;
    fetch("/api/backend/auth/me", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("SESSION_EXPIRED");
      const saved = localStorage.getItem("plantios_user");
      if (!saved) throw new Error("SESSION_EXPIRED");
      const parsed = JSON.parse(saved) as User;
      if (active) setUser(parsed);
        if (parsed.systemRole !== "admin") {
          const membership = await api<{ role: "monitor" | "collaborator" }>("team/me");
          if (active) setIsMonitor(membership.role === "monitor");
        }
    }).catch(() => { if (active) router.replace("/login"); });
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    fetch("/api/backend/nuclei", { cache: "no-store" }).then(async (response) => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? "Não foi possível carregar os núcleos.");
      if (active) setNuclei(payload.data ?? []);
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [isAdmin]);

  useEffect(() => {
    if (!user || from > to) return;
    let active = true;
    setAnalyticsLoading(true);
    setAnalyticsError("");
    const params = new URLSearchParams({ from, to });
    if (isAdmin && nucleusId) params.set("nucleusId", nucleusId);
    api<Analytics>(`reports/analytics?${params.toString()}`)
      .then((data) => { if (active) setAnalytics(data); })
      .catch((reason: Error) => { if (active) setAnalyticsError(reason.message); })
      .finally(() => { if (active) setAnalyticsLoading(false); });
    return () => { active = false; };
  }, [user, from, to, nucleusId, isAdmin]);

  const plantStatusLabels: Record<string, string> = { active: "Saudáveis", needs_attention: "Precisam de atenção", deceased: "Mortas" };
  const careActivityLabels: Record<string, string> = { planting: "Plantio", watering: "Rega", fertilization: "Adubação", pruning: "Poda", inspection: "Inspeção", maintenance: "Manutenção", photo: "Registro de foto", other: "Outras" };
  const sectorActivityLabels: Record<string, string> = { cleaning: "Limpeza", fertilization: "Adubação", irrigation_maintenance: "Manutenção da irrigação", planting: "Plantio", pruning: "Poda", repair: "Reparo", mutirao: "Mutirão", other: "Outras" };
  const irrigationLabels: Record<string, string> = { yes: "Recebendo irrigação", no: "Sem irrigação", unknown: "Não informado" };
  const combinedActivities = [
    ...(analytics?.careActivities ?? []).map((item) => ({ key: `care-${item.activityType}`, label: careActivityLabels[item.activityType] ?? item.activityType, total: item.total })),
    ...(analytics?.sectorActivities ?? []).map((item) => ({ key: `sector-${item.activityType}`, label: `Setor: ${sectorActivityLabels[item.activityType] ?? item.activityType}`, total: item.total })),
  ].sort((a, b) => b.total - a.total);
  const maxActivity = Math.max(1, ...combinedActivities.map((item) => item.total));
  const maxEvolution = Math.max(1, ...(analytics?.evolution ?? []).map((item) => item.total));
  const monthLabel = (value: string) => new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));

  async function exportReport() {
    if (from > to) {
      setError("A data inicial deve ser anterior ou igual à data final.");
      return;
    }
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const params = new URLSearchParams({ from, to });
      if (isAdmin && nucleusId) params.set("nucleusId", nucleusId);
      const response = await fetch(`/api/backend/reports/${selected}.csv?${params.toString()}`, { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message ?? "Não foi possível gerar o relatório.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = reportOptions.find((item) => item.id === selected)?.filename ?? "relatorio.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setSuccess("Relatório gerado e baixado com sucesso.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Erro ao gerar relatório.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><input className="sidebar-collapse-toggle" type="checkbox" id="sidebar-collapse" /><label className="sidebar-collapse-label" htmlFor="sidebar-collapse" title="Recolher ou expandir menu"><span className="collapse-wide">‹</span><span className="collapse-narrow">›</span></label>
        <div className="side-section-label">MENU PRINCIPAL</div>
        <a className="side-link" href="/dashboard"><span>▦</span> Visão geral</a>
        <a className="side-link" href="/plants"><span>♧</span> Plantios</a><a className="side-link" href="/sectors"><span>▦</span> Setores</a>
        {(isAdmin || isMonitor) && <a className="side-link" href="/team"><span>♙</span> Equipe</a>}
        <a className="side-link active" href="/reports"><span>▥</span> Relatórios</a>
        <a className="side-link" href="/activities"><span>☷</span> Atividades</a>
        <div className="sidebar-bottom"><div className="avatar">{user?.name?.slice(0, 1).toUpperCase() ?? "U"}</div><div className="user-mini"><b>{user?.name ?? "Usuário"}</b><span>{isAdmin ? "Administrador geral" : "Equipe do núcleo"}</span></div></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Relatórios</h1></div><div className="topbar-user">{user?.name}</div></header>
        <div className="content-area reports-content">
          <div className="welcome-row"><div><h2>Relatórios e indicadores</h2><p>Acompanhe os indicadores do núcleo e exporte os dados para analisar e compartilhar.</p></div></div>
          <section className="report-filter-panel">
            <div className="panel-heading"><div><h3>Filtros do relatório</h3><p>Defina o período e o escopo dos dados.</p></div><span className="panel-kicker">EXPORTAÇÃO CSV</span></div>
            <div className="report-filters">
              {isAdmin && <label>Núcleo<select value={nucleusId} onChange={(event) => setNucleusId(event.target.value)}><option value="">Todos os núcleos</option>{nuclei.map((nucleus) => <option key={nucleus.id} value={nucleus.id}>{nucleus.name} · {nucleus.city}/{nucleus.state}</option>)}</select></label>}
              <label>Data inicial<input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
              <label>Data final<input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} /></label>
            </div>
          </section>
          <section className="analytics-section">
            <div className="analytics-heading"><div><h3>Painel de indicadores</h3><p>Acompanhamento do plantio, das atividades e da irrigação no período selecionado.</p></div><span className="panel-kicker">VISÃO ANALÍTICA</span></div>
            {analyticsLoading && <div className="analytics-loading">Atualizando indicadores...</div>}
            {analyticsError && <div className="notice-error" role="alert">{analyticsError}</div>}
            {analytics && <>
              <div className="analytics-kpis">
                <article><small>Plantas ativas</small><strong>{analytics.summary.totalPlants}</strong></article>
                <article><small>Plantadas no período</small><strong>{analytics.summary.plantedInPeriod}</strong></article>
                <article><small>Cuidados em plantas</small><strong>{analytics.summary.careActivities}</strong></article>
                <article><small>Atividades coletivas</small><strong>{analytics.summary.collectiveActivities}</strong></article>
              </div>
              <div className="analytics-grid">
                <article className="analytics-card"><div className="analytics-card-heading"><div><h4>Evolução dos plantios</h4><p>Novas plantas por mês · últimos seis meses</p></div></div><div className="analytics-columns">{analytics.evolution.map((item) => <div className="analytics-column" key={item.month}><strong>{item.total}</strong><div className="analytics-column-track"><i style={{height:`${Math.max(4,item.total/maxEvolution*100)}%`}} /></div><small>{monthLabel(item.month)}</small></div>)}{!analytics.evolution.length && <p className="empty-state">Sem plantios no intervalo.</p>}</div></article>
                <article className="analytics-card"><div className="analytics-card-heading"><div><h4>Situação das plantas</h4><p>Distribuição atual por status</p></div></div><div className="analytics-bars">{analytics.plantStatus.map((item) => <div className="analytics-bar-row" key={item.status}><div><span>{plantStatusLabels[item.status] ?? item.status}</span><b>{item.total}</b></div><div className="analytics-bar-track"><i style={{width:`${item.total/Math.max(1,analytics.summary.totalPlants)*100}%`}} /></div></div>)}{!analytics.plantStatus.length && <p className="empty-state">Nenhuma planta cadastrada.</p>}</div></article>
                <article className="analytics-card"><div className="analytics-card-heading"><div><h4>Plantas por setor</h4><p>Setores com maior quantidade de plantas</p></div></div><div className="analytics-bars">{analytics.bySector.map((item) => <div className="analytics-bar-row" key={item.sectorId}><div><span>{item.sectorName}</span><b>{item.total}</b></div><div className="analytics-bar-track"><i style={{width:`${item.total/Math.max(1,...analytics.bySector.map((x)=>x.total))*100}%`}} /></div></div>)}{!analytics.bySector.length && <p className="empty-state">Nenhum setor cadastrado.</p>}</div></article>
                <article className="analytics-card"><div className="analytics-card-heading"><div><h4>Atividades realizadas</h4><p>Cuidados individuais e ações coletivas no período</p></div></div><div className="analytics-bars">{combinedActivities.map((item) => <div className="analytics-bar-row" key={item.key}><div><span>{item.label}</span><b>{item.total}</b></div><div className="analytics-bar-track"><i style={{width:`${item.total/maxActivity*100}%`}} /></div></div>)}{!combinedActivities.length && <p className="empty-state">Nenhuma atividade no período.</p>}</div></article>
                <article className="analytics-card"><div className="analytics-card-heading"><div><h4>Status da irrigação</h4><p>Situação informada nas plantas</p></div></div><div className="analytics-bars">{analytics.irrigation.map((item) => <div className="analytics-bar-row" key={item.status}><div><span>{irrigationLabels[item.status] ?? item.status}</span><b>{item.total}</b></div><div className="analytics-bar-track"><i style={{width:`${item.total/Math.max(1,...analytics.irrigation.map((x)=>x.total))*100}%`}} /></div></div>)}{!analytics.irrigation.length && <p className="empty-state">Sem dados de irrigação.</p>}</div></article>
              </div>
            </>}
          </section>
          <section className="report-options">
            {reportOptions.map((report) => <button type="button" key={report.id} className={`report-option ${selected === report.id ? "selected" : ""}`} onClick={() => { setSelected(report.id); setError(""); setSuccess(""); }}>
              <span className="report-option-icon">{report.id === "plants" ? "♣" : report.id === "activities" ? "↗" : "≈"}</span>
              <span className="report-option-copy"><b>{report.title}</b><small>{report.description}</small></span>
              <span className="report-radio">{selected === report.id ? "✓" : ""}</span>
            </button>)}
          </section>
          {error && <div className="notice-error" role="alert">{error}</div>}
          {success && <div className="report-success" role="status">{success}</div>}
          <div className="report-export-footer"><div><b>Arquivo CSV</b><small>Compatível com Excel e LibreOffice. Separador de colunas: ponto e vírgula.</small></div><button className="primary-button report-export-button" onClick={() => void exportReport()} disabled={loading || !user}>{loading ? "Gerando..." : "Baixar relatório ↓"}</button></div>
        </div>
      </section>
    </main>
  );
}
