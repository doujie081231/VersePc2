# Startup animation add-on

This optional Windows add-on provides the customizable startup animation used by the VersePC2 1.9.8 launcher build. It is kept outside the normal Tauri build because it wraps the launcher executable with a small WPF startup layer.

The settings plugin adds default and custom animation cards, PNG/JPEG/WebP import, JSON animation templates, square/circle cropping, adjustable circular feathering, and a shared 96–320 px logo size. The page-level **Save settings** and **Reset default** buttons also save/reset the startup animation; reset selects the default animation at 120 px while retaining imported assets. The native layer reads the same setting, keeps the V anchored during the reveal, and clips the expansion to the main window bounds.

## Build and install

1. Build the normal VersePC2 Windows portable application.
2. From PowerShell, run `launcher/build.ps1` in this directory.
3. Exit VersePC2, then run `install.ps1 -AppRoot <path-to-the-built-app>`.

The installer keeps the original executable as `VersePC2.app.exe`, backs up an existing startup plugin before replacing it, and records the installed launcher hash. User settings stay in the app's `data` directory.

To restore the original executable and any pre-existing plugin, run `restore.ps1 -AppRoot <path-to-the-built-app>` after fully exiting VersePC2.

The regular Tauri build does not run these scripts or install the add-on. The installer is Windows-only and requires the .NET Framework 4.x compiler and WPF assemblies available on Windows.

## Verify

Install the repository's npm dependencies and Playwright Chromium, then run:

```powershell
node extras/startup-animation/tests/check-crop-editor.cjs
```

The test exercises crop shape, feathering, cancel behavior, the default logo size, and the unified reset flow in a browser harness. It writes screenshots and its JSON report under the operating system's temporary directory.
