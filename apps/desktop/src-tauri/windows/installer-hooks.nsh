; Installer hooks for the NSIS installer (tauri.conf.json, bundle.windows.nsis.installerHooks).
;
; Up to 0.2.0 the product name was "backlog-exorcist"; the installer keys its install folder, Start
; menu shortcut, uninstall entry and remembered install folder on that name, so installing under
; "Backlog Exorcist" would leave the old install next to the new one. After the new one is in
; place, this removes the old one. The app's data and API key are keyed on the app identifier
; (de.mhelbich.backlog-exorcist, ADR 0020) and stay untouched.

!macro NSIS_HOOK_POSTINSTALL
  StrCmp "$INSTDIR" "$LOCALAPPDATA\backlog-exorcist" bx_old_install_done
  IfFileExists "$LOCALAPPDATA\backlog-exorcist\backlog-exorcist.exe" 0 bx_old_install_done
    Delete "$SMPROGRAMS\backlog-exorcist.lnk"
    Delete "$DESKTOP\backlog-exorcist.lnk"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\backlog-exorcist"
    DeleteRegKey HKCU "Software\mhelbich\backlog-exorcist"
    DeleteRegKey /ifempty HKCU "Software\mhelbich"
    RMDir /r "$LOCALAPPDATA\backlog-exorcist"
  bx_old_install_done:
!macroend
