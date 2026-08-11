import {Children, type ReactNode} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

type Props = {
  content: string;
};

function unwrapMarkdownTableFences(input: string): string {
  return input.replace(/```(?:markdown|md)?\s*([\s\S]*?)```/gi, (_full, inner: string) => {
    const body = inner.trim();
    // 只解包真正的 Markdown 表格，避免破壞一般程式碼區塊
    return /\|.*\|/.test(body) ? body : _full;
  });
}

function renderListItemLabel(children: ReactNode): ReactNode {
  const items = Children.toArray(children);
  if (items.length === 0) {
    return children;
  }

  const first = items[0];
  if (typeof first !== 'string') {
    return children;
  }

  const matched = first.match(/^\s*([^：:\n]{1,40}[：:])(\s*)(.*)$/);
  if (!matched) {
    return children;
  }

  const [, label, spaces, rest] = matched;
  const updated = [...items];
  updated[0] = (
    <>
      <strong className="font-semibold">{label}</strong>
      {spaces}
      {rest}
    </>
  );
  return updated;
}

export default function MarkdownRenderer({content}: Props) {
  const normalizedContent = unwrapMarkdownTableFences(content);

  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        table({children}) {
          return (
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-max border-collapse text-left">{children}</table>
            </div>
          );
        },
        thead({children}) {
          return <thead className="bg-gray-50">{children}</thead>;
        },
        th({children}) {
          return (
            <th className="border-b border-gray-200 bg-gray-50 p-3 text-sm font-semibold text-gray-700">
              {children}
            </th>
          );
        },
        td({children}) {
          return (
            <td className="border-b border-gray-100 p-3 align-top text-sm text-gray-700 whitespace-normal break-words">
              {children}
            </td>
          );
        },
        li({children}) {
          return <li>{renderListItemLabel(children)}</li>;
        },
      }}
    >
      {normalizedContent}
    </Markdown>
  );
}
