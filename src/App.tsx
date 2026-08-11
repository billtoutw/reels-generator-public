import {useEffect, useMemo, useRef, useState} from 'react';
import {Loader2, AlertCircle} from 'lucide-react';
import {clsx, type ClassValue} from 'clsx';
import {twMerge} from 'tailwind-merge';
import SettingsPanel from './components/SettingsPanel';
import InputCard from './components/InputCard';
import ResultPanel from './components/ResultPanel';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const LOADING_MESSAGES = [
  '🚀 正在喚醒 AI 引擎與製圖伺服器...',
  '正在整理文章素材與企劃方向...',
  '正在生成腳本、分鏡與素材包資料...',
];
const NETWORK_ERROR_MESSAGE =
  '後端連線暫時中斷，Render 可能正在冷啟動或剛完成部署。請稍候 30 秒後再試一次。';

type Status = 'idle' | 'scraping' | 'generating' | 'success' | 'error';
type GenerationMeta = {
  requestedVariant: string;
  outputType: 'auto_recommended' | 'locked';
  outputLabel: string;
  resolvedVariant: string;
  chosenStructure: string;
};
type GeneratedSections = {
  brain: string;
  analysis: string;
  narration: string;
  storyboard: string;
};

function ResultSkeleton() {
  return (
    <div className="space-y-4 rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="h-5 w-40 animate-pulse rounded bg-gray-200" />
      <div className="space-y-2">
        <div className="h-4 w-full animate-pulse rounded bg-gray-100" />
        <div className="h-4 w-11/12 animate-pulse rounded bg-gray-100" />
        <div className="h-4 w-10/12 animate-pulse rounded bg-gray-100" />
      </div>
      <div className="space-y-2">
        <div className="h-4 w-full animate-pulse rounded bg-gray-100" />
        <div className="h-4 w-9/12 animate-pulse rounded bg-gray-100" />
      </div>
    </div>
  );
}

function validateUrlInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '請輸入有效的 URL';
  }

  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return '請輸入有效的 URL';
    }
    return '';
  } catch {
    return '請輸入有效的 URL';
  }
}

function formatErrorMessage(prefix: string, message: string): string {
  const rawMessage = message.startsWith(`${prefix}：`)
    ? message.slice(prefix.length + 1)
    : message;
  const displayMessage = /failed to fetch|networkerror|load failed/i.test(rawMessage)
    ? NETWORK_ERROR_MESSAGE
    : rawMessage;
  return `${prefix}：${displayMessage}`;
}

