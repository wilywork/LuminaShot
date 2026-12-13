use xcap::Monitor;

pub use crate::models::CaptureViewport as WorkspaceBounds;

#[cfg(target_os = "linux")]
fn detect_bounds_gdk() -> Option<WorkspaceBounds> {
    use gdk::prelude::MonitorExt;
    let display = gdk::Display::default()?;
    let n = display.n_monitors();
    if n == 0 {
        return None;
    }
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;

    for i in 0..n {
        let m = display.monitor(i)?;
        let geo = m.geometry();
        min_x = min_x.min(geo.x());
        min_y = min_y.min(geo.y());
        max_x = max_x.max(geo.x() + geo.width());
        max_y = max_y.max(geo.y() + geo.height());
    }

    if min_x == i32::MAX {
        return None;
    }

    Some(WorkspaceBounds {
        x: min_x,
        y: min_y,
        width: (max_x - min_x) as u32,
        height: (max_y - min_y) as u32,
    })
}

pub fn detect_workspace_bounds() -> Result<WorkspaceBounds, String> {
    #[cfg(target_os = "linux")]
    if let Some(gdk_bounds) = detect_bounds_gdk() {
        return Ok(gdk_bounds);
    }

    let xcap_monitors = Monitor::all().ok();

    if let Some(monitors) = xcap_monitors {
        if !monitors.is_empty() {
            let mut min_x = i32::MAX;
            let mut min_y = i32::MAX;
            let mut max_x = i32::MIN;
            let mut max_y = i32::MIN;

            for monitor in monitors {
                let x = monitor.x().unwrap_or(0);
                let y = monitor.y().unwrap_or(0);
                let width = monitor.width().unwrap_or(0);
                let height = monitor.height().unwrap_or(0);

                if width > 0 && height > 0 {
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x + width as i32);
                    max_y = max_y.max(y + height as i32);
                }
            }

            if min_x != i32::MAX {
                return Ok(WorkspaceBounds {
                    x: min_x,
                    y: min_y,
                    width: (max_x - min_x) as u32,
                    height: (max_y - min_y) as u32,
                });
            }
        }
    }

    Err("Nenhum monitor foi encontrado.".into())
}
