use std::ffi::c_void;
use std::fs;
use std::os::windows::{ffi::OsStrExt, fs::MetadataExt};
use std::path::{Component, Path, Prefix};
use std::ptr::{null, null_mut, NonNull};

use windows_sys::core::{IUnknown_Vtbl, BOOL, GUID, HRESULT};
use windows_sys::Win32::Foundation::{
    ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS, MAX_PATH,
};
use windows_sys::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetDriveTypeW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW,
    FILE_ATTRIBUTE_REPARSE_POINT,
};
use windows_sys::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED,
};
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows_sys::Win32::System::WindowsProgramming::DRIVE_FIXED;
use windows_sys::Win32::UI::Shell::{
    FileOperation, SHCreateItemFromParsingName, SHQueryRecycleBinW, FOFX_EARLYFAILURE,
    FOFX_RECYCLEONDELETE, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHQUERYRBINFO,
};

use super::{
    check_recycle_eligibility, recycle_entry_bytes, BIN_UNAVAILABLE, FIXED_DRIVE_REQUIRED,
};

const BIT_BUCKET: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket";
const EXPLORER_POLICY: &str = r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer";
const MIB: u64 = 1024 * 1024;

pub(super) fn move_path(path: &Path) -> Result<(), String> {
    // Refuse UNC and mapped network paths before asking the shell or scanning the item.
    require_fixed_drive(path)?;
    let source = shell_source(path)?;
    let volume = volume_root(&source)?;
    let fixed = unsafe { GetDriveTypeW(volume.as_ptr()) } == DRIVE_FIXED;
    if !fixed {
        return Err(FIXED_DRIVE_REQUIRED.to_owned());
    }

    let mut info = SHQUERYRBINFO {
        cbSize: size_of::<SHQUERYRBINFO>() as u32,
        ..Default::default()
    };
    let bin_present = unsafe { SHQueryRecycleBinW(volume.as_ptr(), &mut info) } >= 0;
    if !bin_present {
        return Err(BIN_UNAVAILABLE.to_owned());
    }

    let size = item_size(path)?;
    let (nuke_on_delete, capacity) = recycle_settings(&volume)?;
    check_recycle_eligibility(fixed, bin_present, nuke_on_delete, capacity, size)?;
    recycle(&source)
}

fn require_fixed_drive(path: &Path) -> Result<(), String> {
    let drive = match path.components().next() {
        Some(Component::Prefix(prefix)) if path.has_root() => match prefix.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => Some(letter),
            _ => None,
        },
        _ => None,
    };
    let fixed = drive.is_some_and(|letter| {
        let root = [u16::from(letter), b':' as u16, b'\\' as u16, 0];
        unsafe { GetDriveTypeW(root.as_ptr()) == DRIVE_FIXED }
    });
    if fixed {
        Ok(())
    } else {
        Err(FIXED_DRIVE_REQUIRED.to_owned())
    }
}

fn shell_source(path: &Path) -> Result<Vec<u16>, String> {
    // Shell parsing uses a DOS path. Refuse names whose meaning could change when the
    // canonical path loses its verbatim prefix, and paths beyond the shell's legacy limit.
    let mut source: Vec<u16> = path.as_os_str().encode_wide().collect();
    const VERBATIM: [u16; 4] = [92, 92, 63, 92];
    if source.starts_with(&VERBATIM) {
        source.drain(..VERBATIM.len());
    }
    if source.len() >= MAX_PATH as usize
        || path.components().skip(2).any(|component| {
            let name = component.as_os_str().to_string_lossy();
            name.ends_with(['.', ' ']) || name.contains(['*', '?', ':', '\0'])
        })
    {
        return Err("The path cannot be safely passed to the system Recycle Bin".to_owned());
    }
    source.push(0);
    Ok(source)
}

