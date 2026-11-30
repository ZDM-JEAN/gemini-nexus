Option Explicit
Dim shell, fs, dir, node, chrome, extensionId
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
If WScript.Arguments.Count <> 3 Then WScript.Quit 1
node = WScript.Arguments(0)
chrome = WScript.Arguments(1)
extensionId = WScript.Arguments(2)
dir = fs.GetParentFolderName(WScript.ScriptFullName)
shell.Run Quote(node) & " " & Quote(fs.BuildPath(dir, "server.mjs")), 0, False
shell.Run Quote(chrome) & " --profile-directory=Default " & Quote("chrome-extension://" & extensionId & "/sidepanel/index.html?standalone=1"), 1, False

Function Quote(value)
    Quote = Chr(34) & value & Chr(34)
End Function
