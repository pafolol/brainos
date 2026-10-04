//! Suggestions from a language model: what the user might want next, given
//! what is on screen.
//!
//! The API key lives in the operating system's keychain and the request is
//! made from here, so the key never reaches the webview. Everything about
//! the request except its two texts is fixed below, so a compromised webview
//! cannot use the key for anything but a small suggestion call.

use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};

const SERVICE: &str = "brainos";
const ACCOUNT: &str = "openai";
const ENDPOINT: &str = "https://api.openai.com/v1/responses";
const MODEL: &str = "gpt-5.6-luna";
/// Covers the model's reasoning as well as the three short suggestions.
const MAX_OUTPUT_TOKENS: u32 = 400;
/// Instructions and situation together; a screen's worth of description.
const MAX_INPUT_BYTES: usize = 8 * 1024;
const TIMEOUT: Duration = Duration::from_secs(8);

/// The key as last read or written in this run: `None` until the keychain
/// has been asked, `Some(None)` when it had no key or would not give it.
/// Reading the keychain can put a permission prompt in front of the user, so
/// it happens once, and only when a suggestion is actually wanted.
static KEY: Mutex<Option<Option<String>>> = Mutex::new(None);

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

fn key() -> Result<String, String> {
    let mut cached = KEY.lock().map_err(|e| e.to_string())?;
    if cached.is_none() {
        *cached = Some(entry().and_then(|e| e.get_password().map_err(|e| e.to_string())).ok());
    }
    cached.clone().flatten().ok_or_else(|| "No key is available".into())
}

fn remember(key: Option<String>) {
    if let Ok(mut cached) = KEY.lock() {
        *cached = Some(key);
    }
}

#[tauri::command]
pub fn suggest_key_set(key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("The key is empty".into());
    }
    entry()?.set_password(key).map_err(|e| e.to_string())?;
    remember(Some(key.to_owned()));
    Ok(())
}

#[tauri::command]
pub fn suggest_key_clear() -> Result<(), String> {
    remember(None);
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Every move takes one argument, so one shape serves every module.
fn schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["suggestions"],
        "properties": {
            "suggestions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["move", "arg", "label"],
                    "properties": {
                        "move": { "type": "string" },
                        "arg": { "type": "string" },
                        "label": { "type": "string" }
                    }
                }
            }
        }
    })
}

/// The text of the model's answer: the first `output_text` part of a message.
fn output_text(response: &Value) -> Option<&str> {
    response["output"].as_array()?.iter().find_map(|item| {
        item["content"]
            .as_array()?
            .iter()
            .find(|part| part["type"] == "output_text")?["text"]
            .as_str()
    })
}

/// Resolves to the model's answer as JSON text: `{"suggestions":[…]}`.
#[tauri::command]
pub async fn suggest(instructions: String, situation: String) -> Result<String, String> {
    if instructions.len() + situation.len() > MAX_INPUT_BYTES {
        return Err("The situation is too long to send".into());
    }
    let key = key()?;
    let body = json!({
        "model": MODEL,
        "instructions": instructions,
        "input": situation,
        "reasoning": { "effort": "low" },
        "max_output_tokens": MAX_OUTPUT_TOKENS,
        "store": false,
        "text": { "format": { "type": "json_schema", "name": "suggestions", "strict": true, "schema": schema() } }
    });
    let response = reqwest::Client::new()
        .post(ENDPOINT)
        .timeout(TIMEOUT)
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status();
    let reply: Value = response.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let message = reply["error"]["message"].as_str().unwrap_or("request failed");
        return Err(format!("{status}: {message}"));
    }
    output_text(&reply).map(str::to_owned).ok_or_else(|| "The model gave no answer".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_answer_after_a_reasoning_item() {
        let reply = json!({ "output": [
            { "type": "reasoning", "summary": [] },
            { "type": "message", "content": [{ "type": "output_text", "text": "{\"suggestions\":[]}" }] }
        ]});
        assert_eq!(output_text(&reply), Some("{\"suggestions\":[]}"));
        assert_eq!(output_text(&json!({ "output": [] })), None);
    }
}
