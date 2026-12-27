!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove only ScouterBird's browser native-messaging registrations.
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\app.scouterbird.browser"
  DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\app.scouterbird.browser"
  ; Keep user notes/settings intact; remove the generated host manifest only.
  RMDir /r "$APPDATA\app.scouterbird.desktop\NativeMessaging"
!macroend
