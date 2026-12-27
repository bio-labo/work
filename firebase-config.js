/**
 * Firebase Webアプリ設定ファイル（ワーク・ポータル用）
 *
 * ※ Chromeへ直接ドラッグ（file://）でも GitHub Pages（https://）でも動くように
 *    通常のグローバル変数形式で定義しています。
 * ※ サービスアカウントの秘密鍵（JSON）は絶対に置かないでください。
 */
window.WORK_PORTAL_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCqcseJpLaoBsDPy6NTZqijcnFuvUTnpTs",
  authDomain: "work-22407.firebaseapp.com",
  projectId: "work-22407",
  storageBucket: "work-22407.firebasestorage.app",
  messagingSenderId: "1050014126412",
  appId: "1:1050014126412:web:9a894167460bb79925bfe9",
  measurementId: "G-0CBZR19Y9Z"
};

window.isWorkPortalFirebaseConfigured = function (cfg) {
  var c = cfg || window.WORK_PORTAL_FIREBASE_CONFIG;
  return Boolean(
    c &&
    c.apiKey &&
    c.authDomain &&
    c.projectId &&
    c.appId &&
    String(c.apiKey).indexOf("YOUR_") === -1
  );
};
