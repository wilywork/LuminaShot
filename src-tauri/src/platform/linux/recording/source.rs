use std::{
    fs::{self, DirBuilder, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, OwnedFd},
        unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};

use ashpd::desktop::{
    screencast::{CursorMode, Screencast, SourceType},
    PersistMode, ResponseError, Session,
};
use futures_util::future::{select, Either};
use rustix::{fs::OFlags, process::geteuid};
use x11rb::{
    connection::Connection,
    protocol::{randr::ConnectionExt as _, xproto::ConnectionExt as _},
};

use crate::{
    capture::{list_monitors, map_monitor_viewports},
    models::CaptureViewport,
};

use super::{mutter, visuals::Bounds, RecordingAction};

const CHANGED: &str = "A configuração dos monitores mudou. Abra uma nova seleção para gravar.";
const WRONG_MONITOR: &str =
    "O Wayland compartilhou outro monitor. Inicie a gravação novamente e selecione o monitor da área.";
const MAX_RESTORE_TOKEN_BYTES: usize = 4096;

pub(super) enum Source {
    X11 {
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    },
    Wayland {
        monitor: CaptureViewport,
        desktop: Bounds,
        single_monitor: bool,
        restore_token_path: Option<PathBuf>,
        raster_width: u32,
        raster_height: u32,
        crop: Crop,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Crop {
    pub(super) left: u32,
    pub(super) top: u32,
    pub(super) right: u32,
    pub(super) bottom: u32,
}

impl Crop {
    fn within(area: CaptureViewport, viewport: CaptureViewport) -> Option<Self> {
        let left = u32::try_from(i64::from(area.x) - i64::from(viewport.x)).ok()?;
        let top = u32::try_from(i64::from(area.y) - i64::from(viewport.y)).ok()?;
        Some(Self {
            left,
            top,
            right: viewport.width.checked_sub(left.checked_add(area.width)?)?,
            bottom: viewport.height.checked_sub(top.checked_add(area.height)?)?,
        })
    }
}

impl Source {
    // Called on GTK's thread, where list_monitors can read compositor geometry.
    pub(super) fn resolve(
        wayland: bool,
        workspace: CaptureViewport,
        area: CaptureViewport,
        restore_token_dir: Option<&Path>,
    ) -> Result<Self, String> {
        let raster = CaptureViewport {
            x: 0,
            y: 0,
            ..workspace
        };
        if Crop::within(area, raster).is_none() {
            return Err("A área selecionada está fora da captura.".into());
        }
        if !wayland {
            return x11_source(workspace, area);
        }
        let monitors = map_monitor_viewports(list_monitors()?, workspace, true)?;
        let desktop = monitors
            .iter()
            .map(|mapped| {
                let monitor = &mapped.monitor;
                Bounds::new(monitor.x, monitor.y, monitor.width, monitor.height)
            })
            .reduce(Bounds::union)
            .ok_or(CHANGED)?;
        let single_monitor = monitors.len() == 1;
        for mapped in monitors {
            if let Some(crop) = Crop::within(area, mapped.viewport) {
                let monitor = mapped.monitor;
                let restore_token_path = restore_token_dir.map(|directory| {
                    directory.join(format!(
                        "{}_{}_{}x{}.token",
                        monitor.x, monitor.y, monitor.width, monitor.height
                    ))
                });
                return Ok(Self::Wayland {
                    monitor: CaptureViewport {
                        x: monitor.x,
                        y: monitor.y,
                        width: monitor.width,
                        height: monitor.height,
                    },
                    desktop,
                    single_monitor,
                    restore_token_path,
                    raster_width: mapped.viewport.width,
                    raster_height: mapped.viewport.height,
                    crop,
                });
            }
        }
        Err("No Wayland, selecione uma área dentro de um único monitor.".into())
    }

    pub(super) fn open(
        &self,
        commands: &mpsc::Receiver<RecordingAction>,
        fps: u32,
    ) -> Result<Option<(String, Option<WaylandStream>)>, String> {
        match self {
            Self::X11 {
                x,
                y,
                width,
                height,
            } => {
                let (end_x, end_y) = (x + width - 1, y + height - 1);
                Ok(Some((
                    format!(
                        "ximagesrc startx={x} starty={y} endx={end_x} endy={end_y} \
                     ! video/x-raw,width={width},height={height},framerate={fps}/1"
                    ),
                    None,
                )))
            }
            Self::Wayland {
                monitor,
                single_monitor,
                restore_token_path,
                raster_width,
                raster_height,
                crop,
                ..
            } => {
                let Some(stream) = tauri::async_runtime::block_on(open_wayland(
                    *monitor,
                    *single_monitor,
                    restore_token_path.as_deref(),
                    commands,
                ))?
                else {
                    return Ok(None);
                };
                let pipewire_source = match &stream {
                    WaylandStream::Mutter(stream) => format!("pipewiresrc path={}", stream.node),
                    WaylandStream::Portal(stream) => {
                        format!(
                            "pipewiresrc fd={} path={}",
                            stream.fd.as_raw_fd(),
                            stream.node
                        )
                    }
                };
                let Crop {
                    left,
                    top,
                    right,
                    bottom,
                } = crop;
                // Normalize the stream to the same pixel grid as the selection before cropping.
                let description = format!(
                    "{pipewire_source} do-timestamp=true always-copy=true keepalive-time=100 \
                     ! video/x-raw ! videoconvert ! videoscale add-borders=false \
                     ! video/x-raw,format=BGRx,width={raster_width},height={raster_height},pixel-aspect-ratio=1/1 \
                     ! videocrop left={left} top={top} right={right} bottom={bottom}"
                );
                Ok(Some((description, Some(stream))))
            }
        }
    }
}

fn x11_source(workspace: CaptureViewport, area: CaptureViewport) -> Result<Source, String> {
    let (connection, screen) =
        x11rb::connect(None).map_err(|error| format!("Falha ao acessar o X11: {error}"))?;
    let root = connection.setup().roots[screen].root;
    let monitors = connection
        .randr_get_monitors(root, true)
        .map_err(|error| error.to_string())?
        .reply()
        .map_err(|error| format!("Falha ao verificar os monitores X11: {error}"))?
        .monitors;
    if monitors.is_empty() {
        return Err(CHANGED.into());
    }
    let left = monitors.iter().map(|m| i32::from(m.x)).min().unwrap();
    let top = monitors.iter().map(|m| i32::from(m.y)).min().unwrap();
    let right = monitors
        .iter()
        .map(|m| i32::from(m.x) + i32::from(m.width))
        .max()
        .unwrap();
    let bottom = monitors
        .iter()
        .map(|m| i32::from(m.y) + i32::from(m.height))
        .max()
        .unwrap();
    if (right - left, bottom - top) != (workspace.width as i32, workspace.height as i32) {
        return Err(CHANGED.into());
    }
    let geometry = connection
        .get_geometry(root)
        .map_err(|error| error.to_string())?
        .reply()
        .map_err(|error| error.to_string())?;
    let x = u32::try_from(i64::from(left) + i64::from(area.x)).map_err(|_| CHANGED)?;
    let y = u32::try_from(i64::from(top) + i64::from(area.y)).map_err(|_| CHANGED)?;
    if x + area.width > u32::from(geometry.width) || y + area.height > u32::from(geometry.height) {
        return Err(CHANGED.into());
    }
    Ok(Source::X11 {
        x,
        y,
        width: area.width,
        height: area.height,
    })
}

pub(super) enum WaylandStream {
    Mutter(mutter::Stream),
    Portal(PortalStream),
}

async fn open_wayland(
    monitor: CaptureViewport,
    single_monitor: bool,
    restore_token_path: Option<&Path>,
    commands: &mpsc::Receiver<RecordingAction>,
) -> Result<Option<WaylandStream>, String> {
    let native = tokio::time::timeout(Duration::from_secs(5), mutter::open(monitor));
    match select(Box::pin(wait_for_finish(commands)), Box::pin(native)).await {
        Either::Left(_) => return Ok(None),
        Either::Right((result, _)) => {
            if let Some(stream) =
                result.map_err(|_| "O gravador do GNOME não respondeu a tempo.")??
            {
                return Ok(Some(WaylandStream::Mutter(stream)));
            }
        }
    }
    open_portal(monitor, single_monitor, restore_token_path, commands)
        .await
        .map(|stream| stream.map(WaylandStream::Portal))
}

async fn wait_for_finish(commands: &mpsc::Receiver<RecordingAction>) {
    loop {
        match commands.try_recv() {
            Ok(RecordingAction::Finish) | Err(mpsc::TryRecvError::Disconnected) => return,
            _ => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    }
}

pub(super) struct PortalStream {
    fd: OwnedFd,
    node: u32,
    session: Session<'static, Screencast<'static>>,
}

impl Drop for PortalStream {
    fn drop(&mut self) {
        tauri::async_runtime::block_on(close_portal(&self.session));
    }
}

async fn close_portal(session: &Session<'_, Screencast<'_>>) {
    let _ = tokio::time::timeout(Duration::from_secs(2), session.close()).await;
}

async fn open_portal(
    monitor: CaptureViewport,
    single_monitor: bool,
    restore_token_path: Option<&Path>,
    commands: &mpsc::Receiver<RecordingAction>,
) -> Result<Option<PortalStream>, String> {
    let portal_error =
        |error| format!("Não foi possível compartilhar a tela pelo portal do Wayland: {error}");
    let (portal, session) = tokio::time::timeout(Duration::from_secs(5), async {
        let portal = Screencast::new().await?;
        let session = portal.create_session().await?;
        Ok::<_, ashpd::Error>((portal, session))
    })
    .await
    .map_err(|_| "O portal do Wayland não respondeu a tempo.")?
    .map_err(portal_error)?;
    let share = async {
        let cursor = if portal
            .available_cursor_modes()
            .await?
            .contains(CursorMode::Embedded)
        {
            CursorMode::Embedded
        } else {
            CursorMode::Hidden
        };
        let restore_token_path = if portal.get_property::<u32>("version").await.unwrap_or(0) >= 4 {
            restore_token_path
        } else {
            None
        };
        let restore_token = restore_token_path.and_then(take_restore_token);
        let persistence = if restore_token_path.is_some() {
            PersistMode::ExplicitlyRevoked
        } else {
            PersistMode::DoNot
        };
        portal
            .select_sources(
                &session,
                cursor,
                SourceType::Monitor.into(),
                false,
                restore_token.as_deref(),
                persistence,
            )
            .await?
            .response()?;
        let response = portal.start(&session, None).await?.response()?;
        let [stream] = response.streams() else {
            return Ok(Err(WRONG_MONITOR));
        };
        if !matches_monitor(monitor, single_monitor, stream.position(), stream.size())
            || stream
                .source_type()
                .is_some_and(|kind| kind != SourceType::Monitor)
        {
            return Ok(Err(WRONG_MONITOR));
        }
        if let (Some(path), Some(token)) = (restore_token_path, response.restore_token()) {
            if let Err(error) = save_restore_token(path, token) {
                eprintln!(
                    "[LuminaShot][linux-recording] could not save monitor authorization: {error}"
                );
            }
        }
        let fd = portal.open_pipe_wire_remote(&session).await?;
        Ok::<_, ashpd::Error>(Ok((fd, stream.pipe_wire_node_id())))
    };
    let selection = match select(Box::pin(share), Box::pin(wait_for_finish(commands))).await {
        Either::Left((Ok(Ok(connection)), _)) => Ok(Some(connection)),
        Either::Left((Ok(Err(error)), _)) => Err(error.into()),
        Either::Left((Err(ashpd::Error::Response(ResponseError::Cancelled)), _))
        | Either::Right(_) => Ok(None),
        Either::Left((Err(error), _)) => Err(portal_error(error)),
    };
    if let Ok(Some((fd, node))) = selection {
        return Ok(Some(PortalStream { fd, node, session }));
    }
    close_portal(&session).await;
    selection.map(|_| None)
}

fn take_restore_token(path: &Path) -> Option<String> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
        .open(path)
        .ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.uid() != geteuid().as_raw() || metadata.mode() & 0o077 != 0 {
        return None;
    }
    // The portal replaces a token after each use. Only one caller may consume it.
    fs::remove_file(path).ok()?;
    let mut token = String::new();
    file.take((MAX_RESTORE_TOKEN_BYTES + 1) as u64)
        .read_to_string(&mut token)
        .ok()?;
    (!token.is_empty() && token.len() <= MAX_RESTORE_TOKEN_BYTES).then_some(token)
}

fn save_restore_token(path: &Path, token: &str) -> io::Result<()> {
    if token.is_empty() || token.len() > MAX_RESTORE_TOKEN_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    DirBuilder::new()
        .mode(0o700)
        .recursive(true)
        .create(directory)?;
    let metadata = fs::symlink_metadata(directory)?;
    if !metadata.is_dir() || metadata.uid() != geteuid().as_raw() || metadata.mode() & 0o077 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(token.as_bytes())?;
    file.persist(path)?;
    Ok(())
}

fn matches_monitor(
    monitor: CaptureViewport,
    single_monitor: bool,
    position: Option<(i32, i32)>,
    size: Option<(i32, i32)>,
) -> bool {
    position.map_or(single_monitor, |position| {
        position == (monitor.x, monitor.y)
    }) && size.is_none_or(|size| size == (monitor.width as i32, monitor.height as i32))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crops_in_workspace_pixels_and_rejects_regions_crossing_monitors() {
        let monitor = CaptureViewport {
            x: 1920,
            y: 125,
            width: 2560,
            height: 1440,
        };
        let selected = CaptureViewport {
            x: 1930,
            y: 145,
            width: 401,
            height: 301,
        };
        assert_eq!(
            Crop::within(selected, monitor),
            Some(Crop {
                left: 10,
                top: 20,
                right: 2149,
                bottom: 1119
            })
        );
        assert!(Crop::within(
            CaptureViewport {
                x: 1919,
                ..selected
            },
            monitor
        )
        .is_none());
    }

    #[test]
    fn restores_each_monitor_with_its_latest_single_use_token() {
        let directory = tempfile::tempdir().unwrap();
        let left = directory.path().join("tokens/-1920_0_1920x1080.token");
        let right = directory.path().join("tokens/0_0_1920x1080.token");

        save_restore_token(&left, "left").unwrap();
        save_restore_token(&right, "right").unwrap();
        assert_eq!(take_restore_token(&left).as_deref(), Some("left"));
        assert_eq!(take_restore_token(&left), None);
        save_restore_token(&left, "renewed").unwrap();
        assert_eq!(take_restore_token(&right).as_deref(), Some("right"));
        assert_eq!(take_restore_token(&left).as_deref(), Some("renewed"));
    }

    #[test]
    fn requires_a_matching_portal_monitor_when_multiple_displays_exist() {
        let monitor = CaptureViewport {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };
        assert!(matches_monitor(
            monitor,
            false,
            Some((-1920, 0)),
            Some((1920, 1080))
        ));
        assert!(!matches_monitor(
            monitor,
            false,
            Some((0, 0)),
            Some((1920, 1080))
        ));
        assert!(!matches_monitor(monitor, false, None, Some((1920, 1080))));
        assert!(matches_monitor(monitor, true, None, None));
    }
}
