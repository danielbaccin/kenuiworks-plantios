"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type LoginResponse = { user?: { id: string; name: string; email: string; systemRole: "admin" | "user" }; message?: string };

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/backend/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const payload = await response.json() as LoginResponse;
      if (!response.ok || !payload.user) {
        setError(payload.message ?? "Não foi possível entrar. Confira seu e-mail e senha.");
        return;
      }
      localStorage.setItem("plantios_user", JSON.stringify(payload.user));
      router.replace("/dashboard");
    } catch {
      setError("Não foi possível conectar ao servidor. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-story">
        <div className="login-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div>
        <div className="story-copy">
          <span className="eyebrow">CUIDAR • CULTIVAR • ACOMPANHAR</span>
          <h1>Cada plantio conta uma história.</h1>
          <p>Acompanhe núcleos, setores, espécies e atividades de cuidado em um só lugar.</p>
        </div>
        <div className="story-footer">Gestão de plantios com propósito.</div>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={handleSubmit}>
          <div className="mobile-brand"><span className="brand-mark">K</span><span>KENUIWORKS <b>PLANTIOS</b></span></div>
          <span className="eyebrow">BEM-VINDO DE VOLTA</span>
          <h2>Acesse sua conta</h2>
          <p className="muted">Entre com suas credenciais para continuar.</p>
          <label htmlFor="email">E-mail</label>
          <input id="email" type="email" autoComplete="username" placeholder="voce@exemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label htmlFor="password">Senha</label>
          <input id="password" type="password" autoComplete="current-password" placeholder="Sua senha" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="primary-button" type="submit" disabled={loading}>{loading ? "Entrando..." : "Entrar"} <span aria-hidden="true">→</span></button>
          <p className="login-note">Acesso restrito a usuários cadastrados.</p>
        </form>
      </section>
    </main>
  );
}
