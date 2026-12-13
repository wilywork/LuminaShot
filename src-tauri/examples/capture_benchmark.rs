//! Run with `cargo run --release --offline --example capture_benchmark`.
//! Add `-- --gdi` to compare the GDI acquisition backend on the same desktop.
//! Both backends use the lossless preview PNG writer. Validates each image and
//! deletes only the files it creates; does not include frontend overlay time.
#[cfg(target_os = "windows")]
fn main() -> Result<(), String> {
    use luminashot_lib::platform::windows::capture::{
        capture_virtual_screen, capture_virtual_screen_gdi,
    };
    use std::{fs, time::Instant};

    // Match Tauri's per-monitor DPI awareness so this measures physical pixels
    // even when the desktop mixes monitors with different scaling factors.
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetThreadDpiAwarenessContext(context: isize) -> isize;
    }
    unsafe {
        SetThreadDpiAwarenessContext(-4);
    }

    let mut samples = Vec::new();
    let gdi = std::env::args().any(|arg| arg == "--gdi");
    println!(
        "backend={} (first capture includes initialization)",
        if gdi { "GDI" } else { "DXGI with GDI fallback" }
    );
    for iteration in 0..16 {
        let started = Instant::now();
        let capture = if gdi {
            capture_virtual_screen_gdi()?
        } else {
            capture_virtual_screen()?
        };
        let elapsed = started.elapsed().as_secs_f64() * 1000.0;
        let path = capture.image_path.ok_or("Missing capture file")?;
        // Decode outside the timed section as well, validating the whole image.
        let dimensions = image::open(&path)
            .map(|image| (image.width(), image.height()))
            .map_err(|error| error.to_string());
        fs::remove_file(&path).map_err(|error| error.to_string())?;
        assert_eq!(dimensions?, (capture.width, capture.height));
        println!(
            "capture {iteration:02}: {elapsed:.2} ms ({}x{})",
            capture.width, capture.height
        );
        if iteration > 0 {
            samples.push(elapsed);
        }
        std::thread::sleep(std::time::Duration::from_millis(80));
    }
    samples.sort_by(f64::total_cmp);
    println!(
        "median={:.2} ms p95={:.2} ms",
        samples[samples.len() / 2],
        samples[samples.len() - 1]
    );
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("This benchmark exercises the Windows capture backend.");
}
