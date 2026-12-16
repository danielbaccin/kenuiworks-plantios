"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function AcceptInvitationPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(value);
    if (!value) setError("Link de convite inválido.");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    if (password !== confirmation) { setError("As senhas não coincidem."); return; }
    setLoading(true);
    try {
      const response = await fetch("/api/backend/auth/accept-invitation", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, name, password }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? "Não foi possível aceitar o convite.");
      router.replace("/login");
    } catch (e) { setError(e instanceof Error ? e.message : "Erro ao aceitar convite."); }
    finally { setLoading(false); }
  }

  return <main className="login-shell"><section className="login-story"><div className="login-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><div className="story-copy"><span className="eyebrow">BEM-VINDO À EQUIPE</span><h1>Vamos começar a cultivar.</h1><p>Finalize seu cadastro para acessar a plataforma.</p></div></section><section className="login-panel"><form className="login-card" onSubmit={submit}><div className="mobile-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div><span className="eyebrow">CONVITE DE ACESSO</span><h2>Crie sua conta</h2><p className="muted">Defina seu nome e uma senha com pelo menos 12 caracteres.</p><label htmlFor="name">Nome completo</label><input id="name" value={name} onChange={e => setName(e.target.value)} minLength={2} maxLength={160} required /><label htmlFor="password">Senha</label><input id="password" type="password" value={password} onChange={e => setPassword(e.target.value)} minLength={12} maxLength={128} required /><label htmlFor="confirmation">Confirme a senha</label><input id="confirmation" type="password" value={confirmation} onChange={e => setConfirmation(e.target.value)} minLength={12} maxLength={128} required />{error && <div className="form-error" role="alert">{error}</div>}<button className="primary-button" type="submit" disabled={loading || !token}>{loading ? "Concluindo..." : "Ativar acesso"} <span>→</span></button></form></section></main>;
}
