# Installs the newest Jangkau release on Windows for the current user (no admin rights needed).
#   irm https://github.com/rawzeens/Jangkau/releases/latest/download/install.ps1 | iex

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$url = "https://github.com/rawzeens/Jangkau/releases/latest/download/Jangkau-Setup.exe"
$setup = Join-Path $env:TEMP "Jangkau-Setup.exe"

Write-Host "Downloading Jangkau..."
Invoke-WebRequest -Uri $url -OutFile $setup -UseBasicParsing

Get-Process -Name "Jangkau" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1

Write-Host "Installing..."
Start-Process -FilePath $setup -ArgumentList "/S" -Wait
Remove-Item $setup -ErrorAction SilentlyContinue

$exe = Join-Path $env:LOCALAPPDATA "Programs\Jangkau\Jangkau.exe"
if (Test-Path $exe) {
  Start-Process -FilePath $exe
  Write-Host "Jangkau is installed and running. It is also in the Start menu."
} else {
  Write-Host "Jangkau is installed. Open it from the Start menu."
}
