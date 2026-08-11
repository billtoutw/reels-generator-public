import dotenv from "dotenv";
import express, {type NextFunction, type Request, type Response} from "express";
import cors, {type CorsOptions} from "cors";
import * as cheerio from "cheerio";
import {GoogleGenAI} from "@google/genai";
import JSZip from "jszip";
import * as opentype from "opentype.js";
import sharp from "sharp";
import {promises as dns} from "node:dns";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import {DEFAULT_AUDIENCE} from "./config/audience.js";

dotenv.config({path: path.resolve(process.cwd(), ".env.local")});
dotenv.config({path: path.resolve(process.cwd(), ".env")});

const PORT = Number(process.env.PORT || 3000);
const SCRAPE_TIMEOUT_MS = 10_000;
const MAX_INPUT_CHARS = 50_000;
const MAX_STYLE_EXAMPLE_CHARS = 20_000;
const MIN_TEXT_LENGTH = 50;
const TARGET_CHAR_MIN_RATIO = 0.95;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const BLOCKED_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);
const LOCAL_DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];
const TRANSIENT_MODEL_ERROR_CODES = new Set([429, 500, 502, 503, 504]);
const MODEL_RETRY_DELAYS_MS = [1_500, 4_000, 8_000];

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

const allowedCorsOrigins = new Set(
  [...LOCAL_DEV_ORIGINS, process.env.FRONTEND_URL]
    .filter((origin): origin is string => Boolean(origin))
    .map(normalizeOrigin),
);

const corsOptions: CorsOptions = {
  origin(origin, callback) {
    if (!origin || allowedCorsOrigins.has(normalizeOrigin(origin))) {
      callback(null, true);
      return;
    }

    callback(new Error(`CORS blocked origin: ${origin}`));
  },
};

function isCorsBlockedError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("CORS blocked origin:");
}

const promptTemplatePath = path.resolve(process.cwd(), "prompt-template.md");
const promptTemplate = fs.readFileSync(promptTemplatePath, "utf8");
// Typography note:
// For short-video title cards, Serif needs heavy weight to survive outline/shadow compositing.
// Keep this on Noto Serif TC 800/900 (do NOT downgrade to regular weights).
const CARD_FONT_CANDIDATE_PATHS = [
  path.resolve(process.cwd(), "assets/fonts/NotoSerifTC-Black.ttf"),
  path.resolve(process.cwd(), "assets/fonts/NotoSerifTC-ExtraBold.ttf"),
  path.resolve(
    process.cwd(),
    "node_modules/@fontsource/noto-serif-tc/files/noto-serif-tc-chinese-traditional-900-normal.woff2",
  ),
];
const CARD_FONT_PATH =
  CARD_FONT_CANDIDATE_PATHS.find((candidate) => fs.existsSync(candidate)) ??
  CARD_FONT_CANDIDATE_PATHS[0];

const CARD_FONT = (() => {
  try {
    const bytes = fs.readFileSync(CARD_FONT_PATH);
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return opentype.parse(arrayBuffer);
  } catch {
    return null;
  }
})();
const genAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({apiKey: process.env.GEMINI_API_KEY})
  : null;

type GenerateRequest = {
  text?: unknown;
  length?: unknown;
  structure?: unknown;
  audience?: unknown;
  platform?: unknown;
  sensitivity?: unknown;
  modelProfile?: unknown;
  variantPreference?: unknown;
  styleExamples?: unknown;
  temperature?: unknown;
};

type StrategyContext = {
  audience: string;
  platform: string;
  sensitivity: string;
};

type PlanningResult = {
  chosenStructure: string;
  chosenReason: string;
  alternativeStructures: string[];
  coreConflict: string;
  mustKeepTerms: string[];
  oralizationStrategy: string;
  objectivityGuardrails: string[];
};

type ModelProfile = "best_quality_free" | "smart_cost_free";
type VariantPreference = "auto" | "conservative" | "balanced" | "aggressive";
type VariantOutputType = "auto_recommended" | "locked";
type VariantLabel = "保守版" | "平衡版" | "衝擊版";
type GeneratedSections = {
  brain: string;
  analysis: string;
  narration: string;
  storyboard: string;
};
type StoryboardRow = {
  index: number;
  segment: string;
  duration: string;
  visual: string;
  narration: string;
  visualType: "title_card" | "broll" | "chart" | "mixed";
  assetPrompt: string;
  cardText: string;
};

const SCRIPT_SECTION_TITLES = ["### 📝 結構化口白腳本", "### 📝 純文字口白腳本"];
type AutoVariantDecision = {
  conservative: {score: number; reason: string; preview: string};
  balanced: {score: number; reason: string; preview: string};
  aggressive: {score: number; reason: string; preview: string};
  selected: VariantLabel;
  selectedReason: string;
};

const STRUCTURE_OPTIONS = [
  "1. 條列解析型",
  "2. 提問與正反辯證型",
  "3. 現象深度剖析型",
  "4. 實用教學 / 懶人包型",
  "5. 懸疑故事與歷史解謎型",
  "6. 人物特寫與職業開箱型",
];

// Cost guardrail: lock the whole app to the cheapest currently available
// free-tier model for new users.
const LOCKED_FREE_MODEL = "gemini-2.5-flash-lite";
const FREE_TIER_MODEL_WHITELIST = new Set([
  LOCKED_FREE_MODEL,
]);

const MODEL_PROFILE_CONFIG: Record<
  ModelProfile,
  {
    plannerModels: string[];
    writerModels: string[];
    writerMaxOutputTokens: number;
  }
> = {
  best_quality_free: {
    plannerModels: [LOCKED_FREE_MODEL],
    writerModels: [LOCKED_FREE_MODEL],
    writerMaxOutputTokens: 3072,
  },
  smart_cost_free: {
    plannerModels: [LOCKED_FREE_MODEL],
    writerModels: [LOCKED_FREE_MODEL],
    writerMaxOutputTokens: 3072,
  },
};

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Unknown error";
}

function parseJsonErrorPayload(message: string): unknown {
  try {
    return JSON.parse(message);
  } catch {
    return null;
  }
}

function getModelErrorCode(error: unknown): number | null {
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.status === "number") return record.status;
    if (typeof record.code === "number") return record.code;
  }

  const payload = parseJsonErrorPayload(getErrorMessage(error));
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const record = payload as {error?: {code?: unknown}; code?: unknown};
  const code = record.error?.code ?? record.code;
  return typeof code === "number" ? code : null;
}

function isTransientModelError(error: unknown): boolean {
  const code = getModelErrorCode(error);
  if (code !== null && TRANSIENT_MODEL_ERROR_CODES.has(code)) {
    return true;
  }
  const message = getErrorMessage(error).toLowerCase();
  return message.includes("unavailable") || message.includes("high demand");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function toUserFacingModelError(error: unknown): string {
  if (isTransientModelError(error)) {
    return "模型服務目前忙碌中，我們已自動重試但仍未成功。請稍候 1-2 分鐘後再試一次。";
  }
  return getErrorMessage(error);
}

function normalizeString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function sanitizeInput(text: string, maxChars: number): string {
  return text.slice(0, maxChars);
}

function normalizeArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function sanitizeTemperature(value: unknown): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return 0.5;
  }
  return Math.min(2, Math.max(0, value));
}

function normalizeModelProfile(value: unknown): ModelProfile {
  // Product decision: always run in quota-first free mode.
  void value;
  return "smart_cost_free";
}

function normalizeVariantPreference(value: unknown): VariantPreference {
  if (value === "conservative") return "conservative";
  if (value === "balanced") return "balanced";
  if (value === "aggressive") return "aggressive";
  return "auto";
}

function variantLabel(variant: VariantPreference): string {
  if (variant === "conservative") return "保守版";
  if (variant === "balanced") return "平衡版";
  if (variant === "aggressive") return "衝擊版";
  return "自動推薦";
}

function variantOutputType(variant: VariantPreference): VariantOutputType {
  return variant === "auto" ? "auto_recommended" : "locked";
}

