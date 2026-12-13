//! Hidden WebView2 integration benchmark, without touching installed settings.
//! bun run build
//! cd src-tauri
//! cargo run --release --offline --features tauri/custom-protocol --example overlay_benchmark
#[cfg(target_os = "windows")]
mod benchmark {
    use luminashot_lib::platform::windows::capture::{capture_virtual_screen, warm_up};
    use serde_json::json;
    use std::{
        sync::mpsc,
        time::{Duration, Instant},
    };
    use tauri::{Emitter, Listener, WebviewUrl, WebviewWindowBuilder};

    fn log(message: &str) {
        use std::io::Write;
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/target/overlay-benchmark.log"
            ))
        {
            let _ = writeln!(file, "{message}");
        }
        eprintln!("{message}");
    }

    #[tauri::command]
    fn report_dimensions(
        width: u32,
        height: u32,
        state: tauri::State<'_, mpsc::Sender<(u32, u32)>>,
    ) {
        let _ = state.send((width, height));
    }

    #[tauri::command]
    fn get_cursor_position() -> Option<serde_json::Value> {
        None
    }

    pub fn run() {
        std::panic::set_hook(Box::new(|info| log(&info.to_string())));
        log("starting hidden overlay benchmark");
        let mut context = tauri::generate_context!();
        context.config_mut().app.windows.clear();
        let (dimensions_tx, dimensions_rx) = mpsc::channel::<(u32, u32)>();
        let app = tauri::Builder::default()
            .manage(dimensions_tx)
            .invoke_handler(tauri::generate_handler![report_dimensions, get_cursor_position])
            .setup(move |app| {
                log("creating isolated webviews");
                let profile = std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/target/overlay-benchmark-webview"));
                let (boot_tx, boot_rx) = mpsc::channel();
                let (ready_tx, ready_rx) = mpsc::channel();
                app.listen_any("luminashot://overlay-bootstrapped", move |_| { let _ = boot_tx.send(()); });
                app.listen_any("luminashot://overlay-ready", move |event| {
                    let _ = ready_tx.send(event.payload().to_string());
                });
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External("about:blank".parse().unwrap()))
                    .data_directory(profile.clone()).visible(false).focused(false).build()?;
                let overlay = WebviewWindowBuilder::new(app, "capture-overlay", WebviewUrl::App("index.html?overlay=1&debug=0".into()))
                    .data_directory(profile).visible(false).focused(false).decorations(false).shadow(false).build()?;
                log("waiting for React bootstrap");
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let result = (|| -> Result<(), String> {
                        boot_rx.recv_timeout(Duration::from_secs(15)).map_err(|e| format!("bootstrap: {e}"))?;
                        warm_up();
                        let mut samples = Vec::new();
                        for iteration in 0..12 {
                            let started = Instant::now();
                            let capture = capture_virtual_screen()?;
                            let path = capture.image_path.ok_or("missing capture file")?;
                            let captured = Instant::now();
                            // Delete exactly this sample even on a timeout/failure.
                            let _file = scopeguard::guard(path.clone(), |p| { let _ = std::fs::remove_file(p); });
                            let escaped: String = path.bytes().map(|b| {
                                if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() }
                                else { format!("%{b:02X}") }
                            }).collect();
                            let id = format!("overlay-benchmark-{iteration}");
                            let payload = json!({
                                "capture": { "id": id, "createdAt": "benchmark", "dataUrl": format!("http://asset.localhost/{escaped}"),
                                    "filePath": path, "width": capture.width, "height": capture.height,
                                    "virtualX": capture.virtual_x, "virtualY": capture.virtual_y,
                                    "mode": "full-screen", "source": "native-desktop", "name": "benchmark" },
                                "color": "#ff0000", "fileNamePrefix": "benchmark", "preferredTool": "rectangle", "strokeWidth": 3
                            });
                            handle.emit_to("capture-overlay", "luminashot://overlay-open", payload).map_err(|e| e.to_string())?;
                            loop {
                                let response = ready_rx.recv_timeout(Duration::from_secs(5)).map_err(|e| format!("READY {iteration}: {e}"))?;
                                if serde_json::from_str::<serde_json::Value>(&response).ok().and_then(|v| v["captureId"].as_str().map(str::to_owned)).as_deref() == Some(&id) { break; }
                            }
                            let ready_ms = captured.elapsed().as_secs_f64() * 1000.;
                            overlay.eval("{ const img = document.querySelector('.flameshot-background--persistent'); window.__TAURI_INTERNALS__.invoke('report_dimensions', { width: img?.naturalWidth ?? 0, height: img?.naturalHeight ?? 0 }); }").map_err(|e| e.to_string())?;
                            let dimensions = dimensions_rx.recv_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())?;
                            if dimensions != (capture.width, capture.height) { return Err(format!("invalid DOM image: {dimensions:?}")); }
                            let bytes = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
                            log(&format!("sample {iteration:02}: capture_ms={:.2} overlay_ready_ms={ready_ms:.2} total_ms={:.2} image={}x{} bytes={bytes}", (captured-started).as_secs_f64()*1000., started.elapsed().as_secs_f64()*1000., capture.width, capture.height));
                            if iteration > 0 { samples.push(ready_ms); }
                            std::thread::sleep(Duration::from_millis(100));
                        }
                        samples.sort_by(f64::total_cmp);
                        log(&format!("overlay_ready_median_ms={:.2} max_ms={:.2}", samples[samples.len()/2], samples[samples.len()-1]));
                        Ok(())
                    })();
                    if let Err(error) = &result { log(&format!("overlay benchmark failed: {error}")); }
                    handle.exit(if result.is_ok() { 0 } else { 1 });
                });
                Ok(())
            }).build(context).expect("benchmark app");
        app.run(|_, _| {});
    }
}

#[cfg(target_os = "windows")]
fn main() {
    benchmark::run();
}
#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("This benchmark requires Windows/WebView2.");
}
