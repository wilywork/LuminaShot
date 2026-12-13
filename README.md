<div align="center">
  <img src="public/luminashot-mark.svg" width="80" alt="">
  <h1>LuminaShot</h1>
  <p><strong>Capture a detail. Mark it up. Share it in seconds.</strong><br>
  Screenshots, screen recording and clipboard history in one desktop app.</p>
  <p>
    <a href="https://github.com/wilywork/LuminaShot/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/wilywork/LuminaShot?color=7c3aed&label=LuminaShot"></a>
    <a href="https://github.com/wilywork/LuminaShot/actions/workflows/linux-check.yml"><img alt="Linux build" src="https://github.com/wilywork/LuminaShot/actions/workflows/linux-check.yml/badge.svg?branch=main"></a>
    <a href="https://github.com/sponsors/wilywork"><img alt="Support LuminaShot" src="https://img.shields.io/badge/Support%20LuminaShot-6d28d9?logo=githubsponsors&amp;logoColor=white"></a>
    <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white">
  </p>
  <p><a href="https://github.com/wilywork/LuminaShot/releases/latest"><strong>Download</strong></a> &nbsp; · &nbsp; <a href="https://wilywork.github.io/LuminaShot/">Interactive demo</a> &nbsp; · &nbsp; <a href="#installation">Installation</a> &nbsp; · &nbsp; <a href="README.pt-BR.md">Português (Brasil)</a> &nbsp; · &nbsp; <a href="LICENSE">GPL-3.0 license</a></p>
</div>

![LuminaShot capture selection with recording, microphone and system audio controls on the left, annotation tools on the right and export actions below](docs/capture-overlay.jpg)

## From a screenshot to a clear explanation

Press **Print Screen**, drag over a detail and add an arrow or numbered steps. Press **Ctrl+C** to paste the result into a bug report, or **Ctrl+S** to save it. The capture controls stay out of the exported image.

| Task | What you can do |
| --- | --- |
| Capture | Select a region, a display, the active window or the full screen. Set a delay to capture an open menu. |
| Annotate | Draw shapes and arrows, add text or numbered markers, highlight a line, blur a detail or cover it with a solid fill. |
| Record | Select a region, set quality, frame rate and countdown, then toggle microphone and system audio independently. |
| Reuse | Reopen recent screenshots, search copied text and images, or pin items you use often. |

![Drawing a circle around a house and pointing to it with an arrow in the capture overlay](docs/annotate.gif)

## Installation

Choose the matching file on the [latest release](https://github.com/wilywork/LuminaShot/releases/latest). The signature files and `latest.json` are for the updater.

| Platform | Installer | Recording | Clipboard history |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `_x64-setup.exe` | MP4 | Encrypted or session only |
| Ubuntu, Debian, Zorin OS x64 | `_amd64.deb` | WebM | Encrypted with a system keyring or session only |
| macOS Intel & Apple Silicon | `_universal.dmg` | Unavailable | Session only |

On Linux, run `sudo apt install ./luminashot_*_amd64.deb` from a folder containing only the downloaded package. On macOS, open the disk image and drag LuminaShot to Applications. The macOS build is signed ad hoc.

**Updating from an older build?** The old channel delivers v1.0.0. After restarting, LuminaShot checks this repository for signed updates. You can also check from the bottom of the home screen.

## Language

> If your copy of v1.0.0 has no language selector, [reinstall v1.0.0](https://github.com/wilywork/LuminaShot/releases/tag/v1.0.0) using the refreshed installer. The updater only offers newer versions.

Go to **Settings → System → Language**. **System default** uses Brazilian Portuguese for Portuguese locales and English otherwise. Choose **English** or **Português (Brasil)** to override the system. The app remembers your choice.

<details>
<summary>Show language settings</summary>

![Switching from the system default to Brazilian Portuguese and English](docs/language.gif)

</details>

## Keyboard shortcuts

| Default | Action |
| --- | --- |
| <kbd>Print Screen</kbd> | Select a region |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> | Capture the full screen |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>M</kbd> | Capture the selected display |
| <kbd>Super</kbd> + <kbd>V</kbd> | Open clipboard history when enabled |
| <kbd>A</kbd> / <kbd>T</kbd> / <kbd>N</kbd> | Arrow, text or numbered marker in the editor |

Change global bindings under **Settings → Shortcuts** if your desktop already uses a key combination.

### Clipboard privacy

History starts off. Enable it under **Settings → Clipboard** to keep copied items. Turn off encrypted storage for session-only history, or clear unpinned items on exit. [Storage and privacy details in Portuguese](docs/clipboard-privacy.md).

<details>
<summary>Recording on Linux</summary>

Select a region on a single monitor in Wayland. If the desktop portal prompts you, share the display containing that region. Videos go to `Videos/LuminaShot`. Install `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good` and, on Wayland, `gstreamer1.0-pipewire`. Audio needs PulseAudio or PipeWire's PulseAudio interface.

</details>

## Development

Install **Bun**, **Rust stable** and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

<details>
<summary>Linux build dependencies · Ubuntu 24.04 recommended</summary>

```bash
sudo apt update && sudo apt install -y \
  build-essential \
  curl \
  wget \
  file \
  libssl-dev \
  libgtk-3-dev \
  libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libxdo-dev \
  libpipewire-0.3-dev \
  libspa-0.2-dev \
  libclang-dev \
  libdbus-1-dev \
  libgbm-dev \
  libdrm-dev
```

Older PipeWire/SPA headers may lack the APIs required by the recorder.

</details>

```bash
git clone https://github.com/wilywork/LuminaShot.git
cd LuminaShot
bun install --frozen-lockfile
bun run tauri dev
```

| Command | Purpose |
| --- | --- |
| `bun run dev` | Preview the UI in a browser with limited native functionality |
| `bun run build` · `bun run test` | Type-check, build and run the frontend tests |
| `bun run build:exe` · `bun run build:deb` · `bun run build:dmg` | Build an installer on the corresponding OS |
| `bun run dev:landing` · `bun run build:landing` | Preview or build the site in `dist-landing/` |

<details>
<summary>Publishing a signed release</summary>

Run `bun run version:sync X.Y.Z` and refresh the lockfile with `cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1`. Run `bun run version:sync vX.Y.Z --check` and the tests. Commit the synchronized files before pushing the matching tag. The Release workflow verifies the updater manifest and signatures before publication. Configure `TAURI_SIGNING_PRIVATE_KEY` and, if needed, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in Actions secrets.

</details>

Project notes in Portuguese · [Architecture](docs/architecture.md) · [UI](docs/ui-flows.md) · [Roadmap](docs/roadmap.md) · [ADR 0001](docs/decisions/0001-tauri-rust-react.md)

## Support LuminaShot

Found LuminaShot useful? [Star the project on GitHub](https://github.com/wilywork/LuminaShot) or share the [interactive demo](https://wilywork.github.io/LuminaShot/).

If LuminaShot helps you explain a bug or share a tutorial, [support development on GitHub Sponsors](https://github.com/sponsors/wilywork). Choose any amount, once or monthly. Your contribution helps me test different desktop setups, fix bugs and keep every feature free.

### Feedback

[Report a bug or request a feature](https://github.com/wilywork/LuminaShot/issues). Include the app version, OS and reproducible steps. Remove private information from screenshots and logs.

## License

Copyright © 2026 WilyWork. LuminaShot is licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`).

You may use, modify and redistribute LuminaShot, including commercially. If you distribute a modified version, you must license it under the GPLv3. If you distribute binaries, you must also make the corresponding source code available as required by the license.