function normalizeVariantLabel(value: string): VariantLabel | null {
  if (value.includes("保守")) return "保守版";
  if (value.includes("平衡")) return "平衡版";
  if (value.includes("衝擊")) return "衝擊版";
  return null;
}

function defaultAutoVariant(): VariantLabel {
  // Auto mode fallback: pick balanced to keep quality/risk tradeoff stable.
  return "平衡版";
}

function defaultAutoDecision(): AutoVariantDecision {
  return {
    conservative: {
      score: 80,
      reason: "語氣最保守、風險最低。",
      preview: "先交代事實，再保守推進結論。",
    },
    balanced: {
      score: 88,
      reason: "資訊密度與可聽性較平衡。",
      preview: "先拋出衝突，再用因果快速拆解。",
    },
    aggressive: {
      score: 82,
      reason: "吸睛度高但風險較高。",
      preview: "高張力開場，節奏更快更密集。",
    },
    selected: "平衡版",
    selectedReason: "在品質與風險之間最均衡。",
  };
}

function parseAutoDecision(raw: string): AutoVariantDecision {
  try {
    const parsed = JSON.parse(extractJsonObject(raw)) as Record<string, unknown>;
    const selectedRaw = normalizeString(parsed.selected, "平衡版");
    const selected = normalizeVariantLabel(selectedRaw) ?? "平衡版";

    const parseNode = (
      node: unknown,
      fallback: {score: number; reason: string; preview: string},
    ) => {
      if (!node || typeof node !== "object") return fallback;
      const record = node as Record<string, unknown>;
      const scoreValue =
        typeof record.score === "number" && Number.isFinite(record.score)
          ? Math.max(0, Math.min(100, Math.round(record.score)))
          : fallback.score;
      return {
        score: scoreValue,
        reason: normalizeString(record.reason, fallback.reason),
        preview: normalizeString(record.preview, fallback.preview),
      };
    };

    const fallback = defaultAutoDecision();
    return {
      conservative: parseNode(parsed.conservative, fallback.conservative),
      balanced: parseNode(parsed.balanced, fallback.balanced),
      aggressive: parseNode(parsed.aggressive, fallback.aggressive),
      selected,
      selectedReason: normalizeString(
        parsed.selectedReason,
        fallback.selectedReason,
      ),
    };
  } catch {
    return defaultAutoDecision();
  }
}

async function generateAutoVariantDecision(
  text: string,
  length: string,
  planning: PlanningResult,
  context: StrategyContext,
  plannerModels: string[],
): Promise<AutoVariantDecision> {
  const systemPrompt = `你是短影音總編，請先評估三種版本策略，再決定最終版本。
只輸出 JSON，schema:
{
  "conservative":{"score":0-100,"reason":"一句話","preview":"2-3句短版口白預覽"},
  "balanced":{"score":0-100,"reason":"一句話","preview":"2-3句短版口白預覽"},
  "aggressive":{"score":0-100,"reason":"一句話","preview":"2-3句短版口白預覽"},
  "selected":"保守版|平衡版|衝擊版",
  "selectedReason":"一句話"
}`;
  const input = [
    `【素材】\n${text}`,
    `【影片長度】${length}`,
    `【採用架構】${planning.chosenStructure}`,
    `【核心衝突】${planning.coreConflict}`,
    `【客觀底線】${planning.objectivityGuardrails.join("；")}`,
    `【受眾】${context.audience}`,
  ].join("\n\n");

  const raw = await generateContentWithFallback(
    input,
    systemPrompt,
    0.2,
    1200,
    plannerModels,
  );
  return parseAutoDecision(raw);
}

function renderDecisionSummary(decision: AutoVariantDecision): string {
  return [
    `| 版本 | 分數 | 核心理由 | 預覽 |`,
    `| :--- | :---: | :--- | :--- |`,
    `| 保守版 | ${decision.conservative.score} | ${decision.conservative.reason} | ${decision.conservative.preview} |`,
    `| 平衡版 | ${decision.balanced.score} | ${decision.balanced.reason} | ${decision.balanced.preview} |`,
    `| 衝擊版 | ${decision.aggressive.score} | ${decision.aggressive.reason} | ${decision.aggressive.preview} |`,
    ``,
    `最終採用版本：${decision.selected}`,
    `採用理由：${decision.selectedReason}`,
  ].join("\n");
}

function normalizeStructureValue(value: string): string {
  if (value.startsWith("1.")) return STRUCTURE_OPTIONS[0];
  if (value.startsWith("2.")) return STRUCTURE_OPTIONS[1];
  if (value.startsWith("3.")) return STRUCTURE_OPTIONS[2];
  if (value.startsWith("4.")) return STRUCTURE_OPTIONS[3];
  if (value.startsWith("5.")) return STRUCTURE_OPTIONS[4];
  if (value.startsWith("6.")) return STRUCTURE_OPTIONS[5];
  return value;
}

function defaultPlanningResult(fallbackStructure: string): PlanningResult {
  return {
    chosenStructure: normalizeStructureValue(fallbackStructure),
    chosenReason: "沿用使用者指定或預設架構。",
    alternativeStructures: [],
    coreConflict: "請先用資料中的主要衝突作為開場。",
    mustKeepTerms: [],
    oralizationStrategy: "將長句拆成短句，保持口語節奏。",
    objectivityGuardrails: ["避免主觀定罪", "敏感資訊使用保守敘述"],
  };
}

