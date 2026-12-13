use std::{collections::HashMap, time::Duration};

use futures_util::StreamExt;
use gtk::gio::{prelude::SettingsExt, Settings, SettingsSchemaSource};
use zbus::{
    fdo::DBusProxy,
    names::BusName,
    zvariant::{OwnedObjectPath, Value},
    Connection, Proxy,
};

use crate::models::CaptureViewport;

const SERVICE: &str = "org.gnome.Mutter.ScreenCast";
const PATH: &str = "/org/gnome/Mutter/ScreenCast";
const SESSION_INTERFACE: &str = "org.gnome.Mutter.ScreenCast.Session";
const STREAM_INTERFACE: &str = "org.gnome.Mutter.ScreenCast.Stream";

pub(super) struct Stream {
    pub(super) node: u32,
    session: Proxy<'static>,
}

impl Drop for Stream {
    fn drop(&mut self) {
        tauri::async_runtime::block_on(async {
            let _ = tokio::time::timeout(
                Duration::from_secs(2),
                self.session.call::<_, _, ()>("Stop", &()),
            )
            .await;
        });
    }
}

pub(super) async fn open(monitor: CaptureViewport) -> Result<Option<Stream>, String> {
    open_session(monitor)
        .await
        .map_err(|error| format!("Falha ao iniciar a captura no GNOME: {error}"))
}

async fn open_session(monitor: CaptureViewport) -> zbus::Result<Option<Stream>> {
    // Mutter closes the session on disconnect, including when startup is cancelled.
    let connection = Connection::session().await?;
    let bus = DBusProxy::new(&connection).await?;
    if !bus
        .name_has_owner(BusName::try_from("org.gnome.Shell")?)
        .await?
    {
        return Ok(None);
    }
    let owner = bus.get_name_owner(BusName::try_from(SERVICE)?).await?;
    if recording_disabled() {
        return Err(zbus::Error::Failure(
            "O GNOME desativou o salvamento de gravações.".into(),
        ));
    }

    let screencast = Proxy::new(&connection, owner.clone(), PATH, SERVICE).await?;
    let session_path: OwnedObjectPath = screencast
        .call("CreateSession", &HashMap::<&str, Value>::new())
        .await?;
    let session = Proxy::new_owned(
        connection.clone(),
        owner.clone(),
        session_path,
        SESSION_INTERFACE,
    )
    .await?;

    // Use the monitor's logical bounds. The pipeline crops on the selection's raster grid.
    let invalid_size = |_| zbus::Error::Failure("Dimensões inválidas do monitor.".into());
    let width = i32::try_from(monitor.width).map_err(invalid_size)?;
    let height = i32::try_from(monitor.height).map_err(invalid_size)?;
    let options = HashMap::from([
        ("cursor-mode", Value::from(1_u32)),
        ("is-recording", Value::from(true)),
    ]);
    let stream_path: OwnedObjectPath = session
        .call(
            "RecordArea",
            &(monitor.x, monitor.y, width, height, options),
        )
        .await?;
    let stream = Proxy::new(&connection, owner, stream_path, STREAM_INTERFACE).await?;
    let mut ready = stream.receive_signal("PipeWireStreamAdded").await?;
    session.call::<_, _, ()>("Start", &()).await?;
    let message = ready
        .next()
        .await
        .ok_or_else(|| zbus::Error::Failure("O fluxo PipeWire do GNOME foi encerrado.".into()))?;
    let node = message.body().deserialize::<u32>()?;
    Ok(Some(Stream { node, session }))
}

fn recording_disabled() -> bool {
    const SCHEMA: &str = "org.gnome.desktop.lockdown";
    const KEY: &str = "disable-save-to-disk";
    SettingsSchemaSource::default()
        .and_then(|source| source.lookup(SCHEMA, true))
        .is_some_and(|schema| schema.has_key(KEY) && Settings::new(SCHEMA).boolean(KEY))
}
