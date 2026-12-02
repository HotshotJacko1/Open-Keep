// Copyright (c) 2026. Licensed under AGPLv3.
//
// Whether this copy is the Microsoft Store (MSIX) package rather than the
// `.exe` install. The Store version gets updates from the Store and declares
// openkeep:// in its manifest; the `.exe` version updates itself
// (src/lib/desktop-updater.ts) and keeps its own link registration
// (link_repair.rs).

/// True when running from an MSIX package (the Microsoft Store version).
#[cfg(windows)]
pub fn is_packaged() -> bool {
    use windows::Win32::Foundation::APPMODEL_ERROR_NO_PACKAGE;
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
    let mut length = 0u32;
    // With no buffer this only asks for the name's length; an unpackaged
    // process gets APPMODEL_ERROR_NO_PACKAGE instead.
    let result = unsafe { GetCurrentPackageFullName(&mut length, None) };
    result != APPMODEL_ERROR_NO_PACKAGE
}

#[cfg(not(windows))]
pub fn is_packaged() -> bool {
    false
}

/// The package family name, which stays the same across updates (the full name
/// has the version in it). None when this isn't the Store version.
#[cfg(windows)]
pub fn family_name() -> Option<String> {
    use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS};
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
    use windows::core::PWSTR;
    let mut length = 0u32;
    if unsafe { GetCurrentPackageFamilyName(&mut length, None) } != ERROR_INSUFFICIENT_BUFFER {
        return None;
    }
    let mut buffer = vec![0u16; length as usize];
    if unsafe { GetCurrentPackageFamilyName(&mut length, Some(PWSTR(buffer.as_mut_ptr()))) } != ERROR_SUCCESS {
        return None;
    }
    // The length counts the terminating null.
    String::from_utf16(buffer.get(..(length as usize).checked_sub(1)?)?).ok()
}

#[cfg(not(windows))]
pub fn family_name() -> Option<String> {
    None
}

#[tauri::command]
pub fn desktop_is_store_package() -> bool {
    is_packaged()
}
