; O app se registra para abrir com o Windows. Ao desinstalar, o registro sai junto.
; Uma atualização também passa pelo desinstalador e não pode apagar a escolha da pessoa.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Concord"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Concord"
  ${endIf}
!macroend
