fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            // Windows N may lack Media Foundation. The screenshot app must
            // still launch if the optional recording libraries are absent.
            println!("cargo:rustc-link-lib=delayimp");
            println!("cargo:rustc-link-arg=/DELAYLOAD:mfplat.dll");
            println!("cargo:rustc-link-arg=/DELAYLOAD:mfreadwrite.dll");
        }
        // Tauri embeds the Common Controls v6 manifest for the application
        // binary, but not examples that create their own WebView2 windows.
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("examples/overlay_benchmark.exe.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg-examples=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-examples=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
    tauri_build::build()
}
