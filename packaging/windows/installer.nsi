; Installer Windows lokal Madrasah Open.
; Dibangun oleh build.py. STAGE_DIR berisi payload siap pasang.

Unicode True
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetCompressorDictSize 64
ShowInstDetails show
ShowUninstDetails show

!ifndef VERSION
  !define VERSION "1.2.1"
!endif
!ifndef STAGE_DIR
  !define STAGE_DIR ".stage\installer"
!endif
!ifndef OUTPUT_FILE
  !define OUTPUT_FILE "dist\MadrasahOpen-${VERSION}-Windows-x64-Setup.exe"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "assets\madrasah-open.ico"
!endif
!ifndef LICENSE_FILE
  !define LICENSE_FILE "docs\LISENSI-DAN-PIHAK-KETIGA.txt"
!endif

!define APP_NAME "Madrasah Open"
!define PUBLISHER "Madrasah Open"
!define INSTALL_REG_KEY "Software\MadrasahOpen"
!define UNINSTALL_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MadrasahOpen"
!define POWERSHELL_EXE "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
!define POWERSHELL_SHORTCUT_EXE "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"

Name "${APP_NAME} ${VERSION}"
OutFile "${OUTPUT_FILE}"
InstallDir "$PROGRAMFILES64\Madrasah Open"
InstallDirRegKey HKLM "${INSTALL_REG_KEY}" "InstallDir"
BrandingText "Madrasah Open — gratis untuk madrasah"

VIProductVersion "1.2.1.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "Installer Windows lokal Madrasah Open"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Madrasah Open"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "x64.nsh"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Buka Madrasah Open sekarang"
!define MUI_FINISHPAGE_RUN_FUNCTION "OpenMadrasahOpen"
!define MUI_FINISHPAGE_LINK "Panduan ada di Start Menu > Madrasah Open"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/justkiahe-dotcom/madrasah-open"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${LICENSE_FILE}"
; Folder program dikunci ke Program Files agar update tidak terpecah ke folder lain.
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "Indonesian"

Function OpenMadrasahOpen
  Exec '"${POWERSHELL_EXE}" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Buka-MadrasahOpen.ps1"'
FunctionEnd

Function StopExistingServices
  ; Jangan memakai perintah PowerShell inline di sini: quoting NSIS memecah
  ; perintah menjadi beberapa parameter sehingga PowerShell menerima perintah
  ; rusak dan installer gagal bahkan pada install pertama. Ekstrak skrip
  ; berhenti-layanan ke folder plugin sementara lalu jalankan dengan -File.
  ; Layanan yang belum ada dianggap sukses oleh skrip tersebut.
  ; ExecToStack dipakai karena .onInit belum punya jendela log instalasi.
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=Stop-Layanan.ps1 "${STAGE_DIR}\scripts\Stop-Layanan.ps1"
  nsExec::ExecToStack '"${POWERSHELL_EXE}" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\Stop-Layanan.ps1"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "Layanan Madrasah Open lama tidak bisa dihentikan (kode keluar $0).$\r$\n$\r$\n$1$\r$\nTutup aplikasi yang sedang memakai Madrasah Open, restart PC bila perlu, lalu jalankan installer lagi. Data madrasah tidak diubah."
    Abort
  ${EndIf}
FunctionEnd

Function .onInit
  SetRegView 64
  SetShellVarContext all
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP|MB_OK "Madrasah Open versi Windows ini membutuhkan Windows 64-bit."
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP|MB_OK "Madrasah Open membutuhkan Windows 10 atau Windows 11 64-bit."
    Abort
  ${EndIf}
  Call StopExistingServices
FunctionEnd

