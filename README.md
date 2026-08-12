# Short-form Video Script Generator

A React, Vite, and Express workspace for turning an article URL or plain text into a short-form video package: a structured narration script, storyboard, and downloadable title-card assets.

## Live demo

Try the deployed showcase:

[Open the live demo](https://reels-generator-ten.vercel.app/)

## Features

- Accepts either a public article URL or pasted plain text.
- Extracts article content from a public URL before generation.
- Uses the Gemini API to generate planning analysis, narration, and a storyboard.
- Supports 30-second, 60-second, and 90-second script targets.
- Provides automatic structure selection or a set of editorial structures.
- Includes topic sensitivity, script-variant, style-example, and creativity controls.
- Exports a ZIP package containing storyboard data, text cards, and transparent PNG title cards.
- Supports separate frontend and backend deployments.

## How to use the live demo

1. Open the [live demo](https://reels-generator-ten.vercel.app/).
2. Choose an input method:
   - **Article URL**: paste a publicly accessible article URL.
   - **Plain text**: paste the source material directly into the text area.
3. Open the generation settings and choose a target video length: 30, 60, or 90 seconds.
4. Optionally adjust the advanced settings:
   - **Structure**: let the AI choose a suitable structure or select one manually.
   - **Topic sensitivity**: choose low, medium, or high sensitivity.
   - **Script variant**: let the AI recommend a version, or lock the result to conservative, balanced, or aggressive.
   - **Style examples**: paste one or more high-quality script samples to guide the writing style.
   - **Creativity**: move the slider toward conservative or more imaginative output.
5. Click **Start Script Generation** and wait for the analysis and script to finish.
6. Review the generated sections:
   - Planning analysis
   - Structured narration script
   - Storyboard
   - Full Markdown output
7. Click **Export Asset Pack ZIP** to download the storyboard JSON, text cards, and PNG title-card assets.

When using URL input, the source page must be publicly reachable and contain enough article text for extraction. Generated content should be reviewed and edited before publication.

## Local development

### Requirements

- Node.js 20 or later
- A Gemini API key for AI generation

### Setup

```bash
npm install
cp .env.example .env.local
```

Set the backend API key in `.env.local`:

```env
GEMINI_API_KEY="your_gemini_api_key"
```

Start the full-stack development server:

```bash
npm run dev
```

The Vite frontend uses the proxy configured in `vite.config.ts` to forward `/api` requests to the local Express server.

## Environment variables

- `GEMINI_API_KEY`: backend-only Gemini API key used for planning and script generation.
- `FRONTEND_URL`: the deployed frontend URL allowed by backend CORS settings. Do not include a trailing slash.
- `VITE_API_URL`: the remote backend URL used by a separately deployed frontend. Leave it empty for local development.

Never commit `.env.local`, API keys, or other secrets.

## Deployment

### Vercel frontend

- Framework preset: **Vite**
- Build command: `npm run build:client`
- Output directory: `dist`
- Environment variable: `VITE_API_URL=https://your-backend.example.com`

### Render backend

- Build command: `npm install && npm run build:server`
- Start command: `npm start`
- Environment variables:
  - `GEMINI_API_KEY`: Gemini API key
  - `FRONTEND_URL`: complete Vercel frontend URL without a trailing slash

For a single-service deployment, build both parts with `npm run build` and start the production server with `npm start`.

## Scripts

- `npm run dev`: start the local full-stack development server.
- `npm run build:client`: build the Vite frontend.
- `npm run build:server`: compile the Express server.
- `npm run build`: build both frontend and backend.
- `npm run lint`: run the TypeScript check without emitting files.
- `npm run clean`: remove generated build output.
- `npm start`: start the compiled production server.

## Responsible use

- Only submit URLs and text that you are authorized to process.
- Do not submit private pages, confidential documents, API keys, or personal data.
- Article text and generated scripts may contain copyrighted material; confirm the relevant rights before publication.
- Treat AI output as a draft and verify factual claims, quotations, and source context before release.

## License

This project is released under the [MIT License](./LICENSE). Third-party packages and fonts remain subject to their respective licenses.
