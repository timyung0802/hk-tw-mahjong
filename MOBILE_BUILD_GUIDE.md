# 📱 雀神港式台牌 — 真人聯機部署 & Android APK / iOS App 打包指南

本專案已經內置完整 **WebSocket 真人聯機伺服器**、**Capacitor 6 原生手機打包設定（含原生震動回饋 Haptics）** 及 **GitHub Actions 自動雲端編譯工作流**。

---

## 一、 立即免安裝試玩「真人在線聯機」

喺電腦執行 `start-phone-server.ps1`（已內置零安裝房間伺服器）：
1. 開兩個瀏覽器分頁（或者兩部同一 Wi-Fi 下嘅手機）打開遊戲網址。
2. 分頁 A 撳 **「🌐 真人在線聯機對戰」➔「🏠 開設私人房間」**，取得 6 位房號。
3. 分頁 B 輸入該 6 位房號撳 **「🚪 加入房間」**（或者直接開房主複製嘅邀請連結）。
4. 房主撳 **「🀄 房主立即開局」**，支援 2–4 位真人即時同檯打牌，未滿座嘅位置會自動由電腦補位！

---

## 二、 免費部署「全球雲端聯機伺服器」（畀唔同地方朋友跨網聯機）

想朋友唔使喺同一 Wi-Fi（甚至喺外國／用 5G）都入到你間房，只需將專案免費部署到 **Render**：
1. 將本資料夾上傳到你嘅 GitHub 倉庫。
2. 登入 [Render.com](https://render.com/)，揀 **New ➔ Blueprint**，揀返你嘅 GitHub 倉庫。
3. Render 會自動讀取專案內嘅 `render.yaml`，免費幫你開好 `https://hk-tw-mahjong-server.onrender.com`（支援 `wss://` 實時 WebSocket 伺服器權威防作弊對戰！）。
4. 喺手機 App 或網頁入面嘅「聯機伺服器網址」填入呢條網址，所有朋友無論用 Android、iOS 定電腦都可以跨網開房打牌！

---

## 三、 打包成 Android APK & iOS App（最簡單：GitHub 雲端自動打包，免裝 Android Studio 及免買 Mac！）

因為編譯 iOS App 需要 macOS + Xcode，而編譯 Android APK 需要 JDK 17 + Android SDK，我已經幫你寫好 **`.github/workflows/build-mobile-apps.yml`**：

1. 將本專案 Push 上 GitHub 倉庫（公開或私人都可以）。
2. 打開 GitHub 倉庫上方嘅 **Actions** 分頁 ➔ 揀 **Build Android APK & iOS App (Capacitor)** ➔ 撳 **Run workflow**。
3. 等約 4–6 分鐘完成後，喺頁面底部 **Artifacts** 直接下載兩個成品：
   - **`hk-tw-mahjong-android-apk`**（`app-debug.apk`）：直接傳落 Android 手機撳安裝即可！
   - **`hk-tw-mahjong-ios-ipa`**（`hk-tw-mahjong-ios-unsigned.ipa`）：可用 **AltStore / Sideloadly** 直接安裝到你部 iPhone，或者用 Mac + Xcode 簽名上架 TestFlight / App Store！

---

## 四、 Windows 本機直接打包 Android APK（如已裝 Android Studio）

1. 安裝基本工具（如未安裝）：
   ```powershell
   winget install OpenJS.NodeJS.LTS
   winget install EclipseAdoptium.Temurin.17.JDK
   ```
   並安裝 **Android Studio**（讓系統具備 Android SDK）。
2. 執行一鍵打包腳本：
   ```powershell
   .\build-android-local.ps1
   ```
3. 編譯完成後即可喺 `android\app\build\outputs\apk\debug\app-debug.apk` 攞到 Android 安裝檔！
