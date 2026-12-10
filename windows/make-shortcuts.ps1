# Creates Desktop and Start menu shortcuts for Ferminal (formerly Fermin Terminal; old shortcuts are replaced). Called by install-windows.sh.
# Add -Autostart to also start it when you sign in to Windows (keeps the research agents running).
param([Parameter(Mandatory = $true)][string]$Root, [switch]$Autostart)
$ws = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))
if ($Autostart) { $targets += [Environment]::GetFolderPath('Startup') }
foreach ($dir in $targets) {
  Remove-Item -ErrorAction SilentlyContinue (Join-Path $dir 'Fermin Terminal.lnk')
  $s = $ws.CreateShortcut((Join-Path $dir 'Ferminal.lnk'))
  $s.TargetPath = Join-Path $Root '.venv\Scripts\pythonw.exe'
  $s.Arguments = '-m hub.desktop'
  $s.WorkingDirectory = $Root
  $s.IconLocation = (Join-Path $Root 'web\icon.ico') + ',0'
  $s.Description = 'Ferminal: your personal finance hub'
  $s.Save()
  Write-Host "Shortcut created in $dir"
}
