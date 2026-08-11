import {useMemo} from 'react';
import {Copy, Check, Sparkles, Package, Loader2} from 'lucide-react';
import MarkdownRenderer from '../MarkdownRenderer';

type GenerationMeta = {
  requestedVariant: string;
  outputType: 'auto_recommended' | 'locked';
  outputLabel: string;
  resolvedVariant: string;
  chosenStructure: string;
};

type SectionMap = {
  brain: string;
  analysis: string;
  narrationBody: string;
  storyboard: string;
};
type GeneratedSections = {
  brain: string;
  analysis: string;
  narration: string;
  storyboard: string;
};

function normalizeHeadingText(value: string): string {
  return value.replace(/\s+/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function sectionBody(section: string): string {
  const lines = section.split('\n');
  return lines.slice(1).join('\n').trim();
}

function splitByH3Sections(markdown: string): Array<{heading: string; section: string}> {
  const headingRegex = /^###\s*(.+)$/gm;
  const matches: Array<{heading: string; start: number; end: number}> = [];

  let match: RegExpExecArray | null = headingRegex.exec(markdown);
  while (match) {
    matches.push({
      heading: match[1]?.trim() ?? '',
      start: match.index,
      end: headingRegex.lastIndex,
    });
    match = headingRegex.exec(markdown);
  }

  if (matches.length === 0) {
    return [];
  }

  return matches.map((item, index) => {
    const nextStart = index + 1 < matches.length ? matches[index + 1].start : markdown.length;
    return {
      heading: item.heading,
      section: markdown.slice(item.start, nextStart).trim(),
    };
  });
}

function findSection(
  sections: Array<{heading: string; section: string}>,
  keywords: string[],
): string {
  const normalizedKeywords = keywords.map((keyword) => normalizeHeadingText(keyword));
  const found = sections.find((item) => {
    const normalizedHeading = normalizeHeadingText(item.heading);
    return normalizedKeywords.some((keyword) => normalizedHeading.includes(keyword));
  });
  return found?.section ?? '';
}

function prettifyNarration(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }
  const lineCount = trimmed.split('\n').filter((line) => line.trim().length > 0).length;
  if (lineCount >= 4) {
    return trimmed;
  }
  const sentences = trimmed
    .split(/(?<=[。！？!?])\s*/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (sentences.length <= 1) {
    return trimmed;
  }
  return sentences.join('\n');
}

function parseResultSections(markdown: string): SectionMap {
  const sections = splitByH3Sections(markdown);

  const brain =
    findSection(sections, ['企劃大腦解析', '企劃大腦']) ||
    '### 🧠 企劃大腦解析\n\n*（模型本次未完整輸出此段，已由系統保底補齊）*';
  const analysis =
    findSection(sections, ['企劃分析']) || '### 📊 企劃分析\n\n*（模型本次未完整輸出此段，請重新生成一次）*';
  const narrationRaw = findSection(sections, ['結構化口白腳本', '純文字口白腳本', '口白腳本']);
  const storyboard = findSection(sections, ['腳本分鏡表', '分鏡表']);

  const narrationWithoutStoryboard = sectionBody(narrationRaw)
    .split('### 🎬 腳本分鏡表')[0]
    .trim();

  return {
    brain,
    analysis,
    narrationBody: prettifyNarration(narrationWithoutStoryboard || markdown),
    storyboard: storyboard || '### 🎬 腳本分鏡表\n\n*（模型本次未完整輸出此段，請重新生成一次）*',
  };
}

function unwrapMarkdownCodeFence(markdown: string): string {
  const trimmed = markdown.trim();
  const fenceMatch = trimmed.match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : markdown;
}

type ResultPanelProps = {
  result: string;
  generatedSections: GeneratedSections | null;
  generationMeta: GenerationMeta | null;
  copied: boolean;
  onCopy: () => void;
  onExportAssets: () => void;
  isExportingAssets: boolean;
};

export default function ResultPanel({
  result,
  generatedSections,
  generationMeta,
  copied,
  onCopy,
  onExportAssets,
  isExportingAssets,
}: ResultPanelProps) {
  const parsedSections = useMemo(() => {
    if (generatedSections) {
      return {
        brain: generatedSections.brain,
        analysis: generatedSections.analysis,
        narrationBody: generatedSections.narration,
        storyboard: unwrapMarkdownCodeFence(generatedSections.storyboard),
      };
    }
    const parsed = parseResultSections(result);
    return {
      ...parsed,
      storyboard: unwrapMarkdownCodeFence(parsed.storyboard),
    };
  }, [generatedSections, result]);

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h3 className="mb-4 text-xl font-semibold text-gray-900">📝 生成結果</h3>
        {generationMeta && (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold">
                <Check className="h-4 w-4" />
                腳本生成完成！
              </div>
              <button
                type="button"
                onClick={onExportAssets}
                disabled={isExportingAssets}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isExportingAssets ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Package className="h-3.5 w-3.5" />
                )}
                {isExportingAssets ? '打包中...' : '匯出素材包 ZIP'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs md:text-sm">
              <span>
                <strong>輸出版本：</strong>
                {generationMeta.outputLabel}
              </span>
              <span className="hidden text-emerald-300 md:inline">|</span>
              <span>
                <strong>採用架構：</strong>
                {generationMeta.chosenStructure}
              </span>
              <span className="hidden text-emerald-300 md:inline">|</span>
              <span>
                <strong>你的選擇：</strong>
                {generationMeta.requestedVariant}
              </span>
            </div>
          </div>
        )}

        <div className="space-y-4">
          <details className="group rounded-lg border border-gray-200 bg-white shadow-sm">
            <summary className="flex cursor-pointer items-center justify-between rounded-lg px-6 py-4 font-semibold text-gray-900 marker:content-none hover:bg-gray-50">
              🧠 企劃大腦解析
              <span className="transition group-open:rotate-180">⌄</span>
            </summary>
            <div className="prose prose-blue max-w-none border-t border-gray-100 px-6 pb-6 pt-4">
              <MarkdownRenderer content={parsedSections.brain} />
            </div>
          </details>

          <details className="group rounded-lg border border-gray-200 bg-white shadow-sm">
            <summary className="flex cursor-pointer items-center justify-between rounded-lg px-6 py-4 font-semibold text-gray-900 marker:content-none hover:bg-gray-50">
              📊 企劃分析
              <span className="transition group-open:rotate-180">⌄</span>
            </summary>
            <div className="prose prose-blue max-w-none border-t border-gray-100 px-6 pb-6 pt-4">
              <MarkdownRenderer content={parsedSections.analysis} />
            </div>
          </details>

          <details className="group rounded-lg border border-gray-200 bg-white shadow-sm" open>
            <summary className="flex cursor-pointer items-center justify-between rounded-lg px-6 py-4 font-semibold text-gray-900 marker:content-none hover:bg-gray-50">
              📝 結構化口白腳本
              <span className="transition group-open:rotate-180">⌄</span>
            </summary>
            <div className="border-t border-gray-100 px-6 pb-6 pt-4">
              {generationMeta && (
                <p className="mb-3 text-xs text-gray-600">
                  目前顯示腳本版本：<strong>{generationMeta.outputLabel}</strong>
                </p>
              )}
              <pre className="whitespace-pre-wrap rounded-md border border-gray-200 bg-gray-50 p-4 font-sans text-gray-700">
                {parsedSections.narrationBody}
              </pre>
            </div>
          </details>

          <details className="group rounded-lg border border-gray-200 bg-white shadow-sm">
            <summary className="flex cursor-pointer items-center justify-between rounded-lg px-6 py-4 font-semibold text-gray-900 marker:content-none hover:bg-gray-50">
              🎬 腳本分鏡表
              <span className="transition group-open:rotate-180">⌄</span>
            </summary>
            <div className="prose prose-blue max-w-none border-t border-gray-100 px-6 pb-6 pt-4">
              <MarkdownRenderer content={parsedSections.storyboard} />
            </div>
          </details>
        </div>
      </div>

      <div>
        <h3 className="mb-4 text-xl font-semibold text-gray-900">📋 完整複製</h3>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
              <Sparkles className="h-3.5 w-3.5" />
              Markdown
            </span>
            <button
              onClick={onCopy}
              className="flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium text-gray-600 transition hover:bg-gray-200 hover:text-gray-900"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已複製！' : '複製'}
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white p-4">
            <pre className="whitespace-pre-wrap font-mono text-sm text-gray-700">{result}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}