fn volume_root(source: &[u16]) -> Result<[u16; MAX_PATH as usize], String> {
    // A drive can contain a volume mounted at a directory. Query that volume's own settings.
    let mut root = [0; MAX_PATH as usize];
    let ok = unsafe { GetVolumePathNameW(source.as_ptr(), root.as_mut_ptr(), MAX_PATH) };
    if ok == 0 {
        return Err("Could not identify the item's volume".to_owned());
    }
    let end = root
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(root.len());
    let separator = &[u16::from(b'\\')];
    let mount = &root[..end];
    let path = source.strip_suffix(&[0]).unwrap_or(source);
    if path == mount || mount.strip_suffix(separator) == Some(path) {
        return Err("A volume root cannot be moved to the system Recycle Bin".to_owned());
    }
    Ok(root)
}

fn item_size(path: &Path) -> Result<u64, String> {
    // Recycle Bin moves links themselves. Keep both root and nested link targets out of the scan.
    walkdir::WalkDir::new(path)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .try_fold(0_u64, |total, entry| {
            let entry = entry.map_err(|error| error.to_string())?;
            let metadata = fs::symlink_metadata(entry.path()).map_err(|error| error.to_string())?;
            let bytes = recycle_entry_bytes(
                metadata.file_type().is_symlink(),
                metadata.is_dir(),
                metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0,
                metadata.len(),
            );
            total
                .checked_add(bytes)
                .ok_or_else(|| "The item is too large for the system Recycle Bin".to_owned())
        })
}

fn recycle_settings(volume: &[u16]) -> Result<(bool, u64), String> {
    let mut name = [0; MAX_PATH as usize];
    let ok =
        unsafe { GetVolumeNameForVolumeMountPointW(volume.as_ptr(), name.as_mut_ptr(), MAX_PATH) };
    if ok == 0 {
        return Err("Could not identify the volume's Recycle Bin settings".to_owned());
    }
    let end = name
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(name.len());
    let name = String::from_utf16_lossy(&name[..end]);
    let guid = name
        .strip_prefix(r"\\?\Volume")
        .and_then(|id| id.strip_suffix('\\'))
        .filter(|id| id.starts_with('{') && id.ends_with('}'))
        .ok_or("Could not read the volume GUID")?;
    let key = format!(r"{BIT_BUCKET}\Volume\{guid}");
    let nuke = registry_dword(EXPLORER_POLICY, "NoRecycleFiles")?.unwrap_or(0) != 0
        || registry_dword(BIT_BUCKET, "NukeOnDelete")?.unwrap_or(0) != 0
        || registry_dword(&key, "NukeOnDelete")?.unwrap_or(0) != 0;
    let capacity = match registry_dword(&key, "MaxCapacity")? {
        Some(mib) => u64::from(mib) * MIB,
        None => {
            let mut total_bytes = 0;
            let ok = unsafe {
                GetDiskFreeSpaceExW(volume.as_ptr(), null_mut(), &mut total_bytes, null_mut())
            };
            if ok == 0 {
                return Err("Could not read the volume's capacity".to_owned());
            }
            total_bytes / 20
        }
    };
    Ok((nuke, capacity))
}

fn wide_string(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn registry_dword(key: &str, value: &str) -> Result<Option<u32>, String> {
    let key = wide_string(key);
    let value = wide_string(value);
    let mut data = 0_u32;
    let mut size = size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_DWORD,
            null_mut(),
            (&mut data as *mut u32).cast(),
            &mut size,
        )
    };
    match status {
        ERROR_SUCCESS if size == size_of::<u32>() as u32 => Ok(Some(data)),
        ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(None),
        _ => Err(format!(
            "Could not read the Recycle Bin setting (code {status})"
        )),
    }
}

// windows-sys exposes the coclass, flags, and IUnknown, but does not wrap IFileOperation.
// Slots follow the COM interface order. Only the four called slots need typed signatures.
#[repr(C)]
struct FileOperationVtable {
    unknown: IUnknown_Vtbl,
    advise_and_unadvise: [*const c_void; 2],
    set_operation_flags: unsafe extern "system" fn(*mut c_void, u32) -> HRESULT,
    progress_and_transfer_methods: [*const c_void; 12],
    delete_item: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut c_void) -> HRESULT,
    delete_items_and_new_item: [*const c_void; 2],
    perform_operations: unsafe extern "system" fn(*mut c_void) -> HRESULT,
    get_any_operations_aborted: unsafe extern "system" fn(*mut c_void, *mut BOOL) -> HRESULT,
}

struct ComApartment;

