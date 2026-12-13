import { Panel } from "../../../components/Panel";
import type { HistoryItem } from "../../../types/bootstrap";

interface HistoryPanelProps {
  historyPreview: HistoryItem[];
}

const modeLabels: Record<HistoryItem["mode"], string> = {
  "full-screen": "Tela inteira",
  monitor: "Monitor",
  region: "Regiao",
  window: "Janela",
};

export function HistoryPanel({ historyPreview }: HistoryPanelProps) {
  return (
    <Panel
      className="panel--span-6"
      description="Aqui o historico aparece como preview de UX. Quando o backend entrar, essa lista passa a vir de persistencia real."
      eyebrow="Historico"
      title="Ultimas capturas"
    >
      <div className="history-list">
        {historyPreview.map((item) => (
          <article className="history-card" key={`${item.title}-${item.capturedAt}`}>
            <div className="history-card-header">
              <div>
                <h3>{item.title}</h3>
                <p className="history-meta">{item.capturedAt}</p>
              </div>
              <span className="history-chip">{modeLabels[item.mode]}</span>
            </div>
            <p>{item.action}</p>
          </article>
        ))}
      </div>
    </Panel>
  );
}