function LoadingNotice({
  loadingText,
  statusMessage,
}: {
  loadingText: string;
  statusMessage: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="overflow-hidden rounded-lg border border-cyan-200 bg-white shadow-sm"
    >
      <div className="border-l-4 border-cyan-500 p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-cyan-50 text-cyan-700">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-gray-900 md:text-base">{loadingText}</p>
            <p className="mt-1 text-xs font-medium text-gray-600 md:text-sm">
              (若為今日首次啟動，需等待約 30-50 秒，請喝口水稍候一下 ☕)
            </p>
            {statusMessage && (
              <p className="mt-3 rounded-md bg-cyan-50 px-3 py-2 text-xs font-medium text-cyan-800 md:text-sm">
                目前進度：{statusMessage}
              </p>
            )}
          </div>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-cyan-100">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-cyan-500" />
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [length, setLength] = useState('60秒 (約300字)');
  const [structure, setStructure] = useState('AI 自動判斷 (預設)');
  const [sensitivity, setSensitivity] = useState('中');
  const [variantPreference, setVariantPreference] = useState<'auto' | 'conservative' | 'balanced' | 'aggressive'>('aggressive');
  const [styleExampleInputs, setStyleExampleInputs] = useState<string[]>(['']);
  const [temperature, setTemperature] = useState(0.8);

  const [activeTab, setActiveTab] = useState<'url' | 'text'>('url');
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState('');
  const [textInput, setTextInput] = useState('');

  const [status, setStatus] = useState<Status>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [loadingText, setLoadingText] = useState(LOADING_MESSAGES[0]);
  const [result, setResult] = useState('');
  const [generatedSections, setGeneratedSections] = useState<GeneratedSections | null>(null);
  const [generationMeta, setGenerationMeta] = useState<GenerationMeta | null>(null);
  const [copied, setCopied] = useState(false);
  const [isExportingAssets, setIsExportingAssets] = useState(false);
  const [isMobileSettingsOpen, setIsMobileSettingsOpen] = useState(false);
  const mobileSheetRef = useRef<HTMLDivElement | null>(null);
  const previousFocusedRef = useRef<HTMLElement | null>(null);

  const styleExamples = useMemo(
    () => styleExampleInputs.map((item) => item.trim()).filter(Boolean).join('\n---\n'),
    [styleExampleInputs],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl('/api/health'), {signal: controller.signal}).catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!isMobileSettingsOpen) {
      return;
    }

    previousFocusedRef.current = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusableSelector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

    const focusFirstInSheet = () => {
      const container = mobileSheetRef.current;
      if (!container) return;
      const focusable = Array.from(container.querySelectorAll<HTMLElement>(focusableSelector));
      (focusable[0] ?? container).focus();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsMobileSettingsOpen(false);
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const container = mobileSheetRef.current;
      if (!container) {
        return;
      }

      const focusable = Array.from(container.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => !element.hasAttribute('disabled'),
      );

      if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement as HTMLElement | null;
      const isFocusInsideSheet = activeElement ? container.contains(activeElement) : false;

      if (!isFocusInsideSheet) {
        event.preventDefault();
        first.focus();
        return;
      }

      if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const rafId = window.requestAnimationFrame(focusFirstInSheet);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = originalOverflow;
      previousFocusedRef.current?.focus();
    };
  }, [isMobileSettingsOpen]);

  useEffect(() => {
    if (!isLoading) {
      setLoadingText(LOADING_MESSAGES[0]);
      return;
    }

    let messageIndex = 0;
    const intervalId = window.setInterval(() => {
      messageIndex = (messageIndex + 1) % LOADING_MESSAGES.length;
      setLoadingText(LOADING_MESSAGES[messageIndex]);
    }, 9000);

    return () => window.clearInterval(intervalId);
  }, [isLoading]);

  const handleStyleExampleChange = (index: number, value: string) => {
    setStyleExampleInputs((prev) => prev.map((item, i) => (i === index ? value : item)));
  };

  const addStyleExampleInput = () => {
    setStyleExampleInputs((prev) => [...prev, '']);
  };

  const removeStyleExampleInput = (index: number) => {
    setStyleExampleInputs((prev) => {
      if (prev.length === 1) {
        return [''];
      }
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error: unknown) {
      console.error('Failed to copy text:', error);
    }
  };

  const handleExportAssets = async () => {
    if (!generatedSections) {
      setStatus('error');
      setStatusMessage('目前沒有可匯出的分鏡資料，請先生成腳本。');
      return;
    }

    setIsExportingAssets(true);
    try {
      const response = await fetch(apiUrl('/api/assets-pack'), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          generatedSections,
          generationMeta,
        }),
      });

      if (!response.ok) {
        const data = (await response.json()) as {error?: string};
        throw new Error(data.error || '素材包匯出失敗');
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') || '';
      const fileNameMatch = disposition.match(/filename=\"?([^\";]+)\"?/i);
      const fileName = fileNameMatch?.[1] || 'reels-assets-pack.zip';

      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(downloadUrl);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '未知錯誤';
      setStatus('error');
      setStatusMessage(formatErrorMessage('素材包匯出失敗', message));
    } finally {
      setIsExportingAssets(false);
    }
  };

  const generateScript = async (text: string) => {
    setStatus('generating');
    setStatusMessage('正在進行企劃分析與三版本腳本生成...');
    setResult('');
    setGeneratedSections(null);
    setGenerationMeta(null);

    try {
      const response = await fetch(apiUrl('/api/generate'), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          text,
          length,
          structure,
          sensitivity,
          variantPreference,
          styleExamples,
          temperature,
        }),
      });

      const data = (await response.json()) as {
        result?: string;
        error?: string;
        generatedSections?: GeneratedSections;
        generationMeta?: GenerationMeta;
      };

      if (!response.ok) {
        throw new Error(data.error || 'AI 生成失敗');
      }

      setResult(data.result || '');
      setGeneratedSections(data.generatedSections || null);
      setGenerationMeta(data.generationMeta || null);
      setStatus('success');
      setStatusMessage('腳本生成完成！');
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '未知錯誤';
      setStatus('error');
      setStatusMessage(formatErrorMessage('AI 生成失敗', message));
      setResult('');
      setGeneratedSections(null);
      setGenerationMeta(null);
    }
  };

  const handleStart = async () => {
    if (isLoading) {
      return;
    }

    if (activeTab === 'url') {
      const validationError = validateUrlInput(urlInput);
      setUrlError(validationError);
      if (validationError) {
        setStatus('error');
        setStatusMessage('請先修正網址格式');
        return;
      }
    } else if (!textInput.trim()) {
      setStatus('error');
      setStatusMessage('請輸入純文字內容！');
      return;
    }

    setIsLoading(true);
    setLoadingText(LOADING_MESSAGES[0]);
    setResult('');
    setGeneratedSections(null);
    setGenerationMeta(null);

    try {
      if (activeTab === 'url') {
        setStatus('scraping');
        setStatusMessage('正在擷取網頁內容...');

        const res = await fetch(apiUrl('/api/scrape'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({url: urlInput.trim()}),
        });

        const data = (await res.json()) as {text?: string; error?: string};
        if (!res.ok || !data.text) {
          throw new Error(data.error || '網頁擷取失敗');
        }

        await generateScript(data.text);
      } else {
        setUrlError('');
        await generateScript(textInput);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '未知錯誤';
      const prefix = activeTab === 'url' ? '網頁擷取失敗' : 'AI 生成失敗';
      setStatus('error');
      setStatusMessage(formatErrorMessage(prefix, message));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-50 text-gray-900">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:flex-row md:px-6 md:py-8">
        <main className="order-1 flex-1">
          <div className="mx-auto w-full max-w-4xl space-y-6 md:space-y-7">
            <div className="text-center md:text-left">
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 md:text-4xl">
                🎬 短影音腳本產生器
              </h1>
              <p className="mt-2 text-sm text-gray-500 md:text-base">
                貼上文章網址或文字素材，快速生成可直接進剪輯流程的腳本。
              </p>
            </div>

            <InputCard
              activeTab={activeTab}
              onTabChange={(tab) => {
                setActiveTab(tab);
                if (tab === 'text') {
                  setUrlError('');
                }
              }}
              urlInput={urlInput}
              onUrlInputChange={(value) => {
                setUrlInput(value);
                if (urlError) {
                  setUrlError(validateUrlInput(value));
                }
              }}
              textInput={textInput}
              onTextInputChange={setTextInput}
              isLoading={isLoading}
              onStart={handleStart}
              hasResult={Boolean(result)}
              urlError={activeTab === 'url' ? urlError : ''}
              onOpenMobileSettings={() => setIsMobileSettingsOpen(true)}
            />

            {isLoading && <LoadingNotice loadingText={loadingText} statusMessage={statusMessage} />}

            {!isLoading && status === 'error' && (
              <div
                className={cn(
                  'rounded-lg border p-4',
                  'border-red-200 bg-red-50 text-red-700',
                )}
              >
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                  <p className="text-sm font-medium">{statusMessage}</p>
                </div>
              </div>
            )}

            {isLoading && <ResultSkeleton />}

            {result && !isLoading && (
              <ResultPanel
                result={result}
                generatedSections={generatedSections}
                generationMeta={generationMeta}
                copied={copied}
                onCopy={handleCopy}
                onExportAssets={handleExportAssets}
                isExportingAssets={isExportingAssets}
              />
            )}
          </div>
        </main>

        <aside className="order-2 hidden md:block md:w-[340px] md:shrink-0">
          <SettingsPanel
            mode="desktop"
            length={length}
            onLengthChange={setLength}
            structure={structure}
            onStructureChange={setStructure}
            sensitivity={sensitivity}
            onSensitivityChange={setSensitivity}
            variantPreference={variantPreference}
            onVariantPreferenceChange={setVariantPreference}
            styleExampleInputs={styleExampleInputs}
            onStyleExampleChange={handleStyleExampleChange}
            onAddStyleExample={addStyleExampleInput}
            onRemoveStyleExample={removeStyleExampleInput}
            temperature={temperature}
            onTemperatureChange={setTemperature}
          />
        </aside>
      </div>

      <div
        className={cn(
          'fixed inset-0 z-40 bg-black/30 transition-opacity duration-200 md:hidden',
          isMobileSettingsOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        aria-hidden="true"
        onClick={() => setIsMobileSettingsOpen(false)}
      />
      <div
        ref={mobileSheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="生成設定面板"
        tabIndex={-1}
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 transition-transform duration-300 md:hidden',
          isMobileSettingsOpen ? 'translate-y-0' : 'translate-y-full',
        )}
      >
        <SettingsPanel
          mode="sheet"
          onClose={() => setIsMobileSettingsOpen(false)}
          length={length}
          onLengthChange={setLength}
          structure={structure}
          onStructureChange={setStructure}
          sensitivity={sensitivity}
          onSensitivityChange={setSensitivity}
          variantPreference={variantPreference}
          onVariantPreferenceChange={setVariantPreference}
          styleExampleInputs={styleExampleInputs}
          onStyleExampleChange={handleStyleExampleChange}
          onAddStyleExample={addStyleExampleInput}
          onRemoveStyleExample={removeStyleExampleInput}
          temperature={temperature}
          onTemperatureChange={setTemperature}
        />
      </div>
    </div>
  );
}