function extractJsonObject(raw: string): string {
  const fenced = raw.match(/```json\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }

  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    return raw.slice(start, end + 1).trim();
  }
  return raw.trim();
}

function parsePlanningResult(
  raw: string,
  fallbackStructure: string,
): PlanningResult {
  try {
    const parsed = JSON.parse(extractJsonObject(raw)) as Record<string, unknown>;
    const chosenStructure = normalizeStructureValue(
      normalizeString(parsed.chosenStructure, fallbackStructure),
    );
    const chosenReason = normalizeString(
      parsed.chosenReason,
      "已依內容選定最適合架構。",
    );
    const alternativeStructures = normalizeArray(parsed.alternativeStructures).map(
      normalizeStructureValue,
    );
    const coreConflict = normalizeString(parsed.coreConflict, "聚焦主衝突。");
    const mustKeepTerms = normalizeArray(parsed.mustKeepTerms);
    const oralizationStrategy = normalizeString(
      parsed.oralizationStrategy,
      "改寫成短句與口語過場。",
    );
    const objectivityGuardrails = normalizeArray(parsed.objectivityGuardrails);

    return {
      chosenStructure,
      chosenReason,
      alternativeStructures,
      coreConflict,
      mustKeepTerms,
      oralizationStrategy,
      objectivityGuardrails,
    };
  } catch {
    return defaultPlanningResult(fallbackStructure);
  }
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return false;
  }
  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  return (
    lower === "::1" ||
    lower.startsWith("fe80:") ||
    lower.startsWith("fc") ||
    lower.startsWith("fd")
  );
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("URL 格式不正確。");
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error("僅支援 http/https 網址。");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL 不可包含帳號密碼資訊。");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    throw new Error("不允許本機或內網位址。");
  }

  if (net.isIP(hostname) === 4 && isPrivateIPv4(hostname)) {
    throw new Error("不允許 private IPv4 位址。");
  }
  if (net.isIP(hostname) === 6 && isPrivateIPv6(hostname)) {
    throw new Error("不允許 private IPv6 位址。");
  }

  const addresses = await dns.lookup(hostname, {all: true, verbatim: true});
  if (addresses.length === 0) {
    throw new Error("無法解析目標網址。");
  }
  for (const record of addresses) {
    if (
      (record.family === 4 && isPrivateIPv4(record.address)) ||
      (record.family === 6 && isPrivateIPv6(record.address))
    ) {
      throw new Error("目標網址解析到內網位址，已拒絕。");
    }
  }

  return parsed;
}

function extractArticleText(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, nav, header, footer, aside").remove();

  let main = $("main");
  if (main.length === 0) main = $("article");
  if (main.length === 0) {
    main = $("div")
      .filter((_, element) => {
        const className = $(element).attr("class") || "";
        const id = $(element).attr("id") || "";
        const combined = `${className} ${id}`.toLowerCase();
        return ["content", "article", "post", "entry"].some((k) =>
          combined.includes(k),
        );
      })
      .first();
  }

  const target = main.length > 0 ? main : $("body");
  const contentTags = target.find("h1, h2, h3, p, li, blockquote");
  const textParts: string[] = [];

  contentTags.each((_, el) => {
    const text = $(el).text().trim();
    if (text) textParts.push(text);
  });

  let text = textParts.join("\n");
  if (!text) {
    text = $("body")
      .text()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n");
  }
  return text;
}

function buildSystemPrompt(
  length: string,
  structure: string,
  styleExamples: string,
): string {
  const styleBlock = styleExamples || "無額外範例";
  return promptTemplate
    .replaceAll("{{length}}", length)
    .replaceAll("{{structure}}", structure)
    .replaceAll("{{style_examples}}", styleBlock);
}

async function generateContentWithFallback(
  contents: string,
  systemInstruction: string,
  temperature: number,
  maxOutputTokens: number,
  models: string[],
): Promise<string> {
  if (!genAi) {
    throw new Error("找不到 GEMINI_API_KEY 環境變數，請先設定。");
  }

  const allowedModels = models.filter((model) =>
    FREE_TIER_MODEL_WHITELIST.has(model),
  );
  if (allowedModels.length === 0) {
    throw new Error("目前模型設定不符合免費方案白名單。");
  }

  let lastError: string | null = null;
  for (const model of allowedModels) {
    for (let attempt = 0; attempt <= MODEL_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        const response = await genAi.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            temperature,
            topP: 0.95,
            topK: 40,
            maxOutputTokens,
          },
        });
        return response.text ?? "";
      } catch (error: unknown) {
        lastError = toUserFacingModelError(error);
        if (!isTransientModelError(error) || attempt >= MODEL_RETRY_DELAYS_MS.length) {
          break;
        }
        await sleep(MODEL_RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  if (lastError) {
    throw new Error(lastError);
  }
  throw new Error("沒有可用的免費模型可完成生成。");
}

async function planScriptStrategy(
  text: string,
  length: string,
  structure: string,
  context: StrategyContext,
  plannerModels: string[],
): Promise<PlanningResult> {
  const isAuto = structure.includes("AI 自動判斷");
  const fallbackStructure = isAuto ? STRUCTURE_OPTIONS[2] : structure;

  if (!isAuto) {
    return defaultPlanningResult(fallbackStructure);
  }

  const plannerSystemPrompt = `你是短影音內容總編，負責先做企劃分析，不直接寫最終稿。
請依輸入素材判斷最適合的短影音架構，並只輸出 JSON。
JSON schema:
{
  "chosenStructure": "1~6其中一個完整名稱",
  "chosenReason": "一句話說明",
  "alternativeStructures": ["最多2個備選完整名稱"],
  "coreConflict": "一句話",
  "mustKeepTerms": ["專有名詞1","專有名詞2"],
  "oralizationStrategy": "一句話",
  "objectivityGuardrails": ["規則1","規則2"]
}
禁止輸出 JSON 以外內容。`;

  const plannerInput = [
    `【素材】\n${text}`,
    `【影片長度】${length}`,
    `【受眾】${context.audience}`,
    `【平台】${context.platform}`,
    `【敏感度】${context.sensitivity}`,
    `【可選架構】${STRUCTURE_OPTIONS.join(" / ")}`,
  ].join("\n\n");

  const rawPlan = await generateContentWithFallback(
    plannerInput,
    plannerSystemPrompt,
    0.2,
    1200,
    plannerModels,
  );
  return parsePlanningResult(rawPlan, fallbackStructure);
}

function buildRubricText(): string {
  return [
    "Hook 力道 20 分",
    "客觀中立 20 分",
    "口語節奏 15 分",
    "資訊密度 15 分",
    "可口播性 15 分",
    "收尾洞察 15 分",
  ].join(" / ");
}

function buildPlanningMemo(plan: PlanningResult): string {
  return [
    `- 已選架構：${plan.chosenStructure}`,
    `- 選擇理由：${plan.chosenReason}`,
    `- 備選架構：${plan.alternativeStructures.join("、") || "無"}`,
    `- 核心衝突：${plan.coreConflict}`,
    `- 必留名詞：${plan.mustKeepTerms.join("、") || "無"}`,
    `- 口語化策略：${plan.oralizationStrategy}`,
    `- 客觀底線：${plan.objectivityGuardrails.join("；") || "維持中立"}`,
  ].join("\n");
}

function parseTargetCharsFromLength(length: string): number {
  const match = length.match(/約\s*(\d+)\s*字/);
  if (!match?.[1]) return 300;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 300;
}

function splitLongChunkByPause(chunk: string, maxLineChars: number): string[] {
  const parts =
    chunk.match(/[^，、；：,;:]+[，、；：,;:]?/g)?.map((item) => item.trim()) ?? [];
  if (parts.length === 0) {
    return [chunk.trim()].filter(Boolean);
  }

  const lines: string[] = [];
  let current = "";
  for (const part of parts) {
    const next = `${current}${part}`;
    if (current && next.replace(/\s+/g, "").length > maxLineChars) {
      lines.push(current.trim());
      current = part;
    } else {
      current = next;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

function formatNarrationWithBreaths(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (!normalized) return "";

  const sentences =
    normalized.match(/[^。！？!?]+[。！？!?]?/g)?.map((item) => item.trim()) ?? [
      normalized,
    ];
  const lines: string[] = [];
  const maxLineChars = 28;

  for (const sentence of sentences) {
    const noSpaceLength = sentence.replace(/\s+/g, "").length;
    if (noSpaceLength <= maxLineChars) {
      lines.push(sentence);
      continue;
    }

    const split = splitLongChunkByPause(sentence, maxLineChars);
    if (split.length === 0) {
      lines.push(sentence);
    } else {
      lines.push(...split);
    }
  }

  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function extractNarrationBody(markdown: string): string {
  const matchedHeader = SCRIPT_SECTION_TITLES.find((header) => markdown.includes(header));
  if (!matchedHeader) return markdown;
  const start = markdown.indexOf(matchedHeader);
  const afterHeader = markdown.slice(start + matchedHeader.length);
  const nextSection = afterHeader.indexOf("### ");
  const body = nextSection === -1 ? afterHeader : afterHeader.slice(0, nextSection);
  return body.replaceAll("---", "").trim();
}

function isStructureNodeLine(line: string): boolean {
  return /^【[^】]+】$/.test(line.trim());
}

function isMarkdownDividerLine(line: string): boolean {
  return /^[-*_]{3,}$/.test(line.trim());
}

function stripLeadingStructureNode(line: string): string {
  return line.trim().replace(/^【[^】]{1,24}】\s*/, "").trim();
}

function normalizeNarrationSection(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";

  // If the model already outputs structured nodes (e.g. 【Hook】), keep the structure.
  if (/^【[^】]+】$/m.test(normalized)) {
    return normalized
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return formatNarrationWithBreaths(normalized);
}

function extractNarrationSpeechLines(narration: string): string[] {
  return narration
    .split("\n")
    .map((line) => stripLeadingStructureNode(line))
    .filter(
      (line) =>
        line.length > 0 &&
        !isStructureNodeLine(line) &&
        !isMarkdownDividerLine(line),
    );
}

function countScriptChars(text: string): number {
  // 只計算可口播正文；不把【Hook】等架構節點標籤、空行或 Markdown 分隔線算進字數。
  const speechOnly = extractNarrationSpeechLines(text).join("");
  return speechOnly.replace(/\s+/g, "").length;
}

function normalizeHeadingText(value: string): string {
  return value.replace(/\s+/g, "").replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, "");
}

function splitByH3Sections(markdown: string): Array<{heading: string; section: string}> {
  const headingRegex = /^###\s*(.+)$/gm;
  const matches: Array<{heading: string; start: number}> = [];
  let match = headingRegex.exec(markdown);

  while (match) {
    matches.push({heading: match[1] ?? "", start: match.index});
    match = headingRegex.exec(markdown);
  }

  return matches.map((item, index) => {
    const nextStart = index + 1 < matches.length ? matches[index + 1].start : markdown.length;
    return {
      heading: item.heading.trim(),
      section: markdown.slice(item.start, nextStart).trim(),
    };
  });
}

function sectionBodyFromMarkdown(section: string): string {
  const lines = section.split("\n");
  return lines.slice(1).join("\n").trim();
}

function findSectionByKeywords(
  sections: Array<{heading: string; section: string}>,
  keywords: string[],
): string {
  const normalizedKeywords = keywords.map((keyword) => normalizeHeadingText(keyword));
  const found = sections.find((item) => {
    const normalizedHeading = normalizeHeadingText(item.heading);
    return normalizedKeywords.some((keyword) => normalizedHeading.includes(keyword));
  });
  return found?.section ?? "";
}

function parseGeneratedSections(markdown: string): GeneratedSections {
  const sections = splitByH3Sections(markdown);

  const brain = findSectionByKeywords(sections, ["企劃大腦解析", "企劃大腦"]);
  const analysis =
    findSectionByKeywords(sections, ["企劃分析"]);
  const narrationSection =
    findSectionByKeywords(sections, ["結構化口白腳本", "純文字口白腳本", "口白腳本"]) || "";
  const narration =
    sectionBodyFromMarkdown(narrationSection)
      .split("### 🎬 腳本分鏡表")[0]
      .trim() || extractNarrationBody(markdown);
  const storyboard =
    findSectionByKeywords(sections, ["腳本分鏡表", "分鏡表"]) ||
    "### 🎬 腳本分鏡表\n\n*（模型本次未完整輸出此段，請重新生成一次）*";

  return {
    brain: brain.trim(),
    analysis: analysis.trim(),
    narration: normalizeNarrationSection(narration),
    storyboard,
  };
}

function buildFallbackBrainSection(plan: PlanningResult): string {
  const terms = plan.mustKeepTerms.length > 0 ? plan.mustKeepTerms.join("、") : "（無）";
  const guardrails =
    plan.objectivityGuardrails.length > 0
      ? plan.objectivityGuardrails.join("；")
      : "僅陳述已知事實與可驗證資訊，避免主觀立場。";
  return [
    "### 🧠 企劃大腦解析",
    `* **核心衝突點**：${plan.coreConflict}`,
    `* **必須保留的專業名詞**：${terms}`,
    `* **口語化策略**：${plan.oralizationStrategy}`,
    `* **客觀底線提醒**：${guardrails}`,
  ].join("\n");
}

function buildFallbackAnalysisSection(
  sourceText: string,
  plan: PlanningResult,
  forcedVariant: VariantLabel,
): string {
  const fallbackTitles = buildFallbackSocialTitles(sourceText, plan);
  return [
    "### 📊 企劃分析",
    `* **採用架構**：${plan.chosenStructure}`,
    `* **選擇原因**：${plan.chosenReason}`,
    `* **最終採用版本**：${forcedVariant}`,
    "* **推薦社群標題**：",
    `  1. ${fallbackTitles[0]}`,
    `  2. ${fallbackTitles[1]}`,
  ].join("\n");
}

function buildFallbackSocialTitles(
  sourceText: string,
  plan: PlanningResult,
): [string, string] {
  const cleanConflict = plan.coreConflict
    .replace(/[。！？!?]/g, "")
    .trim();
  const firstTerm = plan.mustKeepTerms[0]?.trim();
  const secondTerm = plan.mustKeepTerms[1]?.trim();
  const sourceLead = sourceText.replace(/\s+/g, " ").trim();
  const sourceSubject =
    sourceLead.match(/^.{1,16}/)?.[0]?.trim() || firstTerm || cleanConflict || "這起事件";
  const conflictSubject =
    cleanConflict.match(/^.{1,18}/)?.[0]?.trim() || sourceSubject || "這起事件";

  const title1 = finalizeSocialTitle(
    firstTerm
      ? `${firstTerm}這番話到底在吵什麼？`
      : `${conflictSubject}到底在吵什麼？`,
  );

  const title2 = finalizeSocialTitle(
    secondTerm
      ? `${firstTerm || sourceSubject}牽動${secondTerm}，影響比你想得更大？`
      : `${sourceSubject}背後，真正的關鍵點是什麼？`,
  );

  return [title1, title2];
}

function finalizeSocialTitle(title: string): string {
  const normalized = title.replace(/\s+/g, " ").trim();
  if (normalized.length <= 28) {
    return normalized;
  }

  const punctuationMatches = Array.from(
    normalized.matchAll(/[？?！!。]/g),
    (match) => match.index ?? -1,
  ).filter((index) => index >= 0 && index < 28);
  const lastPunctuation = punctuationMatches.at(-1);
  if (typeof lastPunctuation === "number" && lastPunctuation > 10) {
    return normalized.slice(0, lastPunctuation + 1).trim();
  }

  const softBreak = normalized.lastIndexOf("，", 28);
  if (softBreak > 10) {
    return `${normalized.slice(0, softBreak).trim()}？`;
  }

  return `${normalized.slice(0, 26).trim()}...`;
}

function ensureAnalysisSocialTitles(
  analysis: string,
  sourceText: string,
  plan: PlanningResult,
): string {
  const fallbackTitles = buildFallbackSocialTitles(sourceText, plan);

  if (!analysis.trim()) {
    return analysis;
  }

  const hasPlaceholder = analysis.includes("（待模型補齊）");
  const hasTitleLabel = /推薦社群標題/.test(analysis);
  const numberedTitles = analysis.match(/^\s*\d+\.\s+.+$/gm) ?? [];

  if (hasTitleLabel && numberedTitles.length >= 2 && !hasPlaceholder) {
    return analysis;
  }

  const lines = analysis.split("\n");
  const titleLabelIndex = lines.findIndex((line) => /推薦社群標題/.test(line));

  if (titleLabelIndex === -1) {
    return [
      analysis.trim(),
      "* **推薦社群標題**：",
      `  1. ${fallbackTitles[0]}`,
      `  2. ${fallbackTitles[1]}`,
    ].join("\n");
  }

  const rebuilt: string[] = [];
  let skippingOldTitles = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (i === titleLabelIndex) {
      rebuilt.push(line);
      rebuilt.push(`  1. ${fallbackTitles[0]}`);
      rebuilt.push(`  2. ${fallbackTitles[1]}`);
      skippingOldTitles = true;
      continue;
    }

    if (skippingOldTitles) {
      if (/^\s*\d+\.\s+/.test(line) || line.includes("（待模型補齊）") || !line.trim()) {
        continue;
      }
      skippingOldTitles = false;
    }

    rebuilt.push(line);
  }

  return rebuilt.join("\n").trim();
}

function ensurePlanningSections(
  sections: GeneratedSections,
  sourceText: string,
  plan: PlanningResult,
  forcedVariant: VariantLabel,
): GeneratedSections {
  const hasBrain = Boolean(sections.brain.trim());
  const hasAnalysis = Boolean(sections.analysis.trim());

  return {
    ...sections,
    brain: hasBrain ? sections.brain : buildFallbackBrainSection(plan),
    analysis: ensureAnalysisSocialTitles(
      hasAnalysis
        ? sections.analysis
        : buildFallbackAnalysisSection(sourceText, plan, forcedVariant),
      sourceText,
      plan,
    ),
  };
}

function syncStoryboardWithNarration(
  storyboardSection: string,
  narration: string,
): string {
  const lines = storyboardSection.split("\n");
  const narrationLines = extractNarrationSpeechLines(narration);
  if (narrationLines.length === 0) {
    return storyboardSection;
  }

  const rowIndexes = lines
    .map((line, index) => ({line, index}))
    .filter(({line}) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("|")) return false;
      if (trimmed.includes(":---")) return false;
      if (trimmed.includes("分鏡") && trimmed.includes("口白")) return false;
      return true;
    })
    .map(({index}) => index);

  if (rowIndexes.length === 0) {
    return storyboardSection;
  }

  const mapNarrationToRow = (rowIndex: number): string => {
    const m = narrationLines.length;
    const n = rowIndexes.length;
    const start = Math.floor((rowIndex * m) / n);
    const end = Math.floor(((rowIndex + 1) * m) / n);
    const chunk = narrationLines.slice(start, Math.max(start + 1, end));
    return chunk.join(" / ");
  };

  rowIndexes.forEach((lineIndex, i) => {
    const original = lines[lineIndex];
    const cells = original.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 3) {
      return;
    }
    const mapped = mapNarrationToRow(i);
    const narrationCellIndex = cells.length >= 4 ? 3 : 2;
    if (cells[narrationCellIndex]) {
      return;
    }
    cells[narrationCellIndex] = mapped;
    lines[lineIndex] = `| ${cells.join(" | ")} |`;
  });

  return lines.join("\n");
}

function parseTargetSecondsFromLength(length: string): number {
  const match = length.match(/(\d+)\s*秒/);
  if (!match?.[1]) return 60;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60;
}

function ensureStoryboardDurationColumn(
  storyboardSection: string,
  totalSeconds: number,
): string {
  const lines = storyboardSection.split("\n");
  const rowIndexes = lines
    .map((line, index) => ({line: line.trim(), index}))
    .filter(({line}) => line.startsWith("|") && line.endsWith("|"))
    .map(({index}) => index);

  if (rowIndexes.length < 2) {
    return storyboardSection;
  }

  const headerIndex = rowIndexes[0];
  const separatorIndex = rowIndexes[1];
  const headerCells = lines[headerIndex].split("|").slice(1, -1).map((cell) => cell.trim());
  const hasDurationHeader = headerCells.some((cell) => /時間|秒數/.test(cell));
  if (hasDurationHeader) {
    return storyboardSection;
  }

  // 插入「時間(秒數)」欄位：分鏡 | 時間 | 畫面提示 | 口白
  const newHeaderCells = [headerCells[0] ?? "分鏡", "時間 (秒數)", ...(headerCells.slice(1))];
  lines[headerIndex] = `| ${newHeaderCells.join(" | ")} |`;

  const separatorCells = lines[separatorIndex]
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());
  const newSeparatorCells = [separatorCells[0] || ":---:", ":---:", ...(separatorCells.slice(1))];
  lines[separatorIndex] = `| ${newSeparatorCells.join(" | ")} |`;

  const dataRowIndexes = rowIndexes.slice(2);
  const rowCount = dataRowIndexes.length;
  if (rowCount === 0) return lines.join("\n");

  const durationByRow = dataRowIndexes.map((_, i) => {
    const start = Math.floor((i * totalSeconds) / rowCount);
    const end = i === rowCount - 1 ? totalSeconds : Math.floor(((i + 1) * totalSeconds) / rowCount);
    const safeEnd = end <= start ? Math.min(totalSeconds, start + 1) : end;
    return `${start}-${safeEnd}`;
  });

  dataRowIndexes.forEach((lineIndex, i) => {
    const cells = lines[lineIndex].split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 3) return;
    const rebuilt = [cells[0], durationByRow[i], ...cells.slice(1)];
    lines[lineIndex] = `| ${rebuilt.join(" | ")} |`;
  });

  return lines.join("\n");
}

function buildCanonicalMarkdownFromSections(
  sections: GeneratedSections,
  totalSeconds: number,
): {result: string; sections: GeneratedSections} {
  const normalizedSections: GeneratedSections = {
    brain: sections.brain.trim(),
    analysis: sections.analysis.trim(),
    narration: normalizeNarrationSection(sections.narration),
    storyboard: ensureStoryboardDurationColumn(
      syncStoryboardWithNarration(
        sections.storyboard.trim(),
        normalizeNarrationSection(sections.narration),
      ),
      totalSeconds,
    ),
  };

  const narrationSection = `### 📝 結構化口白腳本\n${normalizedSections.narration}`;
  const result = [
    normalizedSections.brain,
    normalizedSections.analysis,
    narrationSection,
    normalizedSections.storyboard,
  ].join("\n\n---\n\n");

  return {result, sections: normalizedSections};
}

function normalizeCellLineBreaks(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\n/g, "\n")
    .trim();
}

