//! Local WebSocket endpoint for external controllers (the Python BCI process).
//!
//! This is transport only. Inbound text frames are forwarded to the frontend
//! untouched as `brainos://inbound` events, where the command adapter parses
//! them; outbound messages from the frontend are broadcast to every client.
//! Nothing here knows what a BrainCommand is.

use std::sync::atomic::{AtomicU16, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::{header::ORIGIN, HeaderMap, StatusCode};
use tokio_tungstenite::tungstenite::Message;

const INBOUND_EVENT: &str = "brainos://inbound";
const STATUS_EVENT: &str = "brainos://socket-status";

pub struct SocketHub {
    outbound: broadcast::Sender<String>,
    clients: AtomicUsize,
    /// 0 while not listening.
    port: AtomicU16,
    error: Mutex<Option<String>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocketStatus {
    listening: bool,
    port: u16,
    clients: usize,
    error: Option<String>,
}

impl SocketHub {
    pub fn new() -> Self {
        let (outbound, _) = broadcast::channel(256);
        Self {
            outbound,
            clients: AtomicUsize::new(0),
            port: AtomicU16::new(0),
            error: Mutex::new(None),
        }
    }

    fn status(&self) -> SocketStatus {
        let port = self.port.load(Ordering::Relaxed);
        SocketStatus {
            listening: port != 0,
            port,
            clients: self.clients.load(Ordering::Relaxed),
            error: self.error.lock().ok().and_then(|e| e.clone()),
        }
    }
}

fn emit_status(app: &AppHandle, hub: &SocketHub) {
    let _ = app.emit(STATUS_EVENT, hub.status());
}

/// Binds to localhost only: this endpoint can drive the whole shell.
pub fn spawn_server(app: AppHandle, hub: Arc<SocketHub>, port: u16) {
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(("127.0.0.1", port)).await {
            Ok(listener) => listener,
            Err(e) => {
                if let Ok(mut error) = hub.error.lock() {
                    *error = Some(format!("Port {port} unavailable: {e}"));
                }
                emit_status(&app, &hub);
                return;
            }
        };
        hub.port.store(port, Ordering::Relaxed);
        emit_status(&app, &hub);

        while let Ok((stream, _)) = listener.accept().await {
            tauri::async_runtime::spawn(serve_client(app.clone(), hub.clone(), stream));
        }
    });
}

/// True when the connection comes from a web page. Browsers let any page open
/// a socket to 127.0.0.1 and always send `Origin`; the real controllers
/// (scripts, the decoder process) are not browsers and send none. A page must
/// not drive the shell, which can install apps.
fn from_a_browser(headers: &HeaderMap) -> bool {
    headers.contains_key(ORIGIN)
}

fn refuse_browsers(request: &Request, response: Response) -> Result<Response, ErrorResponse> {
    if !from_a_browser(request.headers()) {
        return Ok(response);
    }
    let mut refusal = ErrorResponse::new(Some("Web pages may not use this endpoint".to_string()));
    *refusal.status_mut() = StatusCode::FORBIDDEN;
    Err(refusal)
}

async fn serve_client(app: AppHandle, hub: Arc<SocketHub>, stream: TcpStream) {
    let Ok(socket) = tokio_tungstenite::accept_hdr_async(stream, refuse_browsers).await else {
        return;
    };
    let (mut sink, mut source) = socket.split();
    let mut outbound = hub.outbound.subscribe();

    hub.clients.fetch_add(1, Ordering::Relaxed);
    emit_status(&app, &hub);

    loop {
        tokio::select! {
            incoming = source.next() => match incoming {
                Some(Ok(message)) if message.is_text() => {
                    if let Ok(text) = message.into_text() {
                        let _ = app.emit(INBOUND_EVENT, text.as_str());
                    }
                }
                Some(Ok(message)) if message.is_close() => break,
                Some(Ok(_)) => {}
                Some(Err(_)) | None => break,
            },
            outgoing = outbound.recv() => match outgoing {
                Ok(text) => {
                    if sink.send(Message::text(text)).await.is_err() {
                        break;
                    }
                }
                // A slow client missed some messages; keep it connected.
                Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(broadcast::error::RecvError::Closed) => break,
            },
        }
    }

    hub.clients.fetch_sub(1, Ordering::Relaxed);
    emit_status(&app, &hub);
}

#[tauri::command]
pub fn socket_status(hub: State<'_, Arc<SocketHub>>) -> SocketStatus {
    hub.status()
}

#[tauri::command]
pub fn socket_broadcast(hub: State<'_, Arc<SocketHub>>, message: String) {
    // No receivers just means no clients are connected.
    let _ = hub.outbound.send(message);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(origin: Option<&str>) -> HeaderMap {
        let mut map = HeaderMap::new();
        if let Some(origin) = origin {
            map.insert(ORIGIN, origin.parse().unwrap());
        }
        map
    }

    #[test]
    fn a_client_without_an_origin_is_not_a_browser() {
        assert!(!from_a_browser(&headers(None)));
    }

    #[test]
    fn any_origin_is_a_browser() {
        for origin in ["https://example.com", "http://localhost:1420", "null"] {
            assert!(from_a_browser(&headers(Some(origin))), "{origin}");
        }
    }
}
