import { useEffect, useState } from 'react';
import { Field, Input, Select, Toggle } from '../ui/Primitives';
import { useAppStore } from '../../store/useAppStore';
import { api } from '../../lib/api';

export function GeneralTab() {
  const theme = useAppStore((state) => state.theme);
  const setTheme = useAppStore((state) => state.setTheme);
  const sendOnEnter = useAppStore((state) => state.sendOnEnter);
  const setSendOnEnter = useAppStore((state) => state.setSendOnEnter);
  const useMemory = useAppStore((state) => state.useMemory);
  const toggleMemory = useAppStore((state) => state.toggleMemory);
  const useSearch = useAppStore((state) => state.useSearch);
  const toggleSearch = useAppStore((state) => state.toggleSearch);
  const [fontSize, setFontSize] = useState('15');

  useEffect(() => {
    void api.userSettings().then((values) => {
      if (values.font_size) setFontSize(values.font_size);
    });
  }, []);

  useEffect(() => {
    document.body.style.fontSize = `${fontSize}px`;
  }, [fontSize]);

  const rows: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }[] = [
    {
      label: 'Send with Enter',
      hint: 'When off, use the send button. Shift+Enter always adds a new line.',
      checked: sendOnEnter,
      onChange: setSendOnEnter,
    },
    {
      label: 'Include saved memory by default',
      hint: 'Adds your approved long-term memory to each new request.',
      checked: useMemory,
      onChange: toggleMemory,
    },
    {
      label: 'Search the web by default',
      hint: 'Requires a search provider. Without one the assistant states that no search happened.',
      checked: useSearch,
      onChange: toggleSearch,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Theme" htmlFor="setting-theme">
          <Select
            id="setting-theme"
            value={theme}
            onChange={(event) => setTheme(event.target.value as 'dark' | 'light')}
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </Select>
        </Field>
        <Field label="Base font size" hint="Applies to the whole interface." htmlFor="setting-font">
          <Input
            id="setting-font"
            type="number"
            min={13}
            max={19}
            value={fontSize}
            onChange={(event) => setFontSize(event.target.value)}
            onBlur={() => void api.saveUserSettings({ font_size: fontSize }).catch(() => undefined)}
          />
        </Field>
      </div>

      <div className="divide-y divide-line rounded-md border border-line bg-panel">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start gap-4 p-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-ink">{row.label}</p>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{row.hint}</p>
            </div>
            <Toggle checked={row.checked} onChange={row.onChange} label={row.label} />
          </div>
        ))}
      </div>
    </div>
  );
}