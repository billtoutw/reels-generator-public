import {KeyboardEvent} from 'react';
import {Loader2, Play, Sparkles, Settings2} from 'lucide-react';
import {clsx, type ClassValue} from 'clsx';
import {twMerge} from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type InputCardProps = {
  activeTab: 'url' | 'text';
  onTabChange: (tab: 'url' | 'text') => void;
  urlInput: string;
  onUrlInputChange: (value: string) => void;
  textInput: string;
  onTextInputChange: (value: string) => void;
  isLoading: boolean;
  onStart: () => void;
  hasResult: boolean;
  urlError: string;
  onOpenMobileSettings: () => void;
};

export default function InputCard({
  activeTab,
  onTabChange,
  urlInput,
  onUrlInputChange,
  textInput,
  onTextInputChange,
  isLoading,
  onStart,
  hasResult,
  urlError,
  onOpenMobileSettings,
}: InputCardProps) {
  const handleShortcut = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (isLoading) {
        return;
      }
      onStart();
    }
  };

  return (
    <section className="rounded-xl border border-gray-100 bg-white shadow-sm">
      <div className="border-b border-gray-100 px-3 pt-3 md:px-5 md:pt-4">
        <div className="inline-flex w-full rounded-lg bg-gray-100 p-1 md:w-auto">
          <button
            onClick={() => onTabChange('url')}
            className={cn(
              'flex-1 rounded-md px-4 py-2 text-sm font-medium transition-all duration-200 md:flex-none',
              activeTab === 'url'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-800',
            )}
          >
            🔗 輸入網址
          </button>
          <button
            onClick={() => onTabChange('text')}
            className={cn(
              'flex-1 rounded-md px-4 py-2 text-sm font-medium transition-all duration-200 md:flex-none',
              activeTab === 'text'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-800',
            )}
          >
            📝 貼上文字
          </button>
        </div>
      </div>

      <div className="space-y-4 p-4 md:p-5">
        {activeTab === 'url' ? (
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">請輸入文章網址 (URL)</label>
            <input
              type="url"
              className={cn(
                'w-full rounded-lg border bg-white p-3 text-sm text-gray-800 outline-none transition focus:ring-2 focus:ring-blue-100',
                urlError
                  ? 'border-red-300 focus:border-red-400'
                  : 'border-gray-200 focus:border-blue-400',
              )}
              placeholder="https://example.com/article"
              value={urlInput}
              onChange={(e) => onUrlInputChange(e.target.value)}
              onKeyDown={handleShortcut}
            />
            {urlError && <p className="text-xs font-medium text-red-600">{urlError}</p>}
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">請輸入文章純文字</label>
            <textarea
              className="h-36 w-full rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100 md:h-48"
              placeholder="在此貼上您的文章內容..."
              value={textInput}
              onChange={(e) => onTextInputChange(e.target.value)}
              onKeyDown={handleShortcut}
            />
          </div>
        )}

        <div className="md:hidden">
          <button
            type="button"
            onClick={onOpenMobileSettings}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition hover:border-gray-300 hover:bg-gray-50"
          >
            <Settings2 className="h-4 w-4" />
            調整生成設定
          </button>
        </div>

        <button
          onClick={onStart}
          disabled={isLoading}
          aria-busy={isLoading}
          className={cn(
            'flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold text-white transition-all duration-200',
            'bg-gradient-to-r from-blue-600 to-cyan-500',
            'hover:-translate-y-0.5 hover:from-blue-700 hover:to-cyan-600 hover:shadow-lg',
            'active:scale-[0.99]',
            'disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none disabled:active:scale-100',
            'md:mx-auto md:w-[65%]',
          )}
        >
          {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          {isLoading ? '處理中，請稍候...' : '啟動腳本生成'}
        </button>

        {!hasResult && (
          <div className="rounded-lg border border-dashed border-gray-100/80 bg-gray-50/30 px-4 py-5 text-center text-sm text-gray-300">
            <div className="mb-1 inline-flex items-center gap-2 font-medium text-gray-300">
              <Sparkles className="h-4 w-4" />
              快速開始
            </div>
            <p className="text-gray-300">1. 輸入素材 ➔ 2. 調整設定 ➔ 3. 獲取腳本</p>
          </div>
        )}
      </div>
    </section>
  );
}
