"use client";

import { useEffect, useState } from "react";
import styles from "./public-qr.module.css";

type PublicQrData = {
  type: "plant" | "sector";
  id: string;
  name: string | null;
  code?: string | null;
  description?: string | null;
  plantedAt?: string | null;
  status?: string | null;
  coverPhoto?: { url: string; caption: string | null } | null;
  species?: { commonName: string; scientificName: string | null } | null;
  sector?: { id: string; name: string } | null;
  nucleus: { name: string; city: string | null; state: string | null };
};

const statusLabels: Record<string, string> = {
  active: "Ativa",
  needs_attention: "Precisa de atenção",
  deceased: "Falecida",
  removed: "Removida",
};

function formatDate(value: string | null | undefined) {
  if (!value) return "Não informada";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit", month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(value));
}

export default function PublicQrPage({ token }: { token: string }) {
  const [data, setData] = useState<PublicQrData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/backend/public/qr/${encodeURIComponent(token)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (response.status === 404) {
          setNotFound(true);
          return;
        }
        if (!response.ok) {
          throw new Error(payload?.message || "Não foi possível consultar este QR Code.");
        }
        setData(payload?.data as PublicQrData);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : "Ocorreu um erro inesperado.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [token]);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brandMark}>K</div>
        <div className={styles.brandText}>KENUIWORKS <span>PLANTIOS</span></div>
        <span className={styles.publicTag}>CONSULTA PÚBLICA</span>
      </header>

      <section className={styles.content}>
        {loading ? (
          <div className={styles.stateCard} aria-live="polite">
            <span className={styles.spinner} />
            <h1>Consultando plantio</h1>
            <p>Estamos buscando as informações vinculadas a este QR Code.</p>
          </div>
        ) : notFound ? (
          <div className={styles.stateCard}>
            <div className={styles.stateIcon}>!</div>
            <h1>QR Code indisponível</h1>
            <p>Este código pode ter sido desativado ou não existe. Confira se o QR Code está correto ou entre em contato com a equipe responsável pelo plantio.</p>
          </div>
        ) : error ? (
          <div className={styles.stateCard}>
            <div className={styles.stateIcon}>!</div>
            <h1>Não foi possível carregar</h1>
            <p>{error}</p>
            <button className={styles.retryButton} onClick={() => window.location.reload()}>Tentar novamente</button>
          </div>
        ) : data ? (
          <article className={styles.plantCard}>
            <div className={styles.cardEyebrow}>FICHA PÚBLICA DO PLANTIO</div>
            <div className={styles.titleRow}>
              <div>
                <h1>{data.name || data.code || (data.type === "plant" ? "Planta sem identificação" : "Setor")}</h1>
                {data.type === "plant" && data.species && (
                  <p className={styles.species}>{data.species.commonName}{data.species.scientificName ? ` · ${data.species.scientificName}` : ""}</p>
                )}
              </div>
              {data.type === "plant" && data.status && (
                <span className={styles.status}>{statusLabels[data.status] || data.status}</span>
              )}
            </div>

            {data.type === "plant" && data.coverPhoto?.url && (
              <figure className={styles.coverPhoto}>
                <img src={data.coverPhoto.url} alt={data.coverPhoto.caption || data.name || "Foto da planta"} />
                {data.coverPhoto.caption && <figcaption>{data.coverPhoto.caption}</figcaption>}
              </figure>
            )}

            <div className={styles.locationCard}>
              <span className={styles.locationIcon}>⌖</span>
              <div>
                <strong>{data.nucleus.name}</strong>
                <p>{[data.nucleus.city, data.nucleus.state].filter(Boolean).join(" / ") || "Localização não informada"}</p>
                {data.type === "plant" && data.sector && <small>{data.sector.name}</small>}
              </div>
            </div>

            {data.type === "plant" ? (
              <section className={styles.infoSection}>
                <h2>Informações do plantio</h2>
                <div className={styles.infoGrid}>
                  <div><span>Espécie</span><strong>{data.species?.commonName || "Não informada"}</strong></div>
                  <div><span>Nome científico</span><strong>{data.species?.scientificName || "Não informado"}</strong></div>
                  <div><span>Data do plantio</span><strong>{formatDate(data.plantedAt)}</strong></div>
                  {data.code && <div><span>Código</span><strong>{data.code}</strong></div>}
                </div>
                {data.description && <div className={styles.description}><span>Sobre esta planta</span><p>{data.description}</p></div>}
              </section>
            ) : (
              <section className={styles.infoSection}>
                <h2>Informações do setor</h2>
                <p className={styles.sectorText}>Este QR Code identifica o setor <strong>{data.name}</strong> do núcleo {data.nucleus.name}.</p>
              </section>
            )}
            <footer className={styles.cardFooter}>Informações públicas disponibilizadas pela equipe responsável pelo núcleo.</footer>
          </article>
        ) : null}
      </section>

      <footer className={styles.footer}>KenuiWorks Plantios · Gestão e acompanhamento de plantios</footer>
    </main>
  );
}
