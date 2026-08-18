$ErrorActionPreference = "Stop"
if (Get-Command winget -ErrorAction SilentlyContinue) {
  winget install -e --id Ollama.Ollama --accept-package-agreements --accept-source-agreements
} else {
  Write-Host "winget not found. Download installer: https://ollama.com/download/windows"
  Start-Process "https://ollama.com/download/windows"
  exit 1
}
