; The Atlas that is open closes as "Quitter" does: agents are stopped properly and nothing is cut in the middle.
!macro customCheckAppRunning
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    DetailPrint "Fermeture d'Atlas..."
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit' $R0
    ${if} $R0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "Atlas est encore ouvert. Quitte-le (clic droit sur son icône, près de l'horloge), puis recommence." /SD IDOK
      SetErrorLevel 2
      Quit
    ${endIf}
    Sleep 1000
  ${endIf}
!macroend

; Kept for updates that download themselves, which Atlas does not have.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $R0
  RMDir "$R0"
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  ${endIf}
!macroend
