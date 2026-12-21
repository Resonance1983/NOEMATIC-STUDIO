' NOEMATIC STUDIO — Silent Quick Launcher (Zero CMD Window)
Option Explicit

Dim fso, sh, rootDir, releaseExe, debugExe, targetExe, argStr, i
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
releaseExe = fso.BuildPath(rootDir, "studio\v4-desktop\src-tauri\target\release\noematic-studio-v4.exe")
debugExe = fso.BuildPath(rootDir, "studio\v4-desktop\src-tauri\target\debug\noematic-studio-v4.exe")

If fso.FileExists(releaseExe) Then
  targetExe = releaseExe
ElseIf fso.FileExists(debugExe) Then
  targetExe = debugExe
Else
  MsgBox "未找到桌面端可执行文件，请先编译 studio/v4-desktop。", vbExclamation, "NOEMATIC STUDIO"
  WScript.Quit 1
End If

argStr = ""
For i = 0 To WScript.Arguments.Count - 1
  argStr = argStr & " """ & WScript.Arguments(i) & """"
Next

sh.CurrentDirectory = rootDir
sh.Run """" & targetExe & """" & argStr, 1, False
