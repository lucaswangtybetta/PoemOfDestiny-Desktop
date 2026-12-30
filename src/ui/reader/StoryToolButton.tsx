import React, { type ComponentPropsWithoutRef } from 'react';
import './story-tools.css';

const symbols = {
  状态栏: <>
    <path d="M12 1.5 14.8 9.2 22.5 12 14.8 14.8 12 22.5 9.2 14.8 1.5 12 9.2 9.2Z" />
    <path d="M4.7 7a8.9 8.9 0 0 1 2.4-2.4M17 4.6A8.9 8.9 0 0 1 19.4 7m0 10a9 9 0 0 1-2.4 2.4M7.1 19.4A9 9 0 0 1 4.7 17" />
    <path d="m12 9 2.2 3-2.2 3-2.2-3Z" fill="currentColor" stroke="none" />
  </>,
  角色列表: <>
    <circle cx="9" cy="7.8" r="4" />
    <path d="M1.8 20c.5-4.2 3.4-6.3 7.2-6.3s6.7 2.1 7.2 6.3H1.8ZM15 4.3a3.7 3.7 0 0 1 .4 7.1m1.5 2.3c3 .6 4.7 2.7 5.3 6.3h-3.5" />
  </>,
  预设助手: <>
    <path d="M2.4 21.3C7 14.8 13 10 18.2 6.2M6.1 16.8C6.3 9 11.7 3 22 1.9c-.7 3.4-1.8 6-3.4 8l-4 .6 2.1 1.3c-3.3 3.6-6.5 4.8-10.6 5ZM8 21.3h12.5" />
  </>,
  创意工坊: <>
    <path d="m4.9 7.2 5.4-4.5 4.5 1.7-1.4 1.3 3.9 4.5 1.7-1.4 2.7 3.2-4.9 4.2-2.7-3.1 1.1-1-4.4-4.7-3.3.4Z" />
    <path d="m10 8.1-7.3 10a1.9 1.9 0 0 0 2.8 2.6l7.6-10.6M14.8 20.5h7.3" />
  </>,
};

type Props = Omit<ComponentPropsWithoutRef<'button'>, 'children'> & { tool: keyof typeof symbols };

export function StoryToolButton({ tool, className = '', title, ...props }: Props) {
  return (
    <button type="button" className={`story-tool ${className}`.trim()} title={title ?? tool} {...props}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
        strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.65">
        {symbols[tool]}
      </svg>
      <span>{tool}</span>
    </button>
  );
}
