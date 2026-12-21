// Copyright (c) 2026. Licensed under AGPLv3.
//
// Windows Hello for App Lock's biometric unlock: the desktop side of
// src/lib/biometrics.ts. Hello is whatever the user set up in Windows (face,
// fingerprint, or the Windows PIN as its fallback).
//
// The encryption PIN that biometric unlock hands to the unlock flow is kept in
// Credential Manager, like the auto-unlock key in storage/keys.rs.
//
// Other desktops (Linux) have no biometric unlock: bio_is_available says no,
// so App Lock's switch hides itself. The credential commands still work there
// (the system keyring), so the module's shape is the same everywhere.

#[cfg(windows)]
use tauri::WebviewWindow;
#[cfg(windows)]
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
#[cfg(windows)]
use windows::Win32::Foundation::HWND;
#[cfg(windows)]
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
#[cfg(windows)]
use windows::core::{HSTRING, factory};
#[cfg(windows)]
use windows_future::IAsyncOperation;

use crate::keyring_store;

const KEYRING_USER: &str = "biometric_pin";

/// True when Windows Hello is set up on this PC for this user.
#[cfg(windows)]
#[tauri::command]
pub async fn bio_is_available() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        UserConsentVerifier::CheckAvailabilityAsync()
            .and_then(|op| op.join())
            .map(|a| a == UserConsentVerifierAvailability::Available)
            .unwrap_or(false)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Shows the Windows Hello prompt over the app window. Ok only when the user
/// passed it; cancelling or failing is an error, so the lock screen stays up.
#[cfg(windows)]
#[tauri::command]
pub async fn bio_verify(window: WebviewWindow, reason: String) -> Result<(), String> {
    // HWND holds a raw pointer, which can't cross into the blocking thread.
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let result = tauri::async_runtime::spawn_blocking(move || -> windows::core::Result<UserConsentVerificationResult> {
        let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
        // The ForWindow variant parents the prompt to our window. The plain
        // RequestVerificationAsync is for UWP apps and opens behind a desktop window.
        let op: IAsyncOperation<UserConsentVerificationResult> = unsafe {
            interop.RequestVerificationForWindowAsync(HWND(hwnd as *mut _), &HSTRING::from(reason))
        }?;
        op.join()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("Windows Hello failed: {e}"))?;

    log::info!("Windows Hello result: {result:?}");
    match result {
        UserConsentVerificationResult::Verified => Ok(()),
        UserConsentVerificationResult::Canceled => Err("Cancelled".into()),
        UserConsentVerificationResult::RetriesExhausted => Err("Too many attempts".into()),
        UserConsentVerificationResult::DeviceBusy => Err("Windows Hello is busy".into()),
        UserConsentVerificationResult::NotConfiguredForUser => Err("Windows Hello is not set up".into()),
        UserConsentVerificationResult::DisabledByPolicy => Err("Windows Hello is turned off by policy".into()),
        _ => Err("Windows Hello is not available".into()),
    }
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn bio_is_available() -> Result<bool, String> {
    Ok(false)
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn bio_verify(reason: String) -> Result<(), String> {
    let _ = reason;
    Err("Biometric unlock is not available on this system".into())
}

// (async): the keyring can wait for the user on Linux, which must not freeze the window.
#[tauri::command(async)]
pub fn bio_set_credential(pin: String) -> Result<(), String> {
    keyring_store::set(KEYRING_USER, &pin).map_err(|e| format!("Could not save the PIN to the system keyring: {e}"))
}

#[tauri::command(async)]
pub fn bio_get_credential() -> Result<String, String> {
    keyring_store::get(KEYRING_USER)
        .map(|pin| pin.to_string())
        .map_err(|e| format!("No PIN stored for biometric unlock: {e}"))
}

#[tauri::command(async)]
pub fn bio_delete_credential() -> Result<(), String> {
    keyring_store::delete(KEYRING_USER).map_err(|e| format!("Could not delete the stored PIN: {e}"))
}
