import { useEffect, useRef, useState } from "react";
import {
  OverlayToolbarIcon,
  type OverlayToolbarIconName,
} from "../src/features/studio/components/OverlayToolbarButton";
import {
  ArrowUpRight,
  ChevronDown,
  ClipboardList,
  Download,
  Globe,
  Heart,
  Check,
  LaptopMinimal,
  MousePointer2,
  Scan,
  Terminal,
  Video,
  Moon,
  Sun,
  Pause,
  Square,
  Mic,
  Volume2,
  Pin,
  Link,
  Type,
} from "lucide-react";
import "@fontsource-variable/inter";
import { detectSystem, githubUrl, installerUrl, latestRelease, type System } from "./downloads";
import { sponsorsUrl } from "../src/lib/projectLinks";
import landscape from "./assets/alpine.webp";
import { GithubIcon } from "./components/GithubIcon";
import { LanguageProvider, useLanguage } from "./i18n/LanguageContext";
import "./styles/landing.css";

const releasesUrl = `${githubUrl}/releases`;
const detectedSystem = detectSystem(navigator);
const features = [
  { key: "capture", Icon: Scan },
  { key: "recording", Icon: Video },
  { key: "clipboard", Icon: ClipboardList },
] as const;

const annotations = [
  "rectangle",
  "arrow",
  "line",
  "circle",
  "pencil",
  "text",
  "highlight",
  "blur",
  "pixelate",
  "number",
  "solid",
] as const;
const actions = [
  "close",
  "undo",
  "redo",
  "clear",
  "copy",
  "save",
  "print",
  "path",
  "open",
  "folder",
] as const;
const colors = ["#7c3aed", "#ffb703", "#ff5a5f", "#00b894", "#4dabf7", "#ffffff"];

function tool(name: OverlayToolbarIconName) {
  return (
    <span key={name} className={name === "arrow" ? "tool active" : "tool"}>
      <OverlayToolbarIcon name={name} />
    </span>
  );
}

type Mode = (typeof features)[number]["key"];

function RecordingBar() {
  return (
    <div className="recording-bar" aria-hidden="true">
      <span className="rec-dot" />
      00:01:24
      <Mic />
      <Volume2 />
      <Pause fill="currentColor" />
      <Square fill="#ff5863" stroke="none" />
    </div>
  );
}

function CapturePreview({ mode, setMode }: { mode: Mode; setMode: (mode: Mode) => void }) {
  const { t } = useLanguage();
  return (
    <div className="preview" id="preview" tabIndex={-1} role="group" aria-label={t.demo}>
      <div
        className={`scene ${mode}`}
        role="img"
        aria-label={mode === "capture" ? t.previewAlt : t.features[mode].description}
      >
        <img src={landscape} alt="" fetchPriority="high" />
        {mode === "capture" && (
          <div className="selection" aria-hidden="true">
            <span className="dimensions">768 × 480</span>
            {Array.from({ length: 8 }, (_, i) => (
              <i key={i} />
            ))}
            <MousePointer2 className="pointer" fill="#7036ed" stroke="white" strokeWidth={1.5} />
            <div className="tools audio-tools">
              {tool("record")}
              {tool("mic-off")}
              {tool("speaker-off")}
            </div>
            <div className="tools annotations">{annotations.map(tool)}</div>
            <div className="tools exports">
              {actions.map(tool)}
              <span className="swatches">
                {colors.map((color) => (
                  <span key={color} style={{ background: color }} />
                ))}
                <span className="custom-color" />
              </span>
              {tool("minus")}
              <span>5px</span>
              {tool("plus")}
            </div>
          </div>
        )}
        {mode === "recording" && (
          <div className="selection video-preview">
            <RecordingBar />
          </div>
        )}
        {mode === "clipboard" && (
          <div className="history">
            <strong>
              <ClipboardList />
              {t.features.clipboard.title}
            </strong>
            <div>
              <img src={landscape} alt="" />
              alpine.png
              <Pin />
            </div>
            <div>
              <Type />
              {t.example}
            </div>
            <div>
              <Link />
              github.com/wilywork
            </div>
          </div>
        )}
      </div>
      <div className="modes">
        {features.map(({ key, Icon }) => (
          <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}>
            <Icon size={17} />
            {t.modes[key]}
          </button>
        ))}
      </div>
    </div>
  );
}

function WindowsIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M1 1h10v10H1zM13 1h10v10H13zM1 13h10v10H1zM13 13h10v10H13z" />
    </svg>
  );
}

const systems = [
  ["Windows", WindowsIcon, ".exe"],
  ["Linux", Terminal, ".deb"],
  ["macOS", LaptopMinimal, ".dmg"],
] as const;

type DownloadProps = { system: System | null; onRelease: (tag: string) => void };

