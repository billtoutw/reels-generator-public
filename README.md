# 短影音腳本產生器

一個以 React、Vite 與 Express 組成的短影音腳本工作台。貼上文章網址或文字素材後，可以生成腳本、分鏡表，以及可直接交給剪輯流程使用的透明字卡素材包。

## 功能

- 從網址或純文字讀取素材
- 使用 Gemini 生成結構化口白與分鏡
- 支援影片長度、腳本架構、敏感度與風格範例設定
- 匯出 storyboard JSON、字卡 PNG 與文字檔 ZIP
- 前後端可分開部署

## 本機開發

1. 安裝依賴：

   ```bash
   npm install
   ```

2. 複製環境變數範例並填入 Gemini API key：

   ```bash
   cp .env.example .env.local
   ```

3. 啟動全端開發伺服器：

   ```bash
   npm run dev
   ```

Vite 開發伺服器會透過 `vite.config.ts` 將 `/api` proxy 到本機 Express server。

## 分開部署

### Vercel 前端

- Framework Preset：`Vite`
- Build Command：`npm run build:client`
- 環境變數：`VITE_API_URL=https://你的後端網址`

### Render 後端

- Build Command：`npm install && npm run build:server`
- Start Command：`npm start`
- 環境變數：
  - `GEMINI_API_KEY`：Gemini API key
  - `FRONTEND_URL`：前端完整網址，不要加結尾 `/`

若前後端部署在同一個服務，也可以直接使用 `npm run build` 後執行 `npm start`。

## 注意事項

- API key 只應放在後端環境變數，請勿提交 `.env.local` 或真實金鑰。
- 使用者貼上的文章內容與生成結果可能含有第三方著作內容；發布前請自行確認來源與授權。
- `build-server/` 是 TypeScript 編譯輸出，會在建置時產生，不應手動提交。
- 預設提示詞是通用範本；請透過介面傳入自己的風格範例，不要把內部文件或未授權素材放進 repository。

## Scripts

- `npm run dev`：啟動開發環境
- `npm run build`：建置前端與後端
- `npm run lint`：執行 TypeScript 型別檢查
- `npm run clean`：移除建置輸出
- `npm start`：啟動編譯後的 production server

## License

本專案採用 [MIT License](./LICENSE)。第三方套件與字型仍受其各自授權條款約束。
