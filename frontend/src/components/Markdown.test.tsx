import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from './Markdown';

beforeEach(() => {
  vi.mocked(navigator.clipboard.writeText).mockResolvedValue(undefined);
});

describe('code blocks', () => {
  const code = '```python\ndef add(a: int, b: int) -> int:\n    return a + b\n```';

  it('labels the language and renders the code', () => {
    const { container } = render(<Markdown content={code} />);
    expect(screen.getByText('python')).toBeTruthy();
    expect(container.querySelector('code')?.textContent).toContain('return a + b');
  });

  it('copies the raw code without the fence', async () => {
    render(<Markdown content={code} />);
    fireEvent.click(screen.getByLabelText('Copy code'));
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy());
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'def add(a: int, b: int) -> int:\n    return a + b',
    );
  });

  it('does not claim success when the clipboard is blocked', async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error('denied'));
    render(<Markdown content={code} />);
    fireEvent.click(screen.getByLabelText('Copy code'));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    expect(screen.queryByText('Copied')).toBeNull();
    expect(screen.getByText('Copy')).toBeTruthy();
  });

  it('falls back to a text label for an unlabelled fence', () => {
    render(<Markdown content={'```\nplain\n```'} />);
    expect(screen.getByText('text')).toBeTruthy();
  });
});

describe('markdown rendering', () => {
  it('renders headings, emphasis and lists', () => {
    render(<Markdown content={'# Title\n\nSome **bold** text.\n\n- one\n- two'} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Title' })).toBeTruthy();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('renders GFM tables', () => {
    render(<Markdown content={'| a | b |\n| --- | --- |\n| 1 | 2 |'} />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'a' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '2' })).toBeTruthy();
  });

  it('opens links in a new tab without leaking the opener', () => {
    render(<Markdown content={'[docs](https://example.com)'} />);
    const link = screen.getByRole('link', { name: 'docs' });
    expect(link.getAttribute('href')).toBe('https://example.com');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');
  });

  it('renders nothing for empty content without crashing', () => {
    const { container } = render(<Markdown content="" />);
    expect(container.querySelector('.md')).toBeTruthy();
    expect(container.textContent).toBe('');
  });
});