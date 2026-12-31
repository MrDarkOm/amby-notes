/**
 * Android shared-storage access and native folder picker.
 * Native adapters invoke the Rust commands; the browser adapter returns `false` / refuses.
 */
export interface AndroidVaultPort {
  /** Checks (and when `request` is true, requests) Android shared-storage access for vaults. */
  androidVaultAccess(request: boolean): Promise<boolean>
  /** Opens the native Android folder picker for choosing a vault directory. */
  pickAndroidVault(): Promise<string | null>
}
