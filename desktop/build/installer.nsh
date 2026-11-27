; Decorate the empty area beneath the assisted installer's progress bar.
; The image is kept on the progress page only, so the welcome and finish
; pages retain their existing sidebar artwork.
!ifndef BUILD_UNINSTALLER
  !define VTT_PROGRESS_IMAGE "${BUILD_RESOURCES_DIR}\installerProgress.bmp"

  !macro customInit
    InitPluginsDir
    File /oname=$PLUGINSDIR\vtt-progress.bmp "${VTT_PROGRESS_IMAGE}"
    File /oname=$PLUGINSDIR\vtt-progress-frame.bmp "${BUILD_RESOURCES_DIR}\installerProgressFrame.bmp"
  !macroend

  !macro customPageAfterChangeDir
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW VTTInstallPageShow
  !macroend

  Function VTTInstallPageShow
    FindWindow $R0 "#32770" "" $HWNDPARENT
    StrCmp $R0 0 done

    ; Keep NSIS's real progress value while replacing the default green fill.
    GetDlgItem $R3 $R0 1004
    StrCmp $R3 0 +4
    System::Call 'UxTheme::SetWindowTheme(i r3, w "", w "")'
    SendMessage $R3 0x409 0 0xF4D612
    SendMessage $R3 0x2001 0 0x2A1B07

    ; The decorative frame sits behind the native progress control.
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i 18, i 23, i 460, i 35, i $R0, i 0, i 0, i 0) i.R1'
    StrCmp $R1 0 art
    System::Call 'user32::LoadImage(i 0, t "$PLUGINSDIR\vtt-progress-frame.bmp", i 0, i 460, i 35, i 0x2010) i.R2'
    StrCmp $R2 0 art
    SendMessage $R1 0x0172 0 $R2
    System::Call 'user32::SetWindowPos(i r1, i 1, i 0, i 0, i 0, i 0, i 0x13)'

    ; Standard NSIS wizard inner page is 496 px wide. The bitmap begins
    ; below the progress bar and ends above the footer.
  art:
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i 24, i 62, i 448, i 180, i $R0, i 0, i 0, i 0) i.R1'
    StrCmp $R1 0 done
    System::Call 'user32::LoadImage(i 0, t "$PLUGINSDIR\vtt-progress.bmp", i 0, i 448, i 180, i 0x2010) i.R2'
    StrCmp $R2 0 done
    SendMessage $R1 0x0172 0 $R2
  done:
  FunctionEnd
!endif
