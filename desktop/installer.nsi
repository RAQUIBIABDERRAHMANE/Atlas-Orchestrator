; Installs Atlas in one click, for this person only, without administrator rights. Built by build.mjs.
; The data are elsewhere (%LOCALAPPDATA%\Atlas) and are never touched here.
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user
!include LogicLib.nsh
!include FileFunc.nsh

Name "${NAME}"
OutFile "${OUT}"
Icon "${ICON}"
UninstallIcon "${ICON}"
BrandingText " "
Caption "${NAME}"
ShowInstDetails nevershow
ShowUninstDetails nevershow
AutoCloseWindow true
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
; The one of Windows. The first is for every other one.
LoadLanguageFile "${NSISDIR}\Contrib\Language files\English.nlf"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\French.nlf"
!macro Say NAME FRENCH ENGLISH
  LangString ${NAME} ${LANG_FRENCH} "${FRENCH}"
  LangString ${NAME} ${LANG_ENGLISH} "${ENGLISH}"
!macroend
!insertmacro Say Closing "Fermeture d’Atlas…" "Closing Atlas…"
!insertmacro Say StillOpen "Atlas est encore ouvert. Quitte-le (clic droit sur son icône, près de l’horloge), puis recommence." "Atlas is still open. Quit it (right-click its icon, near the clock), then try again."
!insertmacro Say NoWebView "Atlas a besoin de WebView2, de Microsoft, qui manque sur ce PC. Ouvrir sa page de téléchargement ? Installe-le, puis relance cet installateur." "Atlas needs WebView2, by Microsoft, which is missing on this PC. Open its download page? Install it, then run this installer again."
!insertmacro Say Replacing "Remplacement de la version précédente…" "Replacing the previous version…"
!insertmacro Say NotReplaced "La version précédente d’Atlas n’a pas pu être retirée. Tes données sont intactes. Redémarre le PC, puis recommence." "The previous version of Atlas could not be removed. Your data is intact. Restart the PC, then try again."
!insertmacro Say StillUsed "Un fichier d’Atlas est encore utilisé. Tes données sont intactes. Redémarre le PC, puis recommence." "A file of Atlas is still in use. Your data is intact. Restart the PC, then try again."
!insertmacro Say Installing "Installation…" "Installing…"
VIProductVersion "${VERSION}.0"
!macro About LANG
  VIAddVersionKey /LANG=${LANG} ProductName "${NAME}"
  VIAddVersionKey /LANG=${LANG} FileDescription "${NAME}"
  VIAddVersionKey /LANG=${LANG} FileVersion "${VERSION}"
  VIAddVersionKey /LANG=${LANG} LegalCopyright "MIT"
!macroend
!insertmacro About ${LANG_ENGLISH}
!insertmacro About ${LANG_FRENCH}

!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define WEBVIEW "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Var Before ; where the application before this one is, made with Electron
Var Known  ; this application was already there
Var Desk   ; the desktop has, or will have, its shortcut

!macro Stop TEXT
  MessageBox MB_OK|MB_ICONEXCLAMATION "${TEXT}" /SD IDOK
  SetErrorLevel 2
  Quit
!macroend

; The Atlas that is open closes as « Quitter » does: agents are stopped properly and nothing is cut in the middle.
!macro Close FOLDER
  ${If} ${FileExists} "${FOLDER}\${NAME}.exe"
    DetailPrint "$(Closing)"
    ExecWait '"${FOLDER}\${NAME}.exe" --quit' $0
    ; 1 is its own answer. Another number means that the program is damaged, and this repairs it.
    ${If} $0 == 1
      !insertmacro Stop "$(StillOpen)"
    ${EndIf}
    Sleep 700
  ${EndIf}
!macroend

; An Atlas that starts in French installs in French too.
!macro Speak
  !if "${LANGUAGE}" == "fr"
    StrCpy $LANGUAGE ${LANG_FRENCH}
  !endif
!macroend
Function un.onInit
  !insertmacro Speak
FunctionEnd

