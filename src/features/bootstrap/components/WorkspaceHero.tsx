import { StatusBadge } from "../../../components/StatusBadge";
import type {
  AppManifest,
  Pillar,
  WorkspaceDataSource,
} from "../../../types/bootstrap";
import type { ChecklistSummary } from "../../../utils/checklist";

interface WorkspaceHeroProps {
  app: AppManifest;
  checklistSummary: ChecklistSummary;
  commandCount: number;
  hydrated: boolean;
  pillars: Pillar[];
  source: WorkspaceDataSource;
}

function getRuntimeLabel(source: WorkspaceDataSource, hydrated: boolean) {
  if (source === "tauri") {
    return "Runtime Tauri conectado";
  }

  if (!hydrated) {
    return "Sincronizando shell nativo";
  }

  return "Preview com fallback local";
}

export function WorkspaceHero({
  app,
  checklistSummary,
  commandCount,
  hydrated,
  pillars,
  source,
}: WorkspaceHeroProps) {
  return (
    <>
      <section className="hero-card hero-card--primary">
        <span className="hero-kicker">Produto em construcao</span>
        <h1 className="hero-title">{app.name}</h1>
        <p className="hero-slogan">{app.slogan}</p>
        <p className="hero-summary">{app.summary}</p>

        <div className="hero-pillars">
          {pillars.map((pillar) => (
            <article className="pillar-card" key={pillar.label}>
              <h3>{pillar.label}</h3>
              <p>{pillar.detail}</p>
            </article>
          ))}
        </div>

        <div className="hero-footer">
          <StatusBadge tone="light">{app.status}</StatusBadge>
          <StatusBadge tone="light">{getRuntimeLabel(source, hydrated)}</StatusBadge>
          <StatusBadge tone="light">Versao {app.version}</StatusBadge>
        </div>
      </section>

      <aside className="hero-side">
        <section className="hero-card hero-card--secondary">
          <span className="panel-eyebrow">Foco atual</span>
          <h2 className="hero-side-title">{app.currentPhase}</h2>
          <p className="hero-side-text">
            Esta base ja organiza o produto, o dominio e a conversa
            frontend-backend, mas ainda nao implementa a engine de captura real.
          </p>

          <div className="metric-grid">
            <div className="metric-card">
              <span className="metric-value">{commandCount}</span>
              <span className="metric-label">Comandos mapeados no shell nativo</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">
                {checklistSummary.ready + checklistSummary.scaffolded}
              </span>
              <span className="metric-label">Itens do MVP rastreados</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{checklistSummary.scaffolded}</span>
              <span className="metric-label">Entregas em scaffold</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{checklistSummary.planned}</span>
              <span className="metric-label">Itens ainda planejados</span>
            </div>
          </div>
        </section>
      </aside>
    </>
  );
}
