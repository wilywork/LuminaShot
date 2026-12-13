import { Panel } from "../../../components/Panel";
import { StatusBadge } from "../../../components/StatusBadge";
import type { BuildStatus, EditorTool } from "../../../types/bootstrap";
import { toneFromStatus } from "../../../utils/badges";

interface EditorToolkitPanelProps {
  editorTools: EditorTool[];
  exportActions: string[];
}

function statusLabel(status: BuildStatus) {
  return status === "scaffolded" ? "Scaffolded" : "Planejado";
}

export function EditorToolkitPanel({
  editorTools,
  exportActions,
}: EditorToolkitPanelProps) {
  return (
    <Panel
      className="panel--span-6"
      description="A primeira iteracao do editor precisa ser enxuta: anotacoes essenciais, baixa latencia e saida confiavel."
      eyebrow="Editor"
      title="Ferramentas e saidas"
    >
      <div className="settings-layout">
        <div className="tool-grid">
          {editorTools.map((tool) => (
            <article className="tool-card" key={tool.name}>
              <div className="tool-card-header">
                <h3>{tool.name}</h3>
                <StatusBadge tone={toneFromStatus(tool.status)}>
                  {statusLabel(tool.status)}
                </StatusBadge>
              </div>
              <p className="tool-description">{tool.purpose}</p>
            </article>
          ))}
        </div>

        <div>
          <h3>Pos-captura</h3>
          <ul className="export-list">
            {exportActions.map((action) => (
              <li className="export-item" key={action}>
                <span>{action}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}