function DownloadButton({ system, onRelease, variant }: DownloadProps & {
  variant: "header" | "hero" | "install";
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    if (!system) {
      window.location.hash = "install";
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const release = await latestRelease();
      onRelease(release.tag_name);
      const url = installerUrl(release, system);
      if (!url) throw new Error("Installer unavailable");
      window.location.assign(url);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="button primary" id={variant === "hero" ? "downloads" : undefined}
        disabled={busy} aria-busy={busy} onClick={download}>
        <Download size={variant === "header" ? 16 : 20} />
        {variant === "header" ? t.downloadShort : variant === "install" ? `${t.downloadShort} · ${system}` : t.download}
      </button>
      {failed && <div className="download-error" role="alert">{t.downloadError}</div>}
    </>
  );
}

function Installation({ onRelease }: Pick<DownloadProps, "onRelease">) {
  const { t } = useLanguage();
  const [system, setSystem] = useState<System | null>(detectedSystem);
  return (
    <section className="install" id="install">
      <div className="wrap">
        <h2>
          <span className="eyebrow">{t.install}</span>
          {t.installTitle}
        </h2>
        <p>{t.installHint}</p>
        <div className="systems" role="group" aria-label={t.platformsLabel}>
          {systems.map(([name, Icon, ext]) => (
            <button key={name} aria-pressed={system === name} onClick={() => setSystem(name)}>
              <Icon />
              {name}
              <small>{ext}</small>
            </button>
          ))}
        </div>
        {system && (
          <>
            <p aria-live="polite">{t.guides[system]}</p>
            <DownloadButton key={system} variant="install" system={system} onRelease={onRelease} />
          </>
        )}
      </div>
    </section>
  );
}

function LanguagePicker() {
  const { lang, setLang, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div
      className="language"
      ref={picker}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") close();
      }}
    >
      <button ref={trigger} aria-expanded={open} aria-label={`${t.language} (${lang.toUpperCase()})`}
        onClick={() => setOpen(!open)}>
        <Globe size={17} />
        {lang.toUpperCase()}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="language-options" role="group" aria-label={t.language}>
          {(["pt", "en"] as const).map((code) => (
            <button key={code} lang={code} aria-pressed={lang === code}
              onClick={() => { setLang(code); close(); }}>
              {code === "pt" ? "Português" : "English"}
              {lang === code && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LandingContent() {
  const [mode, setMode] = useState<Mode>("capture");
  const [tag, setTag] = useState("");
  useEffect(() => {
    latestRelease().then(release => setTag(release.tag_name)).catch(() => setTag(""));
  }, []);
  const { t } = useLanguage();
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("landing-theme") === "dark";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("landing-theme", dark ? "dark" : "light");
    } catch {
      /* Storage is optional. */
    }
  }, [dark]);
  const sponsor = (
    <a className="sponsor" href={sponsorsUrl} target="_blank" rel="noopener noreferrer">
      <Heart size={16} aria-hidden="true" />
      {t.sponsor}
    </a>
  );
  const brand = (
    <a className="brand" href="#top">
      <img src="./luminashot-mark.svg" alt="" width="35" height="35" />
      LuminaShot
    </a>
  );
  return (
    <>
      <header id="top">
        <div className="wrap bar">
          {brand}
          <nav>
            <a href="#features">{t.featuresLabel}</a>
            <a href={releasesUrl}>{t.releaseHistory}</a>
            {sponsor}
          </nav>
          <div className="actions">
            <button className="theme" aria-label={t.theme} aria-pressed={dark} onClick={() => setDark(!dark)}>
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <LanguagePicker />
            <DownloadButton variant="header" system={detectedSystem} onRelease={setTag} />
          </div>
        </div>
      </header>

      <main>
        <section className="hero" aria-labelledby="hero-title">
          <div className="wrap showcase">
            <div className="intro">
              <a className="release" href={releasesUrl}>
                <span />{tag ? `${tag} ${t.available}` : t.releaseHistory}
                <ArrowUpRight size={14} />
              </a>
              <h1 id="hero-title">
                {t.title}
                <br />
                <em>
                  {t.titleAccent}
                  <svg viewBox="0 0 340 20" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M3 16 Q135 -6 336 10 Q179 5 3 20Z" fill="currentColor" />
                  </svg>
                </em>
              </h1>
              <p>{t.description}</p>
              <div className="buttons">
                <DownloadButton variant="hero" system={detectedSystem} onRelease={setTag} />
                <a className="button secondary" href={githubUrl}>
                  <GithubIcon size={20} />
                  {t.star}
                </a>
              </div>
              <ul className="platforms" aria-label={t.platformsLabel}>
                <li>
                  <WindowsIcon size={15} /> Windows
                </li>
                <li>
                  <Terminal size={16} /> Linux
                </li>
                <li>
                  <LaptopMinimal size={16} /> macOS
                </li>
              </ul>
            </div>
            <CapturePreview mode={mode} setMode={setMode} />
          </div>
        </section>

        <section className="wrap features" id="features" aria-label={t.featuresLabel}>
          <h2>
            <span className="eyebrow">{t.featuresLabel}</span>
            {t.heading}
          </h2>
          {features.map(({ key }) => (
            <article key={key}>
              <div className={`illustration ${key}-art`} aria-hidden="true">
                {key === "capture" && (
                  <div className="ribbon">
                    {(["rectangle", "arrow", "pencil", "text", "blur"] as const).map(tool)}
                  </div>
                )}
                {key === "recording" && <RecordingBar />}
                {key === "clipboard" && (
                  <div className="ribbon">
                    <img src={landscape} alt="" />
                    alpine.png
                    <Pin size={16} />
                  </div>
                )}
              </div>
              <h3>{t.features[key].title}</h3>
              <p>{t.features[key].description}</p>
              <a
                href="#preview"
                onClick={() => setMode(key)}
                aria-label={`${t.demo} — ${t.features[key].title}`}
              >
                {t.demo} <ArrowUpRight size={16} />
              </a>
            </article>
          ))}
        </section>
        <Installation onRelease={setTag} />
      </main>

      <footer className="wrap">
        {brand}
        <a href="#install">{t.install}</a>
        <a href={githubUrl}>GitHub</a>
        <a href={releasesUrl}>{t.releaseHistory}</a>
        <a href={`${githubUrl}/blob/main/LICENSE`}>{t.license}</a>
        {sponsor}
      </footer>
    </>
  );
}

export function LandingApp() {
  return (
    <LanguageProvider>
      <LandingContent />
    </LanguageProvider>
  );
}
