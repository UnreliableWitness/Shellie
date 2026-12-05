import Markdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { api } from '../../api';

/**
 * A triage comment as colleagues see it in Azure DevOps: the markdown Shellie wrote, sanitized. Links open in the
 * browser. A comment Azure DevOps hands back as HTML is shown as its text.
 */
export function BotComment({ text }: { text: string }) {
  const html = /<\/?(div|p|span|br|strong|b|a|ul|li)\b/i.test(text);
  const shown = html
    ? text
        .replace(/<br\s*\/?>|<\/(div|p|li)>/gi, '\n\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
    : text;
  return (
    <div className="bot-comment">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault();
                if (href && /^https?:\/\//.test(href))
                  void api().invoke('shell:openExternal', href);
              }}
            >
              {children}
            </a>
          ),
        }}
      >
        {shown}
      </Markdown>
    </div>
  );
}
