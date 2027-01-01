import { tr } from '@atlas/shared';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Raw HTML is dropped, and images are never loaded: their address could carry project data out of this PC. */
export const Markdown = ({ children }: { children: string }) => (
  <div className="markdown text-body-regular">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        img: ({ alt }) => <span className="text-text-secondary">{tr('[image non chargée')}{alt && `${tr(' : ')}${alt}`}]</span>,
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ),
        table: ({ children }) => (
          <div className="table-scroll">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {children}
    </ReactMarkdown>
  </div>
);
