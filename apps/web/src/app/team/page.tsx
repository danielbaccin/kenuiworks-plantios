"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type User = { id: string; systemRole: "admin" | "user" };
type Nucleus = { id: string; name: string; city: string; state: string; status?: "setup" | "active" | "inactive" };
type Member = { membership_id: string; user_id: string; name: string; email: string; role: "monitor" | "collaborator"; is_active: boolean; joined_at: string };
type Invitation = { id: string; email: string; role: "monitor" | "collaborator"; expires_at: string };
type TeamData = { members: Member[]; invitations: Invitation[] };
type InviteResult = { id: string; email: string; role: string; expiresAt: string; inviteUrl: string };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init?.headers } });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Não foi possível concluir a operação.");
  return payload.data as T;
}

export default function TeamPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [nuclei, setNuclei] = useState<Nucleus[]>([]);
  const [nucleusId, setNucleusId] = useState("");
  const [team, setTeam] = useState<TeamData>({ members: [], invitations: [] });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"monitor" | "collaborator">("collaborator");
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isAdmin = user?.systemRole === "admin";

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const auth = await fetch("/api/backend/auth/me", { cache: "no-store" });
        if (!auth.ok) throw new Error("Sessão expirada.");
        const saved = localStorage.getItem("plantios_user");
        if (!saved) throw new Error("Sessão expirada.");
        const parsed = JSON.parse(saved) as User;
        if (active) setUser(parsed);

        if (parsed.systemRole === "admin") {
          const allNuclei = await api<Nucleus[]>("nuclei?includeSetup=true");
          if (!active) return;
          setNuclei(allNuclei.filter(n => n.status !== "inactive"));
          const requestedNucleusId = new URLSearchParams(window.location.search).get("nucleusId");
          const requestedNucleus = allNuclei.find(n => n.id === requestedNucleusId);
          if (requestedNucleus) setNucleusId(requestedNucleus.id);
          else if (allNuclei[0]) setNucleusId(allNuclei[0].id);
        } else {
          const membership = await api<{ nucleusId: string; role: "monitor" | "collaborator" }>("team/me");
          if (membership.role !== "monitor") {
            router.replace("/dashboard");
            return;
          }
          if (active) setNucleusId(membership.nucleusId);
        }
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : "Não foi possível carregar a equipe.");
          if ((e instanceof Error ? e.message : "") === "Sessão expirada.") router.replace("/login");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [router]);

  const loadTeam = useCallback(async () => {
    if (!nucleusId) return;
    try { setTeam(await api<TeamData>(`nuclei/${nucleusId}/team`)); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Erro ao carregar equipe."); }
  }, [nucleusId]);

  useEffect(() => { void loadTeam(); }, [loadTeam]);

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(""); setInvite(null);
    try {
      const result = await api<InviteResult>(`nuclei/${nucleusId}/team/invitations`, {
        method: "POST", body: JSON.stringify({ email, role }),
      });
      setInvite(result); setEmail(""); setRole("collaborator");
      await loadTeam();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível gerar o convite."); }
    finally { setSaving(false); }
  }

  async function deactivate(member: Member) {
    if (!window.confirm(`Inativar o acesso de ${member.name}?`)) return;
    try {
      await api(`team/members/${member.membership_id}/deactivate`, { method: "PATCH" });
      await loadTeam();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível inativar o colaborador."); }
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    localStorage.removeItem("plantios_user");
    router.replace("/login");
  }

  const selected = nuclei.find(n => n.id === nucleusId);
  const canInviteMonitor = isAdmin && !team.members.some(m => m.role === "monitor" && m.is_active) && !team.invitations.some(i => i.role === "monitor");

  if (loading) return <main className="team-shell"><p>Carregando equipe...</p></main>;

  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><input className="sidebar-collapse-toggle" type="checkbox" id="sidebar-collapse" /><label className="sidebar-collapse-label" htmlFor="sidebar-collapse" title="Recolher ou expandir menu"><span className="collapse-wide">‹</span><span className="collapse-narrow">›</span></label>
        <div className="side-section-label">MENU PRINCIPAL</div>
        <a className="side-link" href="/dashboard"><span>▦</span> Visão geral</a>
        <a className="side-link" href="/plants"><span>♧</span> Plantios</a><a className="side-link" href="/sectors"><span>▦</span> Setores</a>{isAdmin && <a className="side-link" href="/nuclei"><span>⌂</span> Núcleos</a>}
        <a className="side-link active" href="/team"><span>♙</span> Equipe</a>
        <a className="side-link" href="/reports"><span>▥</span> Relatórios</a>
        <a className="side-link" href="/activities"><span>☷</span> Atividades</a>
        <div className="sidebar-bottom"><div className="avatar">K</div><div className="user-mini"><b>Equipe</b><span>{isAdmin ? "Administrador geral" : "Monitor do núcleo"}</span></div><button className="icon-button logout-button" onClick={logout} title="Sair" aria-label="Sair">↪</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><div><span className="eyebrow">KENUIWORKS PLANTIOS</span><h1>Equipe</h1></div><div className="topbar-user">Gestão de acessos</div></header>
        <div className="content-area team-content">
          <div className="welcome-row"><div><h2>Equipe do núcleo</h2><p>Gerencie os acessos de monitores e colaboradores.</p></div>{isAdmin && <label className="nucleus-picker">Núcleo<select value={nucleusId} onChange={e => setNucleusId(e.target.value)}><option value="">Selecione</option>{nuclei.map(n => <option key={n.id} value={n.id}>{n.name} · {n.city}/{n.state}{n.status === "setup" ? " · Em configuração" : ""}</option>)}</select></label>}</div>
          {selected && <div className="team-context"><b>{selected.name}</b><span>{selected.city}/{selected.state}</span></div>}
          {error && <div className="notice-error" role="alert">{error}<button onClick={() => void loadTeam()}>Tentar novamente</button></div>}
          <form className="team-invite-form" onSubmit={createInvitation}>
            <div><h3>Gerar convite</h3><p>O link poderá ser compartilhado diretamente. Expira em 72 horas e só pode ser utilizado uma vez.</p></div>
            <label>E-mail<input type="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="pessoa@exemplo.com" /></label>
            <label>Perfil<select value={role} onChange={e => setRole(e.target.value as "monitor" | "collaborator")}><option value="collaborator">Colaborador</option>{canInviteMonitor && <option value="monitor">Monitor</option>}</select></label>
            <button className="plant-create-button" type="submit" disabled={saving || !nucleusId}>{saving ? "Gerando..." : "Gerar link"}</button>
          </form>
          {invite && <section className="team-invite-result"><b>Convite criado para {invite.email}</b><p>Compartilhe este link com a pessoa. Validade: {new Date(invite.expiresAt).toLocaleString("pt-BR")}.</p><div><input readOnly value={invite.inviteUrl} /><button type="button" onClick={() => void navigator.clipboard.writeText(invite.inviteUrl)}>Copiar link</button></div></section>}
          <section className="plants-panel team-members-panel"><div className="plants-panel-heading"><div><h3>Membros</h3><p>Monitores e colaboradores vinculados ao núcleo.</p></div><span>{team.members.length} vínculos</span></div>
            <div className="team-member-list">{team.members.map(member => <article key={member.membership_id}><div><b>{member.name}</b><small>{member.email}</small></div><span className={member.role === "monitor" ? "team-role monitor" : "team-role"}>{member.role === "monitor" ? "Monitor" : "Colaborador"}</span><span className={member.is_active ? "team-status active" : "team-status inactive"}>{member.is_active ? "Ativo" : "Inativo"}</span>{(member.role === "collaborator" || isAdmin) && member.is_active && <button type="button" onClick={() => void deactivate(member)}>Inativar</button>}</article>)}</div>
          </section>
          {!!team.invitations.length && <section className="plants-panel team-members-panel"><div className="plants-panel-heading"><div><h3>Convites pendentes</h3><p>Convites ainda válidos, aguardando cadastro.</p></div></div><div className="team-member-list">{team.invitations.map(i => <article key={i.id}><div><b>{i.email}</b><small>{new Date(i.expires_at).toLocaleString("pt-BR")}</small></div><span className="team-role">{i.role === "monitor" ? "Monitor" : "Colaborador"}</span><span className="team-status pending">Pendente</span></article>)}</div></section>}
        </div>
      </section>
    </main>
  );
}
