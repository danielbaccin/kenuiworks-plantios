"use client";

import { useEffect, useState } from "react";
import styles from "./public-sector.module.css";

type Plant = { id: string; name: string; code: string | null; speciesName: string | null; status: string; imageUrl: string | null };
type Activity = { id: string; title: string; description: string | null; activityType: string; performedAt: string; recordedBy: string; imageUrl: string | null };
type PublicData = {
  sector: { id: string; name: string; description: string | null; responsibleName: string | null; coverUrl: string | null };
  nucleus: { id: string; name: string; city: string; state: string };
  indicators: { totalPlants: number; totalActivities: number; collectiveActivities: number; plantCareActivities: number };
  plants: Plant[];
  activities: Activity[];
};

const statusLabels: Record<string, string> = { active: "Ativa", needs_attention: "Precisa de atenção", deceased: "Falecida" };
const activityLabels: Record<string, string> = { cleaning: "Limpeza", fertilization: "Adubação", irrigation_maintenance: "Manutenção da irrigação", planting: "Plantio", pruning: "Poda", repair: "Reparo", mutirao: "Mutirão", other: "Outra atividade" };
const dateLabel = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value));

export default function PublicSectorPage({ sectorId }: { sectorId: string }) {
  const [data, setData] = useState<PublicData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/backend/public/sectors/${encodeURIComponent(sectorId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.message || "Setor não encontrado ou indisponível.");
        setData(payload.data as PublicData);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : "Não foi possível carregar o setor.");
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [sectorId]);

  return <main className={styles.page}>
    <header className={styles.header}><div className={styles.brandMark}>K</div><div className={styles.brandText}>KENUIWORKS <span>PLANTIOS</span></div><span className={styles.publicTag}>PÁGINA PÚBLICA</span></header>
    <section className={styles.content}>
      {loading ? <div className={styles.stateCard}><span className={styles.spinner}/><h1>Carregando setor</h1><p>Estamos buscando as informações do plantio.</p></div>
      : error ? <div className={styles.stateCard}><div className={styles.stateIcon}>!</div><h1>Setor indisponível</h1><p>{error}</p></div>
      : data ? <article className={styles.card}>
        {data.sector.coverUrl ? <img className={styles.cover} src={data.sector.coverUrl} alt={`Foto de capa do setor ${data.sector.name}`}/> : <div className={styles.coverPlaceholder}>KENUIWORKS PLANTIOS</div>}
        <div className={styles.body}>
          <div className={styles.eyebrow}>SETOR DO NÚCLEO</div>
          <h1>{data.sector.name}</h1>
          <div className={styles.location}><strong>{data.nucleus.name}</strong><span>{[data.nucleus.city, data.nucleus.state].filter(Boolean).join(" / ")}</span></div>
          {data.sector.description && <p className={styles.description}>{data.sector.description}</p>}
          <p className={styles.responsible}><b>Responsável:</b> {data.sector.responsibleName || "Não informado"}</p>
          <section className={styles.metrics}>
            <div><strong>{data.indicators.totalPlants}</strong><span>Plantas</span></div>
            <div><strong>{data.indicators.totalActivities}</strong><span>Atividades</span></div>
            <div><strong>{data.indicators.collectiveActivities}</strong><span>Coletivas</span></div>
          </section>
          <section className={styles.section}>
            <div className={styles.sectionHeading}><h2>Plantas do setor</h2><span>{data.plants.length} exibidas</span></div>
            {data.plants.length ? <div className={styles.plants}>{data.plants.map((plant) => <article className={styles.plant} key={plant.id}>
              {plant.imageUrl ? <img src={plant.imageUrl} alt={plant.name} /> : <div className={styles.plantPlaceholder}>♧</div>}
              <div><strong>{plant.name}</strong><span>{plant.speciesName || "Espécie não informada"}</span>{plant.code && <small>{plant.code}</small>}</div>
              <span className={styles.status}>{statusLabels[plant.status] || plant.status}</span>
            </article>)}</div> : <p className={styles.empty}>Nenhuma planta cadastrada neste setor.</p>}
            <p className={styles.note}>Listagem resumida para divulgação. Os detalhes individuais das plantas não são exibidos nesta página.</p>
          </section>
          <section className={styles.section}>
            <div className={styles.sectionHeading}><h2>Atividades coletivas</h2><span>{data.activities.length} recentes</span></div>
            {data.activities.length ? <div className={styles.activities}>{data.activities.map((activity) => <article key={activity.id} className={styles.activity}>
              {activity.imageUrl && <img src={activity.imageUrl} alt={activity.title}/>}
              <div><div className={styles.activityMeta}>{activityLabels[activity.activityType] || activity.activityType} · {dateLabel(activity.performedAt)}</div><strong>{activity.title}</strong>{activity.description && <p>{activity.description}</p>}<small>Registrada por {activity.recordedBy}</small></div>
            </article>)}</div> : <p className={styles.empty}>Nenhuma atividade coletiva registrada.</p>}
          </section>
          <footer className={styles.cardFooter}>Informações públicas disponibilizadas pela equipe responsável pelo núcleo.</footer>
        </div>
      </article> : null}
    </section>
    <footer className={styles.footer}>KenuiWorks Plantios · Gestão e acompanhamento de plantios</footer>
  </main>;
}
