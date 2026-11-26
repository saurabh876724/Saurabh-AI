import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, streamSse } from '../lib/api';
import type { FileRecord } from '../lib/types';
import { useAppStore } from '../store/useAppStore';
import { Composer } from './Composer';

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    streamSse: vi.fn(),
    api: {
      conversation: vi.fn(),
      conversations: vi.fn(),
      saveUserSettings: vi.fn(),
      stopChat: vi.fn(),
      cancelAgent: vi.fn(),
      uploadFile: vi.fn(),
      toolLogs: vi.fn(),
    },
  };
});

const initialState = useAppStore.getState();

const speech = {
  sttAvailable: true,
  listening: false,
  interim: '',
  error: null as string | null,
  startListening: vi.fn(),
  stopListening: vi.fn(),
};

const attachment: FileRecord = {
  id: 'f1',
  conversation_id: null,
  original_name: 'quarterly.xlsx',
  stored_name: 'f1.xlsx',
  mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  size_bytes: 2048,
  kind: 'document',
  extraction_status: 'partial',
  extracted_chars: 420,
  total_units: 30,
  extracted_units: 3,
  unit_label: 'rows',
  extraction_note: 'Only the first 3 of 30 rows were extracted.',
  created_at: '2026-11-14T09:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState(initialState, true);
  useAppStore.setState({ ready: true, selectedModel: 'gpt-6-astra', chatConfigured: true });
  vi.mocked(streamSse).mockResolvedValue(undefined);
  vi.mocked(api.conversations).mockResolvedValue({ conversations: [] });
  vi.mocked(api.saveUserSettings).mockResolvedValue({});
  vi.mocked(api.stopChat).mockResolvedValue({ stopped: true });
});

const sendButton = () => screen.getByLabelText('Send message') as HTMLButtonElement;

const renderComposer = (overrides: Partial<typeof speech> = {}) =>
  render(<Composer speech={{ ...speech, ...overrides }} />);

describe('send gating', () => {
  it('disables send until there is something to send', () => {
    renderComposer();
    expect(sendButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    expect(sendButton().disabled).toBe(false);
  });

  it('disables send when no model is selected', () => {
    useAppStore.setState({ selectedModel: '' });
    renderComposer();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    expect(sendButton().disabled).toBe(true);
  });

  it('disables send while an upload is still extracting', () => {
    useAppStore.setState({ uploading: 1 });
    renderComposer();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    expect(sendButton().disabled).toBe(true);
  });

  it('sends the trimmed draft', () => {
    renderComposer();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: '  Hello  ' } });
    fireEvent.click(screen.getByLabelText('Send message'));
    expect(streamSse).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamSse).mock.calls[0][1]).toMatchObject({ content: 'Hello' });
  });

  it('sends on Enter but not on Shift+Enter', () => {
    renderComposer();
    const box = screen.getByLabelText('Message');
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(streamSse).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(streamSse).toHaveBeenCalledTimes(1);
  });

  it('respects the saved preference to send only with the button', () => {
    useAppStore.setState({ sendOnEnter: false });
    renderComposer();
    const box = screen.getByLabelText('Message');
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(streamSse).not.toHaveBeenCalled();
    expect(screen.getByText('Use the send button')).toBeTruthy();
  });
});

describe('stop control', () => {
  it('replaces send with stop while streaming and asks the backend to stop', () => {
    useAppStore.setState({ streaming: true, streamId: 'm2' });
    renderComposer();
    expect(screen.queryByLabelText('Send message')).toBeNull();
    fireEvent.click(screen.getByLabelText('Stop generating'));
    expect(api.stopChat).toHaveBeenCalledWith('m2');
  });

  it('does not send on Enter while a reply is streaming', () => {
    useAppStore.setState({ streaming: true, streamId: 'm2' });
    renderComposer();
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter' });
    expect(streamSse).not.toHaveBeenCalled();
  });
});

describe('honest configuration state', () => {
  it('tells the user no model can answer yet and links to the key settings', () => {
    useAppStore.setState({ chatConfigured: false });
    renderComposer();
    expect(screen.getByText(/Coarena is not configured/)).toBeTruthy();
    fireEvent.click(screen.getByText('Add your API key'));
    expect(useAppStore.getState().settingsOpen).toBe(true);
    expect(useAppStore.getState().settingsTab).toBe('providers');
  });

  it('disables the mic and explains why when no STT is available', () => {
    renderComposer({ sttAvailable: false });
    const mic = screen.getByLabelText('Start voice input');
    expect((mic as HTMLButtonElement).disabled).toBe(true);
    expect(mic.getAttribute('title')).toContain('No speech-to-text available');
  });

  it('warns that search is unavailable instead of implying it ran', () => {
    renderComposer();
    expect(screen.getByTitle(/No search provider configured/)).toBeTruthy();
  });

  it('shows a speech error from the hook', () => {
    renderComposer({ error: 'Microphone access was denied.' });
    expect(screen.getByText('Microphone access was denied.')).toBeTruthy();
  });
});

describe('mode toggles', () => {
  it('reflects and updates memory, search and agent state', () => {
    renderComposer();
    const memory = screen.getByRole('button', { name: 'Memory' });
    const search = screen.getByRole('button', { name: 'Search' });
    const agent = screen.getByRole('button', { name: 'Agent' });
    expect(memory.getAttribute('aria-pressed')).toBe('true');
    expect(search.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(search);
    expect(useAppStore.getState().useSearch).toBe(true);
    fireEvent.click(memory);
    expect(useAppStore.getState().useMemory).toBe(false);
    fireEvent.click(agent);
    expect(useAppStore.getState().agentMode).toBe(true);
    expect(screen.getByLabelText('Message').getAttribute('placeholder')).toContain('Describe a task');
  });
});

describe('attachments', () => {
  it('shows how much of a file was actually extracted', () => {
    useAppStore.setState({ attachments: [attachment] });
    renderComposer();
    expect(screen.getByText('quarterly.xlsx')).toBeTruthy();
    expect(screen.getByText('420 chars · 3/30 rows')).toBeTruthy();
    expect(screen.getByTitle('Only the first 3 of 30 rows were extracted.')).toBeTruthy();
  });

  it('removes an attachment', () => {
    useAppStore.setState({ attachments: [attachment] });
    renderComposer();
    fireEvent.click(screen.getByLabelText('Remove quarterly.xlsx'));
    expect(useAppStore.getState().attachments).toEqual([]);
  });

  it('allows sending an attachment with no text', () => {
    useAppStore.setState({ attachments: [attachment] });
    renderComposer();
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText('Send message'));
    expect(vi.mocked(streamSse).mock.calls[0][1]).toMatchObject({ attachment_ids: ['f1'], content: '' });
  });

  it('uploads dropped files', () => {
    vi.mocked(api.uploadFile).mockResolvedValue(attachment);
    renderComposer();
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.drop(screen.getByLabelText('Message').parentElement!, {
      dataTransfer: { files: [file] },
    });
    expect(api.uploadFile).toHaveBeenCalledWith(file, null);
  });

  it('shows live interim dictation', () => {
    renderComposer({ listening: true, interim: 'hello the' });
    expect(screen.getByText('hello the')).toBeTruthy();
    expect(screen.getByLabelText('Stop listening')).toBeTruthy();
  });
});