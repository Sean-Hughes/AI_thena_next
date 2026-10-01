$ErrorActionPreference = 'Stop'
$logPath = Join-Path $env:LOCALAPPDATA 'AIthena\local-model-trial-launch.log'
Start-Transcript -Path $logPath -Append | Out-Null

try {

$projectPath = Split-Path -Parent $PSScriptRoot
$secretPath = Join-Path $projectPath '.local-model-trial-key.xml'
$secret = Import-Clixml -LiteralPath $secretPath
$secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)

try {
  $env:AI_GATEWAY_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
}

$env:DEMO_MODEL_TRIAL = '1'
Set-Location -LiteralPath $projectPath
$nextPath = Join-Path $projectPath 'node_modules\next\dist\bin\next'
& node.exe $nextPath dev -p 3005
} catch {
  Write-Error $_
  exit 1
} finally {
  Stop-Transcript | Out-Null
}
