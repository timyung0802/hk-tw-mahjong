/**
 * js/config.js
 * Global Online Multiplayer Server configuration for Web, Android APK, and iOS App.
 *
 * 部署到 Render / Railway / Fly.io 後，將下面 DEFAULT_ONLINE_SERVER_URL
 * 改成你嘅雲端網址（例如 'https://hk-tw-mahjong-server.onrender.com'），
 * 打包出嚟嘅 Android APK 同 iOS App 就會自動連去你嘅全球聯機伺服器！
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});

  HKMJ.Config = {
    // 留空 '' 代表網頁版自動使用當前網址；打包成手機 App 後請填入你嘅雲端 HTTPS 伺服器網址
    DEFAULT_ONLINE_SERVER_URL: ''
  };
})(typeof window !== 'undefined' ? window : global);