Section "Madrasah Open" SecMain
  SectionIn RO
  SetRegView 64
  SetShellVarContext all
  SetOutPath "$INSTDIR"
  File /r "${STAGE_DIR}\*.*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${INSTALL_REG_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${INSTALL_REG_KEY}" "Version" "${VERSION}"
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "DisplayName" "${APP_NAME} ${VERSION}"
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "DisplayIcon" "$INSTDIR\assets\madrasah-open.ico"
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "${UNINSTALL_REG_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKLM "${UNINSTALL_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTALL_REG_KEY}" "NoRepair" 1

  CreateDirectory "$SMPROGRAMS\Madrasah Open"
  CreateShortCut "$DESKTOP\Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Buka-MadrasahOpen.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Buka-MadrasahOpen.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Alamat LAN Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Alamat-LAN.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Mulai Layanan.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Mulai-Layanan.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Berhenti Layanan.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Berhenti-Layanan.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Backup Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Backup-MadrasahOpen.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Perbaiki Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Perbaiki-MadrasahOpen.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$DESKTOP\Lihat Log Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Lihat-Log.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Lihat Log Madrasah Open.lnk" "${POWERSHELL_SHORTCUT_EXE}" \
    '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Lihat-Log.ps1"' \
    "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Panduan Madrasah Open.lnk" "$WINDIR\System32\notepad.exe" \
    '"$INSTDIR\docs\PANDUAN-WINDOWS.md"' "$INSTDIR\assets\madrasah-open.ico" 0
  CreateShortCut "$SMPROGRAMS\Madrasah Open\Uninstall Madrasah Open.lnk" "$INSTDIR\Uninstall.exe" \
    "" "$INSTDIR\assets\madrasah-open.ico" 0

  DetailPrint "Menjalankan setup Madrasah Open..."
  DetailPrint "Bila ini pemasangan pertama, jendela setup akan meminta nama madrasah dan admin."
  ${If} ${Silent}
    ExecWait '"${POWERSHELL_EXE}" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Setup.ps1" -Mode Auto -NonInteractive' $0
  ${Else}
    ExecWait '"${POWERSHELL_EXE}" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Setup.ps1" -Mode Auto -PauseAtEnd' $0
  ${EndIf}
  ${If} $0 != 0
    DetailPrint "Setup Madrasah Open belum berhasil. Kode keluar: $0"
    ReadEnvStr $1 ProgramData
    ReadEnvStr $2 PUBLIC
    MessageBox MB_ICONSTOP|MB_OK "Setup Madrasah Open belum berhasil. Data lama tidak dihapus.$\r$\n$\r$\nTahap dan error persisnya ada di jendela setup serta berkas Desktop: $2\Desktop\Madrasah Open - Error Setup.txt$\r$\n$\r$\nLog lengkap: $1\Madrasah Open\logs$\r$\nBuka log tanpa mencari folder tersembunyi lewat pintasan Lihat Log Madrasah Open di Desktop/Start Menu."
    SetErrorLevel 1
    Abort "Setup Madrasah Open belum berhasil."
  ${EndIf}
  DetailPrint "Setup selesai dan pemeriksaan kesehatan aplikasi lulus."
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext all
  ${IfNot} ${Silent}
    ReadEnvStr $1 ProgramData
    MessageBox MB_ICONQUESTION|MB_YESNO "Uninstall Madrasah Open?$\r$\n$\r$\nProgram dan layanan akan dihapus, tetapi data madrasah di $1\Madrasah Open TIDAK dihapus." IDYES +2
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all
  DetailPrint "Menghapus layanan dan aturan firewall Madrasah Open..."
  ExecWait '"${POWERSHELL_EXE}" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Uninstall-Layanan.ps1"' $0
  ${If} $0 != 0
    ReadEnvStr $1 ProgramData
    MessageBox MB_ICONSTOP|MB_OK "Layanan Madrasah Open tidak bisa dihapus. Uninstall dihentikan agar keadaan tidak setengah jadi. Data di $1\Madrasah Open tidak dihapus. Log: $1\Madrasah Open\logs. Buka lewat pintasan Lihat Log Madrasah Open."
    SetErrorLevel 1
    Abort "Uninstall layanan gagal."
  ${EndIf}

  Delete "$DESKTOP\Madrasah Open.lnk"
  Delete "$DESKTOP\Lihat Log Madrasah Open.lnk"
  RMDir /r "$SMPROGRAMS\Madrasah Open"
  DeleteRegKey HKLM "${UNINSTALL_REG_KEY}"
  DeleteRegKey HKLM "${INSTALL_REG_KEY}"
  RMDir /r "$INSTDIR"
  ReadEnvStr $1 ProgramData
  DetailPrint "Program terhapus. Data madrasah dipertahankan di $1\Madrasah Open."
SectionEnd
