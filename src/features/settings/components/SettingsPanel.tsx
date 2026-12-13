import { Panel } from "../../../components/Panel";
import { StatusBadge } from "../../../components/StatusBadge";
import type {
  BuildStatus,
  SettingsArea,
  ShortcutPreset,
} from "../../../types/bootstrap";
import { toneFromStatus } from "../../../utils/badges";

interface SettingsPanelProps {
  settingsAreas: SettingsArea[];
  shortcutPresets: ShortcutPreset[];
}

function statusLabel(status: BuildStatus) {
  return status === "scaffolded" ? "Scaffolded" : "Planejado";
}

export function SettingsPanel({
  settingsAreas,
  shortcutPresets,
}: SettingsPanelProps) {
  return (
    <Panel
      className="panel--span-6"
      description="Configuracoes persistidas, atalhos e automacoes precisam nascer como parte do produto, nao como detalhe de fim de projeto."
      eyebrow="Configuracoes"
      title="Preferencias e atalhos"
    >
      <div className="settings-layout">
        <div className="settings-grid">
          {settingsAreas.map((area) => (
            <article className="settings-card" key={area.name}>
              <div className="settings-card-header">
                <h3>{area.name}</h3>
                <StatusBadge tone={toneFromStatus(area.status)}>
                  {statusLabel(area.status)}
                </StatusBadge>
              </div>
              <p>{area.summary}</p>
            </article>
          ))}
        </div>

        <div>
          <h3>Shortcuts sugeridos</h3>
          <ul className="shortcut-list">
            {shortcutPresets.map((shortcut) => (
              <li className="shortcut-item" key={shortcut.keys}>
                <div>
                  <span className="shortcut-keys">{shortcut.keys}</span>
                  <p className="panel-muted">{shortcut.purpose}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}
