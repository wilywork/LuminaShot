use tauri::{ResourceId, Runtime, Webview};

#[cfg(target_os = "linux")]
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    Manager, Resource,
};

#[cfg(target_os = "linux")]
struct DebUpdate(Vec<u8>);

#[cfg(target_os = "linux")]
impl Resource for DebUpdate {}

#[tauri::command]
pub async fn download_deb_update<R: Runtime>(
    webview: Webview<R>,
    update_rid: ResourceId,
) -> Result<Option<ResourceId>, String> {
    if webview.label() != "main" {
        return Err("Atualize o LuminaShot pela janela principal.".into());
    }

    #[cfg(target_os = "linux")]
    if matches!(bundle_type(), Some(BundleType::Deb)) {
        use std::time::Duration;
        use tauri_plugin_updater::Update;

        let update = webview
            .resources_table()
            .get::<Update>(update_rid)
            .map_err(|error| error.to_string())?;
        let mut update = (*update).clone();
        update.timeout = Some(Duration::from_secs(180));
        // Tauri validates the artifact signature and the signed version here.
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .map_err(|error| error.to_string())?;
        if !bytes.starts_with(b"!<arch>\ndebian-binary") {
            return Err("O arquivo de atualização não é um pacote Debian.".into());
        }
        return Ok(Some(webview.resources_table().add(DebUpdate(bytes))));
    }

    let _ = update_rid;
    Ok(None)
}

#[tauri::command]
pub async fn install_deb_update<R: Runtime>(
    webview: Webview<R>,
    package_rid: ResourceId,
) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Atualize o LuminaShot pela janela principal.".into());
    }

    #[cfg(target_os = "linux")]
    {
        let package = webview
            .resources_table()
            .take::<DebUpdate>(package_rid)
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || install_deb(&package.0))
            .await
            .map_err(|error| error.to_string())?
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = package_rid;
        Err("Esta instalação não usa pacotes Debian.".into())
    }
}

#[cfg(target_os = "linux")]
fn install_deb(bytes: &[u8]) -> Result<(), String> {
    use std::{fs, process::Command};

    let directory = tempfile::tempdir_in("/tmp").map_err(|error| error.to_string())?;
    let package = directory.path().join("luminashot.deb");
    fs::write(&package, bytes).map_err(|error| error.to_string())?;

    // APT resolves dependencies in the same transaction. Only PolicyKit handles authentication.
    let output = Command::new("/usr/bin/pkexec")
        .args([
            "--disable-internal-agent",
            "/usr/bin/apt-get",
            "--yes",
            "--no-remove",
            "install",
        ])
        .arg(&package)
        .output()
        .map_err(|error| format!("Não foi possível iniciar o instalador do sistema. {error}"))?;

    match output.status.code() {
        Some(0) => Ok(()),
        Some(126) => Err("A autorização para atualizar foi cancelada.".into()),
        Some(127) => Err("O sistema não autorizou a instalação pelo PolicyKit.".into()),
        _ => {
            let detail = String::from_utf8_lossy(&output.stderr);
            eprintln!("[updater] apt-get {}: {}", output.status, detail.trim());
            Err("O APT não conseguiu instalar a atualização. Você pode tentar instalar o pacote .deb oficial manualmente.".into())
        }
    }
}
