# Start both PDF Chatbot (RAG) FastAPI backend and Next.js frontend
param(
    [int]$ApiPort = 8010,
    [int]$WebPort = 3010
)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$apiDir = Join-Path $root "apps\api"
$webDir = Join-Path $root "apps\web"

Write-Host "Starting PDF Chatbot (RAG) API on http://127.0.0.1:$ApiPort ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$apiDir'; `$env:APP_URL='http://localhost:$WebPort'; `$env:API_URL='http://127.0.0.1:$ApiPort'; python -m uvicorn app.main:app --host 127.0.0.1 --port $ApiPort --reload"

Start-Sleep -Seconds 2

Write-Host "Starting PDF Chatbot (RAG) Web UI on http://localhost:$WebPort ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$webDir'; `$env:NEXT_PUBLIC_API_ORIGIN='http://127.0.0.1:$ApiPort'; npx next dev -p $WebPort"

Write-Host "Ready! Open http://localhost:$WebPort (Demo: demo@pdfchat.local / Demo@12345)" -ForegroundColor Green
