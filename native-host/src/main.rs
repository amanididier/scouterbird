use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::path::PathBuf;

fn token_path() -> PathBuf {
    dirs::config_dir().unwrap_or_else(|| PathBuf::from(".")).join("ScouterBird").join("bridge.token")
}
fn read_message(input: &mut impl Read) -> io::Result<Option<Value>> {
    let mut size = [0u8; 4];
    match input.read_exact(&mut size) { Ok(()) => {}, Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None), Err(e) => return Err(e) }
    let len = u32::from_le_bytes(size) as usize;
    if len > 8_000_000 { return Err(io::Error::new(io::ErrorKind::InvalidData, "message too large")); }
    let mut body = vec![0; len]; input.read_exact(&mut body)?;
    serde_json::from_slice(&body).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}
fn write_message(output: &mut impl Write, value: &Value) -> io::Result<()> {
    let body = serde_json::to_vec(value).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    output.write_all(&(body.len() as u32).to_le_bytes())?; output.write_all(&body)?; output.flush()
}
fn forward(value: &Value) -> Result<(), String> {
    let token = std::fs::read_to_string(token_path()).map_err(|_| "ScouterBird desktop app is not installed or has not been opened yet".to_string())?;
    let body = serde_json::to_vec(&json!({"token":token.trim(),"payload":value.get("payload").cloned().unwrap_or(Value::Null)})).map_err(|e|e.to_string())?;
    let mut stream = TcpStream::connect("127.0.0.1:47821").map_err(|_|"Open ScouterBird desktop app first".to_string())?;
    write!(stream,"POST /browser-context HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).map_err(|e|e.to_string())?;
    stream.write_all(&body).map_err(|e|e.to_string())?;
    stream.shutdown(Shutdown::Write).map_err(|e|e.to_string())?;
    let mut response=String::new(); stream.read_to_string(&mut response).map_err(|e|e.to_string())?;
    if response.starts_with("HTTP/1.1 200") {Ok(())} else {Err("ScouterBird did not accept the browser context".into())}
}
fn main() {
    let stdin=io::stdin();let stdout=io::stdout();let mut input=stdin.lock();let mut output=stdout.lock();
    loop { match read_message(&mut input) { Ok(Some(value)) => { let result=forward(&value);let reply=match result {Ok(())=>json!({"ok":true}),Err(e)=>json!({"ok":false,"error":e})};if write_message(&mut output,&reply).is_err(){break;} }, Ok(None)=>break, Err(e)=>{let _=write_message(&mut output,&json!({"ok":false,"error":e.to_string()}));break;} } }
}