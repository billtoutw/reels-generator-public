import {useState} from 'react';
import {Plus, Trash2, X} from 'lucide-react';

type VariantPreference = 'auto' | 'conservative' | 'balanced' | 'aggressive';

type SettingsPanelProps = {
  mode: 'desktop' | 'sheet';
  length: string;
  onLengthChange: (value: string) => void;
  structure: string;
  onStructureChange: (value: string) => void;
  sensitivity: string;
  onSensitivityChange: (value: string) => void;
  variantPreference: VariantPreference;
  onVariantPreferenceChange: (value: VariantPreference) => void;
  styleExampleInputs: string[];
  onStyleExampleChange: (index: number, value: string) => void;
  onAddStyleExample: () => void;
  onRemoveStyleExample: (index: number) => void;
  temperature: number;
  onTemperatureChange: (value: number) => void;
  onClose?: () => void;
};

const structureOptions = [
  'AI 自動判斷 (預設)',
  '1. 條列解析型（三點條列：e.g.賈永婕訪不義遺址）',
  '2. 提問與正反辯證型 (正反觀點：e.g.猴硐沒貓)',
  '3. 現象深度剖析型（解答複雜現象：e.g.台灣病）',
  '4. 實用教學 / 懶人包型 (e.g.500元鈔票的前世今生)',
  '5. 懸疑故事與歷史解謎型 (e.g.艾普斯坦案)',
  '6. 人物特寫與職業開箱型 (e.g.Alex Honnold爬101)',
];

function BasicSettings({
  length,
  onLengthChange,
}: {
  length: string;
  onLengthChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <label className="text-sm font-medium text-gray-700">影片長度設定</label>
      <select
        className="w-full rounded-lg border border-gray-200 bg-white p-2.5 text-sm text-gray-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
        value={length}
        onChange={(e) => onLengthChange(e.target.value)}
      >
        <option>30秒 (約150字)</option>
        <option>60秒 (約300字)</option>
        <option>90秒 (約450字)</option>
      </select>
    </div>
  );
}

function AdvancedSettings({
  structure,
  onStructureChange,
  sensitivity,
  onSensitivityChange,
  variantPreference,
  onVariantPreferenceChange,
}: {
  structure: string;
  onStructureChange: (value: string) => void;
  sensitivity: string;
  onSensitivityChange: (value: string) => void;
  variantPreference: VariantPreference;
  onVariantPreferenceChange: (value: VariantPreference) => void;
}) {
  return (
    <div className="space-y-5 overflow-hidden">
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700">指定架構</label>
        <select
          className="w-full rounded-lg border border-gray-200 bg-white p-2.5 text-sm text-gray-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          value={structure}
          onChange={(e) => onStructureChange(e.target.value)}
        >
          {structureOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700">議題敏感度</label>
        <select
          className="w-full rounded-lg border border-gray-200 bg-white p-2.5 text-sm text-gray-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          value={sensitivity}
          onChange={(e) => onSensitivityChange(e.target.value)}
        >
          <option>低</option>
          <option>中</option>
          <option>高</option>
        </select>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700">腳本版本偏好</label>
        <select
          className="w-full rounded-lg border border-gray-200 bg-white p-2.5 text-sm text-gray-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          value={variantPreference}
          onChange={(e) =>
            onVariantPreferenceChange(
              e.target.value as 'auto' | 'conservative' | 'balanced' | 'aggressive',
            )
          }
        >
          <option value="auto">自動推薦（先比較保守/平衡/衝擊）</option>
          <option value="conservative">保守版（風險最低）</option>
          <option value="balanced">平衡版（預設編輯感）</option>
          <option value="aggressive">衝擊版（吸睛優先）</option>
        </select>
      </div>
    </div>
  );
}

function StyleExamples({
  styleExampleInputs,
  onStyleExampleChange,
  onAddStyleExample,
  onRemoveStyleExample,
}: {
  styleExampleInputs: string[];
  onStyleExampleChange: (index: number, value: string) => void;
  onAddStyleExample: () => void;
  onRemoveStyleExample: (index: number) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <label className="text-sm font-medium text-gray-700">公司優質腳本範例</label>
        <button
          type="button"
          onClick={onAddStyleExample}
          className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
        >
          <Plus className="h-3.5 w-3.5" />
          新增其他範例
        </button>
      </div>
      <div className="space-y-2.5">
        {styleExampleInputs.map((item, index) => (
          <div key={`style-example-${index}`} className="rounded-lg border border-gray-200 bg-gray-50/60 p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">範例 {index + 1}</span>
              <button
                type="button"
                onClick={() => onRemoveStyleExample(index)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-gray-500 transition hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
                移除
              </button>
            </div>
            <textarea
              className="min-h-[92px] w-full rounded-md border border-gray-200 bg-white p-2 text-sm text-gray-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              value={item}
              onChange={(e) => onStyleExampleChange(index, e.target.value)}
              placeholder="貼上高品質腳本片段..."
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function TemperatureSetting({
  temperature,
  onTemperatureChange,
}: {
  temperature: number;
  onTemperatureChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <label className="text-sm font-medium text-gray-700">AI 創意程度</label>
        <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">
          {temperature.toFixed(2)}
        </span>
      </div>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={temperature}
        onChange={(e) => onTemperatureChange(parseFloat(e.target.value))}
        className="h-2 w-full cursor-pointer appearance-none rounded-full bg-gray-200 accent-blue-600"
      />
      <div className="flex justify-between text-[11px] text-gray-500">
        <span>保守穩健</span>
        <span>天馬行空</span>
      </div>
    </div>
  );
}

export default function SettingsPanel({
  mode,
  length,
  onLengthChange,
  structure,
  onStructureChange,
  sensitivity,
  onSensitivityChange,
  variantPreference,
  onVariantPreferenceChange,
  styleExampleInputs,
  onStyleExampleChange,
  onAddStyleExample,
  onRemoveStyleExample,
  temperature,
  onTemperatureChange,
  onClose,
}: SettingsPanelProps) {
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);

  return (
    <div
      className={
        mode === 'desktop'
          ? 'h-full max-h-[calc(100vh-3rem)] overflow-y-auto rounded-2xl border border-gray-100 bg-white/95 p-4 shadow-sm backdrop-blur md:p-5'
          : 'h-[78vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-2xl'
      }
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">⚙️ 生成設定</h2>
        {mode === 'sheet' && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="space-y-5">
        <BasicSettings length={length} onLengthChange={onLengthChange} />

        <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-3">
          <button
            type="button"
            onClick={() => setIsAdvancedOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-sm font-semibold text-gray-700"
          >
            <span>進階設定</span>
            <span className={`transition-transform duration-300 ${isAdvancedOpen ? 'rotate-180' : ''}`}>
              ⌄
            </span>
          </button>

          <div
            className={`grid transition-all duration-300 ease-out ${
              isAdvancedOpen ? 'mt-3 grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden border-t border-gray-200 pt-3">
              <AdvancedSettings
                structure={structure}
                onStructureChange={onStructureChange}
                sensitivity={sensitivity}
                onSensitivityChange={onSensitivityChange}
                variantPreference={variantPreference}
                onVariantPreferenceChange={onVariantPreferenceChange}
              />
            </div>
          </div>
        </div>

        <StyleExamples
          styleExampleInputs={styleExampleInputs}
          onStyleExampleChange={onStyleExampleChange}
          onAddStyleExample={onAddStyleExample}
          onRemoveStyleExample={onRemoveStyleExample}
        />

        <TemperatureSetting temperature={temperature} onTemperatureChange={onTemperatureChange} />
      </div>
    </div>
  );
}
