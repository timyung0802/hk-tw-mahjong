# 雀神港式台牌 — Windows 本機打包 Android APK 一鍵腳本
# 需求：Node.js 20+、Java JDK 17、Android SDK (可透過 Android Studio 安裝)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host "=== 1. 檢查本機打包環境 ===" -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "❌ 未安裝 Node.js！你可以執行以下指令自動安裝：" -ForegroundColor Red
    Write-Host "   winget install OpenJS.NodeJS.LTS" -ForegroundColor Yellow
    exit 1
}
if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    Write-Host "❌ 未安裝 Java JDK 17！你可以執行以下指令自動安裝：" -ForegroundColor Red
    Write-Host "   winget install EclipseAdoptium.Temurin.17.JDK" -ForegroundColor Yellow
    exit 1
}
if (-not $env:ANDROID_HOME -and -not (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
    Write-Host "❌ 未找到 Android SDK！請安裝 Android Studio（或直接使用 GitHub Actions 雲端打包免裝 SDK，見 MOBILE_BUILD_GUIDE.md）" -ForegroundColor Red
    exit 1
}
if (-not $env:ANDROID_HOME -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
    $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
}

Write-Host "=== 2. 安裝 Capacitor 套件並整理 www ===" -ForegroundColor Cyan
npm install
npm run prepare:www

if (-not (Test-Path "android")) {
    Write-Host "=== 3. 建立 Capacitor Android 原生專案 ===" -ForegroundColor Cyan
    npx cap add android
}

Write-Host "=== 4. 同步遊戲內容到 Android 專案 ===" -ForegroundColor Cyan
npx cap sync android

Write-Host "=== 5. 使用 Gradle 編譯 Android APK ===" -ForegroundColor Cyan
Set-Location (Join-Path $Root "android")
.\gradlew.bat assembleDebug

$ApkPath = Join-Path $Root "android\app\build\outputs\apk\debug\app-debug.apk"
if (Test-Path $ApkPath) {
    Write-Host ""
    Write-Host "🎉 Android APK 打包成功！" -ForegroundColor Green
    Write-Host "檔案位置：$ApkPath" -ForegroundColor Yellow
    Write-Host "將呢個 APK 傳去 Android 手機即可直接安裝！" -ForegroundColor Cyan
}