Function .onInit
  !insertmacro Speak
  ReadRegStr $Before HKCU "Software\${ELECTRON}" "InstallLocation"
  ReadRegStr $Known HKCU "${UNINSTALL}\${ID}" "InstallLocation"
  ; A folder given with /D= comes first, then the one of the version before.
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR $Known
  ${EndIf}
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR $Before
  ${EndIf}
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${NAME}"
  ${EndIf}

  ; A shortcut that the owner took off the desktop does not come back.
  StrCpy $Desk ""
  ${If} $Known$Before == ""
  ${OrIf} ${FileExists} "$DESKTOP\${NAME}.lnk"
    StrCpy $Desk "yes"
  ${EndIf}

  ; Windows 11 and an up-to-date Windows 10 have it.
  ReadRegStr $0 HKLM "SOFTWARE\${WEBVIEW}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\${WEBVIEW}" "pv"
  ${EndIf}
  ${If} $0 == ""
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "$(NoWebView)" /SD IDNO IDNO +2
    ExecShell "open" "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
    SetErrorLevel 3
    Quit
  ${EndIf}
FunctionEnd

Section
  !insertmacro Close "$INSTDIR"

  ; The version before was another program: its own uninstaller takes it away. It keeps the data and the start with Windows.
  ${If} $Before != ""
  ${AndIf} ${FileExists} "$Before\resources\app.asar"
  ${AndIf} ${FileExists} "$Before\Uninstall ${NAME}.exe"
    DetailPrint "$(Replacing)"
    InitPluginsDir
    CopyFiles /SILENT "$Before\Uninstall ${NAME}.exe" "$PLUGINSDIR\before.exe"
    ExecWait '"$PLUGINSDIR\before.exe" /S /currentuser --updated --keep-shortcuts _?=$Before' $0
    ${If} ${FileExists} "$Before\resources\app.asar"
      !insertmacro Stop "$(NotReplaced)"
    ${EndIf}
    Delete "$Before\Uninstall ${NAME}.exe"
    RMDir "$Before"
  ${EndIf}
  DeleteRegKey HKCU "Software\${ELECTRON}"
  DeleteRegKey HKCU "${UNINSTALL}\${ELECTRON}"

  ; Only what this installer puts there is taken away.
  RMDir /r "$INSTDIR\engine"
  ${If} ${FileExists} "$INSTDIR\engine\node.exe"
    !insertmacro Stop "$(StillUsed)"
  ${EndIf}
  DetailPrint "$(Installing)"
  SetOutPath "$INSTDIR"
  File /r "${APP}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall ${NAME}.exe"

  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
  ${If} $Desk != ""
    CreateShortcut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
  ${EndIf}
  ; Windows keeps pictures of icons: one taken while the program was being replaced would stay blank.
  System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x1005, w "$INSTDIR\${NAME}.exe", p 0)'
  ${RefreshShellIcons}
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${ID}"
  ${If} $0 != ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${ID}" '"$INSTDIR\${NAME}.exe" --hidden'
  ${EndIf}

  WriteRegStr HKCU "${UNINSTALL}\${ID}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL}\${ID}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL}\${ID}" "DisplayIcon" "$INSTDIR\${NAME}.exe,0"
  WriteRegStr HKCU "${UNINSTALL}\${ID}" "Publisher" "Atlas"
  WriteRegStr HKCU "${UNINSTALL}\${ID}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL}\${ID}" "UninstallString" '"$INSTDIR\Uninstall ${NAME}.exe"'
  WriteRegStr HKCU "${UNINSTALL}\${ID}" "QuietUninstallString" '"$INSTDIR\Uninstall ${NAME}.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL}\${ID}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL}\${ID}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNINSTALL}\${ID}" "EstimatedSize" $0
SectionEnd

Function .onInstSuccess
  ${IfNot} ${Silent}
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\${NAME}.exe"'
  ${EndIf}
FunctionEnd

Section Uninstall
  !insertmacro Close "$INSTDIR"
  RMDir /r "$INSTDIR\engine"
  Delete "$INSTDIR\${NAME}.exe"
  Delete "$INSTDIR\config.json"
  Delete "$INSTDIR\icon.png"
  Delete "$INSTDIR\LICENSES.txt"
  Delete "$INSTDIR\Uninstall ${NAME}.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$DESKTOP\${NAME}.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${ID}"
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\${ID}"
  DeleteRegKey HKCU "${UNINSTALL}\${ID}"
SectionEnd