impl Drop for ComApartment {
    fn drop(&mut self) {
        // Each successful CoInitializeEx on this thread has one matching call.
        unsafe { CoUninitialize() };
    }
}

struct ComObject(NonNull<c_void>);

impl ComObject {
    fn from_out_param(result: HRESULT, object: *mut c_void, step: &str) -> Result<Self, String> {
        shell_result(result, step)?;
        NonNull::new(object)
            .map(Self)
            .ok_or_else(|| format!("{step}: Windows returned no COM object"))
    }

    fn as_ptr(&self) -> *mut c_void {
        self.0.as_ptr()
    }
}

impl Drop for ComObject {
    fn drop(&mut self) {
        // All COM interfaces begin with an IUnknown vtable and own one reference.
        unsafe {
            let vtable = *self.as_ptr().cast::<*const IUnknown_Vtbl>();
            ((*vtable).Release)(self.as_ptr());
        }
    }
}

fn shell_result(result: HRESULT, step: &str) -> Result<(), String> {
    if result < 0 {
        return Err(format!("{step} (HRESULT {result:#010x})"));
    }
    Ok(())
}

fn recycle(source: &[u16]) -> Result<(), String> {
    const IID_FILE_OPERATION: GUID = GUID::from_u128(0x947aab5f_0a5c_4c13_b4d6_4bf7836fc9f8);
    const IID_SHELL_ITEM: GUID = GUID::from_u128(0x43826d1e_e718_42ee_bc55_a1e261c37bfe);
    shell_result(
        unsafe { CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32) },
        "Could not initialize the Windows shell",
    )?;
    let _apartment = ComApartment;
    let mut operation = null_mut();
    let result = unsafe {
        CoCreateInstance(
            &FileOperation,
            null_mut(),
            CLSCTX_INPROC_SERVER,
            &IID_FILE_OPERATION,
            &mut operation,
        )
    };
    let operation = ComObject::from_out_param(
        result,
        operation,
        "Could not open the Windows file operation",
    )?;
    let operation_ptr = operation.as_ptr();
    // CoCreateInstance returned the IFileOperation interface identified by IID_FILE_OPERATION.
    let vtable = unsafe { &**operation_ptr.cast::<*const FileOperationVtable>() };
    shell_result(
        unsafe {
            (vtable.set_operation_flags)(
                operation_ptr,
                FOFX_RECYCLEONDELETE
                    | FOFX_EARLYFAILURE
                    | FOF_NOCONFIRMATION
                    | FOF_NOERRORUI
                    | FOF_SILENT,
            )
        },
        "Could not configure a recycle operation",
    )?;
    let mut item = null_mut();
    let result = unsafe {
        SHCreateItemFromParsingName(source.as_ptr(), null_mut(), &IID_SHELL_ITEM, &mut item)
    };
    let item =
        ComObject::from_out_param(result, item, "Could not open the item in the Windows shell")?;
    shell_result(
        unsafe { (vtable.delete_item)(operation_ptr, item.as_ptr(), null_mut()) },
        "Could not queue the item for recycling",
    )?;
    shell_result(
        unsafe { (vtable.perform_operations)(operation_ptr) },
        "Could not move the item to the system Recycle Bin",
    )?;
    let mut aborted = 0;
    shell_result(
        unsafe { (vtable.get_any_operations_aborted)(operation_ptr, &mut aborted) },
        "Could not read the recycle operation's result",
    )?;
    if aborted != 0 {
        return Err("The recycle operation was cancelled or skipped".to_owned());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{require_fixed_drive, shell_source};
    use std::path::Path;

    #[test]
    fn shell_source_converts_an_absolute_verbatim_disk_path() {
        let source = shell_source(Path::new(r"\\?\C:\vault\Note.md")).expect("shell path");
        assert_eq!(
            source,
            "C:\\vault\\Note.md\0".encode_utf16().collect::<Vec<_>>()
        );
    }

    #[test]
    fn unc_paths_are_refused_before_calling_the_shell() {
        assert!(require_fixed_drive(Path::new(r"\\server\share\Note.md")).is_err());
        assert!(require_fixed_drive(Path::new(r"\\?\UNC\server\share\Note.md")).is_err());
    }
}
