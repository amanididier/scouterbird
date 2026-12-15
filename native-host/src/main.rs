use keyring::Entry;
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

const SERVICE: &str = "app.scouterbird.desktop";
const USER: &str = "browser-bridge-token";
const BRIDGE: &str = "127.0.0.1:17381";

fn allowed_route(path: &str) -> bool {
    path == "/browser-context" || path == "/browser-tabs" || path == "/browser-command-poll" || path == "/browser-command-result"
}

fn read_message(input: &mut impl Read) -> io::Result<Option<Value>> {
    let mut size = [0u8; 4];
    match input.read_exact(&mut size) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let len = u32::from_le_bytes(size) as usize;
    if len == 0 || len > 4 * 1024 * 1024 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "message size is invalid"));
    }
    let mut body = vec![0; len];
    input.read_exact(&mut body)?;
    serde_json::from_slice(&body).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

fn write_message(output: &mut impl Write, value: &Value) -> io::Result<()> {
    let body = serde_json::to_vec(value)?;
    output.write_all(&(body.len() as u32).to_le_bytes())?;
    output.write_all(&body)?;
    output.flush()
}

fn forward(value: &Value) -> Result<Value, String> {
    if value.get("type").and_then(Value::as_str) != Some("bridge_request") {
        return Err("Unsupported native messaging request".into());
    }
    let id = value.get("id").and_then(Value::as_str).filter(|v| v.len() <= 100)
        .ok_or_else(|| "Request ID is missing".to_string())?;
    let path = value.get("path").and_then(Value::as_str)
        .filter(|p| allowed_route(p))
        .ok_or_else(|| "Bridge route is not allowed".to_string())?;
    let payload = value.get("payload").ok_or_else(|| "Request payload is missing".to_string())?;
    if (path == "/browser-context" || path == "/browser-tabs") && payload.get("tabs").and_then(Value::as_array).is_none() {
        return Err("Request has no tab context".into());
    }
    if !payload.is_object() { return Err("Request payload must be an object".into()); }

    // The secret is stored in the OS credential vault by ScouterBird. It is
    // never sent to the extension or exposed to website JavaScript.
    let token = Entry::new(SERVICE, USER).map_err(|e| e.to_string())?
        .get_password().map_err(|_| "Open ScouterBird desktop first to pair the browser companion".to_string())?;
    if token.len() < 64 || token.len() > 256 {
        return Err("The desktop bridge credential is invalid".into());
    }
    let mut forwarded = payload.clone();
    if let Some(object) = forwarded.as_object_mut() {
        object.insert("eventId".into(), payload.get("eventId").cloned().unwrap_or(Value::String(id.to_string())));
    } else {
        return Err("Request payload must be an object".into());
    }
    let body = serde_json::to_vec(&forwarded).map_err(|e| e.to_string())?;

    let mut stream = TcpStream::connect(BRIDGE).map_err(|_| "ScouterBird desktop bridge is not running".to_string())?;
    stream.set_read_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    stream.set_write_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    write!(stream,
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    ).map_err(|e| e.to_string())?;
    stream.write_all(&body).map_err(|e| e.to_string())?;
    let mut response = String::new();
    stream.read_to_string(&mut response).map_err(|e| e.to_string())?;
    let (headers, response_body) = response.split_once("\r\n\r\n")
        .ok_or_else(|| "Desktop returned an invalid bridge response".to_string())?;
    let status = headers.lines().next().unwrap_or_default();
    if !status.contains(" 200 ") {
        return Err(if status.contains(" 401 ") { "Desktop rejected the browser companion credential".into() }
            else { format!("Desktop bridge request failed: {status}") });
    }
    serde_json::from_str(response_body).map_err(|e| format!("Desktop response was invalid: {e}"))
}

fn main() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut input = stdin.lock();
    let mut output = stdout.lock();
    loop {
        match read_message(&mut input) {
            Ok(Some(value)) => {
                let id = value.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                let reply = match forward(&value) {
                    Ok(result) => json!({"id":id,"ok":true,"acknowledged":result.get("acknowledged").and_then(Value::as_bool).unwrap_or(false),"result":result}),
                    Err(error) => json!({"id":id,"ok":false,"error":error}),
                };
                if write_message(&mut output, &reply).is_err() { break; }
            }
            Ok(None) => break,
            Err(error) => {
                let _ = write_message(&mut output, &json!({"ok":false,"error":error.to_string()}));
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{allowed_route, read_message, write_message};
    use serde_json::json;
    use std::io::Cursor;

    #[test]
    fn only_browser_context_routes_are_allowed() {
        assert!(allowed_route("/browser-context"));
        assert!(allowed_route("/browser-tabs"));
        assert!(allowed_route("/browser-command-poll"));
        assert!(allowed_route("/browser-command-result"));
        assert!(!allowed_route("/health"));
        assert!(!allowed_route("/"));
        assert!(!allowed_route("/browser-context/../health"));
    }

    #[test]
    fn native_message_frame_round_trips() {
        let original = json!({"type":"bridge_request","id":"test-id","path":"/browser-tabs"});
        let mut frame = Vec::new();
        write_message(&mut frame, &original).unwrap();
        let decoded = read_message(&mut Cursor::new(frame)).unwrap().unwrap();
        assert_eq!(decoded, original);
    }

    #[test]
    fn oversized_native_message_is_rejected_before_body_read() {
        let frame = (4_194_305u32).to_le_bytes();
        let error = read_message(&mut Cursor::new(frame)).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
    }
}