function normalizeAssetPrompt(visual: string): string {
  return normalizeCellLineBreaks(visual)
    .replace(/畫面[:：]\s*/g, "")
    .replace(/[*_`~]/g, "")
    .replace(/字卡\s*[:：]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCardLabelText(value: string): string {
  return value
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractStrictCardText(raw: string): string {
  const text = normalizeCardLabelText(normalizeCellLineBreaks(raw));
  if (!text) return "";

  const hasCardLabel = /【字卡】|\[字卡\]|字卡|[「『"“][^」』"”\n|]{1,32}[」』"”]\s*的?\s*字卡/.test(text);
  const hasVisualInstruction = /【畫面】|素材|示意圖/.test(text);
  if (hasVisualInstruction && !hasCardLabel) {
    return "";
  }
  if (!hasCardLabel) {
    return "";
  }

  const cardAfterLabelMatch = text.match(
    /(?:【字卡】|\[字卡\]|字卡)\s*(?:[:：]|[「『"“])\s*([^」』"”\n|。！？!?；;]+)/,
  );
  if (cardAfterLabelMatch?.[1]) {
    return cardAfterLabelMatch[1].trim();
  }

  const quotedBeforeLabelMatch = text.match(
    /[「『"“]\s*([^」』"”\n|]{1,32})\s*[」』"”]\s*的?\s*字卡/,
  );
  return quotedBeforeLabelMatch?.[1]?.trim() ?? "";
}

function enforceCardTextGuardrails(rawCardText: string): string {
  const sanitized = sanitizeCardText(rawCardText);
  if (!sanitized) return "";
  // 超長斷路器：放寬到 24 字，避免正常 QA 字卡被誤殺
  if (sanitized.length > 24) return "";
  return sanitized;
}

function inferVisualType(visual: string): StoryboardRow["visualType"] {
  const text = visual.toLowerCase();
  const hasCard = /字卡/.test(text);
  const hasChart = /圖表|數據|曲線|柱狀|圓餅|line chart|bar chart|chart/.test(text);
  if (hasCard && hasChart) return "mixed";
  if (hasCard) return "title_card";
  if (hasChart) return "chart";
  return "broll";
}

function parseStoryboardRows(storyboardSection: string): StoryboardRow[] {
  const rows = storyboardSection
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|") && line.endsWith("|"));

  if (rows.length < 3) {
    return [];
  }

  const dataRows = rows.slice(2).filter((row) => !/^(\|\s*-+\s*)+\|$/.test(row));
  const parsed = dataRows
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 3)
    .map((cells, index) => {
      const segment = cells[0] ?? `${index + 1}`;
      const hasDurationColumn = cells.length >= 4;
      const duration = hasDurationColumn ? (cells[1] ?? "") : "";
      const visual = normalizeCellLineBreaks(hasDurationColumn ? (cells[2] ?? "") : (cells[1] ?? ""));
      const narration = normalizeCellLineBreaks(hasDurationColumn ? (cells[3] ?? "") : (cells[2] ?? ""));
      const visualType = inferVisualType(visual);
      const assetPrompt = normalizeAssetPrompt(visual);
      let cardText = "";
      if (visualType === "title_card" || visualType === "mixed") {
        // Strict extraction must happen before sanitize.
        const extracted = extractStrictCardText(visual) || extractStrictCardText(assetPrompt);
        cardText = enforceCardTextGuardrails(extracted);
      }

      return {
        index: index + 1,
        segment,
        duration,
        visual,
        narration,
        visualType,
        assetPrompt,
        cardText,
      } satisfies StoryboardRow;
    });

  return parsed;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeCardCopy(value: string): string {
  return sanitizeCardText(value);
}

function sanitizeCardText(input: string): string {
  return input
    .replace(/[^\u4E00-\u9FA5a-zA-Z0-9.．%％!?！？、，:：]/g, " ")
    .replace(/\s*([.．%％!?！？、，:：])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function splitLongWordBySafeWidth(
  word: string,
  font: opentype.Font | null,
  fontSize: number,
  maxWidth: number,
): string[] {
  const chunks: string[] = [];
  let cursor = "";
  for (const char of word) {
    const candidate = `${cursor}${char}`;
    if (measureTextWidth(font, candidate, fontSize) > maxWidth && cursor) {
      chunks.push(cursor);
      cursor = char;
    } else {
      cursor = candidate;
    }
  }
  if (cursor) chunks.push(cursor);
  return chunks;
}

function segmentWordsZh(text: string): string[] {
  if (!text) return [];

  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const segmenter = new Intl.Segmenter("zh-TW", {granularity: "word"});
      const segments = Array.from(segmenter.segment(text))
        .map((item) => item.segment.trim())
        .filter(Boolean);
      if (segments.length > 0) {
        return segments;
      }
    } catch {
      // fallback below
    }
  }

  // Fallback: 以空白先切，再以每 7 字近似詞邊界切分，避免生硬逐字斷行
  return text
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((part) => part.match(/.{1,7}/g) ?? []);
}

function measureTextWidth(
  font: opentype.Font | null,
  text: string,
  fontSize: number,
): number {
  if (!font) {
    return text.length * fontSize;
  }
  return font.getAdvanceWidth(text, fontSize, {kerning: true});
}

function wrapCardTextByWidth(
  value: string,
  font: opentype.Font | null,
  fontSize: number,
  maxWidth: number,
): string[] {
  const source = sanitizeCardText(value);
  if (!source) return ["請補上字卡文案"];

  const tokens = segmentWordsZh(source)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) return ["請補上字卡文案"];

  // 強制拆解防線：任何超寬 token 先切成可容納碎片，再交給 DP 平衡分行。
  const safeTokens: string[] = [];
  tokens.forEach((token) => {
    const tokenWidth = measureTextWidth(font, token, fontSize);
    if (tokenWidth <= maxWidth) {
      safeTokens.push(token);
      return;
    }

    // 超寬 token 強制逐字切塊，確保每塊都 <= maxWidth
    let current = "";
    for (const char of token) {
      const candidate = `${current}${char}`;
      const candidateWidth = measureTextWidth(font, candidate, fontSize);
      if (candidateWidth > maxWidth && current) {
        safeTokens.push(current);
        current = char;
      } else {
        current = candidate;
      }
    }
    if (current) {
      safeTokens.push(current);
    }
  });

  const fullText = safeTokens.join("");
  if (
    fullText.length <= 6 &&
    measureTextWidth(font, fullText, fontSize) <= maxWidth
  ) {
    return [fullText];
  }

  const n = safeTokens.length;
  const segmentWidthCache = new Map<string, number>();
  const segmentWidth = (start: number, end: number): number => {
    const key = `${start}:${end}`;
    const cached = segmentWidthCache.get(key);
    if (cached !== undefined) return cached;
    const text = safeTokens.slice(start, end).join("");
    const width = measureTextWidth(font, text, fontSize);
    segmentWidthCache.set(key, width);
    return width;
  };

  const fullWidth = segmentWidth(0, n);
  const estimatedLineCount = Math.max(2, Math.ceil(fullWidth / maxWidth));
  const targetLineWidth = fullWidth / estimatedLineCount;

  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({length: n + 1}, () =>
    Array(estimatedLineCount + 1).fill(INF),
  );
  const nextBreak: number[][] = Array.from({length: n + 1}, () =>
    Array(estimatedLineCount + 1).fill(-1),
  );

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let linesLeft = 1; linesLeft <= estimatedLineCount; linesLeft += 1) {
      for (let j = i + 1; j <= n; j += 1) {
        const width = segmentWidth(i, j);
        const tokensLeft = n - j;
        if (tokensLeft < linesLeft - 1) break;
        if (width > maxWidth) {
          // 僅允許單 token 超寬時單獨成行，避免切斷詞彙
          if (!(j === i + 1 && linesLeft >= 1)) {
            break;
          }
        }

        if (linesLeft === 1 && j !== n) continue;
        const tailCost = linesLeft === 1 ? 0 : dp[j][linesLeft - 1];
        if (!Number.isFinite(tailCost)) continue;

        const balanceCost = Math.pow(width - targetLineWidth, 2);
        const totalCost = balanceCost + tailCost;
        if (totalCost < dp[i][linesLeft]) {
          dp[i][linesLeft] = totalCost;
          nextBreak[i][linesLeft] = j;
        }
      }
    }
  }

  let bestLineCount = -1;
  let bestCost = INF;
  for (let lines = 1; lines <= estimatedLineCount; lines += 1) {
    if (dp[0][lines] < bestCost) {
      bestCost = dp[0][lines];
      bestLineCount = lines;
    }
  }

  if (bestLineCount === -1) {
    return [fullText];
  }

  const lines: string[] = [];
  let cursor = 0;
  let linesLeft = bestLineCount;
  while (cursor < n && linesLeft > 0) {
    const next = nextBreak[cursor][linesLeft];
    if (next <= cursor) break;
    lines.push(safeTokens.slice(cursor, next).join(""));
    cursor = next;
    linesLeft -= 1;
  }

  if (cursor < n) {
    lines.push(safeTokens.slice(cursor).join(""));
  }

  return lines.filter(Boolean);
}

function generateCardSvg(cardText: string): string | null {
  const guardedCardText = enforceCardTextGuardrails(cardText);
  if (!guardedCardText) {
    return null;
  }
  const parsed = guardedCardText
    .split("\n")
    .map((line) => normalizeCardCopy(line))
    .filter(Boolean);
  const source = parsed.join("");
  const canvasWidth = 1080;
  const canvasHeight = 1920;
  const horizontalPadding = 100;
  const maxTextWidth = canvasWidth - horizontalPadding * 2; // 880

  const tryFontSizes = [160, 148, 136, 124, 112, 100, 92, 84];
  let fontSize = 124;
  let contentLines = wrapCardTextByWidth(source, CARD_FONT, fontSize, maxTextWidth);

  for (const size of tryFontSizes) {
    const wrapped = wrapCardTextByWidth(source, CARD_FONT, size, maxTextWidth);
    if (wrapped.length <= 4) {
      fontSize = size;
      contentLines = wrapped;
      break;
    }
    fontSize = size;
    contentLines = wrapped;
  }

  // Auto-fit guard: 若量測誤差導致行寬超界，按比例縮字後重算換行與置中。
  const maxLineWidthBeforeFit = contentLines.reduce(
    (max, line) => Math.max(max, measureTextWidth(CARD_FONT, line, fontSize)),
    0,
  );
  if (maxLineWidthBeforeFit > maxTextWidth) {
    const scale = maxTextWidth / maxLineWidthBeforeFit;
    const finalScale = Math.max(0.75, scale);
    const fittedSize = Math.max(56, Math.floor(fontSize * finalScale));
    if (fittedSize < fontSize) {
      fontSize = fittedSize;
      contentLines = wrapCardTextByWidth(source, CARD_FONT, fontSize, maxTextWidth);
    }
  }

  const lineHeight = Math.round(fontSize * 1.28);
  const blockHeight = lineHeight * contentLines.length;
  const startY = Math.round((canvasHeight - blockHeight) / 2 + fontSize * 0.88);
  const strokeWidth = Math.max(8, Math.round(fontSize * 0.13));

  const textNodes = contentLines
    .map((line, index) => {
      const y = startY + index * lineHeight;
      const lineWidth = measureTextWidth(CARD_FONT, line, fontSize);
      const x = Math.round((canvasWidth - lineWidth) / 2);
      if (!CARD_FONT) {
        return `<g>
  <text x="${x}" y="${y}" font-family="Noto Serif TC, Noto Serif CJK TC, serif" font-size="${fontSize}" font-weight="900" fill="#FFFFFF" stroke="#000000" stroke-width="${strokeWidth}" stroke-linejoin="round" paint-order="stroke fill" filter="url(#titleShadow)">${escapeXml(line)}</text>
</g>`;
      }
      const pathData = CARD_FONT
        .getPath(line, x, y, fontSize, {kerning: true})
        .toPathData(2);
      return `<path d="${pathData}" fill="#FFFFFF" stroke="#000000" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke fill" filter="url(#titleShadow)" />`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="短影音字卡素材">
  <defs>
    <filter id="titleShadow" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="5" stdDeviation="10" flood-color="rgba(0,0,0,0.8)" flood-opacity="1"/>
    </filter>
  </defs>
  ${textNodes}
</svg>`;
}

async function buildAssetsPackZip(sections: GeneratedSections, meta: unknown): Promise<Buffer> {
  const rows = parseStoryboardRows(sections.storyboard);
  const zip = new JSZip();

  const manifest = {
    generatedAt: new Date().toISOString(),
    version: "mvp-v1",
    shots: rows.length,
    meta,
  };

  zip.file("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  zip.file(
    "README.txt",
    [
      "短影音素材包（MVP）",
      "- storyboard/shot-list.json：分鏡結構化資料",
      "- cards/*.png：透明底字卡 Overlay（1080x1920，可直接疊在影片上）",
      "- cards/*.txt：對應字卡文案",
    ].join("\n"),
  );
  zip.file(
    "storyboard/shot-list.json",
    `${JSON.stringify(rows, null, 2)}\n`,
  );

  for (const row of rows) {
    if (!row.cardText) continue;
    const id = String(row.index).padStart(2, "0");
    const durationLabel = row.duration
      .replace(/\s+/g, "")
      .replace(/[–—~～]/g, "-")
      .replace(/秒/g, "s")
      .replace(/[^0-9a-zA-Z-]/g, "");
    const safeDuration = durationLabel ? `${durationLabel.endsWith("s") ? durationLabel : `${durationLabel}s`}` : `segment-${id}`;
    const baseName = `${safeDuration}_card_${id}`;
    zip.file(`cards/${baseName}.txt`, `${row.cardText}\n`);
    const svg = generateCardSvg(row.cardText);
    if (!svg) continue;
    const pngBuffer = await sharp(Buffer.from(svg))
      .png({compressionLevel: 9, quality: 95, palette: false})
      .toBuffer();
    zip.file(`cards/${baseName}.png`, pngBuffer);
  }

  return zip.generateAsync({type: "nodebuffer", compression: "DEFLATE", compressionOptions: {level: 6}})
    .then((buffer) => Buffer.from(buffer))
    .catch((error: unknown) => {
      throw new Error(`素材包建立失敗：${getErrorMessage(error)}`);
    });
}

async function enforceNarrationLength(
  result: string,
  targetChars: number,
  models: string[],
): Promise<string> {
  const narration = extractNarrationBody(result);
  const currentChars = countScriptChars(narration);
  const maxAllowed = Math.floor(targetChars * 1.1);

  if (currentChars <= maxAllowed) {
    return result;
  }

  const minTarget = Math.floor(targetChars * TARGET_CHAR_MIN_RATIO);
  const rewriteSystemPrompt = `你是短影音腳本編修器。請保持原有資訊重點、語氣與客觀中立，將輸入腳本壓縮字數。
硬性規則：
1. 「### 📝 結構化口白腳本」可口播正文必須落在 ${minTarget} 到 ${targetChars} 字。
2. 字數只計算可口播正文，不包含【Hook】等架構節點標籤、段落標題、空行或 Markdown 分隔線。
3. 保留原有章節順序與標題，不可省略任何章節。
4. 「### 🎬 腳本分鏡表」口白內容要與壓縮後口白一致。
5. 「### 📝 結構化口白腳本」需保留【架構節點】標記與逐段換行。
6. 只輸出完整修正版 Markdown，不要額外說明。`;

  return generateContentWithFallback(
    result,
    rewriteSystemPrompt,
    0.2,
    8192,
    models,
  );
}

function isIncompleteSection(section: string): boolean {
  const normalized = section.trim();
  if (!normalized) return true;
  return normalized.includes("模型本次未完整輸出此段");
}

function hasStoryboardRows(storyboardSection: string): boolean {
  const rows = parseStoryboardRows(storyboardSection);
  return rows.length > 0;
}

function shouldRetryGeneration(
  sections: GeneratedSections,
  minChars: number,
): boolean {
  const narrationChars = countScriptChars(sections.narration);
  if (narrationChars < minChars) {
    return true;
  }
  if (isIncompleteSection(sections.brain) || isIncompleteSection(sections.analysis)) {
    return true;
  }
  if (isIncompleteSection(sections.storyboard) || !hasStoryboardRows(sections.storyboard)) {
    return true;
  }
  return false;
}

async function repairIncompleteOutput(
  sourceText: string,
  previousResult: string,
  writerSystemPrompt: string,
  minChars: number,
  targetChars: number,
  temperature: number,
  maxOutputTokens: number,
  models: string[],
): Promise<string> {
  const repairPrompt = [
    writerSystemPrompt,
    "",
    "【補救要求】",
    `1. 上一版輸出不合格，因為「### 📝 結構化口白腳本」可口播正文不足 ${minChars} 字，或缺少完整「### 🎬 腳本分鏡表」。`,
    `2. 這次必須把「### 📝 結構化口白腳本」可口播正文寫到 ${minChars}-${targetChars} 字。`,
    "3. 字數只計算可口播正文，不包含【Hook】等架構節點標籤、段落標題、空行或 Markdown 分隔線。",
    "4. 必須完整輸出四個區塊：企劃大腦解析、企劃分析、結構化口白腳本、腳本分鏡表。",
    "5. 腳本分鏡表必須是可解析的 Markdown 表格，至少 8 列以上，不可省略成 ...。",
    "6. 結構化口白腳本需保留【架構節點】標記，但每個節點下方要有足量正文，不可只寫一句。",
    "7. 只輸出最終完整 Markdown，不要解釋。",
    "",
    "【上一版失敗輸出】",
    previousResult,
  ].join("\n");

  return generateContentWithFallback(
    sourceText,
    repairPrompt,
    temperature,
    maxOutputTokens,
    models,
  );
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(cors(corsOptions));
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (isCorsBlockedError(error)) {
        return res.status(403).json({error: "CORS origin not allowed"});
      }

      return next(error);
    },
  );
  app.use(express.json({limit: "1mb"}));

  app.get("/api/health", (_req, res) => {
    return res.status(200).json({status: "ok"});
  });

  app.post("/api/scrape", async (req, res) => {
    try {
      const rawUrl = normalizeString(req.body?.url);
      if (!rawUrl) {
        return res.status(400).json({error: "URL is required"});
      }

      const safeUrl = await assertSafePublicUrl(rawUrl);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), SCRAPE_TIMEOUT_MS);

      const response = await fetch(safeUrl, {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
        },
      }).finally(() => clearTimeout(timeoutId));

      if (!response.ok) {
        return res
          .status(400)
          .json({error: `網頁擷取失敗，HTTP 狀態碼：${response.status}`});
      }

      const html = await response.text();
      const text = extractArticleText(html);
      if (text.length < MIN_TEXT_LENGTH) {
        return res.status(400).json({
          error: "網頁中可提取文字過少，請確認網址是否為文章頁面。",
        });
      }

      return res.json({text});
    } catch (error: unknown) {
      return res.status(500).json({
        error:
          getErrorMessage(error) ||
          "網頁擷取失敗。請確認網址是否正確，或該網站可能阻擋了爬蟲。",
      });
    }
  });

  app.post("/api/generate", async (req, res) => {
    try {
      const body = req.body as GenerateRequest;
      const text = sanitizeInput(normalizeString(body.text), MAX_INPUT_CHARS);
      if (!text) {
        return res.status(400).json({error: "text is required"});
      }

      const length = normalizeString(body.length, "60秒 (約300字)");
      const structure = normalizeString(body.structure, "AI 自動判斷 (預設)");
      const audience = sanitizeInput(
        normalizeString(body.audience, DEFAULT_AUDIENCE),
        2000,
      );
      const platform = sanitizeInput(
        normalizeString(body.platform, "Instagram Reels"),
        80,
      );
      const sensitivity = sanitizeInput(normalizeString(body.sensitivity, "中"), 20);
      const modelProfile = normalizeModelProfile(body.modelProfile);
      const variantPreference = normalizeVariantPreference(body.variantPreference);
      const styleExamples = sanitizeInput(
        normalizeString(body.styleExamples),
        MAX_STYLE_EXAMPLE_CHARS,
      );
      const temperature = sanitizeTemperature(body.temperature);
      const modelConfig = MODEL_PROFILE_CONFIG[modelProfile];

      const context: StrategyContext = {audience, platform, sensitivity};
      const planning = await planScriptStrategy(
        text,
        length,
        structure,
        context,
        modelConfig.plannerModels,
      );
      const finalStructure = normalizeStructureValue(planning.chosenStructure);

      const basePrompt = buildSystemPrompt(length, finalStructure, styleExamples);
      const planningMemo = buildPlanningMemo(planning);
      const targetChars = parseTargetCharsFromLength(length);
      const minChars = Math.floor(targetChars * TARGET_CHAR_MIN_RATIO);
      const outputType = variantOutputType(variantPreference);
      const autoDecision =
        outputType === "auto_recommended"
          ? await generateAutoVariantDecision(
              text,
              length,
              planning,
              context,
              modelConfig.plannerModels,
            )
          : null;
      const forcedVariant: VariantLabel =
        outputType === "locked"
          ? normalizeVariantLabel(variantLabel(variantPreference)) ?? "平衡版"
          : autoDecision?.selected ?? "平衡版";
      const writerSystemPrompt = [
        basePrompt,
        "",
        "【受眾與平台上下文】",
        `- 目標受眾：${context.audience}`,
        `- 發布平台：${context.platform}`,
        `- 議題敏感度：${context.sensitivity}`,
        "",
        "【兩階段企劃分析結果】",
        planningMemo,
        "",
        "【評分 Rubric（總分 100）】",
        buildRubricText(),
        "",
        "【字數硬性限制】",
        `- 「### 📝 結構化口白腳本」可口播正文需控制在 ${minChars}-${targetChars} 字。`,
        "- 字數只計算可口播正文，不包含【Hook】等架構節點標籤、段落標題、空行或 Markdown 分隔線。",
        "- 請優先刪除冗詞與重複句，不要刪除關鍵事實。",
        "- 「### 📝 結構化口白腳本」必須保留【架構節點】並逐段換行，長句可依逗號再斷行。",
        "",
        outputType === "auto_recommended"
          ? `【自動推薦決策（已完成）】\n${renderDecisionSummary(autoDecision ?? defaultAutoDecision())}`
          : "",
        "",
        "【加強要求】",
        `0. 本次模型檔位：${modelProfile}。`,
        `1. 本次版本偏好：${variantLabel(variantPreference)}。`,
        `2. 最終採用版本固定為：${forcedVariant}。`,
        outputType === "auto_recommended"
          ? "3. 在「### 📊 企劃分析」中完整呈現三版本比較表，並填入「最終採用版本」。"
          : "3. 在「### 📊 企劃分析」中說明指定版本的採用理由，並填入「最終採用版本」。",
        `4. 「### 📝 結構化口白腳本」與「### 🎬 腳本分鏡表」只能輸出「${forcedVariant}」內容，不可混入其他版本。`,
        "5. 若素材缺乏證據，必須使用保守敘述，並在企劃分析寫出風險提醒。",
      ].join("\n");

      const result = await generateContentWithFallback(
        text,
        writerSystemPrompt,
        temperature,
        modelConfig.writerMaxOutputTokens,
        modelConfig.writerModels,
      );
      const normalizedResult = await enforceNarrationLength(
        result,
        targetChars,
        modelConfig.writerModels,
      );
      let parsedSections = parseGeneratedSections(normalizedResult);

      if (shouldRetryGeneration(parsedSections, minChars)) {
        let previousResult = normalizedResult;
        const repairedResult = await repairIncompleteOutput(
          text,
          previousResult,
          writerSystemPrompt,
          minChars,
          targetChars,
          temperature,
          modelConfig.writerMaxOutputTokens,
          modelConfig.writerModels,
        );
        const repairedNormalizedResult = await enforceNarrationLength(
          repairedResult,
          targetChars,
          modelConfig.writerModels,
        );
        parsedSections = parseGeneratedSections(repairedNormalizedResult);
        previousResult = repairedNormalizedResult;

        if (shouldRetryGeneration(parsedSections, minChars)) {
          const finalRepairedResult = await repairIncompleteOutput(
            text,
            previousResult,
            writerSystemPrompt,
            minChars,
            targetChars,
            temperature,
            modelConfig.writerMaxOutputTokens,
            modelConfig.writerModels,
          );
          const finalRepairedNormalizedResult = await enforceNarrationLength(
            finalRepairedResult,
            targetChars,
            modelConfig.writerModels,
          );
          parsedSections = parseGeneratedSections(finalRepairedNormalizedResult);
        }
      }

      const generatedSections = ensurePlanningSections(
        parsedSections,
        text,
        planning,
        forcedVariant,
      );
      const canonical = buildCanonicalMarkdownFromSections(
        generatedSections,
        parseTargetSecondsFromLength(length),
      );
      const finalResolvedVariant =
        outputType === "auto_recommended"
          ? autoDecision?.selected ?? defaultAutoVariant()
          : forcedVariant;
      const storyboardRows = parseStoryboardRows(canonical.sections.storyboard);
      return res.json({
        result: canonical.result,
        generatedSections: canonical.sections,
        storyboardRows,
        generationMeta: {
          requestedVariant: variantLabel(variantPreference),
          outputType,
          outputLabel:
            outputType === "locked"
              ? `${variantLabel(variantPreference)}（已鎖定）`
              : `${finalResolvedVariant}（AI 自動推薦）`,
          resolvedVariant: finalResolvedVariant,
          chosenStructure: finalStructure,
        },
      });
    } catch (error: unknown) {
      return res
        .status(500)
        .json({error: `AI 生成失敗：${getErrorMessage(error)}`});
    }
  });

  app.post("/api/assets-pack", async (req, res) => {
    try {
      const body = req.body as {
        generatedSections?: Partial<GeneratedSections>;
        generationMeta?: unknown;
      };
      const rawSections = body.generatedSections;
      if (!rawSections) {
        return res.status(400).json({error: "generatedSections is required"});
      }

      const sections: GeneratedSections = {
        brain: normalizeString(rawSections.brain),
        analysis: normalizeString(rawSections.analysis),
        narration: normalizeString(rawSections.narration),
        storyboard: normalizeString(rawSections.storyboard),
      };

      if (!sections.storyboard) {
        return res.status(400).json({error: "storyboard is required"});
      }

      const zipBuffer = await buildAssetsPackZip(sections, body.generationMeta ?? null);
      const fileName = `reels-assets-pack-${Date.now()}.zip`;
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      return res.status(200).send(zipBuffer);
    } catch (error: unknown) {
      return res
        .status(500)
        .json({error: `素材包匯出失敗：${getErrorMessage(error)}`});
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const viteModule = await import("vite");
    const vite = await viteModule.createServer({
      server: {middlewareMode: true},
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static("dist"));
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
