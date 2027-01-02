# Makes NFL LIVE start with Windows. In PowerShell as Administrator, in the server folder:
#   powershell -ExecutionPolicy Bypass -File tools\windows-task.ps1
# The second trigger starts the program again within a minute if it ever stops. It runs as LOCAL SERVICE, an account with few rights,
# which needs write access to the data and backup folders (icacls, see the manual).
$ErrorActionPreference = 'Stop'
$server = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe).Source
$action = New-ScheduledTaskAction -Execute $node -Argument '--disable-warning=ExperimentalWarning src\main.mjs' -WorkingDirectory $server
$triggers = @(
  (New-ScheduledTaskTrigger -AtStartup),
  (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1))
)
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$who = New-ScheduledTaskPrincipal -UserId 'LOCALSERVICE' -LogonType ServiceAccount
Register-ScheduledTask -TaskName 'NFL LIVE' -Action $action -Trigger $triggers -Settings $settings -Principal $who -Force
