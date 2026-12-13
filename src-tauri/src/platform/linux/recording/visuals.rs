use x11rb::{
    connection::Connection,
    errors::ReplyOrIdError,
    protocol::{
        randr::ConnectionExt as _,
        shape::{ConnectionExt as _, SK, SO},
        xproto::{
            ChangeGCAux, ChangeWindowAttributesAux, ClipOrdering, Colormap, ConnectionExt as _,
            CreateGCAux, CreateWindowAux, Pixmap, Rectangle, Window, WindowClass,
        },
    },
    rust_connection::RustConnection,
    COPY_DEPTH_FROM_PARENT,
};

use super::Source;
use crate::models::CaptureViewport;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Bounds {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl Bounds {
    pub(super) fn new(x: i32, y: i32, width: u32, height: u32) -> Self {
        Self {
            left: x,
            top: y,
            right: x + width as i32,
            bottom: y + height as i32,
        }
    }

    pub(super) fn union(self, other: Self) -> Self {
        Self {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }

    fn project(self, from: Self, to: Self) -> Self {
        let map = |edge: i32, origin: i32, end: i32, new_origin: i32, new_end: i32| {
            let fraction = f64::from(edge - origin) / f64::from(end - origin);
            new_origin + (fraction * f64::from(new_end - new_origin)).round() as i32
        };
        Self {
            left: map(self.left, from.left, from.right, to.left, to.right),
            top: map(self.top, from.top, from.bottom, to.top, to.bottom),
            right: map(self.right, from.left, from.right, to.left, to.right),
            bottom: map(self.bottom, from.top, from.bottom, to.top, to.bottom),
        }
    }

    fn outline_edges(self, desktop: Self, thickness: i32) -> [Self; 4] {
        let Self {
            left,
            top,
            right,
            bottom,
        } = self;
        let outer_left = (left - thickness).max(desktop.left);
        let outer_top = (top - thickness).max(desktop.top);
        let outer_right = (right + thickness).min(desktop.right);
        let outer_bottom = (bottom + thickness).min(desktop.bottom);
        [
            Self {
                left: outer_left,
                top: outer_top,
                right: outer_right,
                bottom: top,
            },
            Self {
                left: outer_left,
                top: bottom,
                right: outer_right,
                bottom: outer_bottom,
            },
            Self {
                left: outer_left,
                top,
                right: left,
                bottom,
            },
            Self {
                left: right,
                top,
                right: outer_right,
                bottom,
            },
        ]
    }
}

#[derive(Clone, Copy)]
pub(super) struct Region {
    bounds: Bounds,
    scale: f64,
}

impl Region {
    pub(super) fn viewport(self) -> CaptureViewport {
        CaptureViewport {
            x: self.bounds.left,
            y: self.bounds.top,
            width: (self.bounds.right - self.bounds.left) as u32,
            height: (self.bounds.bottom - self.bounds.top) as u32,
        }
    }

    pub(super) fn resolve(source: &Source) -> Result<Self, Box<dyn std::error::Error>> {
        let (monitor, desktop, raster_width, raster_height, crop) = match source {
            Source::X11 {
                x,
                y,
                width,
                height,
            } => {
                return Ok(Self {
                    bounds: Bounds::new(*x as i32, *y as i32, *width, *height),
                    scale: 1.0,
                })
            }
            Source::Wayland {
                monitor,
                desktop,
                raster_width,
                raster_height,
                crop,
                ..
            } => (monitor, desktop, raster_width, raster_height, crop),
        };
        let (connection, screen) = x11rb::connect(None)?;
        let root = connection.setup().roots[screen].root;
        let reply = connection.randr_get_monitors(root, true)?.reply()?;
        let monitors: Vec<_> = reply
            .monitors
            .iter()
            .map(|m| Bounds::new(m.x.into(), m.y.into(), m.width.into(), m.height.into()))
            .collect();
        let logical_monitor = Bounds::new(monitor.x, monitor.y, monitor.width, monitor.height);
        let xwayland_desktop = monitors
            .iter()
            .copied()
            .reduce(Bounds::union)
            .ok_or("Nenhum monitor do XWayland disponível.")?;
        let projected = logical_monitor.project(*desktop, xwayland_desktop);
        let output = monitors
            .into_iter()
            .find(|output| {
                (output.left - projected.left).abs() <= 1
                    && (output.top - projected.top).abs() <= 1
                    && (output.right - projected.right).abs() <= 1
                    && (output.bottom - projected.bottom).abs() <= 1
            })
            .ok_or("O monitor da seleção não corresponde ao monitor do XWayland.")?;
        let raster = Bounds::new(0, 0, *raster_width, *raster_height);
        let bounds = Bounds {
            left: crop.left as i32,
            top: crop.top as i32,
            right: raster.right - crop.right as i32,
            bottom: raster.bottom - crop.bottom as i32,
        }
        .project(raster, output);
        let scale = f64::from(output.right - output.left) / f64::from(monitor.width);
        Ok(Self { bounds, scale })
    }

    pub(super) fn place_panel(self, window: &gtk::ApplicationWindow, width: i32, height: i32) {
        use gdk::prelude::MonitorExt;
        use gtk::prelude::{GtkWindowExt, WidgetExt};

        let scale = window.scale_factor().max(1);
        let x = self.bounds.left / scale;
        let y = self.bounds.top / scale;
        let right = self.bounds.right / scale;
        let bottom = self.bounds.bottom / scale;
        let Some(monitor) = window
            .display()
            .monitor_at_point((x + right) / 2, (y + bottom) / 2)
        else {
            return;
        };
        let work = monitor.workarea();
        let gap = 8;
        let left_edge = work.x() + gap;
        let top_edge = work.y() + gap;
        let right_edge = (work.x() + work.width() - width - gap).max(left_edge);
        let bottom_edge = (work.y() + work.height() - height - gap).max(top_edge);
        let center_x = ((x + right - width) / 2).clamp(left_edge, right_edge);
        let center_y = ((y + bottom - height) / 2).clamp(top_edge, bottom_edge);
        let (panel_x, panel_y) = if y - height - gap >= top_edge {
            (center_x, y - height - gap)
        } else if bottom + gap <= bottom_edge {
            (center_x, bottom + gap)
        } else if x - width - gap >= left_edge {
            (x - width - gap, center_y)
        } else if right + gap <= right_edge {
            (right + gap, center_y)
        } else {
            (right_edge, bottom_edge)
        };
        window.move_(
            panel_x.clamp(left_edge, right_edge),
            panel_y.clamp(top_edge, bottom_edge),
        );
    }
}

struct Edge {
    window: Window,
    recording: Pixmap,
    paused: Pixmap,
}

// Override-redirect windows stay above regular windows on X11 and XWayland.
// The edge windows sit entirely outside the video crop and have no input shape.
// Closing their private display connection destroys all the windows and pixmaps.
pub(super) struct Outline {
    connection: RustConnection,
    edges: Vec<Edge>,
}

impl Outline {
    pub(super) fn show(region: Region) -> Result<Self, Box<dyn std::error::Error>> {
        let (connection, screen_index) = x11rb::connect(None)?;
        let screen = &connection.setup().roots[screen_index];
        let root = screen.root;
        let geometry = connection.get_geometry(root)?.reply()?;
        let root_bounds = Bounds::new(0, 0, geometry.width.into(), geometry.height.into());
        let Region { bounds, scale } = region;
        let thickness = (3.0 * scale).round().clamp(2.0, 12.0) as i32;
        let dash = (7.0 * scale).round().clamp(5.0, 28.0) as u16;
        let dark = color(
            &connection,
            screen.default_colormap,
            [0x211c, 0x1621, 0x2b2b],
        )?;
        let active = color(
            &connection,
            screen.default_colormap,
            [0xd8d8, 0xbcbc, 0xffff],
        )?;
        let paused = color(
            &connection,
            screen.default_colormap,
            [0xffff, 0xc8c8, 0x7373],
        )?;
        let mut edges = Vec::with_capacity(4);
        for (i, edge) in bounds
            .outline_edges(root_bounds, thickness)
            .into_iter()
            .enumerate()
        {
            if edge.left >= edge.right || edge.top >= edge.bottom {
                continue;
            }
            let window = connection.generate_id()?;
            let width = (edge.right - edge.left).try_into()?;
            let height = (edge.bottom - edge.top).try_into()?;
            let horizontal = i < 2;
            let (tile_width, tile_height) = if horizontal {
                (dash + 3, height)
            } else {
                (width, dash + 3)
            };
            let stripe = Rectangle {
                x: 0,
                y: 0,
                width: if horizontal { dash } else { width },
                height: if horizontal { height } else { dash },
            };
            let mut tiles = [0; 2];
            for (tile, foreground) in tiles.iter_mut().zip([active, paused]) {
                *tile = connection.generate_id()?;
                let gc = connection.generate_id()?;
                connection
                    .create_pixmap(screen.root_depth, *tile, root, tile_width, tile_height)?
                    .check()?;
                connection
                    .create_gc(gc, *tile, &CreateGCAux::new().foreground(dark))?
                    .check()?;
                connection
                    .poly_fill_rectangle(
                        *tile,
                        gc,
                        &[Rectangle {
                            width: tile_width,
                            height: tile_height,
                            ..stripe
                        }],
                    )?
                    .check()?;
                connection
                    .change_gc(gc, &ChangeGCAux::new().foreground(foreground))?
                    .check()?;
                connection
                    .poly_fill_rectangle(*tile, gc, &[stripe])?
                    .check()?;
                connection.free_gc(gc)?.check()?;
            }
            let [recording, paused] = tiles;
            connection
                .create_window(
                    COPY_DEPTH_FROM_PARENT,
                    window,
                    root,
                    edge.left.try_into()?,
                    edge.top.try_into()?,
                    width,
                    height,
                    0,
                    WindowClass::INPUT_OUTPUT,
                    0,
                    &CreateWindowAux::new()
                        .background_pixmap(recording)
                        .override_redirect(1),
                )?
                .check()?;
            connection
                .shape_rectangles(
                    SO::SET,
                    SK::INPUT,
                    ClipOrdering::UNSORTED,
                    window,
                    0,
                    0,
                    &[],
                )?
                .check()?;
            connection.map_window(window)?.check()?;
            edges.push(Edge {
                window,
                recording,
                paused,
            });
        }
        Ok(Self { connection, edges })
    }

    pub(super) fn set_paused(&self, paused: bool) {
        for edge in &self.edges {
            let tile = if paused { edge.paused } else { edge.recording };
            let _ = self.connection.change_window_attributes(
                edge.window,
                &ChangeWindowAttributesAux::new().background_pixmap(tile),
            );
            let _ = self.connection.clear_area(false, edge.window, 0, 0, 0, 0);
        }
        let _ = self.connection.flush();
    }
}

fn color(
    connection: &RustConnection,
    colormap: Colormap,
    [r, g, b]: [u16; 3],
) -> Result<u32, ReplyOrIdError> {
    Ok(connection.alloc_color(colormap, r, g, b)?.reply()?.pixel)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_the_same_selection_with_scaled_xwayland_outputs() {
        let raster = Bounds::new(0, 0, 3000, 1800);
        let output = Bounds::new(3840, 0, 3200, 1920);
        let selection = Bounds::new(150, 225, 900, 600);
        assert_eq!(
            selection.project(raster, output),
            Bounds::new(4000, 240, 960, 640)
        );
    }

    #[test]
    fn places_the_outline_outside_the_video_even_at_screen_edges() {
        let selection = Bounds::new(0, 100, 400, 300);
        let [top, bottom, left, right] = selection.outline_edges(Bounds::new(0, 0, 1280, 720), 3);
        assert_eq!(top, Bounds::new(0, 97, 403, 3));
        assert_eq!(bottom, Bounds::new(0, 400, 403, 3));
        assert_eq!(left.left, left.right);
        assert_eq!(right, Bounds::new(400, 100, 3, 300));
    }

    #[test]
    #[ignore = "run on an isolated X11 display, for example with xvfb-run"]
    fn draws_a_click_through_outline_without_changing_pixels_inside_the_recording() {
        use x11rb::protocol::xproto::ImageFormat;

        let (observer, screen) = x11rb::connect(None).unwrap();
        let root = observer.setup().roots[screen].root;
        let pixels = |x, y, w, h| {
            observer
                .get_image(ImageFormat::Z_PIXMAP, root, x, y, w, h, u32::MAX)
                .unwrap()
                .reply()
                .unwrap()
                .data
        };
        let selection = pixels(100, 100, 320, 240);
        let above = pixels(100, 97, 320, 3);
        let outline = Outline::show(Region {
            bounds: Bounds::new(100, 100, 320, 240),
            scale: 1.0,
        })
        .unwrap();
        assert_eq!(outline.edges.len(), 4);
        for edge in &outline.edges {
            assert!(observer
                .shape_get_rectangles(edge.window, SK::INPUT)
                .unwrap()
                .reply()
                .unwrap()
                .rectangles
                .is_empty());
        }
        assert_eq!(pixels(100, 100, 320, 240), selection);
        let active = pixels(100, 97, 320, 3);
        assert_ne!(active, above);
        outline.set_paused(true);
        outline
            .connection
            .get_input_focus()
            .unwrap()
            .reply()
            .unwrap();
        assert_ne!(pixels(100, 97, 320, 3), active);
        let windows = outline
            .edges
            .iter()
            .map(|edge| edge.window)
            .collect::<Vec<_>>();
        drop(outline);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
        while observer
            .query_tree(root)
            .unwrap()
            .reply()
            .unwrap()
            .children
            .iter()
            .any(|id| windows.contains(id))
        {
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
}
