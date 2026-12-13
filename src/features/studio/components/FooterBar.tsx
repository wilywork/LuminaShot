import { t } from "../../../i18n";
import { Keyboard } from "lucide-react";
import packageJson from "../../../../package.json";
import { AppUpdateButton } from "./AppUpdateButton";

interface FooterBarProps {
  version?: string;
  onOpenShortcuts?: () => void;
}

export function FooterBar({
  version = `v${packageJson.version}`,
  onOpenShortcuts,
}: FooterBarProps) {
  return (
    <footer className="lumina-footer">
      <button type="button" className="lumina-footer-shortcuts" onClick={onOpenShortcuts}>
        <Keyboard size={15} aria-hidden="true" />
        {t("Ver atalhos")}
      </button>
      <div className="lumina-footer-actions">
        <AppUpdateButton />
        <span className="lumina-footer-version">{version}</span>
      </div>
    </footer>
  );
}
